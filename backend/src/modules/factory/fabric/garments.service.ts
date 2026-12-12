import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import {
  brandFactoryTransactions,
  brands,
  cuttingOperations,
  cuttingSizeQuantities,
  garmentBatchLines,
  garmentProductionBatches,
  garmentProductionMoves,
  garmentStock,
  garmentStockMovements,
  PRODUCTION_STAGES,
  type ProductionStage,
} from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { businessDate } from "../../../utils/businessDate.js";
import { MONEY, fromUnits, num, toUnits } from "./decimal.js";
import { getFactorySettings, priceCut } from "./pricing.service.js";
import { nextCode } from "./purchasing.service.js";
import type { Tx } from "./rollLedger.js";

const STAGE_COLUMN = {
  waiting: garmentBatchLines.waiting,
  in_production: garmentBatchLines.inProduction,
  quality_control: garmentBatchLines.qualityControl,
  rework: garmentBatchLines.rework,
  completed: garmentBatchLines.completed,
  rejected: garmentBatchLines.rejected,
} as const;

const STAGE_KEY = {
  waiting: "waiting",
  in_production: "inProduction",
  quality_control: "qualityControl",
  rework: "rework",
  completed: "completed",
  rejected: "rejected",
} as const;

/**
 * Hands a reconciled cutting operation's pieces to production: one batch
 * per operation (unique in the DB, so the same cut can never be counted
 * twice), one line per colour/size, everything starting in "waiting".
 */
export async function sendCuttingToProduction(cuttingId: string, input: { responsible?: string | null; notes?: string | null }, actorUserId: string) {
  return db.transaction(async (tx) => {
    const [cutting] = await tx.select().from(cuttingOperations).where(eq(cuttingOperations.id, cuttingId)).for("update");
    if (!cutting) throw ApiError.notFound("Cutting operation not found");
    if (cutting.status !== "reconciled") throw ApiError.conflict(`Reconcile ${cutting.code}'s fabric before sending it to production`);
    const [existing] = await tx.select({ code: garmentProductionBatches.code }).from(garmentProductionBatches).where(eq(garmentProductionBatches.cuttingId, cuttingId));
    if (existing) throw ApiError.conflict(`${cutting.code} is already in production as ${existing.code}`);

    const sizes = await tx.select().from(cuttingSizeQuantities).where(eq(cuttingSizeQuantities.cuttingId, cuttingId));
    const lines = sizes.filter((s) => s.quantity > 0);
    if (lines.length === 0) throw ApiError.conflict(`${cutting.code} has no pieces recorded by colour and size yet`);

    const [batch] = await tx
      .insert(garmentProductionBatches)
      .values({
        code: await nextCode(tx, "production_batch_code_seq", "PB-"),
        cuttingId,
        brandId: cutting.brandId,
        model: cutting.model,
        fabricType: cutting.fabricType,
        responsible: input.responsible?.trim() || null,
        notes: input.notes?.trim() || null,
        createdBy: actorUserId,
      })
      .returning();
    await tx.insert(garmentBatchLines).values(
      lines.map((line) => ({ batchId: batch!.id, model: line.model, color: line.color, size: line.size, cutQuantity: line.quantity, waiting: line.quantity })),
    );
    return batch!;
  });
}

/**
 * Adds completed pieces to the brand's stock line. Unit cost and price are
 * kept as weighted averages (in SQL numeric, so exact), because one line —
 * same model, fabric, colour, size — can be fed by several cuts that cost
 * different amounts.
 */
