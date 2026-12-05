import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import {
  factoryAttachments,
  factoryPurchaseInvoices,
  factorySupplierPayments,
  factorySuppliers,
  fabricRollTransactions,
  fabricRolls,
  users,
} from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { pgErrorCode } from "../../../utils/pgErrors.js";
import { METERS, MONEY, PRICE, fromUnits, multiply, num, sumUnits, toUnits } from "./decimal.js";
import type { Tx } from "./rollLedger.js";

// ---------------------------------------------------------------------------
// Suppliers
// ---------------------------------------------------------------------------

export interface SupplierInput {
  name: string;
  contactPerson?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
}

async function nextCode(tx: Tx | typeof db, sequence: string, prefix: string, width = 6): Promise<string> {
  const result = await tx.execute<{ seq: string }>(sql`select nextval(${sequence}::regclass) as seq`);
  return `${prefix}${String(Number(result.rows[0]!.seq)).padStart(width, "0")}`;
}
export { nextCode };

async function insertSupplier(tx: Tx | typeof db, input: SupplierInput, actorUserId: string) {
  try {
    const [row] = await tx
      .insert(factorySuppliers)
      .values({
        code: await nextCode(tx, "factory_supplier_code_seq", "SUP-", 4),
        name: input.name.trim(),
        contactPerson: input.contactPerson || null,
        phone: input.phone || null,
        address: input.address || null,
        notes: input.notes || null,
        createdBy: actorUserId,
      })
      .returning();
    return row!;
  } catch (err) {
    if (pgErrorCode(err) === "23505") throw ApiError.conflict(`A supplier named "${input.name.trim()}" already exists`);
    throw err;
  }
}

export async function createSupplier(input: SupplierInput, actorUserId: string) {
  return insertSupplier(db, input, actorUserId);
}

export async function updateSupplier(id: string, input: SupplierInput) {
  try {
    const [row] = await db
      .update(factorySuppliers)
      .set({
        name: input.name.trim(),
        contactPerson: input.contactPerson || null,
        phone: input.phone || null,
        address: input.address || null,
        notes: input.notes || null,
        updatedAt: new Date(),
      })
      .where(and(eq(factorySuppliers.id, id), isNull(factorySuppliers.deletedAt)))
      .returning();
    if (!row) throw ApiError.notFound("Supplier not found");
    return row;
  } catch (err) {
    if (pgErrorCode(err) === "23505") throw ApiError.conflict(`A supplier named "${input.name.trim()}" already exists`);
    throw err;
  }
}

/** Every supplier with its running account: purchases (invoice totals), payments, and what's still owed. */
export async function listSuppliers() {
  const rows = await db.execute<{
    id: string;
    code: string;
    name: string;
    contact_person: string | null;
    phone: string | null;
    address: string | null;
    notes: string | null;
    invoice_count: number;
    total_purchases: string;
    total_payments: string;
  }>(sql`
    select s.id, s.code, s.name, s.contact_person, s.phone, s.address, s.notes,
      (select count(*)::int from factory_purchase_invoices i where i.supplier_id = s.id and i.deleted_at is null) as invoice_count,
      coalesce((select sum(i.total) from factory_purchase_invoices i where i.supplier_id = s.id and i.deleted_at is null), 0)::text as total_purchases,
      coalesce((select sum(p.amount) from factory_supplier_payments p where p.supplier_id = s.id and p.deleted_at is null), 0)::text as total_payments
    from factory_suppliers s
    where s.deleted_at is null
    order by s.name
  `);
  return rows.rows.map((r) => ({
    id: r.id,
    code: r.code,
    name: r.name,
    contactPerson: r.contact_person,
    phone: r.phone,
    address: r.address,
    notes: r.notes,
    invoiceCount: r.invoice_count,
    totalPurchases: num(r.total_purchases),
    totalPayments: num(r.total_payments),
    balance: num(fromUnits(toUnits(r.total_purchases, MONEY) - toUnits(r.total_payments, MONEY), MONEY)),
  }));
}

export async function getSupplierDetail(id: string) {
  const suppliers = await listSuppliers();
  const supplier = suppliers.find((s) => s.id === id);
  if (!supplier) throw ApiError.notFound("Supplier not found");
  const [invoices, payments] = await Promise.all([listInvoices({ supplierId: id }), listSupplierPayments({ supplierId: id })]);
  return { ...supplier, invoices, payments };
}

