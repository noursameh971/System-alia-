/**
 * Admin corrections to closed cutting operations, each one atomic and
 * written to factory_audit_log (who, when, before / after):
 *  - changing a cut's model(s) after it was reconciled (or even in production);
 *  - reverting a reconciled cut: fabric back on its rolls, its finished
 *    pieces out of stock, its production batch removed, the cut cancelled.
 */
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import {
  cuttingModels,
  cuttingOperations,
  cuttingRollAllocations,
  cuttingSizeQuantities,
  factoryAuditLog,
  garmentBatchLines,
  garmentProductionBatches,
  garmentProductionMoves,
  garmentStockMovements,
  users,
} from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { METERS, fromUnits, toUnits } from "./decimal.js";
import { modelLabel, modelsFor, normaliseModels, type CuttingModelInput } from "./cutting.service.js";
import { applyRollChange, type Tx } from "./rollLedger.js";

async function audit(tx: Tx, entry: { entityId: string; entityCode: string; action: string; reason?: string | null; before: unknown; after: unknown }, actorUserId: string) {
  await tx.insert(factoryAuditLog).values({
    entityType: "cutting_operation",
    entityId: entry.entityId,
    entityCode: entry.entityCode,
    action: entry.action,
    reason: entry.reason?.trim() || null,
    before: entry.before as object,
    after: entry.after as object,
    performedBy: actorUserId,
  });
}

/** This batch line's pieces sitting in each stock row: everything ever booked to the row against the line (produced + earlier corrections). */
type Holding = {
  line_id: string;
  stock_id: string;
  pieces: number;
  quantity: number;
  unit_cost: string;
  unit_price: string;
  brand_id: string;
  model: string;
  fabric_type: string;
  color: string;
  size: string;
};
async function linePiecesByStock(tx: Tx, lineIds: string[]): Promise<Holding[]> {
  if (lineIds.length === 0) return [];
  const lines = `{${lineIds.join(",")}}`;
  // Lock the stock rows first (FOR UPDATE can't sit on the grouped query below).
  await tx.execute(sql`select id from garment_stock where id in (select stock_id from garment_stock_movements where batch_line_id = any(${lines}::uuid[])) for update`);
  const rows = await tx.execute<Holding>(sql`
    select m.batch_line_id as line_id, s.id as stock_id, sum(m.quantity)::int as pieces, s.quantity, s.unit_cost::text, s.unit_price::text,
      s.brand_id, s.model, s.fabric_type, s.color, s.size
    from garment_stock_movements m join garment_stock s on s.id = m.stock_id
    where m.batch_line_id = any(${lines}::uuid[])
    group by m.batch_line_id, s.id
    having sum(m.quantity) > 0
  `);
  return rows.rows;
}

/** Takes pieces off one stock row (recorded as an adjustment against the batch line). */
async function takeFromStock(tx: Tx, stockId: string, quantity: number, lineId: string | null, notes: string, actorUserId: string) {
  await tx.execute(sql`update garment_stock set quantity = quantity - ${quantity}, updated_at = now() where id = ${stockId}`);
  await tx.insert(garmentStockMovements).values({ stockId, movementType: "adjustment", quantity: -quantity, batchLineId: lineId, notes, performedBy: actorUserId });
}

