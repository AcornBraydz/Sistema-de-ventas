// A4 tax invoice PDF (pdfkit). Layout follows nodedr-invoice's invoice
// document: business + bill-to header, itemised table, tax breakup, payment
// QR, serial/warranty table, terms and signature blocks.
const PDFDocument = require('pdfkit');
const QRCode = require('qrcode');
const { readSignature } = require('./signatures');
const { buildUpiUri } = require('./upi');
const { drawQrPdf } = require('./verifactu/qr');

const { formatMoney, paymentMethodEs, customerNameEs } = require('./format');
const { usesSpanishInvoices } = require('./region');
const { supportsUpi } = require('./region');
const { TAX_SYSTEMS } = require('./facturapi');
const GREEN = '#0d3b28';
const MUTED = '#66746b';
const LINE = '#dfe6df';

const taxSystemLabel = (code) => TAX_SYSTEMS.find((t) => t.code === code)?.label || code;

const UNIDADES = ['', 'un', 'dos', 'tres', 'cuatro', 'cinco', 'seis', 'siete', 'ocho', 'nueve', 'diez', 'once', 'doce', 'trece', 'catorce', 'quince', 'dieciséis', 'diecisiete', 'dieciocho', 'diecinueve', 'veinte', 'veintiún', 'veintidós', 'veintitrés', 'veinticuatro', 'veinticinco', 'veintiséis', 'veintisiete', 'veintiocho', 'veintinueve'];
const DECENAS = ['', '', '', 'treinta', 'cuarenta', 'cincuenta', 'sesenta', 'setenta', 'ochenta', 'noventa'];
const CENTENAS = ['', 'ciento', 'doscientos', 'trescientos', 'cuatrocientos', 'quinientos', 'seiscientos', 'setecientos', 'ochocientos', 'novecientos'];

function below1000Es(n) {
  if (n === 0) return '';
  if (n === 100) return 'cien';
  const c = Math.floor(n / 100);
  const r = n % 100;
  let dec = '';
  if (r < 30) dec = UNIDADES[r];
  else {
    const d = Math.floor(r / 10);
    const u = r % 10;
    dec = u ? `${DECENAS[d]} y ${UNIDADES[u]}` : DECENAS[d];
  }
  return [CENTENAS[c], dec].filter(Boolean).join(' ');
}

