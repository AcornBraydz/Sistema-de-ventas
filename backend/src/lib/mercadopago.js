// Mercado Pago Point Smart 2 (PDV mode) server-side integration:
//   - Orders API (`POST /v1/orders`, `type: "point"`, `X-Idempotency-Key`)
//   - Print API  (`POST /terminals/v1/actions`, `type: "print"`, `subtype: "custom"`)
//   - Cancellation (`POST /v1/orders/{id}/cancel`)
//   - Webhook HMAC-SHA256 verification & idempotent payment processing

const { env } = require('../config/env');
const crypto = require('crypto');
const prisma = require('./prisma');
const { encrypt, decrypt } = require('./secretBox');
const { getSettings } = require('./settings');
const { httpError } = require('./http');
const { round2 } = require('./pricing');
const { finalizePendingInvoice, cancelPendingInvoice } = require('./checkout');
const { formatThermalTicket, formatTestThermalTicket } = require('./formatThermalTicket');
const supabaseSync = require('./supabase');

const MP_API_BASE = 'https://api.mercadopago.com';

async function resolveCredentials({ branchId = null, deviceId = null } = {}) {
  const shop = await getSettings();
  const token = (decrypt(shop?.mpAccessTokenEnc) || env.MERCADOPAGO_ACCESS_TOKEN || '').trim();
  const webhookSecret = (decrypt(shop?.mpWebhookSecretEnc) || env.MERCADOPAGO_WEBHOOK_SECRET || '').trim();

  let branch = null;
  if (branchId) {
    branch = await prisma.branch.findUnique({
      where: { id: Number(branchId) },
      select: { id: true, code: true, name: true, mpDeviceId: true },
    });
  }

  const resolvedDeviceId = String(deviceId || branch?.mpDeviceId || shop?.mpDeviceId || '').trim();
  return { shop, branch, token, webhookSecret, deviceId: resolvedDeviceId };
}

