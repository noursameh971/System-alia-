-- Audit trail for admin corrections in the Factory module (who, when,
-- before / after), and the revert marker on cutting operations. Additive.
CREATE TABLE IF NOT EXISTS factory_audit_log (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entity_type VARCHAR(40) NOT NULL,
  entity_id UUID NOT NULL,
  entity_code VARCHAR(40),
  action VARCHAR(40) NOT NULL,
  reason TEXT,
  before JSONB,
  after JSONB,
  performed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_factory_audit_log_entity ON factory_audit_log (entity_type, entity_id, created_at);

ALTER TABLE cutting_operations
  ADD COLUMN IF NOT EXISTS reverted_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS reverted_by UUID REFERENCES users(id) ON DELETE SET NULL;
