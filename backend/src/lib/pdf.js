// Renders a receipt as a PDF buffer with pdfkit — a pure-JS PDF generator
// (no native bindings, no shell-out), so this ships with zero extra CVEs.
// Used for the "Download PDF" button; the same data also feeds the printable
// HTML view (see receipt.js) that drives the browser print dialog.
const PDFDocument = require('pdfkit');
const { readSignature } = require('./signatures');
const { drawQrPdf } = require('./verifactu/qr');

const { formatMoney, paymentMethodEs, customerNameEs } = require('./format');
const { usesSpanishInvoices } = require('./region');
const { formatBillingCode } = require('./facturapi');
// A drawn horizontal rule spanning the content width. Earlier this used
// repeated '-'/'=' characters via doc.text(), but at this page width that
// wraps onto multiple lines instead of drawing a single separator.
function rule(doc, { dashed = false } = {}) {
  const left = doc.page.margins.left;
  const right = doc.page.width - doc.page.margins.right;
  const y = doc.y + 2;
  doc.save();
  if (dashed) doc.dash(2, { space: 2 });
  doc.lineWidth(dashed ? 0.75 : 1.25).moveTo(left, y).lineTo(right, y).stroke('#000');
  doc.restore();
  doc.y = y + 6;
}

// A fixed page height wastes real thermal paper: pdfkit still emits the
// full page regardless of how little content is on it, and continuous-roll
// printers cut at the page boundary. Estimate a page height tight to this
// specific invoice's content instead of using one flat size for every
// receipt. Deliberately generous — if it still undershoots, pdfkit starts a
// second page rather than clipping anything, but a bare-minimum single
// wrapped line spilling onto an otherwise-blank second page is exactly the
// waste this is meant to prevent, so wrapping text (long item names, a
// multi-line custom footer) is measured properly rather than flat-rated.
const CHARS_PER_LINE_NAME = 12; // ~colName width (0.28 * ~195pt) at 8pt Helvetica
const CHARS_PER_LINE_FULL = 30; // full receipt width at 8pt Helvetica, centered text

function wrappedLines(text, charsPerLine) {
  return String(text)
    .split('\n')
    .reduce((total, line) => total + Math.max(1, Math.ceil(line.length / charsPerLine)), 0);
}

function estimateHeight({ shop, invoice }) {
  const es = usesSpanishInvoices(shop);
  let h = 40; // top/bottom margins + rounding buffer
  h += 16; // shop name
  if (shop.legalName) h += 10;
  if ([shop.address1, shop.address2].filter(Boolean).join(', ')) h += 10;
  if ([shop.city, shop.state].filter(Boolean).join(', ')) h += 10;
  if (shop.phone) h += 10;
  if ((es && shop.vfNif) || (shop.gstEnabled && shop.gstNumber)) h += 10;
  h += 12; // spacer + rule
  h += 32; // date/bill/customer, 3 lines
  h += 8; // rule
  h += 20; // table header row
  for (const it of invoice.items) {
    h += wrappedLines(it.name, CHARS_PER_LINE_NAME) * 10 + 4;
    if (shop.gstEnabled && shop.showGst && it.taxRate > 0) h += 9;
    if (it.serials?.length) h += it.serials.length * 9 + 2;
  }
  if (shop.signatureFile) h += 44;
  h += 8; // rule
  h += 13; // subtotal
  if (invoice.discountAmount > 0) h += 13;
  if (shop.gstEnabled && invoice.taxAmount > 0) h += 13; // IVA (incl.)
  if (invoice.verifactu) h += 150; // Spain VERI*FACTU: invoice number, heading, 35 mm QR, legends
  if (invoice.loyaltyDiscount > 0) h += 13;
  if (invoice.returnValue > 0) h += 13;
  if (invoice.creditApplied > 0) h += 13;
  // Refund-outcome bill: "Old Due Cleared" (if any) sits above the closing
  // rule, no separate "Paid" section below it.
  if (invoice.refundValue > 0 && invoice.previousDuePaid > 0) h += 13;
  h += 8 + 16; // rule + grand/net-payable/refund line
  if (invoice.refundValue === 0) {
    h += 8 + 13; // rule + paid
    if (invoice.previousDuePaid > 0) h += 26; // old due cleared + total collected
    if (invoice.changeDue > 0) h += 13;
    if (invoice.dueAmount > 0) h += 13;
  }
  if (shop.loyaltyEnabled && invoice.pointsEarned > 0) h += 14;
  if (invoice.billingCode && invoice.totalAmount > 0 && !(invoice.refundValue > 0)) h += 118;
  h += 12 + 8; // spacer + rule
  h += wrappedLines(shop.receiptFooter || '¡Gracias por su compra! Vuelva pronto.', CHARS_PER_LINE_FULL) * 10;
  return Math.max(300, Math.ceil(h) + 40);
}

