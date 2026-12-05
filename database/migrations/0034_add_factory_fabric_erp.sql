-- Factory fabric ERP: suppliers -> purchase invoices -> individual fabric
-- rolls (QR) -> cutting (bulk + order) -> production -> garment stock, with
-- per-brand factory ledgers. Purely additive: no existing table changes.
-- See backend/src/db/schema/fabric.ts and backend/src/modules/factory/fabric/.
--
-- Shape follows the rest of the schema: running balances on the roll row,
-- kept in sync with an append-only transaction ledger in the same database
-- transaction, plus CHECK constraints so a balance can never go negative.
-- Lengths are metres at 2 dp, money at 2 dp, prices per metre at 4 dp.

CREATE SEQUENCE IF NOT EXISTS factory_supplier_code_seq;
CREATE SEQUENCE IF NOT EXISTS fabric_roll_code_seq;
CREATE SEQUENCE IF NOT EXISTS cutting_operation_code_seq;
CREATE SEQUENCE IF NOT EXISTS production_batch_code_seq;

-- Original files (supplier Excel invoices, worker sheets) kept in the DB
-- rather than on local disk: the API host's disk doesn't survive redeploys.
CREATE TABLE IF NOT EXISTS factory_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  filename VARCHAR(255) NOT NULL,
  content_type VARCHAR(120) NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 VARCHAR(64) NOT NULL,
  bytes BYTEA NOT NULL,
  uploaded_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_factory_attachments_sha256 ON factory_attachments(sha256);

