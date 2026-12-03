const express = require('express');
const prisma = require('../lib/prisma');
const { requireAuth } = require('../middleware/auth');
const { buildReceiptHtml } = require('../lib/receipt');
const { buildReceiptPdf } = require('../lib/pdf');
const { buildInvoicePdf } = require('../lib/pdfInvoice');
const { buildReceiptEscPos, DRAWER_KICK } = require('../lib/escposReceipt');
const { buildZpl, buildEpl } = require('../lib/labels');
const { sendRaw, findPrinterInterface, probeCharDevices, PrinterNotFoundError } = require('../lib/escposUsb');

const verifactu = require('../lib/verifactu/service');

const { getSettings } = require('../lib/settings');
const { publicBaseUrl } = require('../lib/http');
const router = express.Router();
router.use(requireAuth);

// GET /api/print/diagnostics — read-only report of what the direct-USB path
// can actually see, so a shop can tell WHY printing does or doesn't work from
// a single button click instead of reading container logs. Does not print.
router.get('/diagnostics', async (req, res) => {
  const result = { lpDevices: [], libusbPrinter: null, canPrint: false, notes: [] };

  try {
    // Probe (open-test) rather than list, so a node we can create but that has
    // no printer bound to it isn't mistaken for a working printer.
    result.lpDevices = await probeCharDevices();
  } catch (err) {
    result.notes.push(`No se pudieron revisar los nodos /dev/usb/lp*: ${err.message}`);
  }

  try {
    const found = findPrinterInterface();
    if (found) {
      const d = found.device.deviceDescriptor;
      result.libusbPrinter = {
        vendorId: d.idVendor,
        productId: d.idProduct,
        id: `${d.idVendor.toString(16).padStart(4, '0')}:${d.idProduct.toString(16).padStart(4, '0')}`,
      };
      // findPrinterInterface leaves the device open on a match — release it.
      try {
        found.device.close();
      } catch {
        // already gone
      }
    }
  } catch (err) {
    result.notes.push(`Falló el escaneo USB: ${err.message}`);
  }

  result.canPrint = result.lpDevices.length > 0 || result.libusbPrinter !== null;
  if (!result.canPrint) {
    result.notes.push(
      'No se detectó impresora. En la caja verifica que `lsusb` la liste y que exista `/dev/usb/lp0`; el contenedor backend necesita el passthrough USB de docker-compose.yml (solo en Linux).'
    );
  }
  res.json(result);
});

// POST /api/print/test — sends a short test slip to the USB printer so the
// operator can confirm the hardware works end to end without ringing up a sale.
router.post('/test', async (req, res) => {
  const ESC = 0x1b;
  const GS = 0x1d;
  const buffer = Buffer.concat([
    Buffer.from([ESC, 0x40]), // initialize
    Buffer.from([ESC, 0x61, 0x01]), // center
    Buffer.from([ESC, 0x45, 0x01]), // bold on
    Buffer.from('Palomera POS\n'),
    Buffer.from([ESC, 0x45, 0x00]), // bold off
    Buffer.from('Prueba de impresora OK\n'),
    Buffer.from([ESC, 0x61, 0x00]), // left
    Buffer.from(`${new Date().toLocaleString('es-MX')}\n`),
    Buffer.from('\n\n\n\n'),
    Buffer.from([GS, 0x56, 0x00]), // full cut
  ]);

  try {
    await sendRaw(buffer);
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof PrinterNotFoundError) {
      return res.status(503).json({ error: err.message });
    }
    console.error('USB test print failed:', err);
    res.status(500).json({ error: 'No se pudo imprimir el ticket de prueba en la impresora USB' });
  }
});

// POST /api/print/drawer — open the cash drawer (manual "no sale" button, or
// after a cash sale when receipts print through the browser dialog instead of
// raw USB — which would otherwise never fire the drawer kick).
router.post('/drawer', async (req, res) => {
  try {
    await sendRaw(DRAWER_KICK);
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof PrinterNotFoundError) return res.status(503).json({ error: err.message });
    console.error('drawer kick failed:', err);
    res.status(500).json({ error: 'Could not open the cash drawer' });
  }
});

// GET /api/print/label/:productId?language=zpl|epl&copies=&size=50x30 — the
// raw label program, to download or send to a label printer yourself.
router.get('/label/:productId', async (req, res) => {
  const id = Number(req.params.productId);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });
  const [product, shop] = await Promise.all([prisma.product.findUnique({ where: { id } }), getSettings()]);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const epl = req.query.language === 'epl';
  const opts = { product, symbol: shop?.currencySymbol || '', copies: Number(req.query.copies) || 1, size: String(req.query.size || '') };
  res.type('text/plain; charset=utf-8').set('Content-Disposition', `attachment; filename="label-${product.barcode}.${epl ? 'epl' : 'zpl'}"`).send(epl ? buildEpl(opts) : buildZpl(opts));
});

