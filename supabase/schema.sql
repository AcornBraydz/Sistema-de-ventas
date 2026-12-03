-- ============================================================================
-- NodeDR POS (Palomitas Gourmet) — Esquema Central en Supabase (PostgreSQL)
-- Arquitectura Híbrida:
--   * Nodo Local en sucursal: SQLite + POS offline-first + USB escpos
--   * Nube Central (Railway/VPS + Supabase): Consolidación multi-sucursal,
--     Webhooks 24/7 de Mercado Pago Point Smart 2, Facturapi CFDI 4.0 y /facturar
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- ----------------------------------------------------------------------------
-- Sucursales y terminales Point Smart 2 asignadas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS branches (
  id BIGSERIAL PRIMARY KEY,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  mp_device_id TEXT,
  last_sync_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_branches_mp_device_id ON branches (mp_device_id);

-- ----------------------------------------------------------------------------
-- Ventas consolidadas (cada venta genera un invoice_code PAL-XXXXXX único)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sales (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  branch_code TEXT NOT NULL DEFAULT 'LOCAL',
  local_invoice_id INTEGER,
  invoice_number TEXT NOT NULL,
  invoice_code TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('pending', 'completed', 'cancelled')),
  payment_method TEXT NOT NULL CHECK (payment_method IN ('cash', 'transfer', 'card')),
  payment_details JSONB NOT NULL DEFAULT '{}'::jsonb,
  mp_order_id TEXT,
  mp_payment_id TEXT,
  subtotal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  discount_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_amount NUMERIC(12, 2) NOT NULL,
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  change_due NUMERIC(12, 2) NOT NULL DEFAULT 0,
  currency_code TEXT NOT NULL DEFAULT 'MXN',
  customer_name TEXT,
  customer_phone TEXT,
  customer_rfc TEXT,
  cashier_name TEXT,
  invoice_id UUID,
  cfdi_status TEXT,
  cfdi_uuid TEXT,
  facturapi_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (branch_code, invoice_number)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sales_invoice_code ON sales (invoice_code);
CREATE INDEX IF NOT EXISTS idx_sales_branch_created_at ON sales (branch_code, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_sales_status ON sales (status);
CREATE INDEX IF NOT EXISTS idx_sales_mp_order_id ON sales (mp_order_id);
CREATE INDEX IF NOT EXISTS idx_sales_mp_payment_id ON sales (mp_payment_id);

-- ----------------------------------------------------------------------------
-- Partidas de cada venta (palomitas, claves SAT y tasas de IVA)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS sale_items (
  id BIGSERIAL PRIMARY KEY,
  sale_id UUID NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
  product_id INTEGER,
  name TEXT NOT NULL,
  barcode TEXT,
  sat_product_key TEXT NOT NULL DEFAULT '50192100',
  sat_unit_key TEXT NOT NULL DEFAULT 'H87',
  quantity NUMERIC(12, 3) NOT NULL,
  unit_price NUMERIC(12, 2) NOT NULL,
  tax_rate NUMERIC(6, 2) NOT NULL DEFAULT 0,
  tax_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total NUMERIC(12, 2) NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sale_items_sale_id ON sale_items (sale_id);

-- ----------------------------------------------------------------------------
-- Facturas CFDI 4.0 emitidas (vía POS o Portal Público de Autofacturación)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  sale_id UUID UNIQUE REFERENCES sales(id) ON DELETE SET NULL,
  invoice_code TEXT UNIQUE NOT NULL,
  facturapi_id TEXT UNIQUE NOT NULL,
  cfdi_uuid TEXT,
  rfc TEXT NOT NULL,
  legal_name TEXT NOT NULL,
  zip_code TEXT NOT NULL,
  tax_system TEXT NOT NULL,
  cfdi_use TEXT NOT NULL,
  email TEXT,
  payment_form TEXT NOT NULL,
  total NUMERIC(12, 2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'valid',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoices_rfc ON invoices (rfc);
CREATE INDEX IF NOT EXISTS idx_invoices_invoice_code ON invoices (invoice_code);

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'fk_sales_invoice_id'
  ) THEN
    ALTER TABLE sales
      ADD CONSTRAINT fk_sales_invoice_id
      FOREIGN KEY (invoice_id) REFERENCES invoices(id) ON DELETE SET NULL;
  END IF;
END $$;

-- ----------------------------------------------------------------------------
-- Bitácora idempotente de pagos / eventos webhook de Mercado Pago
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS order_payments (
  id BIGSERIAL PRIMARY KEY,
  sale_id UUID REFERENCES sales(id) ON DELETE SET NULL,
  mp_order_id TEXT,
  mp_payment_id TEXT UNIQUE NOT NULL,
  device_id TEXT,
  status TEXT NOT NULL,
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  card_last4 TEXT,
  card_brand TEXT,
  raw_payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_order_payments_mp_order_id ON order_payments (mp_order_id);

-- ----------------------------------------------------------------------------
-- Trigger automático updated_at
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_branches_updated_at ON branches;
CREATE TRIGGER trg_branches_updated_at BEFORE UPDATE ON branches
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_sales_updated_at ON sales;
CREATE TRIGGER trg_sales_updated_at BEFORE UPDATE ON sales
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

DROP TRIGGER IF EXISTS trg_order_payments_updated_at ON order_payments;
CREATE TRIGGER trg_order_payments_updated_at BEFORE UPDATE ON order_payments
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

ALTER TABLE public.sales ADD COLUMN IF NOT EXISTS source_updated_at TIMESTAMPTZ;
ALTER TABLE public.sales DROP CONSTRAINT IF EXISTS sales_payment_method_check;
ALTER TABLE public.sales ADD CONSTRAINT sales_payment_method_check
  CHECK (payment_method IN ('cash', 'transfer', 'card', 'mixed', 'other'));
ALTER TABLE public.sale_items ALTER COLUMN sat_product_key DROP DEFAULT;
ALTER TABLE public.sale_items ALTER COLUMN sat_product_key DROP NOT NULL;

-- The API is the authorization boundary. No browser role reads POS records.
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sale_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_payments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.branches, public.sales, public.sale_items, public.invoices, public.order_payments FROM anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime')
    AND NOT EXISTS (SELECT 1 FROM pg_publication_tables WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'sales')
  THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.sales;
  END IF;
END $$;

CREATE OR REPLACE FUNCTION public.pos_ingest_sales(branch_code_arg text, batch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  entry jsonb;
  incoming public.sales;
  target_id uuid;
  accepted jsonb := '[]'::jsonb;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.branches WHERE code = branch_code_arg) THEN
    RAISE EXCEPTION 'Unknown branch';
  END IF;
  FOR entry IN SELECT value FROM jsonb_array_elements(batch)
  LOOP
    incoming := jsonb_populate_record(NULL::public.sales, entry);
    target_id := NULL;
    -- Older installations assigned the cloud ID on the first upload.
    -- Preserve that ID and its CFDI/payment relations during the first replay.
    UPDATE public.sales
    SET source_updated_at = '-infinity'
    WHERE invoice_code = incoming.invoice_code
      AND branch_code = branch_code_arg
      AND local_invoice_id = incoming.local_invoice_id
      AND source_updated_at IS NULL;

    INSERT INTO public.sales (
      id, branch_code, local_invoice_id, invoice_code, invoice_number, status, payment_method,
      payment_details, subtotal, discount_amount, tax_amount, total_amount, amount_paid,
      change_due, currency_code, mp_order_id, mp_payment_id, created_at, source_updated_at
    )
    VALUES (
      incoming.id, branch_code_arg, incoming.local_invoice_id, incoming.invoice_code, incoming.invoice_number,
      incoming.status, incoming.payment_method, incoming.payment_details, incoming.subtotal,
      incoming.discount_amount, incoming.tax_amount, incoming.total_amount, incoming.amount_paid,
      incoming.change_due, incoming.currency_code, incoming.mp_order_id, incoming.mp_payment_id,
      incoming.created_at, incoming.source_updated_at
    )
    ON CONFLICT (invoice_code) DO UPDATE SET
      status = excluded.status,
      payment_method = excluded.payment_method,
      payment_details = excluded.payment_details,
      subtotal = excluded.subtotal,
      discount_amount = excluded.discount_amount,
      tax_amount = excluded.tax_amount,
      total_amount = excluded.total_amount,
      amount_paid = excluded.amount_paid,
      change_due = excluded.change_due,
      currency_code = excluded.currency_code,
      mp_order_id = excluded.mp_order_id,
      mp_payment_id = excluded.mp_payment_id,
      source_updated_at = excluded.source_updated_at
    WHERE sales.branch_code = branch_code_arg
      AND sales.local_invoice_id = incoming.local_invoice_id
      AND sales.source_updated_at < excluded.source_updated_at
    RETURNING id INTO target_id;

    IF target_id IS NOT NULL THEN
      DELETE FROM public.sale_items WHERE sale_id = target_id;
      INSERT INTO public.sale_items (
        sale_id, product_id, name, sat_product_key, quantity, unit_price, tax_rate, tax_amount, total
      )
      SELECT target_id, line.product_id, line.name, line.sat_product_key, line.quantity,
        line.unit_price, line.tax_rate, line.tax_amount, line.total
      FROM jsonb_populate_recordset(NULL::public.sale_items, entry->'items') AS line;
    ELSIF NOT EXISTS (
      SELECT 1 FROM public.sales
      WHERE invoice_code = incoming.invoice_code AND branch_code = branch_code_arg
        AND local_invoice_id = incoming.local_invoice_id
    ) THEN
      RAISE EXCEPTION 'Invoice code conflict';
    END IF;

    accepted := accepted || jsonb_build_array(incoming.id);
  END LOOP;
  UPDATE public.branches SET last_sync_at = now() WHERE code = branch_code_arg;
  RETURN accepted;
END;
$$;

REVOKE ALL ON FUNCTION public.pos_ingest_sales(text, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_ingest_sales(text, jsonb) TO service_role;

CREATE INDEX IF NOT EXISTS idx_sales_completed_created_at
  ON public.sales (created_at) WHERE status = 'completed';

CREATE OR REPLACE FUNCTION public.pos_daily_sales(from_day date, through_day date, timezone_arg text)
RETURNS TABLE(branch_code text, day date, revenue numeric, count bigint)
LANGUAGE sql STABLE
SET search_path = ''
AS $$
  SELECT s.branch_code, (s.created_at AT TIME ZONE timezone_arg)::date, sum(s.total_amount), count(*)
  FROM public.sales AS s
  WHERE s.status = 'completed'
    AND s.created_at >= (from_day::timestamp AT TIME ZONE timezone_arg)
    AND s.created_at < ((through_day + 1)::timestamp AT TIME ZONE timezone_arg)
  GROUP BY 1, 2
$$;

REVOKE ALL ON FUNCTION public.pos_daily_sales(date, date, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pos_daily_sales(date, date, text) TO service_role;

CREATE TABLE IF NOT EXISTS public.catalog_products (
  sku text PRIMARY KEY CHECK (sku ~ '^[A-Za-z0-9_-]{1,64}$'),
  barcode text NOT NULL UNIQUE,
  name text NOT NULL,
  category text,
  sat_product_key text CHECK (sat_product_key ~ '^[0-9]{8}$'),
  unit text,
  purchase_price numeric(12, 2) NOT NULL CHECK (purchase_price >= 0),
  selling_price numeric(12, 2) NOT NULL CHECK (selling_price >= 0),
  tax_rate numeric(5, 2) NOT NULL DEFAULT 0 CHECK (tax_rate BETWEEN 0 AND 100),
  updated_at timestamptz NOT NULL DEFAULT now()
);

DROP TRIGGER IF EXISTS trg_catalog_products_updated_at ON public.catalog_products;
CREATE TRIGGER trg_catalog_products_updated_at BEFORE UPDATE ON public.catalog_products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

ALTER TABLE public.catalog_products ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.catalog_products FROM anon, authenticated;

GRANT USAGE ON SCHEMA public TO service_role;
GRANT SELECT, INSERT, UPDATE ON public.branches, public.sales, public.invoices, public.order_payments TO service_role;
GRANT SELECT, INSERT, DELETE ON public.sale_items TO service_role;
GRANT SELECT ON public.catalog_products TO service_role;
GRANT USAGE ON SEQUENCE public.branches_id_seq, public.sale_items_id_seq, public.order_payments_id_seq TO service_role;
