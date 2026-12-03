const express = require('express');
const rateLimit = require('express-rate-limit');
const prisma = require('../lib/prisma');
const { requireAuth, verifyPassword, hasPerm } = require('../middleware/auth');
const { round2 } = require('../lib/pricing');
const { checkoutSchema, performCheckout } = require('../lib/checkout');
const facturapi = require('../lib/facturapi');

const { invoiceFor } = require('../lib/serialize');
const { csvCell, paymentMethodEs, customerNameEs } = require('../lib/format');
const router = express.Router();

// Public self-service CFDI endpoint requested by QR flow (/facturar/[code])
router.post(
  '/self-service',
  rateLimit({ windowMs: 60 * 1000, limit: 30, standardHeaders: true, legacyHeaders: false }),
  async (req, res) => {
    try {
      res.json(await facturapi.issueCfdiForTicket(req.body || {}));
    } catch (err) {
      res.status(err.status || 500).json({ error: err.status ? err.message : 'No se pudo emitir la factura' });
    }
  }
);

router.use(requireAuth);

// POST /api/invoices — finalize a sale (see lib/checkout.js: everything
// money-related is computed server-side; fully transactional).
router.post('/', async (req, res) => {
  const parsed = checkoutSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Datos inválidos', details: parsed.error.flatten() });
  }
  const body = parsed.data;

  // Step-up re-auth: only a bill that actually returns/refunds something
  // needs the password re-confirmed — the overwhelming majority of
  // checkouts are plain sales and must not be interrupted by this.
  if (body.returns.length > 0) {
    if (!hasPerm(req.user, 'returns')) return res.status(403).json({ error: 'No tienes permiso para procesar devoluciones', code: 'PERMISSION_DENIED' });
    const ok = await verifyPassword(req.user.id, req.body?.confirmPassword);
    if (!ok) {
      return res.status(401).json({ error: 'Confirma tu contraseña para procesar este reembolso', code: 'PASSWORD_CONFIRM_REQUIRED' });
    }
  }

  try {
    const { invoice } = await performCheckout(body, { source: 'POS', cashierName: req.user.name, user: req.user });
    res.status(201).json(invoiceFor(req.user, invoice));
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error(err);
    res.status(status).json({ error: err.message || 'Falló el cobro', ...(err.code && typeof err.code === 'string' && err.code.includes('_') ? { code: err.code } : {}) });
  }
});

// GET /api/invoices?q=&from=&to=
router.get('/', async (req, res) => {
  const q = (req.query.q || '').toString().trim();
  const normCode = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const where = {
    status: 'completed',
    ...(q
      ? {
          OR: [
            { invoiceNumber: { contains: q } },
            ...(normCode ? [{ billingCode: { contains: normCode } }] : []),
            { customerName: { contains: q } },
            { customerPhone: { contains: q } },
          ],
        }
      : {}),
  };
  const invoices = await prisma.invoice.findMany({ where, orderBy: { createdAt: 'desc' }, take: 300 });
  res.json(invoices);
});

// GET /api/invoices/summary — dashboard totals for today
router.get('/summary', async (req, res) => {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const [todays, all] = await Promise.all([
    prisma.invoice.findMany({ where: { status: 'completed', createdAt: { gte: start } } }),
    prisma.invoice.aggregate({ where: { status: 'completed' }, _sum: { totalAmount: true }, _count: true }),
  ]);
  const todaysRevenue = round2(todays.reduce((s, i) => s + i.totalAmount, 0));
  res.json({
    todaysCount: todays.length,
    todaysRevenue,
    totalSales: all._count,
    totalRevenue: round2(all._sum.totalAmount || 0),
  });
});

// Calendar-day key in the server's local timezone. Using toISOString().slice(0, 10)
// here would convert to UTC first — in any timezone ahead of UTC (e.g. IST,
// UTC+5:30) that silently shifts "today" back a day, so a bucket built from
// local midnight and a bucket looked up from an invoice's own timestamp would
// key to DIFFERENT dates and every invoice would land outside the whole
// window (see git history for the bug this replaced: every invoice missed
// every bucket, so the trend chart always showed "not enough sales").
function localDateKey(d) {
  const dt = new Date(d);
  return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
}

