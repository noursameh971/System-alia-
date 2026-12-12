import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { brandFactoryTransactions, brands, cuttingOperations, factoryExpenses, users, type FactoryExpenseCategory } from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { businessDate } from "../../../utils/businessDate.js";
import { MONEY, fromUnits, num, toUnits } from "./decimal.js";

// ---------------------------------------------------------------------------
// Brand ledgers — one per brand, never mixed
// ---------------------------------------------------------------------------

export interface BrandTransactionInput {
  brandId: string;
  kind: "invoice" | "payment" | "credit";
  amount: number | string;
  transactionDate: string;
  reference?: string | null;
  notes?: string | null;
}

export async function createBrandTransaction(input: BrandTransactionInput, actorUserId: string) {
  const [brand] = await db.select({ id: brands.id }).from(brands).where(eq(brands.id, input.brandId));
  if (!brand) throw ApiError.badRequest("Unknown brand");
  const [row] = await db
    .insert(brandFactoryTransactions)
    .values({
      brandId: input.brandId,
      kind: input.kind,
      amount: fromUnits(toUnits(input.amount, MONEY), MONEY),
      transactionDate: input.transactionDate,
      reference: input.reference?.trim() || null,
      notes: input.notes?.trim() || null,
      createdBy: actorUserId,
    })
    .returning();
  return row!;
}

export async function deleteBrandTransaction(id: string) {
  const [row] = await db
    .update(brandFactoryTransactions)
    .set({ deletedAt: new Date() })
    .where(and(eq(brandFactoryTransactions.id, id), isNull(brandFactoryTransactions.deletedAt)))
    .returning({ id: brandFactoryTransactions.id });
  if (!row) throw ApiError.notFound("Transaction not found");
  return { deleted: true };
}

export async function listBrandTransactions(filters: { brandId?: string; from?: string; to?: string } = {}) {
  const rows = await db
    .select({
      id: brandFactoryTransactions.id,
      brandId: brandFactoryTransactions.brandId,
      brandName: brands.name,
      kind: brandFactoryTransactions.kind,
      amount: brandFactoryTransactions.amount,
      transactionDate: brandFactoryTransactions.transactionDate,
      reference: brandFactoryTransactions.reference,
      notes: brandFactoryTransactions.notes,
      createdByName: users.fullName,
    })
    .from(brandFactoryTransactions)
    .innerJoin(brands, eq(brands.id, brandFactoryTransactions.brandId))
    .innerJoin(users, eq(users.id, brandFactoryTransactions.createdBy))
    .where(
      and(
        isNull(brandFactoryTransactions.deletedAt),
        filters.brandId ? eq(brandFactoryTransactions.brandId, filters.brandId) : undefined,
        filters.from ? sql`${brandFactoryTransactions.transactionDate} >= ${filters.from}` : undefined,
        filters.to ? sql`${brandFactoryTransactions.transactionDate} <= ${filters.to}` : undefined,
      ),
    )
    .orderBy(desc(brandFactoryTransactions.transactionDate), desc(brandFactoryTransactions.createdAt));
  return rows.map((r) => ({ ...r, amount: num(r.amount) }));
}

/**
 * Each brand's factory account, computed separately per brand from its own
 * records only: production (cutting → garments), fabric drawn from the
 * shared store for it (issued vs actually consumed), its manufacturing cost
 * (consumed fabric at each roll's purchase price + expenses booked to it),
 * and its ledger (invoiced, paid, credits, balance).
 */
