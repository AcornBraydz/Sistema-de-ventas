INSERT INTO public.branches (code, name)
VALUES ('CENTRO', 'Sucursal Centro'), ('PLAZA', 'Sucursal Plaza')
ON CONFLICT (code) DO NOTHING;

WITH flavors (category, code, name) AS (
  VALUES
    ('Dulces y frutales', 'CARAMELO', 'Caramelo'),
    ('Dulces y frutales', 'CHICLE', 'Chicle'),
    ('Dulces y frutales', 'ARCOIRIS', 'Arcoíris'),
    ('Dulces y frutales', 'FRESAS-CON-CREMA', 'Fresas con Crema'),
    ('Dulces y frutales', 'ALGODON-DE-AZUCAR', 'Algodón de Azúcar'),
    ('Dulces y frutales', 'MANZANA-VERDE-CON-CHILE', 'Manzana Verde con Chile'),
    ('Gourmet', 'MIX-CHICAGO', 'Mix Chicago'),
    ('Gourmet', 'OREO', 'Oreo'),
    ('Gourmet', 'MAZAPAN', 'Mazapán'),
    ('Gourmet', 'CHOCOLATE', 'Chocolate'),
    ('Saladas', 'MANTEQUILLA', 'Mantequilla'),
    ('Saladas', 'QUESO-CHEDDAR', 'Queso Cheddar'),
    ('Saladas', 'JALAPENO', 'Jalapeño'),
    ('Picositas', 'TAJIN', 'Tajín'),
    ('Picositas', 'FUEGO', 'Fuego'),
    ('Picositas', 'SALSAS-NEGRAS', 'Salsas Negras'),
    ('Picositas', 'CHAMOY-CON-MIGUELITO', 'Chamoy con Miguelito')
), sizes (code, name, price) AS (
  VALUES ('CH', 'Chica', 35), ('ME', 'Mediana', 55), ('GR', 'Grande', 75), ('CU', 'Cubeta', 115)
), products (sku, name, category, price) AS (
  SELECT 'PAL-' || f.code || '-' || s.code, f.name || ' · ' || s.name, f.category, s.price
  FROM flavors AS f CROSS JOIN sizes AS s
  UNION ALL VALUES
    ('PAL-MAYOREO-30', '30 bolsas de 50 g', 'Mayoreo', 450),
    ('PAL-MAYOREO-50', '50 bolsas de 50 g', 'Mayoreo', 700),
    ('PAL-MAYOREO-100', '100 bolsas de 50 g', 'Mayoreo', 1300),
    ('PAL-MAYOREO-1KG', 'Bolsa de 1 kg', 'Mayoreo', 225)
)
INSERT INTO public.catalog_products (sku, barcode, name, category, sat_product_key, unit, purchase_price, selling_price)
SELECT sku, sku, name, category, '50192100', 'PCS', 0, price FROM products
ON CONFLICT (sku) DO NOTHING;
