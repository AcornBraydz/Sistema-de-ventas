const { z } = require('zod');

const money = z.number().min(-9999999999).max(9999999999);
const orderId = z.string().regex(/^[\w-]{1,120}$/);
const item = z.object({
  product_id: z.number().int().positive(),
  name: z.string().min(1).max(500),
  sat_product_key: z.string().regex(/^\d{8}$/).nullable(),
  quantity: z.number().positive().max(999999999),
  unit_price: money,
  tax_rate: z.number().min(0).max(9999),
  tax_amount: money,
  total: money,
});
const sale = z.object({
  id: z.uuidv4(),
  local_invoice_id: z.number().int().positive(),
  invoice_code: z.string().regex(/^[A-Z0-9-]{6,24}$/),
  invoice_number: z.string().min(1).max(120),
  status: z.enum(['pending', 'completed', 'cancelled']),
  payment_method: z.enum(['cash', 'transfer', 'card', 'mixed', 'other']),
  payment_details: z.record(z.string(), z.unknown()),
  subtotal: money,
  discount_amount: money,
  tax_amount: money,
  total_amount: money,
  amount_paid: money,
  change_due: money,
  currency_code: z.string().regex(/^[A-Z]{3}$/),
  mp_order_id: orderId.nullable(),
  mp_payment_id: orderId.nullable(),
  created_at: z.iso.datetime(),
  source_updated_at: z.iso.datetime(),
  items: z.array(item).max(1000),
});

const payment = z.object({
  mp_order_id: orderId,
  mp_payment_id: orderId,
  card_last4: z.string().regex(/^\d{4}$/).nullable(),
  card_brand: z.string().max(100).nullable(),
  amount: z.number().nonnegative(),
});

const sku = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const catalogProduct = z.object({
  sku,
  barcode: z.string().min(1).max(128),
  name: z.string().min(1).max(200),
  category: z.string().max(100).nullable(),
  sat_product_key: z.string().regex(/^\d{8}$/).nullable(),
  unit: z.string().max(12).nullable(),
  purchase_price: money.min(0),
  selling_price: money.min(0),
  tax_rate: z.number().min(0).max(100),
});

module.exports = { sale, payment, orderId, sku, catalogProduct };
