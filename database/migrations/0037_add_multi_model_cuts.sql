-- Several models (designs) in one cutting operation. Additive and
-- backfilled: every existing cut becomes a one-model cut with its current
-- model, so single-model behaviour (and pricing) is unchanged.
--
-- cutting_models: the models in a cut, with the design's code and an
-- optional fabric share (%). When every model in a cut has a share
-- (summing to 100), the cut's fabric + waste + expenses are split by those
-- shares; otherwise the cost is split evenly per piece, as before.
CREATE TABLE IF NOT EXISTS cutting_models (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cutting_id UUID NOT NULL REFERENCES cutting_operations(id) ON DELETE CASCADE,
  model VARCHAR(150) NOT NULL CHECK (length(btrim(model)) > 0),
  model_code VARCHAR(50),
  fabric_share NUMERIC(5, 2) CHECK (fabric_share IS NULL OR (fabric_share > 0 AND fabric_share <= 100)),
  sort_order INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT uq_cutting_models UNIQUE (cutting_id, model)
);
INSERT INTO cutting_models (cutting_id, model)
SELECT c.id, c.model FROM cutting_operations c
WHERE NOT EXISTS (SELECT 1 FROM cutting_models m WHERE m.cutting_id = c.id);

ALTER TABLE cutting_size_quantities ADD COLUMN IF NOT EXISTS model VARCHAR(150);
UPDATE cutting_size_quantities q SET model = c.model FROM cutting_operations c WHERE c.id = q.cutting_id AND q.model IS NULL;
ALTER TABLE cutting_size_quantities ALTER COLUMN model SET NOT NULL;
ALTER TABLE cutting_size_quantities DROP CONSTRAINT IF EXISTS uq_cutting_size_quantities;
ALTER TABLE cutting_size_quantities ADD CONSTRAINT uq_cutting_size_quantities UNIQUE (cutting_id, model, color, size);

ALTER TABLE garment_batch_lines ADD COLUMN IF NOT EXISTS model VARCHAR(150);
UPDATE garment_batch_lines l SET model = b.model FROM garment_production_batches b WHERE b.id = l.batch_id AND l.model IS NULL;
ALTER TABLE garment_batch_lines ALTER COLUMN model SET NOT NULL;
ALTER TABLE garment_batch_lines DROP CONSTRAINT IF EXISTS uq_garment_batch_lines;
ALTER TABLE garment_batch_lines ADD CONSTRAINT uq_garment_batch_lines UNIQUE (batch_id, model, color, size);