async function addToGarmentStock(
  tx: Tx,
  key: { brandId: string; model: string; fabricType: string; color: string; size: string },
  quantity: number,
  pricing: { unitCost: string; unitPrice: string },
  batchLineId: string,
  actorUserId: string,
) {
  const [stock] = await tx
    .insert(garmentStock)
    .values({ ...key, quantity, unitCost: pricing.unitCost, unitPrice: pricing.unitPrice })
    .onConflictDoUpdate({
      target: [garmentStock.brandId, garmentStock.model, garmentStock.fabricType, garmentStock.color, garmentStock.size],
      set: {
        unitCost: sql`round((${garmentStock.quantity} * ${garmentStock.unitCost} + ${quantity} * ${pricing.unitCost}::numeric) / (${garmentStock.quantity} + ${quantity}), 2)`,
        unitPrice: sql`round((${garmentStock.quantity} * ${garmentStock.unitPrice} + ${quantity} * ${pricing.unitPrice}::numeric) / (${garmentStock.quantity} + ${quantity}), 2)`,
        quantity: sql`${garmentStock.quantity} + ${quantity}`,
        updatedAt: new Date(),
      },
    })
    .returning({ id: garmentStock.id });
  await tx.insert(garmentStockMovements).values({
    stockId: stock!.id,
    movementType: "produced",
    quantity,
    batchLineId,
    unitPrice: pricing.unitPrice,
    amount: fromUnits(toUnits(pricing.unitPrice, MONEY) * BigInt(quantity), MONEY),
    performedBy: actorUserId,
  });
}

/**
 * Moves pieces of one colour/size between stages. Each garment lives in
 * exactly one stage column, and the row's CHECK keeps their sum equal to
 * the cut quantity, so nothing is ever counted twice. Reaching "completed"
 * puts the accepted pieces into the brand's finished-garment stock; that
 * step is final (corrections go through the stock's own adjustment).
 */
export async function moveProductionStage(
  input: { lineId: string; fromStage: ProductionStage; toStage: ProductionStage; quantity: number; notes?: string | null },
  actorUserId: string,
) {
  if (input.fromStage === input.toStage) throw ApiError.badRequest("Choose two different stages");
  if (input.fromStage === "completed") throw ApiError.badRequest("Completed pieces are already in finished-garment stock — adjust them there");
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw ApiError.badRequest("Quantity must be a whole number above 0");

  return db.transaction(async (tx) => {
    const [line] = await tx.select().from(garmentBatchLines).where(eq(garmentBatchLines.id, input.lineId)).for("update");
    if (!line) throw ApiError.notFound("Production line not found");
    const available = line[STAGE_KEY[input.fromStage]];
    if (available < input.quantity) {
      throw ApiError.conflict(`Only ${available} ${line.color} / ${line.size} piece${available === 1 ? " is" : "s are"} in ${input.fromStage.replace("_", " ")}`);
    }

    await tx
      .update(garmentBatchLines)
      .set({
        [STAGE_KEY[input.fromStage]]: sql`${STAGE_COLUMN[input.fromStage]} - ${input.quantity}`,
        [STAGE_KEY[input.toStage]]: sql`${STAGE_COLUMN[input.toStage]} + ${input.quantity}`,
      })
      .where(eq(garmentBatchLines.id, line.id));
    // Completed pieces are priced from their cut at this moment, with the current settings.
    const [batch] = await tx.select().from(garmentProductionBatches).where(eq(garmentProductionBatches.id, line.batchId));
    const pricing = input.toStage === "completed" ? (await priceCut(tx, batch!.cuttingId, line.model)).exact : null;
    await tx.insert(garmentProductionMoves).values({
      lineId: line.id,
      fromStage: input.fromStage,
      toStage: input.toStage,
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      unitCost: pricing?.unitCost ?? null,
      unitPrice: pricing?.unitPrice ?? null,
      performedBy: actorUserId,
    });

    if (pricing) {
      await addToGarmentStock(
        tx,
        { brandId: batch!.brandId, model: line.model, fabricType: batch!.fabricType, color: line.color, size: line.size },
        input.quantity,
        pricing,
        line.id,
        actorUserId,
      );
    }
    return { moved: true };
  });
}

type LineCounts = Pick<typeof garmentBatchLines.$inferSelect, "cutQuantity" | "waiting" | "inProduction" | "qualityControl" | "rework" | "completed" | "rejected">;

