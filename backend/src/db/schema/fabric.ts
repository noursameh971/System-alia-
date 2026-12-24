/**
 * Factory fabric ERP (migration 0034): suppliers -> purchase invoices ->
 * individual fabric rolls -> cutting -> production -> garment stock, plus
 * each brand's account with the factory. The raw SQL migration is the
 * enforced source (CHECK constraints, partial unique indexes); this file is
 * for typed query building.
 *
 * Raw fabric is shared factory stock — nothing here ties a roll to a brand.
 * A brand enters at cutting: every cutting operation, and everything
 * downstream of it, belongs to exactly one brand.
 */
import { boolean, check, customType, date, index, integer, jsonb, numeric, pgTable, text, timestamp, unique, uuid, varchar } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { brands } from "./brands.js";
import { orders } from "./orders.js";
import { users } from "./users.js";

const bytea = customType<{ data: Buffer }>({ dataType: () => "bytea" });

export const factoryAttachments = pgTable("factory_attachments", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  filename: varchar("filename", { length: 255 }).notNull(),
  contentType: varchar("content_type", { length: 120 }).notNull(),
  sizeBytes: integer("size_bytes").notNull(),
  sha256: varchar("sha256", { length: 64 }).notNull(),
  bytes: bytea("bytes").notNull(),
  uploadedBy: uuid("uploaded_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const factorySuppliers = pgTable("factory_suppliers", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  code: varchar("code", { length: 20 }).notNull().unique(),
  name: varchar("name", { length: 200 }).notNull(),
  contactPerson: varchar("contact_person", { length: 150 }),
  phone: varchar("phone", { length: 50 }),
  address: text("address"),
  notes: text("notes"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const factoryPurchaseInvoices = pgTable(
  "factory_purchase_invoices",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => factorySuppliers.id, { onDelete: "restrict" }),
    invoiceNumber: varchar("invoice_number", { length: 60 }).notNull(),
    invoiceDate: date("invoice_date").notNull(),
    fabricType: varchar("fabric_type", { length: 150 }).notNull(),
    fabricDescription: text("fabric_description"),
    color: varchar("color", { length: 80 }),
    unit: varchar("unit", { length: 20 }).notNull().default("meter"),
    pricePerUnit: numeric("price_per_unit", { precision: 14, scale: 4 }).notNull(),
    totalQuantity: numeric("total_quantity", { precision: 12, scale: 2 }).notNull(),
    subtotal: numeric("subtotal", { precision: 14, scale: 2 }).notNull(),
    additionalExpenses: numeric("additional_expenses", { precision: 14, scale: 2 }).notNull().default("0"),
    discount: numeric("discount", { precision: 14, scale: 2 }).notNull().default("0"),
    total: numeric("total", { precision: 14, scale: 2 }).notNull(),
    notes: text("notes"),
    attachmentId: uuid("attachment_id").references(() => factoryAttachments.id, { onDelete: "set null" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("ix_factory_purchase_invoices_date").on(table.invoiceDate)],
);

export const factorySupplierPayments = pgTable("factory_supplier_payments", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  supplierId: uuid("supplier_id")
    .notNull()
    .references(() => factorySuppliers.id, { onDelete: "restrict" }),
  invoiceId: uuid("invoice_id").references(() => factoryPurchaseInvoices.id, { onDelete: "restrict" }),
  amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
  paymentDate: date("payment_date").notNull(),
  method: varchar("method", { length: 40 }),
  notes: text("notes"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const ROLL_STATUSES = [
  "available",
  "reserved",
  "issued",
  "partially_consumed",
  "returned",
  "consumed",
  "damaged",
  "under_review",
] as const;
export type RollStatus = (typeof ROLL_STATUSES)[number];

export const fabricRolls = pgTable(
  "fabric_rolls",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    rollCode: varchar("roll_code", { length: 20 }).notNull().unique(),
    invoiceId: uuid("invoice_id")
      .notNull()
      .references(() => factoryPurchaseInvoices.id, { onDelete: "restrict" }),
    supplierId: uuid("supplier_id")
      .notNull()
      .references(() => factorySuppliers.id, { onDelete: "restrict" }),
    rollNumber: integer("roll_number").notNull(),
    fabricType: varchar("fabric_type", { length: 150 }).notNull(),
    color: varchar("color", { length: 80 }),
    description: text("description"),
    measurement1: numeric("measurement_1", { precision: 12, scale: 2 }).notNull(),
    measurement2: numeric("measurement_2", { precision: 12, scale: 2 }),
    originalLength: numeric("original_length", { precision: 12, scale: 2 }).notNull(),
    onHandLength: numeric("on_hand_length", { precision: 12, scale: 2 }).notNull(),
    issuedLength: numeric("issued_length", { precision: 12, scale: 2 }).notNull().default("0"),
    consumedLength: numeric("consumed_length", { precision: 12, scale: 2 }).notNull().default("0"),
    wasteLength: numeric("waste_length", { precision: 12, scale: 2 }).notNull().default("0"),
    adjustedOutLength: numeric("adjusted_out_length", { precision: 12, scale: 2 }).notNull().default("0"),
    pricePerMeter: numeric("price_per_meter", { precision: 14, scale: 4 }).notNull(),
    location: varchar("location", { length: 120 }).notNull().default("Raw Material Store"),
    status: varchar("status", { length: 30 }).$type<RollStatus>().notNull().default("available"),
    receivedDate: date("received_date").notNull(),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    unique("uq_fabric_rolls_invoice_number").on(table.invoiceId, table.rollNumber),
    index("ix_fabric_rolls_type_color").on(table.fabricType, table.color),
    index("ix_fabric_rolls_status").on(table.status),
  ],
);

export const cuttingOperations = pgTable(
  "cutting_operations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    code: varchar("code", { length: 20 }).notNull().unique(),
    kind: varchar("kind", { length: 10 }).$type<"bulk" | "order">().notNull(),
    cutDate: date("cut_date").notNull(),
    cutterName: varchar("cutter_name", { length: 150 }),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "restrict" }),
    productType: varchar("product_type", { length: 20 }).$type<"abaya" | "casual">(),
    model: varchar("model", { length: 150 }).notNull(),
    fabricType: varchar("fabric_type", { length: 150 }).notNull(),
    fabricColor: varchar("fabric_color", { length: 80 }),
    layers: integer("layers"),
    orderNumber: varchar("order_number", { length: 60 }),
    linkedOrderId: uuid("linked_order_id").references(() => orders.id, { onDelete: "set null" }),
    specialLength: varchar("special_length", { length: 120 }),
    adjustments: text("adjustments"),
    notes: text("notes"),
    status: varchar("status", { length: 20 }).$type<"issued" | "reconciled" | "cancelled">().notNull().default("issued"),
    discrepancyLength: numeric("discrepancy_length", { precision: 12, scale: 2 }).notNull().default("0"),
    discrepancyReason: text("discrepancy_reason"),
    approvedBy: uuid("approved_by").references(() => users.id, { onDelete: "restrict" }),
    reconciledAt: timestamp("reconciled_at", { withTimezone: true }),
    reconciledBy: uuid("reconciled_by").references(() => users.id, { onDelete: "restrict" }),
    importRowId: uuid("import_row_id"),
    /** Set when an admin reverted this closed cut (status becomes cancelled); see factory_audit_log. */
    revertedAt: timestamp("reverted_at", { withTimezone: true }),
    revertedBy: uuid("reverted_by").references(() => users.id, { onDelete: "set null" }),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ix_cutting_operations_date").on(table.cutDate),
    index("ix_cutting_operations_brand").on(table.brandId, table.cutDate),
  ],
);

export const cuttingRollAllocations = pgTable(
  "cutting_roll_allocations",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    cuttingId: uuid("cutting_id")
      .notNull()
      .references(() => cuttingOperations.id, { onDelete: "restrict" }),
    rollId: uuid("roll_id")
      .notNull()
      .references(() => fabricRolls.id, { onDelete: "restrict" }),
    startingLength: numeric("starting_length", { precision: 12, scale: 2 }).notNull(),
    issuedLength: numeric("issued_length", { precision: 12, scale: 2 }).notNull(),
    consumedLength: numeric("consumed_length", { precision: 12, scale: 2 }),
    returnedLength: numeric("returned_length", { precision: 12, scale: 2 }),
    wasteLength: numeric("waste_length", { precision: 12, scale: 2 }),
    discrepancyLength: numeric("discrepancy_length", { precision: 12, scale: 2 }).notNull().default("0"),
    pricePerMeter: numeric("price_per_meter", { precision: 14, scale: 4 }).notNull(),
    materialCost: numeric("material_cost", { precision: 14, scale: 2 }),
  },
  (table) => [unique("uq_cutting_roll_allocations").on(table.cuttingId, table.rollId), index("ix_cutting_roll_allocations_roll").on(table.rollId)],
);

