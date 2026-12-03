require('./runtime');
const { z } = require('zod');

const optional = (schema) => z.preprocess((value) => value === '' ? undefined : value, schema.optional());
const httpsUrl = z.url({ protocol: /^https$/ }).transform((value) => value.replace(/\/+$/, ''));
const branchCode = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const env = z.object({
  APP_MODE: z.enum(['store_local', 'cloud_central']).default('store_local'),
  BRANCH_CODE: optional(branchCode),
  CLOUD_SYNC_CATALOG: optional(z.enum(['true', 'false'])),
  INVOICE_CODE_PREFIX: optional(z.string().regex(/^[A-Z]{2,8}$/)),
  CLOUD_SYNC_URL: optional(httpsUrl),
  POS_SETUP_TOKEN: optional(z.string().trim().min(32).max(200)),
  SYNC_API_SECRET: optional(z.string().min(32)),
  PUBLIC_PORTAL_URL: optional(httpsUrl),
  MERCADOPAGO_ACCESS_TOKEN: optional(z.string().min(1)),
  MERCADOPAGO_WEBHOOK_SECRET: optional(z.string().min(1)),
  FACTURAPI_API_KEY: optional(z.string().min(1)),
  SUPABASE_URL: optional(httpsUrl),
  SUPABASE_SERVICE_ROLE_KEY: optional(z.string().min(1)),
}).parse(process.env);

module.exports = { env, branchCode };
