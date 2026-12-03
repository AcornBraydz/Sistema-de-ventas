const test = require('node:test');
const assert = require('node:assert/strict');
const { usesSpanishInvoices, verifactuActive, supportsUpi, withCountryPrefix } = require('../src/lib/region');

test('VERI*FACTU needs both the switch and a euro shop; Spanish wording follows the same rule', () => {
  assert.equal(verifactuActive({ vfEnabled: true, currencyCode: 'EUR' }), true);
  assert.equal(verifactuActive({ vfEnabled: true, currencyCode: 'MXN' }), false);
  assert.equal(verifactuActive({ vfEnabled: false, currencyCode: 'EUR' }), false);
  assert.equal(verifactuActive(null), false);
  assert.equal(usesSpanishInvoices({ vfEnabled: true, currencyCode: 'EUR' }), true);
  assert.equal(usesSpanishInvoices({ vfEnabled: true, currencyCode: 'MXN' }), false);
  assert.equal(usesSpanishInvoices({ vfEnabled: false }), false);
});

test('Transfer QR enabled whenever transfer account/CLABE is configured; Mexico prefix (+52) on 10-digit numbers', () => {
  assert.equal(supportsUpi({ currencyCode: 'MXN', upiId: '012180001234567890' }), true);
  assert.equal(supportsUpi({ currencyCode: 'MXN', upiId: '' }), false);
  assert.equal(withCountryPrefix({ currencyCode: 'MXN' }, '5512345678'), '525512345678');
  assert.equal(withCountryPrefix({ currencyCode: 'MXN' }, '525512345678'), '525512345678');
  assert.equal(withCountryPrefix({ currencyCode: 'EUR' }, '5512345678'), '5512345678');
});