// POST /api/print/label — send the label straight to a USB label printer.
router.post('/label', async (req, res) => {
  const id = Number(req.body?.productId);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid product id' });
  const [product, shop] = await Promise.all([prisma.product.findUnique({ where: { id } }), getSettings()]);
  if (!product) return res.status(404).json({ error: 'Product not found' });
  const opts = { product, symbol: shop?.currencySymbol || '', copies: Number(req.body?.copies) || 1, size: String(req.body?.size || '') };
  try {
    await sendRaw(Buffer.from(req.body?.language === 'epl' ? buildEpl(opts) : buildZpl(opts), 'utf8'));
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof PrinterNotFoundError) return res.status(503).json({ error: err.message });
    console.error('label print failed:', err);
    res.status(500).json({ error: 'Could not print the label' });
  }
});

async function loadInvoiceAndShop(id) {
  const [invoice, shop] = await Promise.all([
    prisma.invoice.findUnique({
      where: { id },
      include: { items: { include: { serials: { select: { serial: true, warrantyEndsAt: true } }, product: { select: { hsn: true } } } } },
    }),
    getSettings(),
  ]);
  return { invoice: await verifactu.withQr(invoice), shop };
}

function resolvePortalUrl(shop, req) {
  const configured = (shop.cfdiPortalUrl || process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
  if (!configured) return `${publicBaseUrl(req)}/facturar`;
  return /\/facturar$/i.test(configured) ? configured : `${configured}/facturar`;
}

// GET /api/print/:invoiceId/receipt — a standalone, self-printing HTML page.
// Loaded into a hidden iframe on the same page (see frontend/lib/print.ts),
// it triggers window.print() so the browser's own print dialog handles
// printer selection (thermal, laser, "Save as PDF", whatever the OS/CUPS
// has configured) — we never talk to a USB device directly, and the
// cashier's screen never navigates away.
router.get('/:invoiceId/receipt', async (req, res) => {
  const id = Number(req.params.invoiceId);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid invoice id' });

  const { invoice, shop } = await loadInvoiceAndShop(id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (!shop) return res.status(400).json({ error: 'Shop settings not configured' });

  const portalUrl = resolvePortalUrl(shop, req);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.send(buildReceiptHtml({ shop, invoice, portalUrl }));
});

// GET /api/print/:invoiceId/pdf — downloads the receipt as a PDF file.
router.get('/:invoiceId/pdf', async (req, res) => {
  const id = Number(req.params.invoiceId);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid invoice id' });

  const { invoice, shop } = await loadInvoiceAndShop(id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (!shop) return res.status(400).json({ error: 'Shop settings not configured' });

  try {
    // ?layout=a4 | receipt — defaults to the shop's chosen invoice layout.
    const portalUrl = resolvePortalUrl(shop, req);
    const layout = req.query.layout === 'a4' || req.query.layout === 'receipt' ? req.query.layout : shop.invoiceLayout;
    const pdf = layout === 'a4' ? await buildInvoicePdf({ shop, invoice }) : await buildReceiptPdf({ shop, invoice, portalUrl });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.invoiceNumber}.pdf"`);
    res.send(pdf);
  } catch (err) {
    console.error('PDF generation failed:', err);
    res.status(500).json({ error: 'Could not generate PDF' });
  }
});

// POST /api/print/:invoiceId/usb — sends the receipt directly to a USB
// thermal printer over raw ESC/POS (see escposUsb.js/escposReceipt.js). A
// POST, unlike the two GET routes above, because unlike generating HTML or
// a PDF this has a real side effect on physical hardware.
router.post('/:invoiceId/usb', async (req, res) => {
  const id = Number(req.params.invoiceId);
  if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid invoice id' });

  const { invoice, shop } = await loadInvoiceAndShop(id);
  if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
  if (!shop) return res.status(400).json({ error: 'Shop settings not configured' });

  try {
    const width = shop.usbPrinterWidth === 58 ? 32 : 42;
    const portalUrl = resolvePortalUrl(shop, req);
    const buffer = buildReceiptEscPos({ shop, invoice, width, portalUrl });
    await sendRaw(buffer);
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof PrinterNotFoundError) {
      return res.status(503).json({ error: err.message });
    }
    console.error('USB print failed:', err);
    res.status(500).json({ error: 'No se pudo imprimir en la impresora USB' });
  }
});

module.exports = router;