CREATE TABLE IF NOT EXISTS factory_suppliers (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(20) NOT NULL UNIQUE,
  name VARCHAR(200) NOT NULL,
  contact_person VARCHAR(150),
  phone VARCHAR(50),
  address TEXT,
  notes TEXT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_suppliers_name ON factory_suppliers(lower(name)) WHERE deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS factory_purchase_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id UUID NOT NULL REFERENCES factory_suppliers(id) ON DELETE RESTRICT,
  invoice_number VARCHAR(60) NOT NULL,
  invoice_date DATE NOT NULL,
  fabric_type VARCHAR(150) NOT NULL,
  fabric_description TEXT,
  color VARCHAR(80),
  unit VARCHAR(20) NOT NULL DEFAULT 'meter',
  price_per_unit NUMERIC(14, 4) NOT NULL CHECK (price_per_unit >= 0),
  total_quantity NUMERIC(12, 2) NOT NULL CHECK (total_quantity >= 0),
  subtotal NUMERIC(14, 2) NOT NULL CHECK (subtotal >= 0),
  additional_expenses NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (additional_expenses >= 0),
  discount NUMERIC(14, 2) NOT NULL DEFAULT 0 CHECK (discount >= 0),
  total NUMERIC(14, 2) NOT NULL CHECK (total >= 0),
  notes TEXT,
  attachment_id UUID REFERENCES factory_attachments(id) ON DELETE SET NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
-- Duplicate-invoice guard: one live invoice per (supplier, number).
CREATE UNIQUE INDEX IF NOT EXISTS uq_factory_purchase_invoices_number
  ON factory_purchase_invoices(supplier_id, lower(invoice_number)) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS ix_factory_purchase_invoices_date ON factory_purchase_invoices(invoice_date);

CREATE TABLE IF NOT EXISTS factory_supplier_payments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  supplier_id UUID NOT NULL REFERENCES factory_suppliers(id) ON DELETE RESTRICT,
  invoice_id UUID REFERENCES factory_purchase_invoices(id) ON DELETE RESTRICT,
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  payment_date DATE NOT NULL,
  method VARCHAR(40),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_factory_supplier_payments_supplier ON factory_supplier_payments(supplier_id, payment_date);

-- One row per physical roll (toob). Balances: original = on_hand + issued +
-- consumed + waste + adjusted_out, where adjusted_out covers damage and
-- approved discrepancies. Every change is mirrored in fabric_roll_transactions.
CREATE TABLE IF NOT EXISTS fabric_rolls (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  roll_code VARCHAR(20) NOT NULL UNIQUE,
  invoice_id UUID NOT NULL REFERENCES factory_purchase_invoices(id) ON DELETE RESTRICT,
  supplier_id UUID NOT NULL REFERENCES factory_suppliers(id) ON DELETE RESTRICT,
  roll_number INTEGER NOT NULL,
  fabric_type VARCHAR(150) NOT NULL,
  color VARCHAR(80),
  description TEXT,
  measurement_1 NUMERIC(12, 2) NOT NULL CHECK (measurement_1 >= 0),
  measurement_2 NUMERIC(12, 2) CHECK (measurement_2 >= 0),
  original_length NUMERIC(12, 2) NOT NULL CHECK (original_length > 0),
  on_hand_length NUMERIC(12, 2) NOT NULL CHECK (on_hand_length >= 0),
  issued_length NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (issued_length >= 0),
  consumed_length NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (consumed_length >= 0),
  waste_length NUMERIC(12, 2) NOT NULL DEFAULT 0 CHECK (waste_length >= 0),
  adjusted_out_length NUMERIC(12, 2) NOT NULL DEFAULT 0,
  price_per_meter NUMERIC(14, 4) NOT NULL CHECK (price_per_meter >= 0),
  location VARCHAR(120) NOT NULL DEFAULT 'Raw Material Store',
  status VARCHAR(30) NOT NULL DEFAULT 'available' CHECK (status IN (
    'available', 'reserved', 'issued', 'partially_consumed', 'returned', 'consumed', 'damaged', 'under_review'
  )),
  received_date DATE NOT NULL,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_fabric_rolls_invoice_number UNIQUE (invoice_id, roll_number),
  CONSTRAINT chk_fabric_rolls_balance CHECK (
    original_length = on_hand_length + issued_length + consumed_length + waste_length + adjusted_out_length
  )
);
CREATE INDEX IF NOT EXISTS ix_fabric_rolls_type_color ON fabric_rolls(fabric_type, color);
CREATE INDEX IF NOT EXISTS ix_fabric_rolls_status ON fabric_rolls(status);

CREATE TABLE IF NOT EXISTS cutting_operations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(20) NOT NULL UNIQUE,
  kind VARCHAR(10) NOT NULL CHECK (kind IN ('bulk', 'order')),
  cut_date DATE NOT NULL,
  cutter_name VARCHAR(150),
  brand_id UUID NOT NULL REFERENCES brands(id) ON DELETE RESTRICT,
  product_type VARCHAR(20) CHECK (product_type IN ('abaya', 'casual')),
  model VARCHAR(150) NOT NULL,
  fabric_type VARCHAR(150) NOT NULL,
  fabric_color VARCHAR(80),
  layers INTEGER CHECK (layers >= 0),
  -- Order cutting
  order_number VARCHAR(60),
  linked_order_id UUID REFERENCES orders(id) ON DELETE SET NULL,
  special_length VARCHAR(120),
  adjustments TEXT,
  notes TEXT,
  status VARCHAR(20) NOT NULL DEFAULT 'issued' CHECK (status IN ('issued', 'reconciled', 'cancelled')),
  -- Filled in when reconciled
  discrepancy_length NUMERIC(12, 2) NOT NULL DEFAULT 0,
  discrepancy_reason TEXT,
  approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  reconciled_at TIMESTAMPTZ,
  reconciled_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  import_row_id UUID,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_cutting_operations_date ON cutting_operations(cut_date);
CREATE INDEX IF NOT EXISTS ix_cutting_operations_brand ON cutting_operations(brand_id, cut_date);

-- Which rolls fed which cutting operation, and what happened to every metre issued.
CREATE TABLE IF NOT EXISTS cutting_roll_allocations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cutting_id UUID NOT NULL REFERENCES cutting_operations(id) ON DELETE RESTRICT,
  roll_id UUID NOT NULL REFERENCES fabric_rolls(id) ON DELETE RESTRICT,
  starting_length NUMERIC(12, 2) NOT NULL,
  issued_length NUMERIC(12, 2) NOT NULL CHECK (issued_length > 0),
  consumed_length NUMERIC(12, 2) CHECK (consumed_length >= 0),
  returned_length NUMERIC(12, 2) CHECK (returned_length >= 0),
  waste_length NUMERIC(12, 2) CHECK (waste_length >= 0),
  discrepancy_length NUMERIC(12, 2) NOT NULL DEFAULT 0,
  price_per_meter NUMERIC(14, 4) NOT NULL,
  material_cost NUMERIC(14, 2),
  CONSTRAINT uq_cutting_roll_allocations UNIQUE (cutting_id, roll_id)
);
CREATE INDEX IF NOT EXISTS ix_cutting_roll_allocations_roll ON cutting_roll_allocations(roll_id);