// ---------------------------------------------------------------------------
// Purchase invoices + roll registration
// ---------------------------------------------------------------------------

export interface InvoiceRollInput {
  measurement1: number | string;
  measurement2?: number | string | null;
}

export interface CreateInvoiceInput {
  supplierId?: string;
  /** Creates the supplier on the fly (e.g. from an Excel import naming a new trader). */
  newSupplierName?: string;
  /** Phone for a supplier created on the fly (from an imported invoice). */
  newSupplierPhone?: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  fabricType: string;
  fabricDescription?: string | null;
  color?: string | null;
  unit?: string;
  pricePerUnit: number | string;
  additionalExpenses?: number | string;
  discount?: number | string;
  amountPaid?: number | string;
  paymentMethod?: string | null;
  notes?: string | null;
  attachmentId?: string | null;
  location?: string | null;
  rolls: InvoiceRollInput[];
}

/** Server-side totals — the client's preview numbers are never trusted. */
export function computeInvoiceTotals(input: Pick<CreateInvoiceInput, "pricePerUnit" | "additionalExpenses" | "discount" | "rolls">) {
  const rollLengths = input.rolls.map((roll) => toUnits(roll.measurement1, METERS) + toUnits(roll.measurement2 ?? 0, METERS));
  const totalQuantity = rollLengths.reduce((sum, length) => sum + length, 0n);
  const subtotal = multiply(totalQuantity, METERS, toUnits(input.pricePerUnit, PRICE), PRICE, MONEY);
  const total = subtotal + toUnits(input.additionalExpenses ?? 0, MONEY) - toUnits(input.discount ?? 0, MONEY);
  return { rollLengths, totalQuantity, subtotal, total };
}

/**
 * Registers a supplier invoice and every roll on it in ONE transaction:
 * each roll gets its own permanent code (ROLL-000123), its two original
 * measurements, its length (their sum), the invoice's price per metre, and
 * a `receipt` audit row. A down payment becomes a supplier payment.
 */
