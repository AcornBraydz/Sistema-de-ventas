// Reporting queries. Aggregations that don't depend on timezone run in SQL;
// day / hour bucketing is done in JS in the till's local timezone (stored
// timestamps are UTC), over narrow selected columns only.
const prisma = require('./prisma');
const { round2 } = require('./pricing');

const { getSettings } = require('./settings');
const { httpError } = require('./http');
const { csvCell } = require('./format');
const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
};

// Local-midnight bounds from YYYY-MM-DD strings; `to` is inclusive.
function parseRange(from, to, defaultDays = 30) {
  const re = /^\d{4}-\d{2}-\d{2}$/;
  const end = to && re.test(to) ? new Date(`${to}T00:00:00`) : new Date(new Date().setHours(0, 0, 0, 0));
  end.setDate(end.getDate() + 1); // exclusive upper bound
  let start;
  if (from && re.test(from)) start = new Date(`${from}T00:00:00`);
  else {
    start = new Date(end);
    start.setDate(start.getDate() - defaultDays);
  }
  if (!(start < end)) throw httpError('"from" must be before "to"', 400);
  if ((end - start) / 86400000 > 800) throw httpError('Range too large (max ~2 years)', 400);
  return { start, end };
}

async function totalsFor(start, end) {
  const [inv] = await prisma.$queryRaw`
    SELECT COUNT(*) AS bills, COALESCE(SUM(totalAmount),0) AS revenue, COALESCE(SUM(taxAmount),0) AS tax,
           COALESCE(SUM(returnValue),0) AS returns, COALESCE(SUM(discountAmount),0) AS discounts
    FROM Invoice WHERE status = 'completed' AND createdAt >= ${start} AND createdAt < ${end}`;
  const [cost] = await prisma.$queryRaw`
    SELECT COALESCE(SUM(ii.costPrice * ii.quantity),0) AS cost, COALESCE(SUM(ii.total - ii.taxAmount),0) AS net
    FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
    WHERE i.status = 'completed' AND i.createdAt >= ${start} AND i.createdAt < ${end}`;
  const bills = Number(inv.bills);
  const revenue = round2(Number(inv.revenue));
  const netSales = round2(Number(cost.net));
  const costV = round2(Number(cost.cost));
  const grossProfit = round2(netSales - costV);
  return {
    bills,
    revenue,
    tax: round2(Number(inv.tax)),
    returns: round2(Number(inv.returns)),
    discounts: round2(Number(inv.discounts)),
    netSales,
    cost: costV,
    grossProfit,
    marginPct: netSales > 0 ? round2((grossProfit / netSales) * 100) : 0,
    avgBill: bills > 0 ? round2(revenue / bills) : 0,
  };
}

const delta = (cur, prev) => (prev > 0 ? round2(((cur - prev) / prev) * 100) : cur > 0 ? 100 : 0);