export const GARMENT_SIZES = ["S", "M", "L", "XL", "XXL"] as const;
export type GarmentSize = (typeof GARMENT_SIZES)[number];

export const cuttingSizeQuantities = pgTable(
  "cutting_size_quantities",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    cuttingId: uuid("cutting_id")
      .notNull()
      .references(() => cuttingOperations.id, { onDelete: "cascade" }),
    /** Which of the cut's models these pieces are (see cuttingModels). */
    model: varchar("model", { length: 150 }).notNull(),
    color: varchar("color", { length: 80 }).notNull(),
    size: varchar("size", { length: 10 }).$type<GarmentSize>().notNull(),
    quantity: integer("quantity").notNull(),
  },
  (table) => [unique("uq_cutting_size_quantities").on(table.cuttingId, table.model, table.color, table.size)],
);

/** The models (designs) in one cut — usually one; see database/migrations/0037_add_multi_model_cuts.sql. */
export const cuttingModels = pgTable(
  "cutting_models",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    cuttingId: uuid("cutting_id")
      .notNull()
      .references(() => cuttingOperations.id, { onDelete: "cascade" }),
    model: varchar("model", { length: 150 }).notNull(),
    modelCode: varchar("model_code", { length: 50 }),
    /** Optional % of the cut's fabric cost carried by this model; used only when every model in the cut has one. */
    fabricShare: numeric("fabric_share", { precision: 5, scale: 2 }),
    sortOrder: integer("sort_order").notNull().default(0),
  },
  (table) => [unique("uq_cutting_models").on(table.cuttingId, table.model)],
);