// GET /api/invoices/analytics — feeds the dashboard charts: revenue trend
// over the last 14 days, top-selling products, and payment method mix.
router.get('/analytics', async (req, res) => {
  const since = new Date();
  since.setDate(since.getDate() - 13);
  since.setHours(0, 0, 0, 0);

  const [recent, topItems, byMethod] = await Promise.all([
    prisma.invoice.findMany({
      where: { status: 'completed', createdAt: { gte: since } },
      select: { createdAt: true, totalAmount: true, paymentMethod: true },
    }),
    prisma.invoiceItem.groupBy({
      by: ['productId', 'name'],
      where: { invoice: { status: 'completed' } },
      _sum: { quantity: true, total: true },
      orderBy: { _sum: { quantity: 'desc' } },
      take: 10,
    }),
    prisma.invoice.groupBy({
      by: ['paymentMethod'],
      where: { status: 'completed' },
      _sum: { totalAmount: true },
      _count: true,
    }),
  ]);

  const trendMap = new Map();
  for (let i = 0; i < 14; i++) {
    const d = new Date(since);
    d.setDate(d.getDate() + i);
    const key = localDateKey(d);
    trendMap.set(key, { date: key, revenue: 0, count: 0 });
  }
  for (const inv of recent) {
    const key = localDateKey(inv.createdAt);
    const bucket = trendMap.get(key);
    if (bucket) {
      bucket.revenue = round2(bucket.revenue + inv.totalAmount);
      bucket.count += 1;
    }
  }

  res.json({
    trend: Array.from(trendMap.values()),
    topProducts: topItems.map((t) => ({
      name: t.name,
      quantity: t._sum.quantity || 0,
      revenue: round2(t._sum.total || 0),
    })),
    paymentMethods: byMethod.map((m) => ({
      method: m.paymentMethod,
      count: m._count,
      revenue: round2(m._sum.totalAmount || 0),
    })),
  });
});

// GET /api/invoices/export.csv?from=&to= — one row per invoice. Defaults to
// all invoices; from/to (ISO dates) narrow the range for a period report.
router.get('/export.csv', async (req, res) => {
  const where = { status: 'completed' };
  if (req.query.from || req.query.to) {
    where.createdAt = {};
    if (req.query.from) where.createdAt.gte = new Date(req.query.from);
    if (req.query.to) where.createdAt.lte = new Date(req.query.to);
  }
  const invoices = await prisma.invoice.findMany({ where, orderBy: { createdAt: 'desc' } });

  const header = [
    'Número de ticket',
    'Fecha',
    'Cliente',
    'Teléfono',
    'Método de pago',
    'Subtotal',
    'Descuento',
    'Impuesto',
    'Descuento lealtad',
    'Total',
    'Monto pagado',
    'Cambio',
  ];
  const rows = invoices.map((inv) => [
    inv.invoiceNumber,
    new Date(inv.createdAt).toLocaleString('es-MX'),
    customerNameEs(inv.customerName),
    inv.customerPhone || '',
    paymentMethodEs(inv.paymentMethod),
    inv.subtotal,
    inv.discountAmount,
    inv.taxAmount,
    inv.loyaltyDiscount,
    inv.totalAmount,
    inv.amountPaid,
    inv.changeDue,
  ]);
  const csv = '\uFEFF' + [header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n');

  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="ventas-${new Date().toISOString().slice(0, 10)}.csv"`);
  res.send(csv);
});

router.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'ID de ticket inválido' });
  const invoice = await prisma.invoice.findUnique({ where: { id }, include: { items: true } });
  if (!invoice) return res.status(404).json({ error: 'Ticket no encontrado' });
  res.json(invoiceFor(req.user, invoice));
});

module.exports = router;