CREATE TABLE IF NOT EXISTS cutting_size_quantities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cutting_id UUID NOT NULL REFERENCES cutting_operations(id) ON DELETE CASCADE,
  color VARCHAR(80) NOT NULL,
  size VARCHAR(10) NOT NULL CHECK (size IN ('S', 'M', 'L', 'XL', 'XXL')),
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  CONSTRAINT uq_cutting_size_quantities UNIQUE (cutting_id, color, size)
);

-- Append-only audit of every roll movement: before/after on-hand snapshot,
-- the source (invoice / cutting operation) and the brand it served.
CREATE TABLE IF NOT EXISTS fabric_roll_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  roll_id UUID NOT NULL REFERENCES fabric_rolls(id) ON DELETE RESTRICT,
  movement_type VARCHAR(20) NOT NULL CHECK (movement_type IN (
    'receipt', 'issue', 'consume', 'return', 'waste', 'damage', 'adjustment', 'transfer', 'status'
  )),
  quantity NUMERIC(12, 2) NOT NULL,
  on_hand_before NUMERIC(12, 2) NOT NULL,
  on_hand_after NUMERIC(12, 2) NOT NULL,
  invoice_id UUID REFERENCES factory_purchase_invoices(id) ON DELETE RESTRICT,
  cutting_id UUID REFERENCES cutting_operations(id) ON DELETE RESTRICT,
  brand_id UUID REFERENCES brands(id) ON DELETE RESTRICT,
  from_location VARCHAR(120),
  to_location VARCHAR(120),
  notes TEXT,
  performed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_fabric_roll_transactions_roll ON fabric_roll_transactions(roll_id, created_at);
CREATE INDEX IF NOT EXISTS ix_fabric_roll_transactions_cutting ON fabric_roll_transactions(cutting_id);