/** A batch's overall status, from where its pieces currently are. */
function batchStatus(lines: LineCounts[], deliveredAll: boolean): string {
  const t = lines.reduce(
    (acc, l) => ({
      cut: acc.cut + l.cutQuantity,
      waiting: acc.waiting + l.waiting,
      active: acc.active + l.inProduction + l.rework,
      qc: acc.qc + l.qualityControl,
      completed: acc.completed + l.completed,
      rejected: acc.rejected + l.rejected,
    }),
    { cut: 0, waiting: 0, active: 0, qc: 0, completed: 0, rejected: 0 },
  );
  if (t.cut > 0 && t.rejected === t.cut) return "rejected";
  if (t.completed + t.rejected === t.cut) return deliveredAll ? "delivered" : "completed";
  if (t.completed > 0) return "partially_completed";
  if (t.qc > 0 && t.active === 0 && t.waiting === 0) return "quality_control";
  if (t.active > 0 || t.qc > 0) return "in_production";
  return "waiting";
}

export async function listProductionBatches(filters: { brandId?: string; from?: string; to?: string } = {}) {
  const batches = await db
    .select({
      id: garmentProductionBatches.id,
      code: garmentProductionBatches.code,
      cuttingId: garmentProductionBatches.cuttingId,
      cuttingCode: cuttingOperations.code,
      cutDate: cuttingOperations.cutDate,
      brandId: garmentProductionBatches.brandId,
      brandName: brands.name,
      model: garmentProductionBatches.model,
      fabricType: garmentProductionBatches.fabricType,
      color: cuttingOperations.fabricColor,
      responsible: garmentProductionBatches.responsible,
      notes: garmentProductionBatches.notes,
      createdAt: garmentProductionBatches.createdAt,
    })
    .from(garmentProductionBatches)
    .innerJoin(cuttingOperations, eq(cuttingOperations.id, garmentProductionBatches.cuttingId))
    .innerJoin(brands, eq(brands.id, garmentProductionBatches.brandId))
    .where(
      and(
        filters.brandId ? eq(garmentProductionBatches.brandId, filters.brandId) : undefined,
        filters.from ? sql`${garmentProductionBatches.createdAt} >= ${filters.from}::date` : undefined,
        filters.to ? sql`${garmentProductionBatches.createdAt} < (${filters.to}::date + 1)` : undefined,
      ),
    )
    .orderBy(desc(garmentProductionBatches.createdAt));

  const lines = await db.select().from(garmentBatchLines).orderBy(asc(garmentBatchLines.model), asc(garmentBatchLines.color), asc(garmentBatchLines.size));
  const byBatch = new Map<string, typeof lines>();
  for (const line of lines) byBatch.set(line.batchId, [...(byBatch.get(line.batchId) ?? []), line]);

  // Current price per piece for each batch's cut, so the screen shows what completed pieces will be charged at.
  const pricing = new Map(await Promise.all(batches.map(async (b) => [b.id, await priceCut(db, b.cuttingId)] as const)));
  // Multi-model batches: each model's own price (differs only when the cut's fabric is split by shares).
  const view = (p: Awaited<ReturnType<typeof priceCut>>) => ({ materialPerPiece: p.materialPerPiece, manufacturingRate: p.manufacturingRate, unitCost: p.unitCost, markupPercent: p.markupPercent, unitPrice: p.unitPrice });
  const modelPricing = new Map<string, { model: string; fabricShare: number | null; pricing: ReturnType<typeof view> }[]>();
  for (const b of batches) {
    const models = [...new Set((byBatch.get(b.id) ?? []).map((l) => l.model))];
    if (models.length > 1) {
      modelPricing.set(
        b.id,
        await Promise.all(models.map(async (model) => {
          const p = await priceCut(db, b.cuttingId, model);
          return { model, fabricShare: p.fabricShare, pricing: view(p) };
        })),
      );
    }
  }
  return batches.map((batch) => {
    const batchLines = byBatch.get(batch.id) ?? [];
    const totals = batchLines.reduce(
      (acc, l) => ({
        cut: acc.cut + l.cutQuantity,
        waiting: acc.waiting + l.waiting,
        inProduction: acc.inProduction + l.inProduction,
        qualityControl: acc.qualityControl + l.qualityControl,
        rework: acc.rework + l.rework,
        completed: acc.completed + l.completed,
        rejected: acc.rejected + l.rejected,
      }),
      { cut: 0, waiting: 0, inProduction: 0, qualityControl: 0, rework: 0, completed: 0, rejected: 0 },
    );
    const price = pricing.get(batch.id)!;
    return {
      ...batch,
      status: batchStatus(batchLines, false),
      totals,
      lines: batchLines,
      pricing: view(price),
      modelPricing: modelPricing.get(batch.id) ?? [],
    };
  });
}