async function mpRequest(token, method, path, { body = undefined, idempotencyKey = null, allowAtTerminalCancel = false, fetchImpl = fetch } = {}) {
  if (!token) throw httpError('MERCADOPAGO_ACCESS_TOKEN no está configurado en el servidor.', 503);

  const headers = {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) headers['X-Idempotency-Key'] = idempotencyKey;
  if (allowAtTerminalCancel) headers['x-allow-cancelable-status'] = 'at_terminal';

  const res = await fetchImpl(`${MP_API_BASE}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(15000),
    redirect: 'error',
  });

  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = { message: text };
  }

  if (!res.ok) {
    const msg = json?.message || json?.errors?.[0]?.message || json?.error || `Mercado Pago HTTP ${res.status}`;
    throw httpError(msg, res.status >= 400 && res.status < 500 ? res.status : 502);
  }
  return json;
}

async function getMpSettingsSummary() {
  const { shop, token, webhookSecret } = await resolveCredentials();
  return {
    configured: Boolean(token),
    hasDbToken: Boolean(decrypt(shop?.mpAccessTokenEnc)),
    hasEnvToken: Boolean((env.MERCADOPAGO_ACCESS_TOKEN || '').trim()),
    webhookConfigured: Boolean(webhookSecret),
    hasDbWebhookSecret: Boolean(decrypt(shop?.mpWebhookSecretEnc)),
    hasEnvWebhookSecret: Boolean((env.MERCADOPAGO_WEBHOOK_SECRET || '').trim()),
    mpDeviceId: shop?.mpDeviceId || '',
    appUrl: (shop?.cfdiPortalUrl || process.env.NEXT_PUBLIC_APP_URL || process.env.PUBLIC_BASE_URL || '').trim(),
  };
}

async function saveMpSettings({ mpAccessToken, mpWebhookSecret, mpDeviceId }) {
  const shop = await getSettings();
  if (!shop) throw httpError('La configuración de la tienda no existe.', 404);
  const data = {};
  if (mpDeviceId !== undefined) data.mpDeviceId = mpDeviceId ? String(mpDeviceId).trim() : null;
  if (mpAccessToken !== undefined && mpAccessToken !== '') data.mpAccessTokenEnc = encrypt(String(mpAccessToken).trim());
  if (mpAccessToken === null) data.mpAccessTokenEnc = null;
  if (mpWebhookSecret !== undefined && mpWebhookSecret !== '') {
    data.mpWebhookSecretEnc = encrypt(String(mpWebhookSecret).trim());
  }
  if (mpWebhookSecret === null) data.mpWebhookSecretEnc = null;
  await prisma.shopSettings.update({ where: { id: shop.id }, data });
  return getMpSettingsSummary();
}

async function listPointDevices(fetchImpl = fetch) {
  const { token } = await resolveCredentials();
  if (!token) throw httpError('Configura MERCADOPAGO_ACCESS_TOKEN para consultar terminales Point Smart.', 503);
  try {
    const data = await mpRequest(token, 'GET', '/terminals/v1/list', { fetchImpl });
    return data?.data?.terminals || data?.terminals || data?.devices || [];
  } catch (err) {
    // Fallback to legacy Point devices listing endpoint if account uses Point Integration API v1
    const legacy = await mpRequest(token, 'GET', '/point/integration-api/devices', { fetchImpl }).catch(() => null);
    if (legacy) return legacy.devices || [];
    throw err;
  }
}

async function createPointOrder({ saleId, branchId = null, deviceId = null, amount, description = 'Venta POS' }, fetchImpl = fetch) {
  const id = Number(saleId);
  if (!Number.isInteger(id) || id <= 0) throw httpError('saleId inválido', 400);

  const invoice = await prisma.invoice.findUnique({ where: { id }, include: { items: true } });
  if (!invoice) throw httpError('Venta no encontrada.', 404);
  if (invoice.status !== 'pending' || invoice.paymentMethod !== 'CARD') throw httpError('Se requiere una venta de tarjeta pendiente.', 409);

  const { token, deviceId: terminalId } = await resolveCredentials({ branchId, deviceId });
  if (!token) throw httpError('Mercado Pago no está configurado (falta MERCADOPAGO_ACCESS_TOKEN).', 422);
  if (!terminalId) {
    throw httpError('No hay Point Smart 2 vinculada (configura mp_device_id en la sucursal).', 400);
  }

  const orderAmount = round2(invoice.totalAmount);
  if (amount != null && round2(amount) !== orderAmount) throw httpError('El importe debe coincidir con el total de la venta.', 400);
  if (!Number.isFinite(orderAmount) || orderAmount <= 0) throw httpError('El monto a cobrar debe ser mayor a 0.', 400);

  if (invoice.mpOrderId) return {
    orderId: invoice.mpOrderId, status: 'created', deviceId: terminalId, saleId: invoice.id,
    invoiceNumber: invoice.invoiceNumber, billingCode: invoice.billingCode, amount: orderAmount,
  };

  const idempotencyKey = `pos-${invoice.syncId || invoice.billingCode}`;
  const order = await mpRequest(token, 'POST', '/v1/orders', {
    idempotencyKey,
    fetchImpl,
    body: {
      type: 'point',
      external_reference: invoice.syncId || String(invoice.id),
      description: `${description} ${invoice.invoiceNumber}`.slice(0, 150),
      expiration_time: 'PT10M',
      transactions: {
        payments: [{ amount: orderAmount.toFixed(2) }],
      },
      config: {
        point: {
          terminal_id: terminalId,
        },
      },
    },
  });

  const orderId = String(order?.id || '');
  if (!orderId) throw httpError('Mercado Pago no devolvió un ID de orden.', 502);

  const updated = await prisma.invoice.update({
    where: { id: invoice.id },
    data: { mpOrderId: orderId },
    include: { items: true },
  });
  supabaseSync.syncSaleToSupabase(updated, { prisma }).catch(() => {});

  return {
    orderId,
    status: order.status || 'created',
    deviceId: terminalId,
    saleId: invoice.id,
    invoiceNumber: invoice.invoiceNumber,
    billingCode: invoice.billingCode,
    amount: orderAmount,
  };
}

function extractPaymentFromOrder(order) {
  const pay = order?.transactions?.payments?.[0];
  if (!pay) return { paymentId: null, status: order?.status || 'open', last4: null, cardBrand: null };
  return {
    paymentId: pay.id ? String(pay.id) : null,
    status: String(pay.status || order?.status || 'open').toLowerCase(),
    last4: pay.payment_method?.last_four_digits || null,
    cardBrand: pay.payment_method?.id || pay.payment_method?.type || null,
  };
}

async function getPointOrderStatus(orderId, { saleId = null } = {}, fetchImpl = fetch) {
  const cleanOrderId = String(orderId || '').trim();
  const where = { mpOrderId: cleanOrderId, ...(saleId ? { id: Number(saleId) } : {}) };
  let invoice = await prisma.invoice.findFirst({ where, include: { items: true } });

  if (!invoice) throw httpError('Orden de terminal no encontrada.', 404);
  if (invoice.status === 'completed') {
    return { status: 'completed', orderStatus: 'processed', invoice };
  }
  if (invoice?.status === 'cancelled') {
    return { status: 'cancelled', orderStatus: 'canceled', invoice };
  }

  const { token } = await resolveCredentials();
  if (!token || !cleanOrderId) {
    return { status: invoice?.status || 'pending', orderStatus: 'open', invoice };
  }

  const order = await mpRequest(token, 'GET', `/v1/orders/${encodeURIComponent(cleanOrderId)}`, { fetchImpl });
  const orderStatus = String(order?.status || '').toLowerCase();
  const payInfo = extractPaymentFromOrder(order);

  if (['processed', 'approved', 'accredited'].includes(payInfo.status) &&
      round2(Number(order?.transactions?.payments?.[0]?.amount)) === round2(invoice.totalAmount)) {
    const finalized = await finalizePendingInvoice(invoice.id, {
      mpPaymentId: payInfo.paymentId || cleanOrderId,
      paymentDetailsPatch: {
        mpOrderId: cleanOrderId,
        ...(payInfo.last4 ? { last4: payInfo.last4 } : {}),
        ...(payInfo.cardBrand ? { cardBrand: payInfo.cardBrand } : {}),
      },
    });
    invoice = finalized.invoice;
    return { status: 'completed', orderStatus, invoice, payment: payInfo };
  }

  if (['canceled', 'cancelled', 'expired', 'failed'].includes(orderStatus) && invoice) {
    invoice = await cancelPendingInvoice(invoice.id);
    return { status: 'cancelled', orderStatus, invoice };
  }

  return { status: invoice?.status || 'pending', orderStatus, invoice };
}

async function cancelPointOrder(orderId, { saleId = null } = {}, fetchImpl = fetch) {
  const cleanOrderId = String(orderId || '').trim();
  const invoice = await prisma.invoice.findFirst({
    where: { mpOrderId: cleanOrderId, ...(saleId ? { id: Number(saleId) } : {}) },
  });
  if (!invoice) throw httpError('Orden de terminal no encontrada.', 404);
  const { token } = await resolveCredentials();
  if (token && invoice.status === 'pending') {
    await mpRequest(token, 'POST', `/v1/orders/${encodeURIComponent(cleanOrderId)}/cancel`, {
      idempotencyKey: `pos-cancel-${invoice.syncId || invoice.billingCode}`,
      allowAtTerminalCancel: true,
      fetchImpl,
    }).catch((err) => {
      // If MP already processed or cancelled the order, avoid masking state check.
      if (err.status !== 409 && err.status !== 404) throw err;
    });
  }

  const result = await getPointOrderStatus(cleanOrderId, { saleId: invoice.id }, fetchImpl);
  return { cancelled: result.status === 'cancelled', orderId: cleanOrderId, invoice: result.invoice };

}

/**
 * Sends a 58mm custom print job to Mercado Pago Point Smart 2.
 * CRITICAL BUSINESS RULE: Never throws / never reverts a sale if the terminal is offline or unconfigured.
 */
async function printPointTicket({ saleId = null, branchId = null, deviceId = null, appUrl = '', isTest = false, automatic = false } = {}, fetchImpl = fetch) {
  try {
    const { shop, branch, token, deviceId: terminalId } = await resolveCredentials({ branchId, deviceId });
    if (!token) {
      return { printed: false, reason: 'MERCADOPAGO_ACCESS_TOKEN no configurado' };
    }
    if (!terminalId) {
      return { printed: false, reason: 'No hay Point Smart 2 configurada (mp_device_id)' };
    }

    const effectiveAppUrl = (env.PUBLIC_PORTAL_URL || appUrl || shop?.cfdiPortalUrl || process.env.NEXT_PUBLIC_APP_URL || process.env.PUBLIC_BASE_URL || '').trim();
    let content;
    let externalReference;
    let invoiceCode = null;
    let printKey = crypto.randomUUID();

    if (isTest) {
      content = formatTestThermalTicket({ shop, branchName: branch?.name, deviceId: terminalId, appUrl: effectiveAppUrl });
      externalReference = `test-${Date.now()}`;
    } else {
      const id = Number(saleId);
      if (!Number.isInteger(id) || id <= 0) {
        return { printed: false, reason: 'saleId inválido para impresión' };
      }
      const invoice = await prisma.invoice.findUnique({ where: { id }, include: { items: true } });
      if (!invoice || invoice.status !== 'completed') {
        return { printed: false, reason: 'Se requiere una venta completada' };
      }
      invoiceCode = invoice.billingCode;
      if (automatic) printKey = `pos-print-${invoice.syncId || invoice.billingCode}`;
      externalReference = automatic ? printKey : `print-${invoice.id}-${Date.now()}`;
      content = formatThermalTicket({
        invoice,
        shop,
        branchName: branch?.name,
        appUrl: effectiveAppUrl,
      });
    }

    const action = await mpRequest(token, 'POST', '/terminals/v1/actions', {
      idempotencyKey: printKey,
      fetchImpl,
      body: {
        type: 'print',
        external_reference: externalReference,
        config: {
          point: {
            terminal_id: terminalId,
            subtype: 'custom',
          },
        },
        content,
      },
    });

    return {
      printed: true,
      actionId: action?.id || null,
      status: action?.status || 'created',
      deviceId: terminalId,
      invoiceCode,
    };
  } catch (err) {
    return {
      printed: false,
      reason: err?.message || 'Error al enviar impresión a Point Smart 2',
    };
  }
}

/**
 * Verifies Mercado Pago `x-signature` header using HMAC-SHA256.
 * Manifest format: `id:[data.id];request-id:[x-request-id];ts:[ts];`
 */
function verifyWebhookSignature({ headers = {}, query = {}, body = {}, secret = '' }) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) return { ok: false, reason: 'Webhook secret no configurado' };

  const rawSig = headers['x-signature'] || headers['X-Signature'] || '';
  const xRequestId = headers['x-request-id'] || headers['X-Request-Id'] || '';
  const parts = Object.fromEntries(
    String(rawSig)
      .split(',')
      .map((kv) => kv.trim().split('='))
      .filter(([k, v]) => k && v)
  );
  const ts = parts.ts;
  const v1 = parts.v1;
  if (!ts || !v1 || !xRequestId) return { ok: false, reason: 'Falta cabecera x-signature válida' };

  const dataIdRaw = query['data.id'] || query.id || body?.data?.id || body?.id || '';
  if (!dataIdRaw) return { ok: false, reason: 'Falta el identificador firmado' };
  const dataId = /^[a-zA-Z0-9_-]+$/.test(String(dataIdRaw)) ? String(dataIdRaw).toLowerCase() : String(dataIdRaw);
  const manifest = `id:${dataId};request-id:${xRequestId};ts:${ts};`;
  const expected = crypto.createHmac('sha256', cleanSecret).update(manifest).digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(String(v1), 'utf8');
  if (expectedBuf.length !== receivedBuf.length || !crypto.timingSafeEqual(expectedBuf, receivedBuf)) {
    return { ok: false, reason: 'Firma HMAC de Mercado Pago inválida' };
  }
  return { ok: true };
}

async function processWebhook({ headers = {}, query = {}, body = {} }, fetchImpl = fetch) {
  const { token, webhookSecret } = await resolveCredentials();
  if (webhookSecret) {
    const check = verifyWebhookSignature({ headers, query, body, secret: webhookSecret });
    if (!check.ok) throw httpError(check.reason, 401);
  } else {
    throw httpError('MERCADOPAGO_WEBHOOK_SECRET requerido en producción.', 401);
  }

  const topic = String(body?.type || body?.topic || query?.type || query?.topic || '').toLowerCase();
  const action = String(body?.action || '').toLowerCase();
  const resourceId = String(query['data.id'] || query.id || body?.data?.id || body?.id || '').trim();
  if (!resourceId) return { ignored: true, reason: 'No resource id in webhook' };

  let paymentId = null;
  let mpOrderId = null;
  let externalRef = null;
  let payStatus = null;
  let amount = 0;
  let last4 = null;
  let cardBrand = null;
  let deviceId = null;
  let rawPayload = body;

  if ((topic === 'order' || action.startsWith('order.')) && token) {
    const order = await mpRequest(token, 'GET', `/v1/orders/${encodeURIComponent(resourceId)}`, { fetchImpl });
    const payInfo = extractPaymentFromOrder(order);
    mpOrderId = String(order.id || resourceId);
    externalRef = order.external_reference || null;
    paymentId = payInfo.paymentId || mpOrderId;
    payStatus = payInfo.status;
    amount = Number(order?.transactions?.payments?.[0]?.amount || 0);
    last4 = payInfo.last4;
    cardBrand = payInfo.cardBrand;
    deviceId = order?.config?.point?.terminal_id || null;
    rawPayload = order;
  } else if ((topic === 'payment' || action.startsWith('payment.')) && token) {
    const payment = await mpRequest(token, 'GET', `/v1/payments/${encodeURIComponent(resourceId)}`, { fetchImpl });
    paymentId = String(payment.id || resourceId);
    mpOrderId = payment.order?.id ? String(payment.order.id) : null;
    externalRef = payment.external_reference || null;
    payStatus = String(payment.status || '').toLowerCase();
    amount = Number(payment.transaction_amount || 0);
    last4 = payment.card?.last_four_digits || null;
    cardBrand = payment.payment_method_id || payment.payment_type_id || null;
    deviceId = payment.point_of_interaction?.business_info?.branch || null;
    rawPayload = payment;
  } else {
    return { received: true, topic, resourceId, ignored: true };
  }

  // Locate local sale idempotently
  const whereOr = [];
  if (env.APP_MODE === 'cloud_central' && !mpOrderId) return { received: true, ignored: true };
  if (!mpOrderId && externalRef && /^\d+$/.test(String(externalRef))) whereOr.push({ id: Number(externalRef) });
  if (mpOrderId) whereOr.push({ mpOrderId: String(mpOrderId) });
  const invoice = whereOr.length > 0 ? await prisma.invoice.findFirst({ where: { OR: whereOr } }) : null;

  const stored = await supabaseSync.syncOrderPaymentToSupabase({
      mpOrderId,
      mpPaymentId: paymentId,
      deviceId,
      status: payStatus,
      amount,
      cardLast4: last4,
      cardBrand,
      rawPayload: { id: rawPayload?.id, status: rawPayload?.status },
    });
  if (env.APP_MODE === 'cloud_central' && !stored.synced) throw httpError('No se pudo guardar la confirmación de pago.', 503);

  if (!invoice) {
    return { received: true, paymentId, status: payStatus, matchedSale: false };
  }

  if (invoice.status === 'pending' && ['approved', 'processed', 'accredited'].includes(payStatus) && round2(amount) === round2(invoice.totalAmount)) {
    const finalized = await finalizePendingInvoice(invoice.id, {
      mpPaymentId: paymentId,
      paymentDetailsPatch: {
        mpOrderId,
        ...(last4 ? { last4 } : {}),
        ...(cardBrand ? { cardBrand } : {}),
      },
    });
    if (finalized.transitioned) {
      void printPointTicket({ saleId: finalized.invoice.id, automatic: true }, fetchImpl);
    }
    return {
      received: true,
      matchedSale: true,
      saleId: finalized.invoice.id,
      status: finalized.invoice.status,
      transitioned: finalized.transitioned,
    };
  }

  if (['rejected', 'cancelled', 'canceled', 'expired'].includes(payStatus) && invoice.status === 'pending') {
    await cancelPendingInvoice(invoice.id);
    return { received: true, matchedSale: true, saleId: invoice.id, status: 'cancelled' };
  }

  return { received: true, matchedSale: true, saleId: invoice.id, status: payStatus };
}

module.exports = {
  MP_API_BASE,
  resolveCredentials,
  getMpSettingsSummary,
  saveMpSettings,
  listPointDevices,
  createPointOrder,
  getPointOrderStatus,
  cancelPointOrder,
  printPointTicket,
  verifyWebhookSignature,
  processWebhook,
};
