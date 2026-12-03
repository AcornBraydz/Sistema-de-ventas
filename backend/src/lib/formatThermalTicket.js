// Formats a 58mm custom thermal ticket for Mercado Pago Point Smart 2
// (`POST /terminals/v1/actions` with `{ type: "print", subtype: "custom" }`).
// Strictly enforces Mercado Pago's 100..4096 character content window.

const { round2 } = require('./pricing');
const { formatBillingCode } = require('./facturapi');

const MIN_PRINT_LENGTH = 100;
const MAX_PRINT_LENGTH = 4096;
const LINE_WIDTH = 32;

function sanitizeTagText(value) {
  return String(value ?? '')
    .replace(/[{}]/g, '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
}

function formatMoney(amount, currencySymbol = '$') {
  const n = round2(Number(amount) || 0);
  const sym = sanitizeTagText(currencySymbol || '$');
  return `${sym}${n.toFixed(2)}`;
}

function formatDateMx(dateInput) {
  const d = dateInput ? new Date(dateInput) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('es-MX', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function padPair(left, right, width = LINE_WIDTH) {
  const l = sanitizeTagText(left);
  const r = sanitizeTagText(right);
  const gap = width - l.length - r.length;
  if (gap >= 1) return `${l}${' '.repeat(gap)}${r}`;
  const maxLeft = Math.max(4, width - r.length - 1);
  return `${l.slice(0, maxLeft)} ${r}`;
}

function parsePaymentDetails(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function resolvePaymentLabel(invoice) {
  const method = String(invoice.paymentMethod || 'CASH').toUpperCase();
  const details = parsePaymentDetails(invoice.paymentDetails);
  if (method === 'CASH') {
    const received = Number(details.received ?? invoice.amountPaid ?? invoice.totalAmount);
    const change = Number(details.change ?? invoice.changeDue ?? 0);
    return { label: 'EFECTIVO', received, change, reference: null, last4: null };
  }
  if (method === 'UPI' || method === 'TRANSFER' || method === 'SPEI') {
    return {
      label: 'TRANSFERENCIA SPEI',
      received: null,
      change: null,
      reference: sanitizeTagText(details.reference || invoice.paymentRef || ''),
      last4: null,
    };
  }
  return {
    label: 'TARJETA',
    received: null,
    change: null,
    reference: sanitizeTagText(details.reference || ''),
    last4: sanitizeTagText(details.last4 || details.cardLast4 || ''),
  };
}

function buildFacturarUrl(appUrl, billingCode) {
  const formattedCode = formatBillingCode(billingCode || 'PAL-000000');
  const base = String(appUrl || process.env.NEXT_PUBLIC_APP_URL || process.env.PUBLIC_BASE_URL || '')
    .trim()
    .replace(/\/+$/, '');
  if (!base) return `/facturar/${encodeURIComponent(formattedCode)}`;
  if (/\/facturar$/i.test(base)) return `${base}/${encodeURIComponent(formattedCode)}`;
  return `${base}/facturar/${encodeURIComponent(formattedCode)}`;
}

/**
 * Formats a completed sale into Mercado Pago Point Smart 2 custom print tags (100..4,096 chars).
 */
function formatThermalTicket({ invoice, shop = {}, branchName = null, appUrl = '' }) {
  if (!invoice) throw new Error('Invoice is required to format Point ticket');

  const businessName = sanitizeTagText(shop.shopName || 'PUNTO DE VENTA').toUpperCase();
  const sym = shop.currencySymbol || 'Mex$';
  const branch = sanitizeTagText(branchName || shop.syncBranchCode || 'Sucursal Principal');
  const cashier = sanitizeTagText(invoice.cashierName || 'Cajero');
  const ticketNo = sanitizeTagText(invoice.invoiceNumber || String(invoice.id || ''));
  const billingCode = formatBillingCode(invoice.billingCode || '');
  const billingUrl = buildFacturarUrl(appUrl || shop.cfdiPortalUrl, billingCode);
  const pay = resolvePaymentLabel(invoice);

  const headerLines = [
    `{center}{b}${businessName}{/b}{/center}`,
    ...(shop.shopAddress ? [`{center}${sanitizeTagText(shop.shopAddress).slice(0, 64)}{/center}`] : []),
    ...(shop.taxNumber ? [`{center}RFC: ${sanitizeTagText(shop.taxNumber)}{/center}`] : []),
    `Sucursal: ${branch}`,
    `Fecha: ${formatDateMx(invoice.createdAt)}`,
    `Ticket: {b}${ticketNo}{/b} | Atendio: ${cashier}`,
    '--------------------------------',
  ];

  const items = Array.isArray(invoice.items) ? invoice.items : [];
  const formatItemLines = (list) =>
    list.map((it) => {
      const qty = Number(it.quantity || 1);
      const qtyStr = Number.isInteger(qty) ? `${qty}` : qty.toFixed(2);
      const unitStr = it.unit && String(it.unit).toUpperCase() !== 'PCS' ? ` ${sanitizeTagText(it.unit)}` : '';
      const nameStr = sanitizeTagText(it.name || 'Palomitas').slice(0, 42);
      const priceStr = formatMoney(it.total, sym);
      return padPair(`${qtyStr}${unitStr}x ${nameStr}`, priceStr);
    });

  const totalsLines = [
    '--------------------------------',
    ...(Number(invoice.discountAmount) > 0
      ? [
          padPair('Subtotal:', formatMoney(invoice.subtotal, sym)),
          padPair('Descuento:', `-${formatMoney(invoice.discountAmount, sym)}`),
        ]
      : [padPair('Subtotal:', formatMoney(invoice.subtotal, sym))]),
    ...(Number(invoice.taxAmount) > 0 ? [padPair('IVA incluido:', formatMoney(invoice.taxAmount, sym))] : []),
    `{b}${padPair('TOTAL:', formatMoney(invoice.totalAmount, sym))}{/b}`,
    `{b}METODO DE PAGO: ${pay.label}{/b}`,
    ...(pay.label === 'EFECTIVO'
      ? [
          padPair('Recibido:', formatMoney(pay.received, sym)),
          padPair('Cambio:', formatMoney(pay.change, sym)),
        ]
      : []),
    ...(pay.label === 'TRANSFERENCIA SPEI' && pay.reference ? [`Ref. SPEI: ${pay.reference}`] : []),
    ...(pay.label === 'TARJETA' && pay.last4 ? [`Terminacion tarjeta: ****${pay.last4}`] : []),
  ];

  const footerLines = [
    '--------------------------------',
    `{center}FACTURA TU COMPRA EN:{br}Folio: {b}${billingCode}{/b}{br}{qr}${billingUrl}{/qr}{br}Vigencia: mes en curso{/center}`,
    ...(shop.receiptFooter ? [`{center}${sanitizeTagText(shop.receiptFooter).slice(0, 80)}{/center}`] : []),
  ];

  const joinSections = (itemLines) => [...headerLines, ...itemLines, ...totalsLines, ...footerLines].join('{br}');

  let itemLines = formatItemLines(items);
  let output = joinSections(itemLines);

  // Respect Point Smart 4,096 max character limit by summarizing excess item lines while keeping header/totals/QR intact.
  if (output.length > MAX_PRINT_LENGTH) {
    let keep = items.length;
    while (keep > 1) {
      keep = Math.max(1, Math.floor(keep * 0.7));
      const trimmed = [
        ...formatItemLines(items.slice(0, keep)),
        `... +${items.length - keep} articulo(s) mas`,
      ];
      output = joinSections(trimmed);
      if (output.length <= MAX_PRINT_LENGTH) break;
    }
    if (output.length > MAX_PRINT_LENGTH) {
      output = joinSections([`${items.length} articulo(s) - ver detalle en ticket web`]);
    }
    if (output.length > MAX_PRINT_LENGTH) {
      output = output.slice(0, MAX_PRINT_LENGTH);
    }
  }

  // Respect Point Smart 100 min character limit.
  if (output.length < MIN_PRINT_LENGTH) {
    output = `${output}{br}{center}Gracias por su preferencia{/center}`.padEnd(MIN_PRINT_LENGTH, ' ');
  }

  return output;
}

/**
 * Formats a concise diagnostic ticket to verify Point Smart 2 connectivity in 1 click.
 */
function formatTestThermalTicket({ shop = {}, branchName = null, deviceId = '', appUrl = '' }) {
  const businessName = sanitizeTagText(shop.shopName || 'PUNTO DE VENTA').toUpperCase();
  const branch = sanitizeTagText(branchName || shop.syncBranchCode || 'Sucursal Principal');
  const testCode = 'PAL-PRUEBA';
  const url = buildFacturarUrl(appUrl || shop.cfdiPortalUrl, testCode);

  let content = [
    `{center}{b}${businessName}{/b}{/center}`,
    '{center}TICKET DE PRUEBA POINT SMART 2{/center}',
    '--------------------------------',
    `Sucursal: ${branch}`,
    `Terminal: ${sanitizeTagText(deviceId || 'PDV')}`,
    `Fecha: ${formatDateMx(new Date())}`,
    'Estado: Conexion PDV activa OK',
    '--------------------------------',
    `{center}Portal CFDI 4.0:{br}{qr}${url}{/qr}{/center}`,
  ].join('{br}');

  if (content.length < MIN_PRINT_LENGTH) {
    content = `${content}{br}{center}Prueba exitosa{/center}`;
  }
  return content.slice(0, MAX_PRINT_LENGTH);
}

module.exports = {
  MIN_PRINT_LENGTH,
  MAX_PRINT_LENGTH,
  buildFacturarUrl,
  formatThermalTicket,
  formatTestThermalTicket,
};