async function overview(from, to) {
  const { start, end } = parseRange(from, to);
  const span = end - start;
  const prevStart = new Date(start.getTime() - span);
  const [totals, previous, invoices, categories, products] = await Promise.all([
    totalsFor(start, end),
    totalsFor(prevStart, start),
    prisma.invoice.findMany({ where: { status: 'completed', createdAt: { gte: start, lt: end } }, select: { createdAt: true, totalAmount: true } }),
    prisma.$queryRaw`
      SELECT COALESCE(p.category,'Uncategorised') AS category, SUM(ii.quantity) AS qty,
             SUM(ii.total - ii.taxAmount) AS net, SUM(ii.costPrice * ii.quantity) AS cost
      FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId JOIN Product p ON p.id = ii.productId
      WHERE i.status = 'completed' AND i.createdAt >= ${start} AND i.createdAt < ${end}
      GROUP BY COALESCE(p.category,'Uncategorised') ORDER BY net DESC`,
    prisma.$queryRaw`
      SELECT ii.productId AS id, ii.name AS name, SUM(ii.quantity) AS qty,
             SUM(ii.total - ii.taxAmount) AS net, SUM(ii.costPrice * ii.quantity) AS cost
      FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
      WHERE i.status = 'completed' AND i.createdAt >= ${start} AND i.createdAt < ${end}
      GROUP BY ii.productId, ii.name ORDER BY net DESC LIMIT 15`,
  ]);

  // daily series (zero-filled) + hour x weekday heatmap, local time
  const daily = new Map();
  for (let d = new Date(start); d < end; d.setDate(d.getDate() + 1)) daily.set(dayKey(d), { date: dayKey(d), revenue: 0, bills: 0 });
  const heat = Array.from({ length: 7 }, () => Array.from({ length: 24 }, () => ({ bills: 0, revenue: 0 })));
  for (const i of invoices) {
    const b = daily.get(dayKey(i.createdAt));
    if (b) {
      b.revenue = round2(b.revenue + i.totalAmount);
      b.bills += 1;
    }
    const d = new Date(i.createdAt);
    const cell = heat[d.getDay()][d.getHours()];
    cell.bills += 1;
    cell.revenue = round2(cell.revenue + i.totalAmount);
  }
  const shape = (r) => {
    const net = round2(Number(r.net));
    const cost = round2(Number(r.cost));
    const profit = round2(net - cost);
    return { ...r, qty: Number(r.qty), net, cost, profit, marginPct: net > 0 ? round2((profit / net) * 100) : 0 };
  };
  return {
    range: { from: dayKey(start), to: dayKey(new Date(end.getTime() - 1)) },
    totals,
    previous,
    deltas: {
      revenue: delta(totals.revenue, previous.revenue),
      grossProfit: delta(totals.grossProfit, previous.grossProfit),
      bills: delta(totals.bills, previous.bills),
      avgBill: delta(totals.avgBill, previous.avgBill),
    },
    daily: [...daily.values()],
    heatmap: heat, // [weekday 0=Sun][hour]
    categories: categories.map(shape),
    topProducts: products.map(shape),
  };
}

// today vs yesterday / this week vs last / this month vs last
async function compare(period) {
  const now = new Date();
  const sod = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  let curStart, prevStart, curEnd;
  if (period === 'day') {
    curStart = sod;
    prevStart = new Date(sod.getTime() - 86400000);
  } else if (period === 'week') {
    curStart = new Date(sod);
    curStart.setDate(sod.getDate() - ((sod.getDay() + 6) % 7)); // Monday
    prevStart = new Date(curStart);
    prevStart.setDate(prevStart.getDate() - 7);
  } else {
    curStart = new Date(now.getFullYear(), now.getMonth(), 1);
    prevStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  }
  curEnd = new Date(sod.getTime() + 86400000);
  // Same elapsed length for a fair like-for-like comparison.
  const elapsed = curEnd - curStart;
  const prevEnd = new Date(prevStart.getTime() + elapsed);
  const [current, previous] = await Promise.all([totalsFor(curStart, curEnd), totalsFor(prevStart, prevEnd)]);
  return {
    period,
    current,
    previous,
    deltas: { revenue: delta(current.revenue, previous.revenue), grossProfit: delta(current.grossProfit, previous.grossProfit), bills: delta(current.bills, previous.bills) },
  };
}

// ---------------- SAT México / resumen de IVA ----------------

const { mapPaymentForm, UNIT_TO_SAT } = require('./facturapi');
const { paymentMethodEs } = require('./format');

const toCsv = (rows) => '\uFEFF' + rows.map((r) => r.map(csvCell).join(',')).join('\r\n');