export type RollMovementType = "receipt" | "issue" | "consume" | "return" | "waste" | "damage" | "adjustment" | "transfer" | "status";

export const fabricRollTransactions = pgTable(
  "fabric_roll_transactions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    rollId: uuid("roll_id")
      .notNull()
      .references(() => fabricRolls.id, { onDelete: "restrict" }),
    movementType: varchar("movement_type", { length: 20 }).$type<RollMovementType>().notNull(),
    quantity: numeric("quantity", { precision: 12, scale: 2 }).notNull(),
    onHandBefore: numeric("on_hand_before", { precision: 12, scale: 2 }).notNull(),
    onHandAfter: numeric("on_hand_after", { precision: 12, scale: 2 }).notNull(),
    invoiceId: uuid("invoice_id").references(() => factoryPurchaseInvoices.id, { onDelete: "restrict" }),
    cuttingId: uuid("cutting_id").references(() => cuttingOperations.id, { onDelete: "restrict" }),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "restrict" }),
    fromLocation: varchar("from_location", { length: 120 }),
    toLocation: varchar("to_location", { length: 120 }),
    notes: text("notes"),
    performedBy: uuid("performed_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("ix_fabric_roll_transactions_roll").on(table.rollId, table.createdAt),
    index("ix_fabric_roll_transactions_cutting").on(table.cuttingId),
  ],
);