/** Puts pieces on the stock row for `key`, averaging its unit cost / price like a normal completion. */
async function putIntoStock(
  tx: Tx,
  key: { brandId: string; model: string; fabricType: string; color: string; size: string },
  quantity: number,
  pricing: { unitCost: string; unitPrice: string },
  lineId: string,
  notes: string,
  actorUserId: string,
) {
  const result = await tx.execute<{ id: string }>(sql`
    insert into garment_stock (brand_id, model, fabric_type, color, size, quantity, unit_cost, unit_price)
    values (${key.brandId}, ${key.model}, ${key.fabricType}, ${key.color}, ${key.size}, ${quantity}, ${pricing.unitCost}::numeric, ${pricing.unitPrice}::numeric)
    on conflict (brand_id, model, fabric_type, color, size) do update set
      unit_cost = round((garment_stock.quantity * garment_stock.unit_cost + ${quantity} * ${pricing.unitCost}::numeric) / (garment_stock.quantity + ${quantity}), 2),
      unit_price = round((garment_stock.quantity * garment_stock.unit_price + ${quantity} * ${pricing.unitPrice}::numeric) / (garment_stock.quantity + ${quantity}), 2),
      quantity = garment_stock.quantity + ${quantity},
      updated_at = now()
    returning id
  `);
  await tx.insert(garmentStockMovements).values({ stockId: result.rows[0]!.id, movementType: "adjustment", quantity, batchLineId: lineId, notes, performedBy: actorUserId });
}

async function lockCut(tx: Tx, cuttingId: string) {
  const [cutting] = await tx.select().from(cuttingOperations).where(eq(cuttingOperations.id, cuttingId)).for("update");
  if (!cutting) throw ApiError.notFound("Cutting operation not found");
  return cutting;
}

export interface ModelChangeInput {
  /** The model's current name on the cut (each current model must appear exactly once). */
  previousModel: string;
  model: string;
  modelCode?: string | null;
  fabricShare?: number | null;
}

/**
 * Changes a cut's model(s) — on any cut that isn't cancelled, including
 * reconciled cuts and cuts already in production. Piece counts move with
 * the model; finished pieces of this cut still in stock move to the new
 * model's stock line (pieces already delivered stay where they were).
 */
