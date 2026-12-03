const test = require('node:test');
const assert = require('node:assert/strict');
const {
  generateBillingCode,
  normalizeBillingCode,
  formatBillingCode,
  mapPaymentForm,
  buildFacturapiPayload,
} = require('../src/lib/facturapi');

test('billingCode generation, formatting, and normalization', () => {
  const code = generateBillingCode();
  assert.match(code, /^PAL-[A-HJ-NP-Z2-9]{6}$/);
  assert.equal(formatBillingCode(code), code);
  assert.equal(formatBillingCode('pal7k4m9p'), 'PAL-7K4M9P');
  assert.equal(formatBillingCode('k7m4p9x2'), 'K7M4-P9X2');
  assert.equal(normalizeBillingCode('pal-7k4m9p '), 'PAL7K4M9P');
});

test('mapPaymentForm translates POS payment methods to SAT codes', () => {
  assert.equal(mapPaymentForm('CASH'), '01');
  assert.equal(mapPaymentForm('CARD', 'debit'), '28');
  assert.equal(mapPaymentForm('CARD', 'credit'), '04');
  assert.equal(mapPaymentForm('UPI'), '03');
});

test('buildFacturapiPayload constructs valid CFDI 4.0 request body', () => {
  const payload = buildFacturapiPayload({
    invoice: {
      invoiceNumber: 'INV-0001',
      paymentMethod: 'CASH',
      totalAmount: 90,
      loyaltyDiscount: 0,
      items: [
        {
          name: 'Palomitas Mantequilla',
          unit: 'BAG',
          quantity: 2,
          taxRate: 16,
          total: 90,
          product: { hsn: '' },
        },
      ],
    },
    shop: {
      gstEnabled: true,
      cfdiDefaultProductKey: '50192100',
      cfdiDefaultUnitKey: 'H87',
      cfdiSeries: 'F',
      cfdiTaxIncluded: true,
      cfdiDefaultTaxRate: 0,
    },
    customer: {
      rfc: 'xaXX010101000',
      legalName: 'Público en General',
      taxSystem: '616',
      zip: '06600',
      use: 'S01',
      email: 'cliente@ejemplo.mx',
    },
  });

  assert.equal(payload.type, 'I');
  assert.equal(payload.payment_form, '01');
  assert.equal(payload.payment_method, 'PUE');
  assert.equal(payload.use, 'S01');
  assert.equal(payload.series, 'F');
  assert.equal(payload.external_id, 'INV-0001');
  assert.equal(payload.customer.tax_id, 'XAXX010101000');
  assert.equal(payload.customer.legal_name, 'PÚBLICO EN GENERAL');
  assert.equal(payload.customer.tax_system, '616');
  assert.equal(payload.customer.address.zip, '06600');
  assert.equal(payload.items.length, 1);
  assert.equal(payload.items[0].quantity, 2);
  assert.equal(payload.items[0].product.product_key, '50192100');
  assert.equal(payload.items[0].product.unit_key, 'XBG');
  assert.equal(payload.items[0].product.price, 45);
  assert.equal(payload.items[0].product.tax_included, true);
  assert.deepEqual(payload.items[0].product.taxes, [{ type: 'IVA', rate: 0.16 }]);
});

test('CFDI preserves the receipt total when prices sent to Facturapi exclude IVA', () => {
  const payload = buildFacturapiPayload({
    invoice: {
      invoiceNumber: 'INV-104',
      paymentMethod: 'CASH',
      totalAmount: 116,
      items: [{ name: 'Artículo', quantity: 1, taxRate: 16, total: 116 }],
    },
    shop: { gstEnabled: true, cfdiTaxIncluded: false },
    customer: { rfc: 'XAXX010101000', legalName: 'Cliente', zip: '06600', taxSystem: '616', use: 'S01' },
  });
  assert.equal(payload.items[0].product.price, 100);
  assert.equal(payload.items[0].product.tax_included, false);
  assert.deepEqual(payload.items[0].product.taxes, [{ type: 'IVA', rate: 0.16 }]);
});

test('CFDI distributes a rounding difference and loyalty discount across all lines', () => {
  const payload = buildFacturapiPayload({
    invoice: {
      invoiceNumber: 'INV-105',
      paymentMethod: 'CASH',
      totalAmount: 9.89,
      items: Array.from({ length: 3 }, () => ({ name: 'Artículo', quantity: 1, total: 3.33 })),
    },
    shop: { cfdiTaxIncluded: true },
    customer: { rfc: 'XAXX010101000', legalName: 'Cliente', zip: '06600', taxSystem: '616', use: 'S01' },
  });
  const totalCents = payload.items.reduce((sum, item) => sum + Math.round(item.product.price * item.quantity * 100), 0);
  assert.equal(totalCents, 989);
});