export async function createInvoice(input: CreateInvoiceInput, actorUserId: string) {
  if (input.rolls.length === 0) throw ApiError.badRequest("An invoice needs at least one roll");
  const totals = computeInvoiceTotals(input);
  if (totals.rollLengths.some((length) => length <= 0n)) throw ApiError.badRequest("Every roll needs a length greater than 0");
  if (totals.total < 0n) throw ApiError.badRequest("The discount can't be larger than the invoice value");
  const amountPaid = toUnits(input.amountPaid ?? 0, MONEY);
  if (amountPaid < 0n) throw ApiError.badRequest("Amount paid can't be negative");

  try {
    return await db.transaction(async (tx) => {
      let supplierId = input.supplierId;
      if (!supplierId) {
        if (!input.newSupplierName?.trim()) throw ApiError.badRequest("Choose a supplier or enter a new supplier's name");
        const [existing] = await tx
          .select({ id: factorySuppliers.id })
          .from(factorySuppliers)
          .where(and(sql`lower(${factorySuppliers.name}) = lower(${input.newSupplierName.trim()})`, isNull(factorySuppliers.deletedAt)));
        supplierId = existing?.id ?? (await insertSupplier(tx, { name: input.newSupplierName, phone: input.newSupplierPhone ?? null }, actorUserId)).id;
      } else {
        const [supplier] = await tx
          .select({ id: factorySuppliers.id })
          .from(factorySuppliers)
          .where(and(eq(factorySuppliers.id, supplierId), isNull(factorySuppliers.deletedAt)));
        if (!supplier) throw ApiError.badRequest("Supplier not found");
      }

      if (input.attachmentId) {
        const [linked] = await tx
          .select({ invoiceNumber: factoryPurchaseInvoices.invoiceNumber })
          .from(factoryPurchaseInvoices)
          .innerJoin(factoryAttachments, eq(factoryAttachments.id, factoryPurchaseInvoices.attachmentId))
          .where(
            and(
              isNull(factoryPurchaseInvoices.deletedAt),
              sql`${factoryAttachments.sha256} = (select sha256 from factory_attachments where id = ${input.attachmentId})`,
            ),
          )
          .limit(1);
        if (linked) throw ApiError.conflict(`This exact file was already imported as invoice ${linked.invoiceNumber}`);
      }

      const [invoice] = await tx
        .insert(factoryPurchaseInvoices)
        .values({
          supplierId,
          invoiceNumber: input.invoiceNumber.trim(),
          invoiceDate: input.invoiceDate,
          fabricType: input.fabricType.trim(),
          fabricDescription: input.fabricDescription || null,
          color: input.color?.trim() || null,
          unit: input.unit || "meter",
          pricePerUnit: fromUnits(toUnits(input.pricePerUnit, PRICE), PRICE),
          totalQuantity: fromUnits(totals.totalQuantity, METERS),
          subtotal: fromUnits(totals.subtotal, MONEY),
          additionalExpenses: fromUnits(toUnits(input.additionalExpenses ?? 0, MONEY), MONEY),
          discount: fromUnits(toUnits(input.discount ?? 0, MONEY), MONEY),
          total: fromUnits(totals.total, MONEY),
          notes: input.notes || null,
          attachmentId: input.attachmentId || null,
          createdBy: actorUserId,
        })
        .returning();

      const location = input.location?.trim() || "Raw Material Store";
      for (const [index, roll] of input.rolls.entries()) {
        const length = totals.rollLengths[index]!;
        const [created] = await tx
          .insert(fabricRolls)
          .values({
            rollCode: await nextCode(tx, "fabric_roll_code_seq", "ROLL-"),
            invoiceId: invoice!.id,
            supplierId,
            rollNumber: index + 1,
            fabricType: invoice!.fabricType,
            color: invoice!.color,
            description: invoice!.fabricDescription,
            measurement1: fromUnits(toUnits(roll.measurement1, METERS), METERS),
            measurement2: roll.measurement2 === null || roll.measurement2 === undefined || roll.measurement2 === "" ? null : fromUnits(toUnits(roll.measurement2, METERS), METERS),
            originalLength: fromUnits(length, METERS),
            onHandLength: fromUnits(length, METERS),
            pricePerMeter: invoice!.pricePerUnit,
            location,
            receivedDate: input.invoiceDate,
            createdBy: actorUserId,
          })
          .returning({ id: fabricRolls.id });
        await tx.insert(fabricRollTransactions).values({
          rollId: created!.id,
          movementType: "receipt",
          quantity: fromUnits(length, METERS),
          onHandBefore: "0",
          onHandAfter: fromUnits(length, METERS),
          invoiceId: invoice!.id,
          toLocation: location,
          notes: `Received on invoice ${invoice!.invoiceNumber}`,
          performedBy: actorUserId,
        });
      }

      if (amountPaid > 0n) {
        await tx.insert(factorySupplierPayments).values({
          supplierId,
          invoiceId: invoice!.id,
          amount: fromUnits(amountPaid, MONEY),
          paymentDate: input.invoiceDate,
          method: input.paymentMethod || null,
          notes: `Paid with invoice ${invoice!.invoiceNumber}`,
          createdBy: actorUserId,
        });
      }

      return invoice!;
    });
  } catch (err) {
    if (pgErrorCode(err) === "23505") throw ApiError.conflict(`Invoice ${input.invoiceNumber.trim()} is already registered for this supplier`);
    throw err;
  }
}

export interface InvoiceFilters {
  supplierId?: string;
  from?: string;
  to?: string;
}