export const garmentProductionBatches = pgTable("garment_production_batches", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  code: varchar("code", { length: 20 }).notNull().unique(),
  cuttingId: uuid("cutting_id")
    .notNull()
    .unique()
    .references(() => cuttingOperations.id, { onDelete: "restrict" }),
  brandId: uuid("brand_id")
    .notNull()
    .references(() => brands.id, { onDelete: "restrict" }),
  model: varchar("model", { length: 150 }).notNull(),
  fabricType: varchar("fabric_type", { length: 150 }).notNull(),
  responsible: varchar("responsible", { length: 150 }),
  notes: text("notes"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const PRODUCTION_STAGES = ["waiting", "in_production", "quality_control", "rework", "completed", "rejected"] as const;
export type ProductionStage = (typeof PRODUCTION_STAGES)[number];

export const garmentBatchLines = pgTable(
  "garment_batch_lines",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    batchId: uuid("batch_id")
      .notNull()
      .references(() => garmentProductionBatches.id, { onDelete: "cascade" }),
    model: varchar("model", { length: 150 }).notNull(),
    color: varchar("color", { length: 80 }).notNull(),
    size: varchar("size", { length: 10 }).notNull(),
    cutQuantity: integer("cut_quantity").notNull(),
    waiting: integer("waiting").notNull().default(0),
    inProduction: integer("in_production").notNull().default(0),
    qualityControl: integer("quality_control").notNull().default(0),
    rework: integer("rework").notNull().default(0),
    completed: integer("completed").notNull().default(0),
    rejected: integer("rejected").notNull().default(0),
  },
  (table) => [unique("uq_garment_batch_lines").on(table.batchId, table.model, table.color, table.size)],
);

export const garmentProductionMoves = pgTable(
  "garment_production_moves",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    lineId: uuid("line_id")
      .notNull()
      .references(() => garmentBatchLines.id, { onDelete: "restrict" }),
    fromStage: varchar("from_stage", { length: 20 }).$type<ProductionStage>().notNull(),
    toStage: varchar("to_stage", { length: 20 }).$type<ProductionStage>().notNull(),
    quantity: integer("quantity").notNull(),
    notes: text("notes"),
    unitCost: numeric("unit_cost", { precision: 14, scale: 2 }),
    unitPrice: numeric("unit_price", { precision: 14, scale: 2 }),
    performedBy: uuid("performed_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ix_garment_production_moves_created").on(table.createdAt)],
);

export const garmentStock = pgTable(
  "garment_stock",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "restrict" }),
    model: varchar("model", { length: 150 }).notNull(),
    fabricType: varchar("fabric_type", { length: 150 }).notNull(),
    color: varchar("color", { length: 80 }).notNull(),
    size: varchar("size", { length: 10 }).notNull(),
    quantity: integer("quantity").notNull().default(0),
    delivered: integer("delivered").notNull().default(0),
    // Weighted averages over everything that entered this line (migration 0035).
    unitCost: numeric("unit_cost", { precision: 14, scale: 2 }).notNull().default("0"),
    unitPrice: numeric("unit_price", { precision: 14, scale: 2 }).notNull().default("0"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [unique("uq_garment_stock").on(table.brandId, table.model, table.fabricType, table.color, table.size)],
);

export const garmentStockMovements = pgTable(
  "garment_stock_movements",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    stockId: uuid("stock_id")
      .notNull()
      .references(() => garmentStock.id, { onDelete: "restrict" }),
    movementType: varchar("movement_type", { length: 20 }).$type<"produced" | "delivered" | "adjustment">().notNull(),
    quantity: integer("quantity").notNull(),
    batchLineId: uuid("batch_line_id").references(() => garmentBatchLines.id, { onDelete: "restrict" }),
    unitPrice: numeric("unit_price", { precision: 14, scale: 2 }),
    amount: numeric("amount", { precision: 14, scale: 2 }),
    brandTransactionId: uuid("brand_transaction_id").references(() => brandFactoryTransactions.id, { onDelete: "set null" }),
    notes: text("notes"),
    performedBy: uuid("performed_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ix_garment_stock_movements_stock").on(table.stockId, table.createdAt)],
);

export const brandFactoryTransactions = pgTable(
  "brand_factory_transactions",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "restrict" }),
    kind: varchar("kind", { length: 20 }).$type<"invoice" | "payment" | "credit">().notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    transactionDate: date("transaction_date").notNull(),
    reference: varchar("reference", { length: 80 }),
    notes: text("notes"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("ix_brand_factory_transactions_brand").on(table.brandId, table.transactionDate)],
);