async function satMonthly(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month || '')) throw httpError('month debe tener formato YYYY-MM', 400);
  const [y, m] = month.split('-').map(Number);
  const start = new Date(y, m - 1, 1);
  const end = new Date(y, m, 1);
  const shop = await getSettings();

  const lines = await prisma.$queryRaw`
    SELECT i.id AS invId, i.invoiceNumber, i.createdAt, i.customerName, i.customerGstin, i.totalAmount,
           i.paymentMethod, i.cfdiUuid, i.cfdiFolio, i.cfdiStatus, i.cfdiCustomerRfc, i.cfdiCustomerName, i.cfdiUse,
           ii.taxRate, ii.total, ii.taxAmount, ii.quantity, ii.unit, p.hsn AS hsn
    FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId JOIN Product p ON p.id = ii.productId
    WHERE i.status = 'completed' AND i.createdAt >= ${start} AND i.createdAt < ${end} ORDER BY i.id`;

  const ivaMap = new Map();
  const ivaBills = new Map();
  const publicoMap = new Map();
  const publicoBills = new Map();
  const cfdiMap = new Map();
  const prodMap = new Map();

  for (const l of lines) {
    const taxable = round2(Number(l.total) - Number(l.taxAmount));
    const iva = round2(Number(l.taxAmount));
    const total = round2(Number(l.total));
    const rate = Number(l.taxRate);
    const date = dayKey(l.createdAt);
    const satForm = mapPaymentForm(l.paymentMethod);
    const rfc = l.cfdiCustomerRfc || l.customerGstin || '';
    const hasFiscal = Boolean(l.cfdiUuid || rfc);

    // 1. Resumen por tasa de IVA
    const ivaRow = ivaMap.get(rate) || {
      rate,
      bills: 0,
      taxable: 0,
      iva: 0,
      total: 0,
      cfdiTaxable: 0,
      cfdiIva: 0,
      publicTaxable: 0,
      publicIva: 0,
    };
    if (!ivaBills.has(rate)) ivaBills.set(rate, new Set());
    ivaBills.get(rate).add(l.invId);
    ivaRow.bills = ivaBills.get(rate).size;
    ivaRow.taxable = round2(ivaRow.taxable + taxable);
    ivaRow.iva = round2(ivaRow.iva + iva);
    ivaRow.total = round2(ivaRow.total + total);
    if (hasFiscal) {
      ivaRow.cfdiTaxable = round2(ivaRow.cfdiTaxable + taxable);
      ivaRow.cfdiIva = round2(ivaRow.cfdiIva + iva);
    } else {
      ivaRow.publicTaxable = round2(ivaRow.publicTaxable + taxable);
      ivaRow.publicIva = round2(ivaRow.publicIva + iva);
    }
    ivaMap.set(rate, ivaRow);

    // 2. CFDI / ventas con RFC vs Público en general (para Factura Global SAT)
    if (hasFiscal) {
      const k = `${l.invoiceNumber}|${rate}`;
      const row = cfdiMap.get(k) || {
        rfc: rfc || 'XAXX010101000',
        legalName: l.cfdiCustomerName || l.customerName,
        invoiceNumber: l.invoiceNumber,
        date,
        cfdiUuid: l.cfdiUuid || '',
        cfdiFolio: l.cfdiFolio || '',
        cfdiUse: l.cfdiUse || '',
        satForm,
        rate,
        taxable: 0,
        iva: 0,
        total: 0,
        status: l.cfdiStatus || (l.cfdiUuid ? 'valid' : 'pendiente'),
      };
      row.taxable = round2(row.taxable + taxable);
      row.iva = round2(row.iva + iva);
      row.total = round2(row.total + total);
      cfdiMap.set(k, row);
    } else {
      const pk = `${date}|${l.paymentMethod}|${rate}`;
      if (!publicoBills.has(pk)) publicoBills.set(pk, new Set());
      publicoBills.get(pk).add(l.invId);
      const row = publicoMap.get(pk) || {
        date,
        paymentMethod: paymentMethodEs(l.paymentMethod),
        satForm,
        rate,
        bills: 0,
        taxable: 0,
        iva: 0,
        total: 0,
      };
      row.bills = publicoBills.get(pk).size;
      row.taxable = round2(row.taxable + taxable);
      row.iva = round2(row.iva + iva);
      row.total = round2(row.total + total);
      publicoMap.set(pk, row);
    }

    // 3. Resumen por ClaveProdServ / ClaveUnidad SAT
    const productKey = l.hsn || shop?.cfdiDefaultProductKey || '';
    const unitKey = UNIT_TO_SAT[String(l.unit || '').toUpperCase()] || l.unit || shop?.cfdiDefaultUnitKey || 'H87';
    const hk = `${productKey}|${unitKey}|${rate}`;
    const pRow = prodMap.get(hk) || { productKey, unitKey, rate, qty: 0, taxable: 0, iva: 0, total: 0 };
    pRow.qty = round2(pRow.qty + Number(l.quantity));
    pRow.taxable = round2(pRow.taxable + taxable);
    pRow.iva = round2(pRow.iva + iva);
    pRow.total = round2(pRow.total + total);
    prodMap.set(hk, pRow);
  }

  const returns = await prisma.return.findMany({
    where: { createdAt: { gte: start, lt: end } },
    include: { invoice: { select: { invoiceNumber: true, customerGstin: true, cfdiCustomerRfc: true, cfdiUuid: true } } },
  });

  return {
    month,
    rfc: shop?.gstNumber || null,
    taxSystem: shop?.panNumber || null,
    iva: [...ivaMap.values()].sort((a, b) => a.rate - b.rate),
    publico: [...publicoMap.values()],
    cfdi: [...cfdiMap.values()],
    productos: [...prodMap.values()],
    notas: returns.map((r) => ({
      date: dayKey(r.createdAt),
      originalInvoice: r.invoice.invoiceNumber,
      rfc: r.invoice.cfdiCustomerRfc || r.invoice.customerGstin || '',
      originalUuid: r.invoice.cfdiUuid || '',
      refundMethod: paymentMethodEs(r.refundMethod),
      value: round2(r.totalRefund),
    })),
    notice: 'Preparado con los datos del POS para tu declaración mensual de IVA ante el SAT y factura global. Revísalo con tu contador antes de presentarlo.',
  };
}

