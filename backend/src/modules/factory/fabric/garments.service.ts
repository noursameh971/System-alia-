import { and, asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import {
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
      lines.map((line) => ({ batchId: batch!.id, color: line.color, size: line.size, cutQuantity: line.quantity, waiting: line.quantity })),
    );
    return batch!;
  });
}

async function addToGarmentStock(
  tx: Tx,
  key: { brandId: string; model: string; fabricType: string; color: string; size: string },
  quantity: number,
  batchLineId: string,
  actorUserId: string,
) {
  const [stock] = await tx
    .insert(garmentStock)
    .values({ ...key, quantity })
    .onConflictDoUpdate({
      target: [garmentStock.brandId, garmentStock.model, garmentStock.fabricType, garmentStock.color, garmentStock.size],
      set: { quantity: sql`${garmentStock.quantity} + ${quantity}`, updatedAt: new Date() },
    })
    .returning({ id: garmentStock.id });
  await tx.insert(garmentStockMovements).values({ stockId: stock!.id, movementType: "produced", quantity, batchLineId, performedBy: actorUserId });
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
    await tx.insert(garmentProductionMoves).values({
      lineId: line.id,
      fromStage: input.fromStage,
      toStage: input.toStage,
      quantity: input.quantity,
      notes: input.notes?.trim() || null,
      performedBy: actorUserId,
    });

    if (input.toStage === "completed") {
      const [batch] = await tx.select().from(garmentProductionBatches).where(eq(garmentProductionBatches.id, line.batchId));
      await addToGarmentStock(
        tx,
        { brandId: batch!.brandId, model: batch!.model, fabricType: batch!.fabricType, color: line.color, size: line.size },
        input.quantity,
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

  const lines = await db.select().from(garmentBatchLines).orderBy(asc(garmentBatchLines.color), asc(garmentBatchLines.size));
  const byBatch = new Map<string, typeof lines>();
  for (const line of lines) byBatch.set(line.batchId, [...(byBatch.get(line.batchId) ?? []), line]);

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
    return { ...batch, status: batchStatus(batchLines, false), totals, lines: batchLines };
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
    .orderBy(asc(brands.name), asc(garmentStock.model), asc(garmentStock.color), asc(garmentStock.size));
}

/** Hands finished garments over to their brand. */
export async function deliverGarments(input: { stockId: string; quantity: number; notes?: string | null }, actorUserId: string) {
  if (!Number.isInteger(input.quantity) || input.quantity <= 0) throw ApiError.badRequest("Quantity must be a whole number above 0");
  return db.transaction(async (tx) => {
    const [stock] = await tx.select().from(garmentStock).where(eq(garmentStock.id, input.stockId)).for("update");
    if (!stock) throw ApiError.notFound("Stock line not found");
    if (stock.quantity < input.quantity) throw ApiError.conflict(`Only ${stock.quantity} in stock`);
    await tx
      .update(garmentStock)
      .set({ quantity: stock.quantity - input.quantity, delivered: stock.delivered + input.quantity, updatedAt: new Date() })
      .where(eq(garmentStock.id, stock.id));
    await tx.insert(garmentStockMovements).values({ stockId: stock.id, movementType: "delivered", quantity: input.quantity, notes: input.notes?.trim() || null, performedBy: actorUserId });
    return { delivered: true };
  });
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