-- One batch per cutting operation (unique), so cut output can't enter production twice.
CREATE TABLE IF NOT EXISTS garment_production_batches (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  code VARCHAR(20) NOT NULL UNIQUE,
  cutting_id UUID NOT NULL UNIQUE REFERENCES cutting_operations(id) ON DELETE RESTRICT,
  brand_id UUID NOT NULL REFERENCES brands(id) ON DELETE RESTRICT,
  model VARCHAR(150) NOT NULL,
  fabric_type VARCHAR(150) NOT NULL,
  responsible VARCHAR(150),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per colour/size, each garment sits in exactly one stage column, so the
-- sum is always the cut quantity: moving between stages can't double count.
CREATE TABLE IF NOT EXISTS garment_batch_lines (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  batch_id UUID NOT NULL REFERENCES garment_production_batches(id) ON DELETE CASCADE,
  color VARCHAR(80) NOT NULL,
  size VARCHAR(10) NOT NULL,
  cut_quantity INTEGER NOT NULL CHECK (cut_quantity >= 0),
  waiting INTEGER NOT NULL DEFAULT 0 CHECK (waiting >= 0),
  in_production INTEGER NOT NULL DEFAULT 0 CHECK (in_production >= 0),
  quality_control INTEGER NOT NULL DEFAULT 0 CHECK (quality_control >= 0),
  rework INTEGER NOT NULL DEFAULT 0 CHECK (rework >= 0),
  completed INTEGER NOT NULL DEFAULT 0 CHECK (completed >= 0),
  rejected INTEGER NOT NULL DEFAULT 0 CHECK (rejected >= 0),
  CONSTRAINT uq_garment_batch_lines UNIQUE (batch_id, color, size),
  CONSTRAINT chk_garment_batch_lines_total CHECK (
    cut_quantity = waiting + in_production + quality_control + rework + completed + rejected
  )
);

CREATE TABLE IF NOT EXISTS garment_production_moves (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  line_id UUID NOT NULL REFERENCES garment_batch_lines(id) ON DELETE RESTRICT,
  from_stage VARCHAR(20) NOT NULL,
  to_stage VARCHAR(20) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  notes TEXT,
  performed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_garment_production_moves_created ON garment_production_moves(created_at);

-- Finished garments per brand. Separate from the SKU-based finished_goods
-- (BOM/work-order flow): this is keyed by what comes off the cutting table.
CREATE TABLE IF NOT EXISTS garment_stock (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id UUID NOT NULL REFERENCES brands(id) ON DELETE RESTRICT,
  model VARCHAR(150) NOT NULL,
  fabric_type VARCHAR(150) NOT NULL,
  color VARCHAR(80) NOT NULL,
  size VARCHAR(10) NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  delivered INTEGER NOT NULL DEFAULT 0 CHECK (delivered >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_garment_stock UNIQUE (brand_id, model, fabric_type, color, size)
);

CREATE TABLE IF NOT EXISTS garment_stock_movements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  stock_id UUID NOT NULL REFERENCES garment_stock(id) ON DELETE RESTRICT,
  movement_type VARCHAR(20) NOT NULL CHECK (movement_type IN ('produced', 'delivered', 'adjustment')),
  quantity INTEGER NOT NULL,
  batch_line_id UUID REFERENCES garment_batch_lines(id) ON DELETE RESTRICT,
  notes TEXT,
  performed_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_garment_stock_movements_stock ON garment_stock_movements(stock_id, created_at);

-- Each brand's account with the factory: what it was invoiced and what it paid.
CREATE TABLE IF NOT EXISTS brand_factory_transactions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  brand_id UUID NOT NULL REFERENCES brands(id) ON DELETE RESTRICT,
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('invoice', 'payment', 'credit')),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  transaction_date DATE NOT NULL,
  reference VARCHAR(80),
  notes TEXT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_brand_factory_transactions_brand ON brand_factory_transactions(brand_id, transaction_date);

CREATE TABLE IF NOT EXISTS factory_expenses (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  category VARCHAR(20) NOT NULL CHECK (category IN ('labor', 'cutting', 'manufacturing', 'transport', 'packaging', 'other')),
  amount NUMERIC(14, 2) NOT NULL CHECK (amount > 0),
  expense_date DATE NOT NULL,
  brand_id UUID REFERENCES brands(id) ON DELETE RESTRICT,
  cutting_id UUID REFERENCES cutting_operations(id) ON DELETE RESTRICT,
  description TEXT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS ix_factory_expenses_date ON factory_expenses(expense_date);

-- Worker cutting-sheet imports: nothing touches inventory until a row is approved.
CREATE TABLE IF NOT EXISTS factory_import_jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  kind VARCHAR(20) NOT NULL CHECK (kind IN ('cutting_sheet')),
  attachment_id UUID NOT NULL REFERENCES factory_attachments(id) ON DELETE RESTRICT,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS factory_import_rows (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  job_id UUID NOT NULL REFERENCES factory_import_jobs(id) ON DELETE CASCADE,
  row_number INTEGER NOT NULL,
  data JSONB NOT NULL,
  fingerprint VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL CHECK (status IN ('ready', 'review', 'duplicate', 'invalid', 'imported', 'skipped')),
  message TEXT,
  cutting_id UUID REFERENCES cutting_operations(id) ON DELETE SET NULL,
  CONSTRAINT uq_factory_import_rows UNIQUE (job_id, row_number)
);
CREATE INDEX IF NOT EXISTS ix_factory_import_rows_fingerprint ON factory_import_rows(fingerprint);