function intToWordsEs(n) {
  if (n === 0) return 'cero';
  const parts = [];
  const millones = Math.floor(n / 1_000_000);
  const miles = Math.floor((n % 1_000_000) / 1000);
  const resto = n % 1000;
  if (millones) parts.push(millones === 1 ? 'un millón' : `${below1000Es(millones)} millones`);
  if (miles) parts.push(miles === 1 ? 'mil' : `${below1000Es(miles)} mil`);
  if (resto) parts.push(below1000Es(resto));
  const text = parts.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function amountInWordsEs(amount, currencyCode) {
  const totalCents = Math.max(0, Math.round((Number(amount) || 0) * 100));
  const enteros = Math.floor(totalCents / 100);
  const centavos = String(totalCents % 100).padStart(2, '0');
  const words = intToWordsEs(enteros);
  if (currencyCode === 'MXN') return `${words} ${enteros === 1 ? 'peso' : 'pesos'} ${centavos}/100 M.N.`;
  if (currencyCode === 'USD') return `${words} ${enteros === 1 ? 'dólar' : 'dólares'} ${centavos}/100`;
  if (currencyCode === 'EUR') return `${words} ${enteros === 1 ? 'euro' : 'euros'} con ${centavos}/100`;
  return `${words} ${currencyCode || ''} ${centavos}/100`.trim();
}

const fmtDate = (d) => new Date(d).toLocaleDateString('es-MX', { day: '2-digit', month: 'short', year: 'numeric' });

async function buildInvoicePdf({ shop, invoice }) {
  const es = usesSpanishInvoices(shop); // España VERI*FACTU: NIF y leyenda de factura simplificada
  const sym = shop.currencySymbol || 'Mex$';
  const money = (n) => formatMoney(sym, n);

  let qrPng = null;
  const balance = Math.max(0, invoice.dueAmount || 0);
  if (shop.upiId && supportsUpi(shop) && balance > 0) {
    qrPng = await QRCode.toBuffer(
      buildUpiUri({ vpa: shop.upiId, name: shop.shopName, amount: balance, note: invoice.invoiceNumber, ref: invoice.invoiceNumber, currency: shop.currencyCode || 'MXN' }),
      { type: 'png', margin: 1, width: 220, errorCorrectionLevel: 'M' }
    );
  }
  const shopSig = readSignature(shop.signatureFile);

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 40, info: { Title: `Factura ${invoice.invoiceNumber}`, Author: shop.shopName } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const L = doc.page.margins.left;
    const R = doc.page.width - doc.page.margins.right;
    const W = R - L;
    const bottomLimit = () => doc.page.height - doc.page.margins.bottom - 20;

    // ---- header ----
    doc.font('Helvetica-Bold').fontSize(18).fillColor(GREEN).text(shop.shopName, L, 40, { width: W * 0.6 });
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    if (shop.legalName) doc.text(shop.legalName, { width: W * 0.6 });
    const addr = [shop.address1, shop.address2, shop.city, shop.state, shop.pincode].filter(Boolean).join(', ');
    if (addr) doc.text(addr, { width: W * 0.6 });
    const contact = [shop.phone && `Tel: ${shop.phone}`, shop.email].filter(Boolean).join('  |  ');
    if (contact) doc.text(contact, { width: W * 0.6 });
    if (es && shop.vfNif) doc.text(`NIF: ${shop.vfNif}`, { width: W * 0.6 });
    else if (shop.gstEnabled && shop.gstNumber) doc.text(`RFC: ${shop.gstNumber}`, { width: W * 0.6 });
    if (shop.panNumber) doc.text(`Régimen fiscal: ${taxSystemLabel(shop.panNumber)}`, { width: W * 0.6 });
    const leftEnd = doc.y;

    doc.font('Helvetica-Bold').fontSize(20).fillColor('#17251d').text(es ? 'FACTURA SIMPLIFICADA' : shop.gstEnabled ? 'FACTURA FISCAL' : 'NOTA DE VENTA', L + W * 0.6, 40, { width: W * 0.4, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    doc.text(`Folio: ${invoice.invoiceNumber}`, L + W * 0.6, 66, { width: W * 0.4, align: 'right' });
    doc.text(`Fecha: ${fmtDate(invoice.createdAt || Date.now())}`, { width: W * 0.4, align: 'right', continued: false });
    doc.text(`Pago: ${paymentMethodEs(invoice.paymentMethod)}`, L + W * 0.6, doc.y, { width: W * 0.4, align: 'right' });

    let y = Math.max(leftEnd, doc.y) + 14;
    doc.moveTo(L, y).lineTo(R, y).lineWidth(1).strokeColor(LINE).stroke();
    y += 10;

    // ---- bill to ----
    doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED).text('FACTURAR A', L, y);
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#17251d').text(customerNameEs(invoice.customerName), L, y + 12);
    doc.font('Helvetica').fontSize(9).fillColor(MUTED);
    if (invoice.customerPhone) doc.text(`Tel: ${invoice.customerPhone}`, L);
    if (invoice.customerGstin) doc.text(`RFC: ${invoice.customerGstin}`, L);
    y = doc.y + 14;

    // ---- items table ----
    const cols = [
      { k: 'n', label: '#', w: 22, align: 'left' },
      { k: 'name', label: 'Artículo', w: W - 22 - 68 - 48 - 70 - 44 - 80, align: 'left' },
      { k: 'hsn', label: 'Cve. SAT', w: 68, align: 'left' },
      { k: 'qty', label: 'Cant.', w: 48, align: 'right' },
      { k: 'rate', label: 'Precio', w: 70, align: 'right' },
      { k: 'gst', label: 'IVA', w: 44, align: 'right' },
      { k: 'amt', label: 'Importe', w: 80, align: 'right' },
    ];
    const drawHeader = (yy) => {
      doc.rect(L, yy, W, 20).fill(GREEN);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#fff');
      let x = L;
      for (const c of cols) {
        doc.text(c.label, x + 4, yy + 6, { width: c.w - 8, align: c.align });
        x += c.w;
      }
      return yy + 20;
    };
    y = drawHeader(y);

    invoice.items.forEach((it, i) => {
      const serialText = it.serials?.length ? `N/S: ${it.serials.map((s) => s.serial).join(', ')}` : '';
      doc.font('Helvetica-Bold').fontSize(9);
      const nameH = doc.heightOfString(it.name, { width: cols[1].w - 8 });
      doc.font('Helvetica').fontSize(7.5);
      const serH = serialText ? doc.heightOfString(serialText, { width: cols[1].w - 8 }) : 0;
      const rowH = Math.max(nameH + serH + 10, 22);
      if (y + rowH > bottomLimit() - 160) {
        doc.addPage();
        y = drawHeader(doc.page.margins.top);
      }
      const cells = {
        n: String(i + 1),
        hsn: it.product?.hsn || '',
        qty: `${it.quantity}${it.unit ? ' ' + it.unit : ''}`,
        rate: money(it.price),
        gst: it.taxRate > 0 ? `${it.taxRate}%` : '-',
        amt: money(it.total),
      };
      let x = L;
      for (const c of cols) {
        if (c.k === 'name') {
          doc.font('Helvetica-Bold').fontSize(9).fillColor('#17251d').text(it.name, x + 4, y + 5, { width: c.w - 8 });
          if (serialText) doc.font('Helvetica').fontSize(7.5).fillColor(MUTED).text(serialText, x + 4, doc.y, { width: c.w - 8 });
        } else {
          doc.font('Helvetica').fontSize(9).fillColor('#17251d').text(cells[c.k], x + 4, y + 5, { width: c.w - 8, align: c.align });
        }
        x += c.w;
      }
      y += rowH;
      doc.moveTo(L, y).lineTo(R, y).lineWidth(0.5).strokeColor(LINE).stroke();
    });

    // ---- totals (right) + payment QR / words (left) ----
    y += 12;
    if (y > bottomLimit() - 150) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    const totalsX = L + W * 0.55;
    const totalsW = W * 0.45;
    let ty = y;
    const trow = (label, value, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 11 : 9).fillColor(bold ? GREEN : '#17251d');
      doc.text(label, totalsX, ty, { width: totalsW * 0.55 });
      doc.text(value, totalsX + totalsW * 0.45, ty, { width: totalsW * 0.55, align: 'right' });
      ty += bold ? 18 : 14;
    };
    trow('Subtotal', money(invoice.subtotal));
    if (invoice.discountAmount > 0) trow(invoice.discountType === 'percent' ? `Descuento (${invoice.discountValue}%)` : 'Descuento', `- ${money(invoice.discountAmount)}`);
    if (shop.gstEnabled && invoice.taxAmount > 0) {
      trow('IVA (incl.)', money(invoice.taxAmount));
    }
    if (invoice.loyaltyDiscount > 0) trow(`Lealtad (${invoice.pointsRedeemed} pts)`, `- ${money(invoice.loyaltyDiscount)}`);
    if (invoice.returnValue > 0) trow('Devoluciones', `- ${money(invoice.returnValue)}`);
    if (invoice.creditApplied > 0) trow('Saldo a favor usado', `- ${money(invoice.creditApplied)}`);
    const payable = Math.max(0, Math.round((invoice.totalAmount - invoice.returnValue - invoice.creditApplied) * 100) / 100);
    doc.moveTo(totalsX, ty).lineTo(R, ty).lineWidth(1).strokeColor(GREEN).stroke();
    ty += 5;
    trow(invoice.returnValue > 0 || invoice.creditApplied > 0 ? 'NETO A PAGAR' : 'TOTAL', money(payable), true);
    trow(`Pagado (${paymentMethodEs(invoice.paymentMethod)})`, money(invoice.amountPaid));
    if (invoice.changeDue > 0) trow('Cambio', money(invoice.changeDue));
    if (invoice.dueAmount > 0) trow('Saldo pendiente', money(invoice.dueAmount), true);

    // left column beside totals
    let ly = y;
    doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED).text('IMPORTE CON LETRA', L, ly);
    doc.font('Helvetica').fontSize(9).fillColor('#17251d').text(amountInWordsEs(payable, shop.currencyCode), L, ly + 11, { width: W * 0.5 });
    ly = doc.y + 8;
    if (qrPng) {
      doc.image(qrPng, L, ly, { width: 76 });
      doc.font('Helvetica-Bold').fontSize(8).fillColor(GREEN).text('Escanea para pagar el saldo', L + 84, ly + 20, { width: 140 });
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(`SPEI: ${shop.upiId}`, L + 84, doc.y, { width: 140 });
      ly += 82;
    }
    if (invoice.verifactu) {
      // Spain VERI*FACTU: invoice number, heading, 35 mm QR (inside AEAT's 30-40 mm) and legends.
      const vf = invoice.verifactu;
      if (ly + 112 > bottomLimit()) {
        doc.addPage();
        ly = doc.page.margins.top;
      }
      doc.font('Helvetica-Bold').fontSize(8).fillColor(GREEN).text(`Factura simplificada ${vf.invoiceNumber}`, L, ly, { width: W * 0.5, lineBreak: false });
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(vf.heading, L, ly + 11, { width: W * 0.5, lineBreak: false });
      drawQrPdf(doc, vf.url, L, ly + 24, 99);
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(vf.legend, L + 107, ly + 50, { width: 150 });
      doc.font('Helvetica-Bold').fillColor(GREEN).text(vf.short, L + 107, doc.y + 2, { width: 150, lineBreak: false });
      ly += 128;
    }
    y = Math.max(ty, ly) + 10;

    // ---- warranty table ----
    const serialRows = invoice.items.flatMap((it) => (it.serials || []).map((s) => ({ name: it.name, serial: s.serial, ends: s.warrantyEndsAt, months: it.warrantyMonths })));
    if (serialRows.length > 0) {
      const need = 24 + serialRows.length * 14;
      if (y + need > bottomLimit() - 70) { doc.addPage(); y = doc.page.margins.top; }
      doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED).text('GARANTÍA / NÚMEROS DE SERIE', L, y);
      y += 12;
      for (const r of serialRows) {
        if (y > bottomLimit() - 70) { doc.addPage(); y = doc.page.margins.top; }
        doc.font('Helvetica').fontSize(8.5).fillColor('#17251d').text(r.name, L, y, { width: W * 0.38, lineBreak: false, ellipsis: true });
        doc.font('Courier').text(r.serial, L + W * 0.4, y, { width: W * 0.25, lineBreak: false });
        doc.font('Helvetica').text(r.ends ? `Garantía hasta ${fmtDate(r.ends)} (${r.months} meses)` : 'Sin garantía', L + W * 0.66, y, { width: W * 0.34, lineBreak: false });
        y += 14;
      }
      y += 6;
    }

    // ---- terms + authorised signature ----
    // The signature block is a fixed 74pt-tall unit. If it will not fit under
    // the content, it moves to a new page as a whole (never split, never
    // spilling a lone label onto a blank page); otherwise it sits at the
    // bottom of the current page. Text inside it is single-line + clipped so
    // it can never wrap past the page margin and trigger an extra page.
    const SIG_H = 74;
    const pageBottom = doc.page.height - doc.page.margins.bottom;
    const termsText = shop.termsText || shop.receiptFooter || '';
    let termsH = 0;
    if (termsText) {
      doc.font('Helvetica').fontSize(8);
      termsH = 12 + Math.min(doc.heightOfString(termsText, { width: W * 0.55 }), 60);
    }
    if (y + Math.max(termsH, SIG_H) > pageBottom) {
      doc.addPage();
      y = doc.page.margins.top;
    }
    if (termsText) {
      doc.font('Helvetica-Bold').fontSize(8).fillColor(MUTED).text('TÉRMINOS Y CONDICIONES', L, y, { lineBreak: false });
      doc.font('Helvetica').fontSize(8).fillColor(MUTED).text(termsText, L, y + 11, { width: W * 0.55, height: 60, ellipsis: true });
    }
    const sigW = 150;
    const sigX = R - sigW;
    const sigY = Math.max(y, pageBottom - SIG_H);
    if (shopSig) {
      try {
        // Scaled to fit the box and centred in it, so a tall or wide image can't overflow.
        doc.image(shopSig, sigX, sigY, { fit: [sigW, 40], align: 'center', valign: 'bottom' });
      } catch {
        /* unreadable image — leave the space blank */
      }
    }
    doc.moveTo(sigX, sigY + 44).lineTo(sigX + sigW, sigY + 44).lineWidth(0.75).strokeColor(MUTED).stroke();
    doc.font('Helvetica').fontSize(8).fillColor(MUTED);
    doc.text('Firma autorizada', sigX + (sigW - doc.widthOfString('Firma autorizada')) / 2, sigY + 48, { lineBreak: false });
    if (shop.signatoryName) {
      // Clip by measuring (not pdfkit's own ellipsis, which can wrap onto a new
      // page when a long name sits at the page foot).
      let name = shop.signatoryName;
      while (name.length > 1 && doc.widthOfString(name) > sigW) name = name.slice(0, -2).trimEnd() + (name.endsWith('…') ? '' : '…');
      doc.text(name, sigX + (sigW - doc.widthOfString(name)) / 2, sigY + 59, { lineBreak: false });
    }

    doc.end();
  });
}

module.exports = { buildInvoicePdf };
