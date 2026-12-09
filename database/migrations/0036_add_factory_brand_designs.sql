-- Factory-side design list per client brand, used to pick the model on a
-- cutting operation. Additive only: brand products (the brand workspace's
-- own catalog) are read as suggestions and never written from the factory.
CREATE TABLE IF NOT EXISTS factory_brand_designs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id UUID NOT NULL REFERENCES brands(id) ON DELETE RESTRICT,
  name VARCHAR(200) NOT NULL CHECK (length(btrim(name)) > 0),
  pattern_number VARCHAR(50),
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS factory_brand_designs_brand_name_key
  ON factory_brand_designs (brand_id, lower(btrim(name)));
