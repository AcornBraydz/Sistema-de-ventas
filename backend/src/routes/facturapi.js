const express = require('express');
const { requireAuth, requireAdmin, requirePasswordConfirm } = require('../middleware/auth');
const facturapi = require('../lib/facturapi');

const router = express.Router();
router.use(requireAuth, requireAdmin);

const handle = (fn) => async (req, res) => {
  try {
    res.json(await fn(req));
  } catch (err) {
    const status = err.status || 500;
    if (status === 500) console.error('facturapi route error:', err);
    res.status(status).json({ error: status === 500 ? 'Error interno de Facturapi' : err.message });
  }
};

router.get('/settings', handle(() => facturapi.getFacturapiSettings()));
router.put('/settings', requirePasswordConfirm, handle((req) => facturapi.saveFacturapiSettings(req.body || {})));
router.post('/test', handle((req) => facturapi.testConnection(req.body?.apiKey)));
router.get('/invoices', handle((req) => facturapi.listStampedInvoices(req.query.take)));

module.exports = router;