function buildReceiptPdf({ shop, invoice, portalUrl = '' }) {
  const es = usesSpanishInvoices(shop); // España VERI*FACTU: NIF y leyenda de factura simplificada
  return new Promise((resolve, reject) => {
    const height = estimateHeight({ shop, invoice });
    const doc = new PDFDocument({ size: [227, height], margin: 16 }); // ~80mm wide, height fit to this receipt
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const sym = shop.currencySymbol || 'Mex$';
    const width = doc.page.width - doc.page.margins.left - doc.page.margins.right;

    doc.font('Helvetica-Bold').fontSize(13).text(shop.shopName, { align: 'center' });
    doc.font('Helvetica').fontSize(8);
    if (shop.legalName) doc.text(shop.legalName, { align: 'center' });
    const addr = [shop.address1, shop.address2].filter(Boolean).join(', ');
    if (addr) doc.text(addr, { align: 'center' });
    const cityState = [shop.city, shop.state].filter(Boolean).join(', ');
    if (cityState) doc.text(cityState, { align: 'center' });
    if (shop.phone) doc.text(`Tel: ${shop.phone}`, { align: 'center' });
    if (es && shop.vfNif) doc.text(`NIF: ${shop.vfNif}`, { align: 'center' });
    else if (shop.gstEnabled && shop.gstNumber) doc.text(`RFC: ${shop.gstNumber}`, { align: 'center' });

    doc.moveDown(0.5);
    rule(doc, { dashed: true });
    const date = new Date(invoice.createdAt || Date.now());
    doc.text(`${date.toLocaleString('es-MX')}`);
    doc.text(`Ticket: #${invoice.invoiceNumber}`);
    doc.text(`Cliente: ${customerNameEs(invoice.customerName)}${invoice.customerPhone ? ` · ${invoice.customerPhone}` : ''}`);
    rule(doc, { dashed: true });

    const colName = width * 0.28;
    const colQty = width * 0.22; // wide enough for "<qty> <unit>", e.g. "3 KGS"
    const colRate = width * 0.25;
    const colAmt = width * 0.25;
    // Right-aligned columns sit flush against each other's shared boundary,
    // so a value that nearly fills its column touches the next one with no
    // gap — shave a few points off each non-final right-aligned column's
    // text-box width (not its position) to leave visible breathing room.
    const GAP = 4;
    let y = doc.y;
    doc.font('Helvetica-Bold').fontSize(7.5);
    doc.text('Artículo', doc.page.margins.left, y, { width: colName });
    doc.text('Cant.', doc.page.margins.left + colName, y, { width: colQty - GAP, align: 'right' });
    doc.text('Precio', doc.page.margins.left + colName + colQty, y, { width: colRate - GAP, align: 'right' });
    doc.text('Importe', doc.page.margins.left + colName + colQty + colRate, y, { width: colAmt, align: 'right' });
    doc.moveDown(0.3);
    doc.font('Helvetica').fontSize(8);
    rule(doc, { dashed: true });

    for (const it of invoice.items) {
      y = doc.y;
      const base = it.price * it.quantity;
      doc.text(it.name, doc.page.margins.left, y, { width: colName });
      const rowHeight = doc.heightOfString(it.name, { width: colName });
      doc.text(it.unit ? `${it.quantity} ${it.unit}` : String(it.quantity), doc.page.margins.left + colName, y, {
        width: colQty - GAP,
        align: 'right',
      });
      doc.text(formatMoney(sym, it.price), doc.page.margins.left + colName + colQty, y, { width: colRate - GAP, align: 'right' });
      doc.text(formatMoney(sym, base), doc.page.margins.left + colName + colQty + colRate, y, { width: colAmt, align: 'right' });
      doc.y = y + Math.max(rowHeight, 11);
      if (shop.gstEnabled && shop.showGst && it.taxRate > 0) {
        doc.fontSize(6.5).fillColor('#666').text(`  IVA @ ${it.taxRate}%`);
        doc.fontSize(8).fillColor('#000');
      }
      for (const s of it.serials || []) {
        doc.fontSize(6.5).fillColor('#444').text(`  N/S ${s.serial}`);
      }
      doc.fontSize(8).fillColor('#000');
    }

    rule(doc, { dashed: true });

    const totalLine = (label, value, bold = false) => {
      const yy = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10 : 8.5);
      doc.text(label, doc.page.margins.left, yy, { width: width * 0.6 });
      doc.text(value, doc.page.margins.left + width * 0.6, yy, { width: width * 0.4, align: 'right' });
      doc.font('Helvetica').fontSize(8);
    };

    totalLine('Subtotal', formatMoney(sym, invoice.subtotal));
    if (invoice.discountAmount > 0) {
      const label = invoice.discountType === 'percent' ? `Descuento (${invoice.discountValue}%)` : 'Descuento';
      totalLine(label, `- ${formatMoney(sym, invoice.discountAmount)}`);
    }
    if (shop.gstEnabled && invoice.taxAmount > 0) {
      // Precios al público con IVA incluido: el desglose muestra el IVA contenido en el total.
      totalLine('IVA (incl.)', formatMoney(sym, invoice.taxAmount));
    }
    if (invoice.loyaltyDiscount > 0) {
      totalLine(`Lealtad (${invoice.pointsRedeemed} pts)`, `- ${formatMoney(sym, invoice.loyaltyDiscount)}`);
    }
    if (invoice.returnValue > 0) totalLine('Devoluciones', `- ${formatMoney(sym, invoice.returnValue)}`);
    if (invoice.creditApplied > 0) totalLine('Saldo a favor usado', `- ${formatMoney(sym, invoice.creditApplied)}`);

    const payable = Math.max(0, Math.round((invoice.totalAmount - invoice.returnValue - invoice.creditApplied) * 100) / 100);
    const hasRefund = invoice.refundValue > 0;
    // Same netting story as receipt.js: on a refund-outcome bill, show where
    // an old due went before the final refund line, or the receipt reads as
    // "Returns -500 / REFUND 200" with 300 unaccounted for.
    if (hasRefund && invoice.previousDuePaid > 0) {
      totalLine('Adeudo anterior liquidado', `- ${formatMoney(sym, invoice.previousDuePaid)}`);
    }
    rule(doc);
    if (hasRefund) {
      totalLine(`REEMBOLSO (${invoice.refundMode === 'CREDIT' ? 'saldo a favor' : 'efectivo'})`, formatMoney(sym, invoice.refundValue), true);
    } else {
      const grandLabel = invoice.returnValue > 0 || invoice.creditApplied > 0 ? 'NETO A PAGAR' : 'TOTAL';
      totalLine(grandLabel, formatMoney(sym, payable), true);
      rule(doc);
      totalLine(`Pagado (${paymentMethodEs(invoice.paymentMethod)})`, formatMoney(sym, invoice.amountPaid));
      if (invoice.previousDuePaid > 0) {
        totalLine('Adeudo anterior liquidado', formatMoney(sym, invoice.previousDuePaid));
        totalLine('Total cobrado', formatMoney(sym, invoice.amountPaid + invoice.previousDuePaid), true);
      }
      if (invoice.changeDue > 0) totalLine('Cambio', formatMoney(sym, invoice.changeDue));
      if (invoice.dueAmount > 0) totalLine('Saldo pendiente', formatMoney(sym, invoice.dueAmount));
    }

    if (shop.loyaltyEnabled && invoice.pointsEarned > 0) {
      doc.moveDown(0.3);
      doc.fontSize(8).text(`¡Ganaste ${invoice.pointsEarned} puntos de lealtad!`, { align: 'center' });
    }

    if (invoice.verifactu) {
      const vf = invoice.verifactu;
      doc.moveDown(0.5);
      rule(doc, { dashed: true });
      doc.font('Helvetica-Bold').fontSize(8).text(`Factura simplificada ${vf.invoiceNumber}`, { align: 'center' });
      doc.font('Helvetica').text(vf.heading, { align: 'center' });
      const size = 99; // 35 mm, inside AEAT's 30-40 mm
      drawQrPdf(doc, vf.url, doc.page.margins.left + (width - size) / 2, doc.y + 2, size);
      doc.y += size + 6;
      doc.text(vf.legend, { align: 'center' });
      doc.font('Helvetica-Bold').text(vf.short, { align: 'center' });
      doc.font('Helvetica');
    }

    if (invoice.billingCode && invoice.totalAmount > 0 && !(invoice.refundValue > 0)) {
      const code = formatBillingCode(invoice.billingCode);
      const cleanPortal = (portalUrl || shop.cfdiPortalUrl || process.env.NEXT_PUBLIC_APP_URL || '').trim().replace(/\/+$/, '');
      const basePortal = cleanPortal ? (/\/facturar$/i.test(cleanPortal) ? cleanPortal : `${cleanPortal}/facturar`) : '';
      const qrTarget = basePortal ? `${basePortal}/${encodeURIComponent(code)}` : '';
      doc.moveDown(0.45);
      rule(doc, { dashed: true });
      doc.font('Helvetica-Bold').fontSize(8).text('AUTOFACTURACION EN LINEA', { align: 'center' });
      doc.font('Helvetica').fontSize(7.5);
      if (cleanPortal) doc.text(cleanPortal, { align: 'center' });
      doc.font('Helvetica-Bold').fontSize(8.5).text(`Codigo: ${code}`, { align: 'center' });
      doc.font('Helvetica').fontSize(7.5).text(`Total del ticket: ${formatMoney(sym, invoice.totalAmount)}`, { align: 'center' });
      if (qrTarget) {
        const qrSize = 64;
        drawQrPdf(doc, qrTarget, doc.page.margins.left + (width - qrSize) / 2, doc.y + 3, qrSize);
        doc.y += qrSize + 5;
      }
      doc.fontSize(8);
    }

    doc.moveDown(0.5);
    rule(doc, { dashed: true });
    doc.fontSize(8).text(shop.receiptFooter || '¡Gracias por su compra! Vuelva pronto.', { align: 'center' });

    const sig = readSignature(shop.signatureFile);
    if (sig) {
      doc.moveDown(0.4);
      try {
        doc.image(sig, doc.page.margins.left + width / 2 - 35, doc.y, { fit: [70, 30] });
        doc.y += 32;
        doc.fontSize(6.5).fillColor('#666').text('Firma autorizada', { align: 'center' });
      } catch {
        // unreadable image — skip rather than fail the whole receipt
      }
    }

    doc.end();
  });
}

module.exports = { buildReceiptPdf };