export async function listInvoices(filters: InvoiceFilters = {}) {
  const rows = await db.execute<{
    id: string;
    invoice_number: string;
    invoice_date: string;
    supplier_id: string;
    supplier_name: string;
    fabric_type: string;
    color: string | null;
    unit: string;
    price_per_unit: string;
    total_quantity: string;
    subtotal: string;
    additional_expenses: string;
    discount: string;
    total: string;
    paid: string;
    roll_count: number;
    attachment_id: string | null;
    created_at: string;
  }>(sql`
    select i.id, i.invoice_number, i.invoice_date::text, i.supplier_id, s.name as supplier_name, i.fabric_type, i.color, i.unit,
      i.price_per_unit::text, i.total_quantity::text, i.subtotal::text, i.additional_expenses::text, i.discount::text, i.total::text,
      coalesce((select sum(p.amount) from factory_supplier_payments p where p.invoice_id = i.id and p.deleted_at is null), 0)::text as paid,
      (select count(*)::int from fabric_rolls r where r.invoice_id = i.id) as roll_count,
      i.attachment_id, i.created_at::text
    from factory_purchase_invoices i
    join factory_suppliers s on s.id = i.supplier_id
    where i.deleted_at is null
      ${filters.supplierId ? sql`and i.supplier_id = ${filters.supplierId}` : sql``}
      ${filters.from ? sql`and i.invoice_date >= ${filters.from}` : sql``}
      ${filters.to ? sql`and i.invoice_date <= ${filters.to}` : sql``}
    order by i.invoice_date desc, i.created_at desc
  `);
  return rows.rows.map((r) => ({
    id: r.id,
    invoiceNumber: r.invoice_number,
    invoiceDate: r.invoice_date,
    supplierId: r.supplier_id,
    supplierName: r.supplier_name,
    fabricType: r.fabric_type,
    color: r.color,
    unit: r.unit,
    pricePerUnit: num(r.price_per_unit),
    totalQuantity: num(r.total_quantity),
    subtotal: num(r.subtotal),
    additionalExpenses: num(r.additional_expenses),
    discount: num(r.discount),
    total: num(r.total),
    paid: num(r.paid),
    balance: num(fromUnits(toUnits(r.total, MONEY) - toUnits(r.paid, MONEY), MONEY)),
    rollCount: r.roll_count,
    attachmentId: r.attachment_id,
  }));
}

export async function getInvoiceDetail(id: string) {
  const [invoice] = await db
    .select({
      invoice: factoryPurchaseInvoices,
      supplierName: factorySuppliers.name,
      createdByName: users.fullName,
      attachmentName: factoryAttachments.filename,
    })
    .from(factoryPurchaseInvoices)
    .innerJoin(factorySuppliers, eq(factorySuppliers.id, factoryPurchaseInvoices.supplierId))
    .innerJoin(users, eq(users.id, factoryPurchaseInvoices.createdBy))
    .leftJoin(factoryAttachments, eq(factoryAttachments.id, factoryPurchaseInvoices.attachmentId))
    .where(and(eq(factoryPurchaseInvoices.id, id), isNull(factoryPurchaseInvoices.deletedAt)));
  if (!invoice) throw ApiError.notFound("Invoice not found");

  const [rolls, payments] = await Promise.all([
    db.select().from(fabricRolls).where(eq(fabricRolls.invoiceId, id)).orderBy(asc(fabricRolls.rollNumber)),
    listSupplierPayments({ invoiceId: id }),
  ]);
  const paid = sumUnits(payments.map((p) => p.amount), MONEY);
  return {
    ...invoice.invoice,
    supplierName: invoice.supplierName,
    createdByName: invoice.createdByName,
    attachmentName: invoice.attachmentName,
    paid: num(fromUnits(paid, MONEY)),
    balance: num(fromUnits(toUnits(invoice.invoice.total, MONEY) - paid, MONEY)),
    rolls,
    payments,
  };
}

/**
 * Voids an invoice entered by mistake — only while none of its rolls has
 * moved since it was received. Its rolls (never used) are removed with
 * their receipt rows; the invoice itself is soft-deleted for the record.
 */
export async function voidInvoice(id: string) {
  return db.transaction(async (tx) => {
    const rolls = await tx.select({ id: fabricRolls.id }).from(fabricRolls).where(eq(fabricRolls.invoiceId, id)).for("update");
    const rollIds = rolls.map((r) => r.id);
    if (rollIds.length > 0) {
      const [moved] = await tx
        .select({ id: fabricRollTransactions.id })
        .from(fabricRollTransactions)
        .where(and(inArray(fabricRollTransactions.rollId, rollIds), sql`${fabricRollTransactions.movementType} <> 'receipt'`))
        .limit(1);
      if (moved) throw ApiError.conflict("Some rolls on this invoice have already been used or adjusted, so it can't be voided");
      await tx.delete(fabricRollTransactions).where(inArray(fabricRollTransactions.rollId, rollIds));
      await tx.delete(fabricRolls).where(inArray(fabricRolls.id, rollIds));
    }
    await tx
      .update(factorySupplierPayments)
      .set({ deletedAt: new Date() })
      .where(and(eq(factorySupplierPayments.invoiceId, id), isNull(factorySupplierPayments.deletedAt)));
    const [voided] = await tx
      .update(factoryPurchaseInvoices)
      .set({ deletedAt: new Date() })
      .where(and(eq(factoryPurchaseInvoices.id, id), isNull(factoryPurchaseInvoices.deletedAt)))
      .returning({ id: factoryPurchaseInvoices.id });
    if (!voided) throw ApiError.notFound("Invoice not found");
    return { voided: true, removedRolls: rollIds.length };
  });
}

