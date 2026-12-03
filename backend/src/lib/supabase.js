// Server-side Supabase PostgREST client for the hybrid architecture:
//   Local node (SQLite, offline-capable) ---> Central Cloud (Supabase PostgreSQL)
// Every call is non-blocking / resilient when Supabase env vars are absent or
// the store is temporarily offline, using Node's native fetch with service_role.

const { env } = require('../config/env');
const { round2 } = require('./pricing');

function getConfig() {
  const url = (process.env.SUPABASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const branchCode = (process.env.BRANCH_CODE || '').trim();
  return { url, key, branchCode, configured: Boolean(url && key) };
}

function isConfigured() {
  return getConfig().configured;
}

function mapPaymentMethod(method) {
  const m = String(method || '').toUpperCase();
  if (m === 'CASH' || m === 'EFECTIVO') return 'cash';
  if (m === 'UPI' || m === 'TRANSFER' || m === 'SPEI') return 'transfer';
  if (m === 'CARD' || m === 'TARJETA') return 'card';
  return 'cash';
}

function reversePaymentMethod(method) {
  const m = String(method || '').toLowerCase();
  if (m === 'transfer') return 'UPI';
  if (m === 'card') return 'CARD';
  return 'CASH';
}

function safeJsonParse(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(String(raw));
  } catch {
    return {};
  }
}