function satCsv(report, section) {
  const sections = {
    iva: [
      ['Tasa IVA %', 'Tickets', 'Base gravable', 'IVA trasladado', 'Total cobrado', 'Base facturada (CFDI)', 'IVA facturado (CFDI)', 'Base público general', 'IVA público general'],
      ...report.iva.map((r) => [r.rate, r.bills, r.taxable, r.iva, r.total, r.cfdiTaxable, r.cfdiIva, r.publicTaxable, r.publicIva]),
    ],
    publico: [
      ['Fecha', 'Método de pago', 'Forma de pago SAT', 'Tasa IVA %', 'Tickets', 'Base gravable', 'IVA trasladado', 'Total'],
      ...report.publico.map((r) => [r.date, r.paymentMethod, r.satForm, r.rate, r.bills, r.taxable, r.iva, r.total]),
    ],
    cfdi: [
      ['RFC Receptor', 'Razón social', 'Ticket', 'Fecha', 'UUID CFDI', 'Folio CFDI', 'Uso CFDI', 'Forma de pago SAT', 'Tasa IVA %', 'Base gravable', 'IVA', 'Total', 'Estatus'],
      ...report.cfdi.map((r) => [r.rfc, r.legalName, r.invoiceNumber, r.date, r.cfdiUuid, r.cfdiFolio, r.cfdiUse, r.satForm, r.rate, r.taxable, r.iva, r.total, r.status]),
    ],
    productos: [
      ['ClaveProdServ SAT', 'ClaveUnidad SAT', 'Cantidad', 'Tasa IVA %', 'Base gravable', 'IVA', 'Total'],
      ...report.productos.map((r) => [r.productKey, r.unitKey, r.qty, r.rate, r.taxable, r.iva, r.total]),
    ],
    notas: [
      ['Fecha', 'Ticket original', 'RFC Receptor', 'UUID original', 'Método reembolso', 'Monto devuelto'],
      ...report.notas.map((r) => [r.date, r.originalInvoice, r.rfc, r.originalUuid, r.refundMethod, r.value]),
    ],
  };
  if (!sections[section]) throw httpError('section debe ser iva, publico, cfdi, productos o notas', 400);
  return toCsv(sections[section]);
}

// Resumen de IVA por tasa para el rango solicitado.
async function taxSummaryCsv(from, to) {
  const { start, end } = parseRange(from, to);
  const rows = await prisma.$queryRaw`
    SELECT ii.taxRate AS rate, SUM(ii.total - ii.taxAmount) AS taxable, SUM(ii.taxAmount) AS tax, SUM(ii.total) AS gross
    FROM InvoiceItem ii JOIN Invoice i ON i.id = ii.invoiceId
    WHERE i.status = 'completed' AND i.createdAt >= ${start} AND i.createdAt < ${end} GROUP BY ii.taxRate ORDER BY ii.taxRate`;
  return toCsv([['Tasa IVA %', 'Base gravable', 'IVA', 'Total bruto'], ...rows.map((r) => [r.rate, round2(Number(r.taxable)), round2(Number(r.tax)), round2(Number(r.gross))])]);
}

module.exports = { overview, compare, satMonthly, satCsv, taxSummaryCsv, totalsFor, dayKey };