// ---------------------------------------------------------------------------
// Supplier payments
// ---------------------------------------------------------------------------

export interface SupplierPaymentInput {
  supplierId: string;
  invoiceId?: string | null;
  amount: number | string;
  paymentDate: string;
  method?: string | null;
  notes?: string | null;
}

export async function createSupplierPayment(input: SupplierPaymentInput, actorUserId: string) {
  if (input.invoiceId) {
    const [invoice] = await db
      .select({ supplierId: factoryPurchaseInvoices.supplierId })
      .from(factoryPurchaseInvoices)
      .where(and(eq(factoryPurchaseInvoices.id, input.invoiceId), isNull(factoryPurchaseInvoices.deletedAt)));
    if (!invoice || invoice.supplierId !== input.supplierId) throw ApiError.badRequest("That invoice doesn't belong to this supplier");
  }
  const [row] = await db
    .insert(factorySupplierPayments)
    .values({
      supplierId: input.supplierId,
      invoiceId: input.invoiceId || null,
      amount: fromUnits(toUnits(input.amount, MONEY), MONEY),
      paymentDate: input.paymentDate,
      method: input.method || null,
      notes: input.notes || null,
      createdBy: actorUserId,
    })
    .returning();
  return row!;
}

export async function deleteSupplierPayment(id: string) {
  const [row] = await db
    .update(factorySupplierPayments)
    .set({ deletedAt: new Date() })
    .where(and(eq(factorySupplierPayments.id, id), isNull(factorySupplierPayments.deletedAt)))
    .returning({ id: factorySupplierPayments.id });
  if (!row) throw ApiError.notFound("Payment not found");
  return { deleted: true };
}

export async function listSupplierPayments(filters: { supplierId?: string; invoiceId?: string; from?: string; to?: string } = {}) {
  const rows = await db
    .select({
      id: factorySupplierPayments.id,
      supplierId: factorySupplierPayments.supplierId,
      supplierName: factorySuppliers.name,
      invoiceId: factorySupplierPayments.invoiceId,
      invoiceNumber: factoryPurchaseInvoices.invoiceNumber,
      amount: factorySupplierPayments.amount,
      paymentDate: factorySupplierPayments.paymentDate,
      method: factorySupplierPayments.method,
      notes: factorySupplierPayments.notes,
      createdByName: users.fullName,
    })
    .from(factorySupplierPayments)
    .innerJoin(factorySuppliers, eq(factorySuppliers.id, factorySupplierPayments.supplierId))
    .innerJoin(users, eq(users.id, factorySupplierPayments.createdBy))
    .leftJoin(factoryPurchaseInvoices, eq(factoryPurchaseInvoices.id, factorySupplierPayments.invoiceId))
    .where(
      and(
        isNull(factorySupplierPayments.deletedAt),
        filters.supplierId ? eq(factorySupplierPayments.supplierId, filters.supplierId) : undefined,
        filters.invoiceId ? eq(factorySupplierPayments.invoiceId, filters.invoiceId) : undefined,
        filters.from ? sql`${factorySupplierPayments.paymentDate} >= ${filters.from}` : undefined,
        filters.to ? sql`${factorySupplierPayments.paymentDate} <= ${filters.to}` : undefined,
      ),
    )
    .orderBy(desc(factorySupplierPayments.paymentDate), desc(factorySupplierPayments.createdAt));
  return rows.map((r) => ({ ...r, amount: num(r.amount) }));
}
