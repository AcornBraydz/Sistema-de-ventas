const express = require('express');
const { createHash, timingSafeEqual } = require('node:crypto');
const { z } = require('zod');
const { env, branchCode } = require('../config/env');
const { requireAuth } = require('../middleware/auth');
const { isConfigured, sbFetch } = require('../lib/supabase');
const worker = require('../workers/cloudSync');
const { sale, orderId, sku } = require('../workers/cloudSyncSchema');

const router = express.Router();
const digest = (value) => createHash('sha256').update(value).digest();

function requireCentral(req, res, next) {
  if (env.APP_MODE !== 'cloud_central') return res.sendStatus(404);
  if (!env.SYNC_API_SECRET || !isConfigured()) return res.sendStatus(503);
  if (!timingSafeEqual(digest(req.get('x-sync-secret') || ''), digest(env.SYNC_API_SECRET))) return res.sendStatus(401);
  next();
}

router.post('/push', requireCentral, async (req, res) => {
  const parsed = z.object({ branchId: branchCode, sales: z.array(sale).min(1).max(20) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Lote de ventas inválido' });
  const accepted = await sbFetch('rpc/pos_ingest_sales', {
    method: 'POST',
    body: { branch_code_arg: parsed.data.branchId, batch: parsed.data.sales },
  });
  res.json({ accepted });
});

router.get('/pull', requireCentral, async (req, res) => {
  const parsed = z.object({
    branchId: branchCode,
    since: z.iso.datetime().optional(),
    catalogAfter: z.union([sku, z.literal('')]).optional(),
    orderId: z.array(orderId).max(20),
  }).safeParse({ ...req.query, orderId: [].concat(req.query.orderId || []) });
  if (!parsed.success) return res.status(400).json({ error: 'Consulta de pagos inválida' });
  const { branchId, catalogAfter, orderId: ids } = parsed.data;
  const registered = await sbFetch(`branches?code=eq.${branchId}&select=id&limit=1`);
  if (!registered.length) return res.status(404).json({ error: 'Sucursal no registrada' });
  if (catalogAfter !== undefined) {
    const query = new URLSearchParams({
      select: 'sku,barcode,name,category,sat_product_key,unit,purchase_price,selling_price,tax_rate',
      order: 'sku.asc',
      limit: '100',
    });
    if (catalogAfter) query.set('sku', `gt.${catalogAfter}`);
    return res.json({ catalog: await sbFetch(`catalog_products?${query}`) });
  }
  if (!ids.length) return res.json({ payments: [] });
  const sales = await sbFetch(`sales?branch_code=eq.${parsed.data.branchId}&mp_order_id=in.(${ids.join(',')})&select=mp_order_id`);
  if (!sales.length) return res.json({ payments: [] });
  const allowedIds = [...new Set(sales.map((row) => orderId.parse(row.mp_order_id)))];
  const filters = new URLSearchParams({
    mp_order_id: `in.(${allowedIds.join(',')})`,
    status: 'in.(approved,processed,accredited)',
    select: 'mp_order_id,mp_payment_id,card_last4,card_brand,amount',
  });
  if (parsed.data.since) filters.set('updated_at', `gt.${parsed.data.since}`);
  res.json({ payments: await sbFetch(`order_payments?${filters}`) });
});

router.get('/status', requireAuth, async (req, res) => res.json(await worker.status()));
router.post('/trigger', requireAuth, async (req, res) => {
  void worker.trigger(true);
  res.status(202).json(await worker.status());
});

module.exports = router;
