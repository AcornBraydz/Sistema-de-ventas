import test from "node:test";
import assert from "node:assert/strict";
import { buildLabelPrintHtml } from "../lib/labelPrint.ts";

test("buildLabelPrintHtml renders requested label count with escaped shop, name, and price", () => {
  const html = buildLabelPrintHtml({
    shopName: 'Palomitas <VIP>',
    productName: 'Palomitas Mantequilla & Sal',
    priceText: 'Mex$ 45.00',
    barcodeDataUrl: 'data:image/png;base64,AAA',
    copies: 12,
    layout: 'sheet',
  });

  assert.equal((html.match(/class="label"/g) ?? []).length, 12);
  assert.match(html, /Palomitas &lt;VIP&gt;/);
  assert.match(html, /Palomitas Mantequilla &amp; Sal/);
  assert.match(html, /Mex\$ 45\.00/);
  assert.match(html, /grid-template-columns: repeat\(3, 1fr\)/);
});

test("buildLabelPrintHtml uses 50x30mm thermal page size and clamps copy bounds", () => {
  const html = buildLabelPrintHtml({
    productName: 'Combo Duo',
    priceText: 'Mex$ 95.00',
    barcodeDataUrl: 'data:image/png;base64,BBB',
    copies: 500,
    layout: 'thermal',
  });

  assert.equal((html.match(/class="label"/g) ?? []).length, 100);
  assert.match(html, /size:\s*50mm 30mm/);
});