export async function getBrandAccounts(range: { from?: string; to?: string } = {}) {
  for (const value of [range.from, range.to]) {
    // These are spliced into SQL below, so only a strict calendar date gets through.
    if (value !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw ApiError.badRequest("Dates must be YYYY-MM-DD");
  }
  const dateFilter = (column: string) => sql.raw(
    [range.from ? `${column} >= '${range.from}'` : "", range.to ? `${column} <= '${range.to}'` : ""].filter(Boolean).join(" and ") || "true",
  );
  const rows = await db.execute<{
    id: string;
    name: string;
    code: string;
    order_cuts: number;
    bulk_cuts: number;
    pieces_cut: number;
    garments_completed: number;
    garments_rejected: number;
    garments_delivered: number;
    garments_in_stock: number;
    fabric_issued: string;
    fabric_consumed: string;
    fabric_waste: string;
    material_cost: string;
    expenses: string;
    invoiced: string;
    paid: string;
    credits: string;
  }>(sql`
    select b.id, b.name, b.code,
      (select count(*)::int from cutting_operations c where c.brand_id = b.id and c.kind = 'order' and c.status <> 'cancelled' and ${dateFilter("c.cut_date")}) as order_cuts,
      (select count(*)::int from cutting_operations c where c.brand_id = b.id and c.kind = 'bulk' and c.status <> 'cancelled' and ${dateFilter("c.cut_date")}) as bulk_cuts,
      coalesce((select sum(q.quantity)::int from cutting_size_quantities q join cutting_operations c on c.id = q.cutting_id
        where c.brand_id = b.id and c.status <> 'cancelled' and ${dateFilter("c.cut_date")}), 0) as pieces_cut,
      coalesce((select sum(l.completed)::int from garment_batch_lines l join garment_production_batches p on p.id = l.batch_id
        join cutting_operations c on c.id = p.cutting_id where p.brand_id = b.id and ${dateFilter("c.cut_date")}), 0) as garments_completed,
      coalesce((select sum(l.rejected)::int from garment_batch_lines l join garment_production_batches p on p.id = l.batch_id
        join cutting_operations c on c.id = p.cutting_id where p.brand_id = b.id and ${dateFilter("c.cut_date")}), 0) as garments_rejected,
      coalesce((select sum(m.quantity)::int from garment_stock_movements m join garment_stock s on s.id = m.stock_id
        where s.brand_id = b.id and m.movement_type = 'delivered' and ${dateFilter("m.created_at::date")}), 0) as garments_delivered,
      coalesce((select sum(s.quantity)::int from garment_stock s where s.brand_id = b.id), 0) as garments_in_stock,
      coalesce((select sum(a.issued_length) from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id
        where c.brand_id = b.id and c.status <> 'cancelled' and ${dateFilter("c.cut_date")}), 0)::text as fabric_issued,
      coalesce((select sum(a.consumed_length) from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id
        where c.brand_id = b.id and c.status = 'reconciled' and ${dateFilter("c.cut_date")}), 0)::text as fabric_consumed,
      coalesce((select sum(a.waste_length + a.discrepancy_length) from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id
        where c.brand_id = b.id and c.status = 'reconciled' and ${dateFilter("c.cut_date")}), 0)::text as fabric_waste,
      coalesce((select sum(a.material_cost) from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id
        where c.brand_id = b.id and c.status = 'reconciled' and ${dateFilter("c.cut_date")}), 0)::text as material_cost,
      coalesce((select sum(e.amount) from factory_expenses e where e.brand_id = b.id and e.deleted_at is null and ${dateFilter("e.expense_date")}), 0)::text as expenses,
      coalesce((select sum(t.amount) from brand_factory_transactions t where t.brand_id = b.id and t.kind = 'invoice' and t.deleted_at is null and ${dateFilter("t.transaction_date")}), 0)::text as invoiced,
      coalesce((select sum(t.amount) from brand_factory_transactions t where t.brand_id = b.id and t.kind = 'payment' and t.deleted_at is null and ${dateFilter("t.transaction_date")}), 0)::text as paid,
      coalesce((select sum(t.amount) from brand_factory_transactions t where t.brand_id = b.id and t.kind = 'credit' and t.deleted_at is null and ${dateFilter("t.transaction_date")}), 0)::text as credits
    from brands b
    order by b.name
  `);
  return rows.rows.map((r) => {
    const manufacturingCost = toUnits(r.material_cost, MONEY) + toUnits(r.expenses, MONEY);
    const balance = toUnits(r.invoiced, MONEY) - toUnits(r.paid, MONEY) - toUnits(r.credits, MONEY);
    return {
      brandId: r.id,
      brandName: r.name,
      brandCode: r.code,
      orderCuts: r.order_cuts,
      bulkCuts: r.bulk_cuts,
      piecesCut: r.pieces_cut,
      garmentsCompleted: r.garments_completed,
      garmentsRejected: r.garments_rejected,
      garmentsDelivered: r.garments_delivered,
      garmentsInStock: r.garments_in_stock,
      fabricIssued: num(r.fabric_issued),
      fabricConsumed: num(r.fabric_consumed),
      fabricWaste: num(r.fabric_waste),
      materialCost: num(r.material_cost),
      expenses: num(r.expenses),
      manufacturingCost: num(fromUnits(manufacturingCost, MONEY)),
      invoiced: num(r.invoiced),
      paid: num(r.paid),
      credits: num(r.credits),
      balance: num(fromUnits(balance, MONEY)),
      margin: num(fromUnits(toUnits(r.invoiced, MONEY) - toUnits(r.credits, MONEY) - manufacturingCost, MONEY)),
    };
  });
}

// ---------------------------------------------------------------------------
// Factory expenses
// ---------------------------------------------------------------------------

export interface FactoryExpenseInput {
  category: FactoryExpenseCategory;
  amount: number | string;
  expenseDate: string;
  brandId?: string | null;
  cuttingId?: string | null;
  description?: string | null;
}

export async function createFactoryExpense(input: FactoryExpenseInput, actorUserId: string) {
  let brandId = input.brandId || null;
  if (input.cuttingId) {
    // An expense booked to a cutting operation belongs to that operation's brand — it can't be charged to the other one.
    const [cutting] = await db.select({ brandId: cuttingOperations.brandId }).from(cuttingOperations).where(eq(cuttingOperations.id, input.cuttingId));
    if (!cutting) throw ApiError.badRequest("Cutting operation not found");
    if (brandId && brandId !== cutting.brandId) throw ApiError.badRequest("That cutting operation belongs to another brand");
    brandId = cutting.brandId;
  }
  const [row] = await db
    .insert(factoryExpenses)
    .values({
      category: input.category,
      amount: fromUnits(toUnits(input.amount, MONEY), MONEY),
      expenseDate: input.expenseDate,
      brandId,
      cuttingId: input.cuttingId || null,
      description: input.description?.trim() || null,
      createdBy: actorUserId,
    })
    .returning();
  return row!;
}

export async function deleteFactoryExpense(id: string) {
  const [row] = await db
    .update(factoryExpenses)
    .set({ deletedAt: new Date() })
    .where(and(eq(factoryExpenses.id, id), isNull(factoryExpenses.deletedAt)))
    .returning({ id: factoryExpenses.id });
  if (!row) throw ApiError.notFound("Expense not found");
  return { deleted: true };
}

export async function listFactoryExpenses(filters: { brandId?: string; from?: string; to?: string; category?: string } = {}) {
  const rows = await db
    .select({
      id: factoryExpenses.id,
      category: factoryExpenses.category,
      amount: factoryExpenses.amount,
      expenseDate: factoryExpenses.expenseDate,
      brandId: factoryExpenses.brandId,
      brandName: brands.name,
      cuttingId: factoryExpenses.cuttingId,
      cuttingCode: cuttingOperations.code,
      description: factoryExpenses.description,
      createdByName: users.fullName,
    })
    .from(factoryExpenses)
    .innerJoin(users, eq(users.id, factoryExpenses.createdBy))
    .leftJoin(brands, eq(brands.id, factoryExpenses.brandId))
    .leftJoin(cuttingOperations, eq(cuttingOperations.id, factoryExpenses.cuttingId))
    .where(
      and(
        isNull(factoryExpenses.deletedAt),
        filters.brandId ? eq(factoryExpenses.brandId, filters.brandId) : undefined,
        filters.category ? eq(factoryExpenses.category, filters.category as FactoryExpenseCategory) : undefined,
        filters.from ? sql`${factoryExpenses.expenseDate} >= ${filters.from}` : undefined,
        filters.to ? sql`${factoryExpenses.expenseDate} <= ${filters.to}` : undefined,
      ),
    )
    .orderBy(desc(factoryExpenses.expenseDate), desc(factoryExpenses.createdAt));
  return rows.map((r) => ({ ...r, amount: num(r.amount) }));
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

/**
 * Factory-wide figures (shared fabric store) plus, when `brandId` is given,
 * production/consumption/finance scoped to that one brand. The fabric store
 * itself is never split by brand — it isn't owned by one until it's cut.
 */
export async function getFabricDashboard(brandId?: string) {
  const today = businessDate();
  const monthStart = `${today.slice(0, 7)}-01`;
  const brandFilter = (column: string) => (brandId ? sql.raw(`${column} = '${brandId.replace(/[^0-9a-f-]/gi, "")}'`) : sql.raw("true"));

  const [store] = (
    await db.execute<Record<string, string | number>>(sql`
      select
        count(*)::int as roll_count,
        count(*) filter (where status in ('available', 'returned', 'partially_consumed'))::int as rolls_available,
        count(*) filter (where issued_length > 0)::int as rolls_in_use,
        coalesce(sum(on_hand_length) filter (where status not in ('reserved', 'damaged', 'under_review')), 0)::text as available_meters,
        coalesce(sum(on_hand_length) filter (where status = 'reserved'), 0)::text as reserved_meters,
        coalesce(sum(issued_length), 0)::text as issued_meters,
        coalesce(sum(consumed_length), 0)::text as consumed_meters,
        coalesce(sum(waste_length), 0)::text as waste_meters,
        coalesce(sum(on_hand_length), 0)::text as remaining_meters,
        coalesce(sum(original_length), 0)::text as purchased_meters,
        coalesce(sum(round(on_hand_length * price_per_meter, 2)), 0)::text as inventory_value,
        coalesce(sum(round(issued_length * price_per_meter, 2)), 0)::text as issued_value
      from fabric_rolls r join factory_purchase_invoices i on i.id = r.invoice_id where i.deleted_at is null
    `)
  ).rows;

  const groupBy = async (column: "fabric_type" | "color" | "supplier") => {
    const expr = column === "supplier" ? sql.raw("s.name") : column === "color" ? sql.raw("coalesce(r.color, '—')") : sql.raw("r.fabric_type");
    const rows = await db.execute<{ label: string; rolls: number; on_hand: string; consumed: string; value: string }>(sql`
      select ${expr} as label, count(*)::int as rolls, sum(r.on_hand_length)::text as on_hand, sum(r.consumed_length)::text as consumed,
        sum(round(r.on_hand_length * r.price_per_meter, 2))::text as value
      from fabric_rolls r join factory_purchase_invoices i on i.id = r.invoice_id join factory_suppliers s on s.id = r.supplier_id
      where i.deleted_at is null group by 1 order by sum(r.on_hand_length) desc limit 12
    `);
    return rows.rows.map((r) => ({ label: r.label, rolls: r.rolls, onHand: num(r.on_hand), consumed: num(r.consumed), value: num(r.value) }));
  };

  // Low stock: fabric type + colour combinations with less than 50 m left on the shelf.
  const lowStock = await db.execute<{ fabric_type: string; color: string | null; on_hand: string; rolls: number }>(sql`
    select r.fabric_type, r.color, sum(r.on_hand_length)::text as on_hand, count(*) filter (where r.on_hand_length > 0)::int as rolls
    from fabric_rolls r join factory_purchase_invoices i on i.id = r.invoice_id where i.deleted_at is null
    group by r.fabric_type, r.color having sum(r.on_hand_length) < (select low_stock_meters from factory_settings where id = 1) order by sum(r.on_hand_length)
  `);

  const [activity] = (
    await db.execute<Record<string, string | number>>(sql`
      select
        (select count(*)::int from cutting_operations c where c.status = 'issued' and ${brandFilter("c.brand_id")}) as open_cuts,
        (select count(distinct l.batch_id)::int from garment_batch_lines l join garment_production_batches p on p.id = l.batch_id
          where (l.waiting + l.in_production + l.quality_control + l.rework) > 0 and ${brandFilter("p.brand_id")}) as active_batches,
        (select coalesce(sum(s.quantity), 0)::int from garment_stock s where ${brandFilter("s.brand_id")}) as garments_in_stock,
        (select coalesce(sum(m.quantity), 0)::int from garment_production_moves m join garment_batch_lines l on l.id = m.line_id
          join garment_production_batches p on p.id = l.batch_id
          where m.to_stage = 'completed' and m.created_at >= ${monthStart}::date and ${brandFilter("p.brand_id")}) as month_completed,
        (select coalesce(sum(q.quantity), 0)::int from cutting_size_quantities q join cutting_operations c on c.id = q.cutting_id
          where c.status <> 'cancelled' and c.cut_date >= ${monthStart} and ${brandFilter("c.brand_id")}) as month_pieces_cut,
        (select coalesce(sum(a.consumed_length), 0)::text from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id
          where c.status = 'reconciled' and c.cut_date >= ${monthStart} and ${brandFilter("c.brand_id")}) as month_consumed,
        (select coalesce(sum(a.waste_length + a.discrepancy_length), 0)::text from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id
          where c.status = 'reconciled' and c.cut_date >= ${monthStart} and ${brandFilter("c.brand_id")}) as month_waste,
        (select coalesce(sum(a.material_cost), 0)::text from cutting_roll_allocations a join cutting_operations c on c.id = a.cutting_id
          where c.status = 'reconciled' and ${brandFilter("c.brand_id")}) as material_cost_total,
        (select coalesce(sum(e.amount), 0)::text from factory_expenses e where e.deleted_at is null and ${brandFilter("e.brand_id")}) as expenses_total,
        (select coalesce(sum(i.total), 0)::text from factory_purchase_invoices i where i.deleted_at is null) as supplier_purchases,
        (select coalesce(sum(p.amount), 0)::text from factory_supplier_payments p where p.deleted_at is null) as supplier_payments
    `)
  ).rows;

  // Pieces cut per day (last 30 days), per model and per size, for this month.
  const daily = await db.execute<{ day: string; pieces: number }>(sql`
    select c.cut_date::text as day, coalesce(sum(q.quantity), 0)::int as pieces
    from cutting_operations c left join cutting_size_quantities q on q.cutting_id = c.id
    where c.status <> 'cancelled' and c.cut_date >= (${today}::date - 29) and ${brandFilter("c.brand_id")}
    group by c.cut_date order by c.cut_date
  `);
  const byModel = await db.execute<{ label: string; pieces: number }>(sql`
    select q.model as label, sum(q.quantity)::int as pieces from cutting_size_quantities q join cutting_operations c on c.id = q.cutting_id
    where c.status <> 'cancelled' and c.cut_date >= ${monthStart} and ${brandFilter("c.brand_id")} group by q.model order by 2 desc limit 10
  `);
  const bySize = await db.execute<{ label: string; pieces: number }>(sql`
    select q.size as label, sum(q.quantity)::int as pieces from cutting_size_quantities q join cutting_operations c on c.id = q.cutting_id
    where c.status <> 'cancelled' and c.cut_date >= ${monthStart} and ${brandFilter("c.brand_id")}
    group by q.size order by array_position(array['S','M','L','XL','XXL'], q.size)
  `);

  const brandAccounts = await getBrandAccounts();
  const scopedAccounts = brandId ? brandAccounts.filter((b) => b.brandId === brandId) : brandAccounts;
  const sumMoney = (values: number[]) => num(fromUnits(values.reduce((s, v) => s + toUnits(v, MONEY), 0n), MONEY));

  return {
    store: {
      rollCount: Number(store!.roll_count),
      rollsAvailable: Number(store!.rolls_available),
      rollsInUse: Number(store!.rolls_in_use),
      availableMeters: num(store!.available_meters as string),
      reservedMeters: num(store!.reserved_meters as string),
      issuedMeters: num(store!.issued_meters as string),
      consumedMeters: num(store!.consumed_meters as string),
      wasteMeters: num(store!.waste_meters as string),
      remainingMeters: num(store!.remaining_meters as string),
      purchasedMeters: num(store!.purchased_meters as string),
      inventoryValue: num(store!.inventory_value as string),
      issuedValue: num(store!.issued_value as string),
    },
    byFabric: await groupBy("fabric_type"),
    byColor: await groupBy("color"),
    bySupplier: await groupBy("supplier"),
    lowStock: lowStock.rows.map((r) => ({ fabricType: r.fabric_type, color: r.color, onHand: num(r.on_hand), rolls: r.rolls })),
    activity: {
      openCuts: Number(activity!.open_cuts),
      activeBatches: Number(activity!.active_batches),
      garmentsInStock: Number(activity!.garments_in_stock),
      monthCompleted: Number(activity!.month_completed),
      monthPiecesCut: Number(activity!.month_pieces_cut),
      monthConsumed: num(activity!.month_consumed as string),
      monthWaste: num(activity!.month_waste as string),
    },
    production: {
      daily: daily.rows,
      byModel: byModel.rows,
      bySize: bySize.rows,
      byBrand: brandAccounts.map((b) => ({ label: b.brandName, pieces: b.piecesCut, completed: b.garmentsCompleted })),
    },
    finance: {
      supplierPurchases: num(activity!.supplier_purchases as string),
      supplierOutstanding: num(fromUnits(toUnits(activity!.supplier_payments as string, MONEY) * -1n + toUnits(activity!.supplier_purchases as string, MONEY), MONEY)),
      materialCost: num(activity!.material_cost_total as string),
      expenses: num(activity!.expenses_total as string),
      manufacturingCost: sumMoney(scopedAccounts.map((b) => b.manufacturingCost)),
      brandInvoiced: sumMoney(scopedAccounts.map((b) => b.invoiced)),
      brandPayments: sumMoney(scopedAccounts.map((b) => b.paid)),
      brandReceivables: sumMoney(scopedAccounts.map((b) => b.balance)),
    },
    brands: brandAccounts,
  };
}