export async function changeCuttingModels(cuttingId: string, input: { models: ModelChangeInput[]; reason?: string | null }, actorUserId: string) {
  return db.transaction(async (tx) => {
    const cutting = await lockCut(tx, cuttingId);
    if (cutting.status === "cancelled") throw ApiError.conflict(`${cutting.code} is cancelled`);

    const current = await modelsFor(cuttingId);
    const currentKeys = current.map((m) => m.model.toLowerCase()).sort();
    const givenKeys = input.models.map((m) => m.previousModel.trim().toLowerCase()).sort();
    if (currentKeys.length !== givenKeys.length || currentKeys.some((k, i) => k !== givenKeys[i])) {
      throw ApiError.badRequest("Send every current model of this cut once, with its new name");
    }
    const next = normaliseModels(input.models as CuttingModelInput[], cutting.model);
    const exactPrevious = (name: string) => current.find((m) => m.model.toLowerCase() === name.trim().toLowerCase())!.model;
    const renames = input.models
      .map((m, i) => ({ from: exactPrevious(m.previousModel), to: next[i]!.model }))
      .filter((r) => r.from !== r.to);

    const [batch] = await tx.select().from(garmentProductionBatches).where(eq(garmentProductionBatches.cuttingId, cuttingId));
    const lines = batch ? await tx.select().from(garmentBatchLines).where(eq(garmentBatchLines.batchId, batch.id)) : [];

    // Finished pieces of this cut still in stock follow the new model.
    const notMoved: { model: string; color: string; size: string; pieces: number }[] = [];
    let moved = 0;
    if (batch && renames.length) {
      const holdings = await linePiecesByStock(tx, lines.filter((l) => renames.some((r) => r.from === l.model)).map((l) => l.id));
      for (const h of holdings) {
        const rename = renames.find((r) => r.from === lines.find((l) => l.id === h.line_id)!.model)!;
        const quantity = Math.min(h.pieces, h.quantity);
        const note = `${cutting.code}: model ${rename.from} → ${rename.to}`;
        if (quantity > 0) {
          await takeFromStock(tx, h.stock_id, quantity, h.line_id, note, actorUserId);
          await putIntoStock(
            tx,
            { brandId: h.brand_id, model: rename.to, fabricType: h.fabric_type, color: h.color, size: h.size },
            quantity,
            { unitCost: h.unit_cost, unitPrice: h.unit_price },
            h.line_id,
            note,
            actorUserId,
          );
          moved += quantity;
        }
        if (h.pieces > quantity) notMoved.push({ model: rename.from, color: h.color, size: h.size, pieces: h.pieces - quantity });
      }
    }

    // Two passes so swapping two names never collides with the unique (cut, model, colour, size) keys.
    for (const [i, r] of renames.entries()) {
      await tx.update(cuttingSizeQuantities).set({ model: `\u0001${i}` }).where(and(eq(cuttingSizeQuantities.cuttingId, cuttingId), eq(cuttingSizeQuantities.model, r.from)));
      if (batch) await tx.update(garmentBatchLines).set({ model: `\u0001${i}` }).where(and(eq(garmentBatchLines.batchId, batch.id), eq(garmentBatchLines.model, r.from)));
    }
    for (const [i, r] of renames.entries()) {
      await tx.update(cuttingSizeQuantities).set({ model: r.to }).where(and(eq(cuttingSizeQuantities.cuttingId, cuttingId), eq(cuttingSizeQuantities.model, `\u0001${i}`)));
      if (batch) await tx.update(garmentBatchLines).set({ model: r.to }).where(and(eq(garmentBatchLines.batchId, batch.id), eq(garmentBatchLines.model, `\u0001${i}`)));
    }

    await tx.delete(cuttingModels).where(eq(cuttingModels.cuttingId, cuttingId));
    await tx.insert(cuttingModels).values(
      next.map((m, index) => ({ cuttingId, model: m.model, modelCode: m.modelCode, fabricShare: m.fabricShare === null ? null : m.fabricShare.toFixed(2), sortOrder: index })),
    );
    const label = modelLabel(next);
    await tx.update(cuttingOperations).set({ model: label, updatedAt: new Date() }).where(eq(cuttingOperations.id, cuttingId));
    if (batch) await tx.update(garmentProductionBatches).set({ model: label }).where(eq(garmentProductionBatches.id, batch.id));

    await audit(
      tx,
      { entityId: cuttingId, entityCode: cutting.code, action: "change_models", reason: input.reason, before: { models: current }, after: { models: next, stockPiecesMoved: moved, notMoved } },
      actorUserId,
    );
    return { updated: true, stockPiecesMoved: moved, notMoved };
  });
}

/**
 * Reverts a reconciled cut, all-or-nothing: consumed, waste and any
 * approved difference go back on each roll (returned fabric is already
 * there); the cut's finished pieces come out of stock; its production
 * batch is removed; the cut becomes cancelled. Refused when some of its
 * finished pieces were already delivered, and can only happen once.
 */