export const FACTORY_EXPENSE_CATEGORIES = ["labor", "cutting", "manufacturing", "transport", "packaging", "other"] as const;
export type FactoryExpenseCategory = (typeof FACTORY_EXPENSE_CATEGORIES)[number];

export const factoryExpenses = pgTable(
  "factory_expenses",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    category: varchar("category", { length: 20 }).$type<FactoryExpenseCategory>().notNull(),
    amount: numeric("amount", { precision: 14, scale: 2 }).notNull(),
    expenseDate: date("expense_date").notNull(),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "restrict" }),
    cuttingId: uuid("cutting_id").references(() => cuttingOperations.id, { onDelete: "restrict" }),
    description: text("description"),
    createdBy: uuid("created_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
  },
  (table) => [index("ix_factory_expenses_date").on(table.expenseDate)],
);

export const factoryImportJobs = pgTable("factory_import_jobs", {
  id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
  kind: varchar("kind", { length: 20 }).$type<"cutting_sheet">().notNull(),
  attachmentId: uuid("attachment_id")
    .notNull()
    .references(() => factoryAttachments.id, { onDelete: "restrict" }),
  status: varchar("status", { length: 20 }).$type<"pending" | "completed">().notNull().default("pending"),
  createdBy: uuid("created_by")
    .notNull()
    .references(() => users.id, { onDelete: "restrict" }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export type ImportRowStatus = "ready" | "review" | "duplicate" | "invalid" | "imported" | "skipped";

export const factoryImportRows = pgTable(
  "factory_import_rows",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    jobId: uuid("job_id")
      .notNull()
      .references(() => factoryImportJobs.id, { onDelete: "cascade" }),
    rowNumber: integer("row_number").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
    status: varchar("status", { length: 20 }).$type<ImportRowStatus>().notNull(),
    message: text("message"),
    cuttingId: uuid("cutting_id").references(() => cuttingOperations.id, { onDelete: "set null" }),
  },
  (table) => [unique("uq_factory_import_rows").on(table.jobId, table.rowNumber), index("ix_factory_import_rows_fingerprint").on(table.fingerprint)],
);

/** Singleton (id = 1): pricing rates, markup, thresholds and label text for the factory (migration 0035). */
export const factorySettings = pgTable(
  "factory_settings",
  {
    id: integer("id").primaryKey().default(1),
    markupPercent: numeric("markup_percent", { precision: 7, scale: 2 }).notNull().default("0"),
    rateAbaya: numeric("rate_abaya", { precision: 12, scale: 2 }).notNull().default("0"),
    rateCasual: numeric("rate_casual", { precision: 12, scale: 2 }).notNull().default("0"),
    rateDefault: numeric("rate_default", { precision: 12, scale: 2 }).notNull().default("0"),
    includeWasteInCost: boolean("include_waste_in_cost").notNull().default(true),
    autoChargeOnDelivery: boolean("auto_charge_on_delivery").notNull().default(true),
    lowStockMeters: numeric("low_stock_meters", { precision: 10, scale: 2 }).notNull().default("50"),
    varianceToleranceMeters: numeric("variance_tolerance_meters", { precision: 10, scale: 2 }).notNull().default("0.5"),
    labelFactoryName: varchar("label_factory_name", { length: 150 }).notNull().default("Factory"),
    updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check("factory_settings_id_check", sql`${table.id} = 1`)],
);

/** Admin corrections in the Factory module: who, when, before / after. */
export const factoryAuditLog = pgTable(
  "factory_audit_log",
  {
    id: uuid("id").primaryKey().default(sql`gen_random_uuid()`),
    entityType: varchar("entity_type", { length: 40 }).notNull(),
    entityId: uuid("entity_id").notNull(),
    entityCode: varchar("entity_code", { length: 40 }),
    action: varchar("action", { length: 40 }).notNull(),
    reason: text("reason"),
    before: jsonb("before"),
    after: jsonb("after"),
    performedBy: uuid("performed_by")
      .notNull()
      .references(() => users.id, { onDelete: "restrict" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index("ix_factory_audit_log_entity").on(table.entityType, table.entityId, table.createdAt)],
);
