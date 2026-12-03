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
