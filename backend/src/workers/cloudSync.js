const { randomUUID } = require('node:crypto');
const { z } = require('zod');
const { env } = require('../config/env');
const prisma = require('../lib/prisma');
const { getSettings } = require('../lib/settings');
const { finalizePendingInvoice } = require('../lib/checkout');
const { round2 } = require('../lib/pricing');
const { sale, payment, catalogProduct } = require('./cloudSyncSchema');

const interval = 20_000;
const saleItems = { items: { include: { product: { select: { hsn: true } } } } };
const enabled = env.APP_MODE === 'store_local' && Boolean(env.CLOUD_SYNC_URL && env.SYNC_API_SECRET && env.BRANCH_CODE);
const dirty = {
  billingCode: { not: null },
  OR: [{ syncedAt: null }, { updatedAt: { gt: prisma.invoice.fields.syncedAt } }],
};
let active;
let failures = 0;
let retryAt = 0;
let lastSuccess = null;
let catalogAfter = '';

function toSale(invoice, settings) {
  const methods = { CASH: 'cash', UPI: 'transfer', TRANSFER: 'transfer', SPEI: 'transfer', CARD: 'card', MIXED: 'mixed' };
  return sale.parse({
    id: invoice.syncId,
    local_invoice_id: invoice.id,
    invoice_code: invoice.billingCode,
    invoice_number: invoice.invoiceNumber,
    status: invoice.status,
    payment_method: methods[invoice.paymentMethod] || 'other',
    payment_details: invoice.paymentDetails ? JSON.parse(invoice.paymentDetails) : {},
    subtotal: invoice.subtotal,
    discount_amount: invoice.discountAmount,
    tax_amount: invoice.taxAmount,
    total_amount: invoice.totalAmount,
    amount_paid: invoice.amountPaid,
    change_due: invoice.changeDue,
    currency_code: settings.currencyCode,
    mp_order_id: invoice.mpOrderId,
    mp_payment_id: invoice.mpPaymentId,
    created_at: invoice.createdAt.toISOString(),
    source_updated_at: invoice.updatedAt.toISOString(),
    items: invoice.items.map((item) => ({
      product_id: item.productId,
      name: item.name,
      sat_product_key: /^\d{8}$/.test(item.product.hsn) ? item.product.hsn : null,
      quantity: item.quantity,
      unit_price: item.price,
      tax_rate: item.taxRate,
      tax_amount: item.taxAmount,
      total: item.total,
    })),
  });
}

async function request(path, body) {
  const response = await fetch(`${env.CLOUD_SYNC_URL}/api/sync/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-sync-secret': env.SYNC_API_SECRET, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'error',
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} en sincronización`);
  return response.json();
}

async function pullCatalog() {
  const query = new URLSearchParams({ branchId: env.BRANCH_CODE, catalogAfter });
  const { catalog } = z.object({ catalog: z.array(catalogProduct).max(100) }).parse(await request(`pull?${query}`));
  const conflicts = await prisma.$transaction(async (tx) => {
    const skipped = [];
    for (const row of catalog) {
      const fields = {
        barcode: row.barcode, name: row.name, category: row.category, hsn: row.sat_product_key, unit: row.unit,
        purchasePrice: row.purchase_price, sellingPrice: row.selling_price, taxRate: row.tax_rate,
      };
      const bySku = await tx.product.findUnique({ where: { sku: row.sku } });
      const byBarcode = await tx.product.findUnique({ where: { barcode: row.barcode } });
      if (byBarcode && (bySku ? byBarcode.id !== bySku.id : Boolean(byBarcode.sku))) {
        skipped.push(row.sku);
        continue;
      }
      const existing = bySku || byBarcode;
      if (!existing) {
        await tx.product.create({ data: { sku: row.sku, ...fields } });
      } else if (existing.sku !== row.sku || Object.entries(fields).some(([key, value]) => existing[key] !== value)) {
        await tx.product.update({ where: { id: existing.id }, data: { sku: row.sku, ...fields } });
      }
    }
    return skipped;
  }, { timeout: 15_000 });
  if (conflicts.length) console.warn('[cloud-sync] SKU con código de barras en uso:', conflicts.join(', '));
  catalogAfter = catalog.length === 100 ? catalog.at(-1).sku : '';
}