export async function revertClosedCut(cuttingId: string, reason: string, actorUserId: string) {
  return db.transaction(async (tx) => {
    const cutting = await lockCut(tx, cuttingId);
    if (cutting.status === "cancelled") throw ApiError.conflict(`${cutting.code} is already cancelled`);
    if (cutting.status !== "reconciled") throw ApiError.conflict(`${cutting.code} is still open — cancel it instead`);

    const allocations = await tx.select().from(cuttingRollAllocations).where(eq(cuttingRollAllocations.cuttingId, cuttingId));
    const [batch] = await tx.select().from(garmentProductionBatches).where(eq(garmentProductionBatches.cuttingId, cuttingId));
    const lines = batch ? await tx.select().from(garmentBatchLines).where(eq(garmentBatchLines.batchId, batch.id)) : [];

    // 1. Finished pieces out of stock — only if every one of them is still there.
    const holdings = await linePiecesByStock(tx, lines.map((l) => l.id));
    const short = holdings.filter((h) => h.quantity < h.pieces);
    if (short.length) {
      throw ApiError.conflict(
        `Some finished pieces from ${cutting.code} were already delivered (${short.map((h) => `${h.model} ${h.color}/${h.size}: ${h.pieces - h.quantity}`).join(", ")}) — the cut can't be reverted`,
      );
    }
    for (const h of holdings) await takeFromStock(tx, h.stock_id, h.pieces, null, `${cutting.code} reverted: ${reason}`, actorUserId);

    // 2. Production batch removed (its history is kept in the audit entry).
    if (batch) {
      const lineIds = lines.map((l) => l.id);
      if (lineIds.length) {
        await tx.update(garmentStockMovements).set({ batchLineId: null }).where(inArray(garmentStockMovements.batchLineId, lineIds));
        await tx.delete(garmentProductionMoves).where(inArray(garmentProductionMoves.lineId, lineIds));
        await tx.delete(garmentBatchLines).where(eq(garmentBatchLines.batchId, batch.id));
      }
      await tx.delete(garmentProductionBatches).where(eq(garmentProductionBatches.id, batch.id));
    }

    // 3. Fabric back on the rolls.
    const base = { cuttingId, brandId: cutting.brandId };
    for (const a of allocations) {
      const consumed = toUnits(a.consumedLength ?? "0", METERS);
      const waste = toUnits(a.wasteLength ?? "0", METERS);
      const difference = toUnits(a.discrepancyLength ?? "0", METERS);
      const note = `${cutting.code} reverted: ${reason}`;
      if (consumed > 0n) await applyRollChange(tx, a.rollId, { consumed: -consumed, onHand: consumed }, { ...base, movementType: "return", quantity: consumed, notes: note }, actorUserId);
      if (waste > 0n) await applyRollChange(tx, a.rollId, { waste: -waste, onHand: waste }, { ...base, movementType: "return", quantity: waste, notes: note }, actorUserId);
      if (difference > 0n) await applyRollChange(tx, a.rollId, { adjustedOut: -difference, onHand: difference }, { ...base, movementType: "adjustment", quantity: difference, notes: note }, actorUserId);
      await tx
        .update(cuttingRollAllocations)
        .set({ consumedLength: "0", returnedLength: a.issuedLength, wasteLength: "0", discrepancyLength: "0", materialCost: "0" })
        .where(eq(cuttingRollAllocations.id, a.id));
    }

    // 4. The cut itself.
    await tx
      .update(cuttingOperations)
      .set({ status: "cancelled", revertedAt: new Date(), revertedBy: actorUserId, notes: [cutting.notes, `Reverted: ${reason}`].filter(Boolean).join("\n"), updatedAt: new Date() })
      .where(eq(cuttingOperations.id, cuttingId));

    const metres = (field: "consumedLength" | "wasteLength" | "discrepancyLength") =>
      fromUnits(allocations.reduce((sum, a) => sum + toUnits(a[field] ?? "0", METERS), 0n), METERS);
    await audit(
      tx,
      {
        entityId: cuttingId,
        entityCode: cutting.code,
        action: "revert",
        reason,
        before: { status: cutting.status, consumed: metres("consumedLength"), waste: metres("wasteLength"), difference: metres("discrepancyLength"), batch: batch ? { ...batch, lines } : null },
        after: { status: "cancelled", stockPiecesRemoved: holdings.reduce((s, h) => s + h.pieces, 0) },
      },
      actorUserId,
    );
    return { reverted: true };
  });
}

export async function listCuttingAudit(cuttingId: string) {
  return db
    .select({ id: factoryAuditLog.id, action: factoryAuditLog.action, reason: factoryAuditLog.reason, before: factoryAuditLog.before, after: factoryAuditLog.after, createdAt: factoryAuditLog.createdAt, byName: users.fullName })
    .from(factoryAuditLog)
    .leftJoin(users, eq(users.id, factoryAuditLog.performedBy))
    .where(and(eq(factoryAuditLog.entityType, "cutting_operation"), eq(factoryAuditLog.entityId, cuttingId)))
    .orderBy(desc(factoryAuditLog.createdAt), asc(factoryAuditLog.id));
}
