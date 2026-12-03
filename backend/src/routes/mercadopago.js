const express = require('express');
const { z } = require('zod');
const { requireAuth, requireAdmin } = require('../middleware/auth');
const mp = require('../lib/mercadopago');

const router = express.Router();

// Public webhook endpoint (verified strictly via Mercado Pago HMAC `x-signature`)
router.post('/webhook', async (req, res, next) => {
  try {
    const result = await mp.processWebhook({
      headers: req.headers,
      query: req.query,
      body: req.body,
    });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// All terminal / settings routes require authenticated POS session
router.use(requireAuth);

router.get('/settings', requireAdmin, async (req, res, next) => {
  try {
    res.json(await mp.getMpSettingsSummary());
  } catch (err) {
    next(err);
  }
});

router.put('/settings', requireAdmin, async (req, res, next) => {
  try {
    const schema = z.object({
      mpAccessToken: z.string().trim().max(400).nullable().optional(),
      mpWebhookSecret: z.string().trim().max(400).nullable().optional(),
      mpDeviceId: z.string().trim().max(120).nullable().optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Datos inválidos para Mercado Pago.' });
    res.json(await mp.saveMpSettings(parsed.data));
  } catch (err) {
    next(err);
  }
});

router.get('/devices', requireAdmin, async (req, res, next) => {
  try {
    const devices = await mp.listPointDevices();
    res.json({ devices });
  } catch (err) {
    next(err);
  }
});

router.post('/point-order', async (req, res, next) => {
  try {
    const schema = z.object({
      saleId: z.coerce.number().int().positive(),
      branchId: z.coerce.number().int().positive().nullable().optional(),
      deviceId: z.string().trim().max(120).nullable().optional(),
      amount: z.coerce.number().positive().optional(),
      description: z.string().trim().max(150).optional(),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Parámetros inválidos para orden en terminal.' });
    const { branchId, deviceId, ...orderInput } = parsed.data;
    const order = await mp.createPointOrder(req.user.role === 'admin' ? parsed.data : orderInput);
    res.json(order);
  } catch (err) {
    next(err);
  }
});

router.get('/point-order/:orderId/status', async (req, res, next) => {
  try {
    const saleId = req.query.saleId ? Number(req.query.saleId) : null;
    const result = await mp.getPointOrderStatus(req.params.orderId, { saleId });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

router.delete('/point-order/:orderId', async (req, res, next) => {
  try {
    const saleId = req.query.saleId ? Number(req.query.saleId) : null;
    const result = await mp.cancelPointOrder(req.params.orderId, { saleId });
    res.json(result);
  } catch (err) {
    next(err);
  }
});

// Custom thermal print on Point Smart 2 — non-fatal by design so a print error never fails a sale.
router.post('/point-print', async (req, res) => {
  const schema = z.object({
    saleId: z.coerce.number().int().positive(),
    automatic: z.boolean().optional(),
    branchId: z.coerce.number().int().positive().nullable().optional(),
    deviceId: z.string().trim().max(120).nullable().optional(),
    appUrl: z.string().trim().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ printed: false, reason: 'saleId inválido para impresión' });
  }
  const result = await mp.printPointTicket(req.user.role === 'admin' ? parsed.data : { saleId: parsed.data.saleId, automatic: parsed.data.automatic });
  res.json(result);
});

router.post('/test-print', requireAdmin, async (req, res) => {
  const schema = z.object({
    branchId: z.coerce.number().int().positive().nullable().optional(),
    deviceId: z.string().trim().max(120).nullable().optional(),
    appUrl: z.string().trim().max(300).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ printed: false, reason: 'Parámetros inválidos' });
  }
  const result = await mp.printPointTicket({ ...parsed.data, isTest: true });
  res.json(result);
});

router.use((err, req, res, next) => {
  if (!Number.isInteger(err.status) || err.status < 400 || err.status >= 600) return next(err);
  res.status(err.status).json({ error: err.message });
});

module.exports = router;
