const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const {
  MIN_PRINT_LENGTH,
  MAX_PRINT_LENGTH,
  formatThermalTicket,
  formatTestThermalTicket,
  buildFacturarUrl,
} = require('../src/lib/formatThermalTicket');
const { verifyWebhookSignature, printPointTicket } = require('../src/lib/mercadopago');
const supabaseSync = require('../src/lib/supabase');

test('buildFacturarUrl builds /facturar/PAL-XXXXXX cleanly', () => {
  assert.equal(buildFacturarUrl('https://tienda.mx', 'pal-7k4m9p'), 'https://tienda.mx/facturar/PAL-7K4M9P');
  assert.equal(buildFacturarUrl('https://tienda.mx/facturar/', 'PAL7K4M9P'), 'https://tienda.mx/facturar/PAL-7K4M9P');
});

test('formatThermalTicket formats CASH, TRANSFERENCIA SPEI and TARJETA within 100..4096 chars', () => {
  const baseInvoice = {
    id: 42,
    invoiceNumber: 'INV-2026-00042',
    billingCode: 'PAL-7K4M9P',
    createdAt: '2026-12-03T18:30:00Z',
    cashierName: 'Ana',
    subtotal: 120,
    discountAmount: 0,
    taxAmount: 0,
    totalAmount: 120,
    amountPaid: 200,
    changeDue: 80,
    paymentMethod: 'CASH',
    paymentDetails: JSON.stringify({ received: 200, change: 80 }),
    items: [
      { name: 'Palomitas Caramelo', quantity: 2, unit: 'BAG', total: 120 },
    ],
  };

  const shop = {
    shopName: 'Palomitas VIP',
    syncBranchCode: 'CENTRO',
    currencySymbol: 'Mex$',
  };

  const cashTicket = formatThermalTicket({ invoice: baseInvoice, shop, appUrl: 'https://palomitas.mx' });
  assert.ok(cashTicket.length >= MIN_PRINT_LENGTH && cashTicket.length <= MAX_PRINT_LENGTH);
  assert.ok(cashTicket.includes('{center}{b}PALOMITAS VIP{/b}{/center}'));
  assert.ok(cashTicket.includes('METODO DE PAGO: EFECTIVO'));
  assert.ok(cashTicket.includes('Folio: {b}PAL-7K4M9P{/b}'));
  assert.ok(cashTicket.includes('{qr}https://palomitas.mx/facturar/PAL-7K4M9P{/qr}'));

  const speiTicket = formatThermalTicket({
    invoice: {
      ...baseInvoice,
      paymentMethod: 'UPI',
      paymentDetails: JSON.stringify({ reference: 'SPEI-998811' }),
    },
    shop,
    appUrl: 'https://palomitas.mx',
  });
  assert.ok(speiTicket.includes('METODO DE PAGO: TRANSFERENCIA SPEI'));
  assert.ok(speiTicket.includes('Ref. SPEI: SPEI-998811'));

  const cardTicket = formatThermalTicket({
    invoice: {
      ...baseInvoice,
      paymentMethod: 'CARD',
      paymentDetails: JSON.stringify({ last4: '4321' }),
    },
    shop,
    appUrl: 'https://palomitas.mx',
  });
  assert.ok(cardTicket.includes('METODO DE PAGO: TARJETA'));
  assert.ok(cardTicket.includes('****4321'));
});

test('formatThermalTicket enforces 4096 max char bound on huge item lists', () => {
  const manyItems = Array.from({ length: 180 }, (_, idx) => ({
    name: `Palomita Gourmet Sabor Especial Numero ${idx + 1}`,
    quantity: 1,
    unit: 'BAG',
    total: 55,
  }));
  const output = formatThermalTicket({
    invoice: {
      id: 99,
      invoiceNumber: 'INV-2026-00099',
      billingCode: 'PAL-9X2M4K',
      subtotal: 9900,
      discountAmount: 0,
      taxAmount: 0,
      totalAmount: 9900,
      paymentMethod: 'CARD',
      items: manyItems,
    },
    shop: { shopName: 'Palomitas VIP' },
    appUrl: 'https://palomitas.mx',
  });
  assert.ok(output.length >= MIN_PRINT_LENGTH && output.length <= MAX_PRINT_LENGTH);
  assert.ok(output.includes('{qr}https://palomitas.mx/facturar/PAL-9X2M4K{/qr}'));
});

test('formatTestThermalTicket respects 100..4096 bounds', () => {
  const txt = formatTestThermalTicket({ shop: { shopName: 'Palomitas VIP' }, deviceId: 'PAX_A910__123', appUrl: 'https://palomitas.mx' });
  assert.ok(txt.length >= MIN_PRINT_LENGTH && txt.length <= MAX_PRINT_LENGTH);
  assert.ok(txt.includes('TICKET DE PRUEBA POINT SMART 2'));
});

test('verifyWebhookSignature validates valid and rejects tampered HMAC signatures', () => {
  const secret = 'test_webhook_secret_123';
  const ts = '1733245000';
  const requestId = 'req-abc-123';
  const dataId = '99112233';
  const manifest = `id:${dataId};request-id:${requestId};ts:${ts};`;
  const v1 = crypto.createHmac('sha256', secret).update(manifest).digest('hex');

  const valid = verifyWebhookSignature({
    headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
    query: { 'data.id': dataId },
    secret,
  });
  assert.equal(valid.ok, true);

  const invalid = verifyWebhookSignature({
    headers: { 'x-signature': `ts=${ts},v1=${v1}`, 'x-request-id': requestId },
    query: { 'data.id': '99112234' },
    secret,
  });
  assert.equal(invalid.ok, false);
});

test('printPointTicket never throws when terminal/token is absent', async () => {
  const res = await printPointTicket({ saleId: 1, deviceId: '' });
  assert.equal(res.printed, false);
  assert.ok(res.reason);
});

test('supabase mapper aligns POS payment methods with PostgreSQL CHECK constraint', () => {
  assert.equal(supabaseSync.mapPaymentMethod('CASH'), 'cash');
  assert.equal(supabaseSync.mapPaymentMethod('UPI'), 'transfer');
  assert.equal(supabaseSync.mapPaymentMethod('CARD'), 'card');
  assert.equal(supabaseSync.reversePaymentMethod('transfer'), 'UPI');
  assert.equal(supabaseSync.reversePaymentMethod('card'), 'CARD');
});