export async function listGarmentStock(filters: { brandId?: string; model?: string; color?: string } = {}) {
  return db
    .select({
      id: garmentStock.id,
      brandId: garmentStock.brandId,
      brandName: brands.name,
      model: garmentStock.model,
      fabricType: garmentStock.fabricType,
      color: garmentStock.color,
      size: garmentStock.size,
      quantity: garmentStock.quantity,
      delivered: garmentStock.delivered,
      unitCost: garmentStock.unitCost,
      unitPrice: garmentStock.unitPrice,
      updatedAt: garmentStock.updatedAt,
    })
    .from(garmentStock)
    .innerJoin(brands, eq(brands.id, garmentStock.brandId))
    .where(
      and(
        filters.brandId ? eq(garmentStock.brandId, filters.brandId) : undefined,
        filters.model ? sql`${garmentStock.model} ilike ${`%${filters.model}%`}` : undefined,
        filters.color ? sql`${garmentStock.color} ilike ${`%${filters.color}%`}` : undefined,
      ),
    )
    .orderBy(asc(brands.name), asc(garmentStock.model), asc(garmentStock.color), asc(garmentStock.size))
    .then((rows) =>
      rows.map((r) => ({
        ...r,
        unitCost: num(r.unitCost),
        unitPrice: num(r.unitPrice),
        stockValue: num(fromUnits(toUnits(r.unitCost, MONEY) * BigInt(r.quantity), MONEY)),
      })),
    );
}

/**
 * Hands finished garments over to their brand. The delivery is priced at
 * the stock line's unit price (or an override), and — when "charge brands
 * automatically" is on — the brand's factory account is charged in the same
 * transaction, so a delivery and its invoice can never drift apart.
 */
export async function deliverGarments(
  input: { stockId: string; quantity: number; unitPrice?: number | string | null; deliveryDate?: string | null; notes?: string | null },
  actorUserId: string,
) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw ApiError.badRequest("Quantity must be a whole number above 0");
  return db.transaction(async (tx) => {
    const [stock] = await tx.select().from(garmentStock).where(eq(garmentStock.id, input.stockId)).for("update");
    if (!stock) throw ApiError.notFound("Stock line not found");
    if (stock.quantity < input.quantity) throw ApiError.conflict(`Only ${stock.quantity} in stock`);
    const settings = await getFactorySettings(tx);
    const unitPrice = toUnits(input.unitPrice ?? stock.unitPrice, MONEY);
    const amount = unitPrice * BigInt(input.quantity);
    const date = input.deliveryDate || businessDate();

    let brandTransactionId: string | null = null;
    if (settings.autoChargeOnDelivery && amount > 0n) {
      const [charge] = await tx
        .insert(brandFactoryTransactions)
        .values({
          brandId: stock.brandId,
          kind: "invoice",
          amount: fromUnits(amount, MONEY),
          transactionDate: date,
          reference: "Delivery",
          notes: `${stock.model} · ${stock.color} / ${stock.size} × ${input.quantity} @ ${fromUnits(unitPrice, MONEY)}`,
          createdBy: actorUserId,
        })
        .returning({ id: brandFactoryTransactions.id });
      brandTransactionId = charge!.id;
    }

    await tx
      .update(garmentStock)
      .set({ quantity: stock.quantity - input.quantity, delivered: stock.delivered + input.quantity, updatedAt: new Date() })
      .where(eq(garmentStock.id, stock.id));
    await tx.insert(garmentStockMovements).values({
      stockId: stock.id,
      movementType: "delivered",
      quantity: input.quantity,
      unitPrice: fromUnits(unitPrice, MONEY),
      amount: fromUnits(amount, MONEY),
      brandTransactionId,
      notes: input.notes?.trim() || null,
      performedBy: actorUserId,
    });
    return { delivered: true, amount: num(fromUnits(amount, MONEY)), charged: brandTransactionId !== null };
  });
}