async function sync() {
  const settings = await getSettings();
  const rows = await prisma.invoice.findMany({
    where: dirty,
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    take: 20,
    include: saleItems,
  });
  for (const row of rows) {
    if (!row.syncId) {
      const saved = await prisma.invoice.update({
        where: { id: row.id },
        data: { syncId: randomUUID() },
        include: saleItems,
      });
      Object.assign(row, saved);
    }
  }
  const sales = rows.map((row) => toSale(row, settings));
  // Small requests also keep large tickets under the API body limit.
  for (let offset = 0; offset < sales.length; offset += 2) {
    const batch = sales.slice(offset, offset + 2);
    const ack = z.object({ accepted: z.array(z.uuidv4()) }).parse(await request('push', { branchId: env.BRANCH_CODE, sales: batch }));
    for (const row of rows.slice(offset, offset + 2)) {
      if (!ack.accepted.includes(row.syncId)) throw new Error('Acuse de venta incompleto');
      await prisma.invoice.updateMany({
        where: { id: row.id, updatedAt: row.updatedAt },
        data: { syncedAt: new Date(), updatedAt: row.updatedAt },
      });
    }
  }

  const pending = await prisma.invoice.findMany({
    where: { status: 'pending', mpOrderId: { not: null } },
    select: { id: true, mpOrderId: true, totalAmount: true },
  });
  for (let offset = 0; offset < pending.length; offset += 20) {
    const batch = pending.slice(offset, offset + 20);
    const query = new URLSearchParams({ branchId: env.BRANCH_CODE });
    for (const row of batch) query.append('orderId', row.mpOrderId);
    const payments = z.object({ payments: z.array(payment) }).parse(await request(`pull?${query}`)).payments;
    for (const row of batch) {
      const paid = payments.find((entry) => entry.mp_order_id === row.mpOrderId && round2(entry.amount) === round2(row.totalAmount));
      if (!paid) continue;
      const { invoice, transitioned } = await finalizePendingInvoice(row.id, {
        mpPaymentId: paid.mp_payment_id,
        paymentDetailsPatch: { last4: paid.card_last4, cardBrand: paid.card_brand },
      });
      if (transitioned && invoice.status === 'completed') {
        const { printPointTicket } = require('../lib/mercadopago');
        await printPointTicket({ saleId: invoice.id, automatic: true });
      }
    }
  }
  if (env.CLOUD_SYNC_CATALOG === 'true') await pullCatalog();
  else if (!sales.length && !pending.length) {
    const query = new URLSearchParams({ branchId: env.BRANCH_CODE });
    z.object({ payments: z.array(payment) }).parse(await request(`pull?${query}`));
  }
}

async function trigger(force = false) {
  if (!enabled || (!force && Date.now() < retryAt)) return;
  if (active) return active;
  active = sync().then(() => {
    lastSuccess = new Date();
    failures = 0;
    retryAt = 0;
  }).catch((error) => {
    failures += 1;
    retryAt = Date.now() + Math.min(interval * 2 ** (failures - 1), 300_000);
    console.warn('[cloud-sync]', error.message);
  }).finally(() => { active = undefined; });
  return active;
}

async function status() {
  return {
    enabled,
    online: enabled && failures === 0 && lastSuccess !== null,
    pending: enabled ? await prisma.invoice.count({ where: dirty }) : 0,
    lastSuccess,
  };
}

function startCloudSync() {
  if (!enabled) {
    if (env.APP_MODE === 'store_local' && (env.CLOUD_SYNC_URL || env.SYNC_API_SECRET)) {
      console.warn('[cloud-sync] Configura CLOUD_SYNC_URL, SYNC_API_SECRET y BRANCH_CODE para sincronizar.');
    }
    return;
  }
  void trigger();
  setInterval(trigger, interval).unref();
}

module.exports = { startCloudSync, trigger, status };
