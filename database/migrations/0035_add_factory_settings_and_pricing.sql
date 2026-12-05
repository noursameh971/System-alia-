-- Factory settings + automatic finished-piece pricing. Additive only.
-- See backend/src/modules/factory/fabric/pricing.service.ts.
--
-- Unit cost of a finished piece = (its cut's consumed-fabric cost [+ waste
-- cost if enabled] + expenses booked to that cut) / pieces cut
--   + the manufacturing rate for its product type.
-- Unit price = unit cost × (1 + markup %). Stock keeps a weighted average
-- of both; a delivery charges the brand quantity × unit price.

CREATE TABLE IF NOT EXISTS factory_settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  markup_percent NUMERIC(7, 2) NOT NULL DEFAULT 0 CHECK (markup_percent >= 0),
  rate_abaya NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rate_abaya >= 0),
  rate_casual NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rate_casual >= 0),
  rate_default NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (rate_default >= 0),
  include_waste_in_cost BOOLEAN NOT NULL DEFAULT TRUE,
  auto_charge_on_delivery BOOLEAN NOT NULL DEFAULT TRUE,
  low_stock_meters NUMERIC(10, 2) NOT NULL DEFAULT 50 CHECK (low_stock_meters >= 0),
  variance_tolerance_meters NUMERIC(10, 2) NOT NULL DEFAULT 0.5 CHECK (variance_tolerance_meters >= 0),
  label_factory_name VARCHAR(150) NOT NULL DEFAULT 'Factory',
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO factory_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;

ALTER TABLE garment_stock
  ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14, 2) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS unit_price NUMERIC(14, 2) NOT NULL DEFAULT 0;

ALTER TABLE garment_production_moves
  ADD COLUMN IF NOT EXISTS unit_cost NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS unit_price NUMERIC(14, 2);

ALTER TABLE garment_stock_movements
  ADD COLUMN IF NOT EXISTS unit_price NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS amount NUMERIC(14, 2),
  ADD COLUMN IF NOT EXISTS brand_transaction_id UUID REFERENCES brand_factory_transactions(id) ON DELETE SET NULL;