async function sbFetch(path, { method = 'GET', body = undefined, prefer = null, timeoutMs = 8000 } = {}) {
  const { url, key, configured } = getConfig();
  if (!configured) return null;

  const headers = {
    apikey: key,
    ...(key.startsWith('sb_secret_') ? {} : { Authorization: `Bearer ${key}` }),
    'Content-Type': 'application/json',
  };
  if (prefer) headers.Prefer = prefer;

  const res = await fetch(`${url}/rest/v1/${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
    redirect: 'error',
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    const err = new Error(`Supabase ${method} ${path} -> ${res.status}: ${errText.slice(0, 240)}`);
    err.status = res.status;
    throw err;
  }

  if (res.status === 204) return null;
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

/**
 * Resolves the branch identifier recorded in Supabase `sales.branch_code`.
 */
async function resolveBranchCode(prisma) {
  const cfg = getConfig();
  if (cfg.branchCode) return cfg.branchCode;
  if (prisma) {
    try {
      const shop = await prisma.shopSettings.findFirst({ select: { syncBranchCode: true, shopName: true } });
      if (shop?.syncBranchCode) return shop.syncBranchCode;
    } catch {
      // ignore if called without DB
    }
  }
  return 'LOCAL';
}

/**
 * Upserts a branch record into Supabase (`branches` table).
 */
async function syncBranchToSupabase({ code, name, mpDeviceId = null }) {
  if (!isConfigured() || !code) return { skipped: true };
  try {
    const rows = await sbFetch('branches?on_conflict=code', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: {
        code: String(code),
        name: String(name || code),
        mp_device_id: mpDeviceId || null,
        last_sync_at: new Date().toISOString(),
      },
    });
    return { synced: true, branch: Array.isArray(rows) ? rows[0] : rows };
  } catch (err) {
    console.error('Supabase branch sync failed:', err.message);
    return { synced: false, error: err.message };
  }
}

/**
 * Upserts a sale and its items to Supabase. Never throws to callers by default.
 */
async function syncSaleToSupabase(invoice, { prisma = null, branchCode = null } = {}) {
  if (env.CLOUD_SYNC_URL || !isConfigured() || !invoice || !invoice.billingCode) return { skipped: true };
  try {
    const code = branchCode || (await resolveBranchCode(prisma));
    const paymentDetails = safeJsonParse(invoice.paymentDetails);
    const salePayload = {
      branch_code: code,
      local_invoice_id: invoice.id || null,
      invoice_number: invoice.invoiceNumber,
      invoice_code: invoice.billingCode,
      status: invoice.status || 'completed',
      payment_method: mapPaymentMethod(invoice.paymentMethod),
      payment_details: paymentDetails,
      mp_order_id: invoice.mpOrderId || null,
      mp_payment_id: invoice.mpPaymentId || null,
      subtotal: round2(invoice.subtotal || 0),
      discount_amount: round2(invoice.discountAmount || 0),
      tax_amount: round2(invoice.taxAmount || 0),
      total_amount: round2(invoice.totalAmount || 0),
      amount_paid: round2(invoice.amountPaid || 0),
      change_due: round2(invoice.changeDue || 0),
      currency_code: invoice.currencyCode || 'MXN',
      customer_name: invoice.customerName || 'Público en general',
      customer_phone: invoice.customerPhone || null,
      customer_rfc: invoice.customerGstin || null,
      cashier_name: invoice.cashierName || null,
      cfdi_status: invoice.cfdiStatus || null,
      cfdi_uuid: invoice.cfdiUuid || null,
      facturapi_id: invoice.cfdiId || null,
      created_at: invoice.createdAt ? new Date(invoice.createdAt).toISOString() : new Date().toISOString(),
    };

    const rows = await sbFetch('sales?on_conflict=invoice_code', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: salePayload,
    });
    const remoteSale = Array.isArray(rows) ? rows[0] : rows;

    if (remoteSale?.id && Array.isArray(invoice.items) && invoice.items.length > 0) {
      await sbFetch(`sale_items?sale_id=eq.${encodeURIComponent(remoteSale.id)}`, { method: 'DELETE' });
      const itemsPayload = invoice.items.map((it) => ({
        sale_id: remoteSale.id,
        product_id: it.productId || null,
        name: it.name,
        barcode: it.barcode || null,
        sat_product_key: it.hsnCode || '50192100',
        sat_unit_key: 'H87',
        quantity: Number(it.quantity),
        unit_price: round2(it.price),
        tax_rate: round2(it.taxRate || 0),
        tax_amount: round2(it.taxAmount || 0),
        total: round2(it.total),
      }));
      await sbFetch('sale_items', { method: 'POST', body: itemsPayload });
    }
    return { synced: true, saleId: remoteSale?.id };
  } catch (err) {
    console.error('Supabase sale sync failed:', err.message);
    return { synced: false, error: err.message };
  }
}

/**
 * Records a Mercado Pago webhook payment event idempotently in `order_payments`.
 */
async function syncOrderPaymentToSupabase({ saleId = null, mpOrderId = null, mpPaymentId, deviceId = null, status, amount = 0, cardLast4 = null, cardBrand = null, rawPayload = {} }) {
  if (!isConfigured() || !mpPaymentId) return { skipped: true };
  try {
    await sbFetch('order_payments?on_conflict=mp_payment_id', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates',
      body: {
        sale_id: saleId,
        mp_order_id: mpOrderId,
        mp_payment_id: String(mpPaymentId),
        device_id: deviceId,
        status: String(status || 'unknown'),
        amount: round2(amount),
        card_last4: cardLast4 || null,
        card_brand: cardBrand || null,
        raw_payload: rawPayload,
      },
    });
    return { synced: true };
  } catch (err) {
    console.error('Supabase order_payments sync failed:', err.message);
    return { synced: false, error: err.message };
  }
}

/**
 * Looks up a sale + items by `invoice_code` (PAL-XXXXXX) in Supabase so
 * /facturar works 24/7 even when a local store PC is temporarily offline.
 */
async function findSaleByInvoiceCode(invoiceCode) {
  if (!isConfigured() || !invoiceCode) return null;
  const rows = await sbFetch(
    `sales?invoice_code=eq.${encodeURIComponent(invoiceCode)}&select=*,sale_items(*),invoices!invoices_sale_id_fkey(rfc,legal_name,cfdi_use,created_at)&limit=1`
  );
  const row = Array.isArray(rows) ? rows[0] : null;
  if (!row) return null;

  return {
    id: row.local_invoice_id || row.id,
    supabaseSaleId: row.id,
    invoiceNumber: row.invoice_number,
    billingCode: row.invoice_code,
    status: row.status,
    paymentMethod: reversePaymentMethod(row.payment_method),
    paymentDetails: JSON.stringify(row.payment_details || {}),
    mpOrderId: row.mp_order_id,
    mpPaymentId: row.mp_payment_id,
    subtotal: Number(row.subtotal),
    discountAmount: Number(row.discount_amount),
    taxAmount: Number(row.tax_amount),
    totalAmount: Number(row.total_amount),
    currencyCode: row.currency_code || 'MXN',
    customerName: row.customer_name,
    customerPhone: row.customer_phone,
    customerGstin: row.customer_rfc,
    cfdiStatus: row.cfdi_status,
    cfdiUuid: row.cfdi_uuid,
    cfdiId: row.facturapi_id,
    cfdiCustomerRfc: row.invoices?.rfc,
    cfdiCustomerName: row.invoices?.legal_name,
    cfdiUse: row.invoices?.cfdi_use,
    cfdiIssuedAt: row.invoices?.created_at,
    createdAt: row.created_at,
    items: (row.sale_items || []).map((it) => ({
      id: it.id,
      productId: it.product_id,
      name: it.name,
      hsnCode: it.sat_product_key || '50192100',
      quantity: Number(it.quantity),
      price: Number(it.unit_price),
      product: { hsn: it.sat_product_key },
      taxRate: Number(it.tax_rate),
      taxAmount: Number(it.tax_amount),
      total: Number(it.total),
    })),
  };
}

/**
 * Records a newly stamped CFDI invoice in Supabase `invoices` and links `sales.invoice_id`.
 */
async function syncStampedCfdiToSupabase({ invoiceCode, supabaseSaleId = null, facturapiId, cfdiUuid = null, rfc, legalName, zipCode, taxSystem, cfdiUse, email = null, paymentForm, total }) {
  if (!isConfigured() || !invoiceCode || !facturapiId) return { skipped: true };
  try {
    const saleRows = supabaseSaleId
      ? [{ id: supabaseSaleId }]
      : await sbFetch(`sales?invoice_code=eq.${encodeURIComponent(invoiceCode)}&select=id&limit=1`);
    const resolvedSaleId = Array.isArray(saleRows) && saleRows[0]?.id ? saleRows[0].id : null;

    const invRows = await sbFetch('invoices?on_conflict=invoice_code', {
      method: 'POST',
      prefer: 'resolution=merge-duplicates,return=representation',
      body: {
        sale_id: resolvedSaleId,
        invoice_code: invoiceCode,
        facturapi_id: facturapiId,
        cfdi_uuid: cfdiUuid,
        rfc,
        legal_name: legalName,
        zip_code: zipCode,
        tax_system: taxSystem,
        cfdi_use: cfdiUse,
        email,
        payment_form: paymentForm,
        total: round2(total),
        status: 'valid',
      },
    });
    const inv = Array.isArray(invRows) ? invRows[0] : invRows;

    if (resolvedSaleId && inv?.id) {
      await sbFetch(`sales?id=eq.${encodeURIComponent(resolvedSaleId)}`, {
        method: 'PATCH',
        body: {
          invoice_id: inv.id,
          cfdi_status: 'issued',
          cfdi_uuid: cfdiUuid,
          facturapi_id: facturapiId,
          customer_rfc: rfc,
        },
      });
    }
    return { synced: true, invoiceId: inv?.id };
  } catch (err) {
    console.error('Supabase CFDI sync failed:', err.message);
    return { synced: false, error: err.message };
  }
}

module.exports = {
  isConfigured,
  sbFetch,
  mapPaymentMethod,
  reversePaymentMethod,
  syncBranchToSupabase,
  syncSaleToSupabase,
  syncOrderPaymentToSupabase,
  findSaleByInvoiceCode,
  syncStampedCfdiToSupabase,
};