/** Itemised deliveries to a brand: what, how many, at what price, and the charge it raised. */
export async function listDeliveries(filters: { brandId?: string; from?: string; to?: string } = {}) {
  const rows = await db.execute<{
    id: string;
    created_at: string;
    brand_id: string;
    brand_name: string;
    model: string;
    fabric_type: string;
    color: string;
    size: string;
    quantity: number;
    unit_price: string | null;
    amount: string | null;
    charged: boolean;
    notes: string | null;
    user_name: string;
  }>(sql`
    select m.id, m.created_at::text, s.brand_id, b.name as brand_name, s.model, s.fabric_type, s.color, s.size, m.quantity,
      m.unit_price::text, m.amount::text, (m.brand_transaction_id is not null) as charged, m.notes, u.full_name as user_name
    from garment_stock_movements m
    join garment_stock s on s.id = m.stock_id
    join brands b on b.id = s.brand_id
    join users u on u.id = m.performed_by
    where m.movement_type = 'delivered'
      ${filters.brandId ? sql`and s.brand_id = ${filters.brandId}` : sql``}
      ${filters.from ? sql`and m.created_at >= ${filters.from}::date` : sql``}
      ${filters.to ? sql`and m.created_at < (${filters.to}::date + 1)` : sql``}
    order by m.created_at desc
  `);
  return rows.rows.map((r) => ({
    id: r.id,
    deliveredAt: r.created_at,
    brandId: r.brand_id,
    brandName: r.brand_name,
    model: r.model,
    fabricType: r.fabric_type,
    color: r.color,
    size: r.size,
    quantity: r.quantity,
    unitPrice: r.unit_price === null ? null : num(r.unit_price),
    amount: r.amount === null ? null : num(r.amount),
    charged: r.charged,
    notes: r.notes,
    deliveredBy: r.user_name,
  }));
}

/** Signed stock correction with a reason (a recount, a damaged piece found later). */
export async function adjustGarmentStock(input: { stockId: string; delta: number; reason: string }, actorUserId: string) {
  if (!Number.isInteger(input.delta) || input.delta === 0) throw ApiError.badRequest("Enter a whole-number change other than 0");
  return db.transaction(async (tx) => {
    const [stock] = await tx.select().from(garmentStock).where(eq(garmentStock.id, input.stockId)).for("update");
    if (!stock) throw ApiError.notFound("Stock line not found");
    if (stock.quantity + input.delta < 0) throw ApiError.conflict(`Only ${stock.quantity} in stock`);
    await tx.update(garmentStock).set({ quantity: stock.quantity + input.delta, updatedAt: new Date() }).where(eq(garmentStock.id, stock.id));
    await tx.insert(garmentStockMovements).values({ stockId: stock.id, movementType: "adjustment", quantity: input.delta, notes: input.reason, performedBy: actorUserId });
    return { adjusted: true };
  });
}

export { PRODUCTION_STAGES };
