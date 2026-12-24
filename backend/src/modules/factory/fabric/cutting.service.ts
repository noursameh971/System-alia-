import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import {
  brands,
  cuttingOperations,
  cuttingRollAllocations,
  cuttingModels,
  cuttingSizeQuantities,
  fabricRolls,
  garmentProductionBatches,
  orders,
  users,
  type GarmentSize,
} from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { METERS, MONEY, PRICE, fromUnits, multiply, num, toUnits } from "./decimal.js";
import { nextCode } from "./purchasing.service.js";
import { applyRollChange, lockRoll, type Tx } from "./rollLedger.js";

export interface SizeLineInput {
  /** Which of the cut's models; omitted = the cut's first model. */
  model?: string | null;
  color: string;
  size: GarmentSize;
  quantity: number;
}

export interface RollIssueInput {
  /** Either the roll's id or its printed code (ROLL-000123) — the scanner sends the code. */
  rollId?: string;
  rollCode?: string;
  issuedLength: number | string;
}

export interface CreateCuttingInput {
  kind: "bulk" | "order";
  cutDate: string;
  cutterName?: string | null;
  brandId: string;
  productType?: "abaya" | "casual" | null;
  model: string;
  /** Several models in one cut. Omitted = one model, `model`. */
  models?: CuttingModelInput[];
  fabricType?: string | null;
  fabricColor?: string | null;
  layers?: number | null;
  orderNumber?: string | null;
  specialLength?: string | null;
  adjustments?: string | null;
  notes?: string | null;
  sizes: SizeLineInput[];
  rolls: RollIssueInput[];
}

export interface CuttingModelInput {
  model: string;
  modelCode?: string | null;
  /** % of the cut's fabric cost; give it for every model (summing to 100) or for none. */
  fabricShare?: number | null;
}

/** Normalises a cut's model list and checks it: unique names, and fabric shares on all models summing to 100, or on none. */
export function normaliseModels(models: CuttingModelInput[] | undefined, fallback: string): Required<CuttingModelInput>[] {
  const list = (models?.length ? models : [{ model: fallback }]).map((m) => ({
    model: m.model.trim(),
    modelCode: m.modelCode?.trim() || null,
    fabricShare: m.fabricShare ?? null,
  }));
  const seen = new Set<string>();
  for (const m of list) {
    if (!m.model) throw ApiError.badRequest("Every model needs a name");
    const key = m.model.toLowerCase();
    if (seen.has(key)) throw ApiError.badRequest(`${m.model} is listed twice`);
    seen.add(key);
  }
  const withShare = list.filter((m) => m.fabricShare !== null);
  if (list.length === 1) list[0]!.fabricShare = null;
  else if (withShare.length > 0) {
    if (withShare.length !== list.length) throw ApiError.badRequest("Give a fabric share for every model, or leave all of them blank");
    const total = list.reduce((sum, m) => sum + Math.round(m.fabricShare! * 100), 0);
    if (total !== 10000) throw ApiError.badRequest("Fabric shares must add up to 100%");
  }
  return list;
}

/** The label stored on the cut itself (used in lists and reports): "Top + Bottom". */
export const modelLabel = (models: { model: string }[]) => models.map((m) => m.model).join(" + ").slice(0, 150);

/** Fills in each size line's model (default: the first) and refuses lines for a model that isn't in the cut. */
function assignModels(sizes: SizeLineInput[], models: { model: string }[]): (SizeLineInput & { model: string })[] {
  const byKey = new Map(models.map((m) => [m.model.toLowerCase(), m.model]));
  return sizes.map((line) => {
    const model = line.model?.trim() ? byKey.get(line.model.trim().toLowerCase()) : models[0]!.model;
    if (!model) throw ApiError.badRequest(`${line.model} is not one of this cut's models`);
    return { ...line, model };
  });
}

async function resolveRollId(tx: Tx, input: { rollId?: string; rollCode?: string }): Promise<string> {
  if (input.rollId) return input.rollId;
  const code = input.rollCode?.trim().toUpperCase();
  if (!code) throw ApiError.badRequest("Each roll needs a roll ID");
  const [roll] = await tx.select({ id: fabricRolls.id }).from(fabricRolls).where(eq(fabricRolls.rollCode, code));
  if (!roll) throw ApiError.badRequest(`No roll with ID ${code}`);
  return roll.id;
}

/**
 * Issues metres from a roll's store balance to a cutting operation — one
 * allocation per (operation, roll); issuing the same roll again adds to it.
 * Refuses more than the roll holds (applyRollChange) and rolls marked
 * damaged or under review.
 */
async function issueRoll(tx: Tx, cutting: { id: string; code: string; brandId: string }, input: RollIssueInput, actorUserId: string) {
  const rollId = await resolveRollId(tx, input);
  const issued = toUnits(input.issuedLength, METERS);
  if (issued <= 0n) throw ApiError.badRequest("Issued metres must be greater than 0");

  const roll = await lockRoll(tx, rollId);
  if (roll.status === "damaged" || roll.status === "under_review") {
    throw ApiError.conflict(`${roll.rollCode} is marked ${roll.status.replace("_", " ")} — clear that before issuing it`);
  }

  const [existing] = await tx
    .select()
    .from(cuttingRollAllocations)
    .where(and(eq(cuttingRollAllocations.cuttingId, cutting.id), eq(cuttingRollAllocations.rollId, rollId)));

  await applyRollChange(
    tx,
    rollId,
    { onHand: -issued, issued },
    {
      movementType: "issue",
      quantity: issued,
      cuttingId: cutting.id,
      brandId: cutting.brandId,
      fromLocation: roll.location,
      toLocation: "Cutting floor",
      notes: `Issued to ${cutting.code}`,
    },
    actorUserId,
  );

  if (existing) {
    await tx
      .update(cuttingRollAllocations)
      .set({ issuedLength: fromUnits(toUnits(existing.issuedLength, METERS) + issued, METERS) })
      .where(eq(cuttingRollAllocations.id, existing.id));
  } else {
    await tx.insert(cuttingRollAllocations).values({
      cuttingId: cutting.id,
      rollId,
      startingLength: roll.onHandLength,
      issuedLength: fromUnits(issued, METERS),
      pricePerMeter: roll.pricePerMeter,
    });
  }
}

function validateSizes(sizes: SizeLineInput[]) {
  const seen = new Set<string>();
  for (const line of sizes) {
    if (!line.color.trim()) throw ApiError.badRequest("Every size row needs a colour");
    if (!Number.isInteger(line.quantity) || line.quantity < 0) throw ApiError.badRequest("Piece counts must be whole numbers, 0 or more");
    const key = `${(line.model ?? "").trim().toLowerCase()}|${line.color.trim().toLowerCase()}|${line.size}`;
    if (seen.has(key)) throw ApiError.badRequest(`${line.model ? `${line.model} ` : ""}${line.color} / ${line.size} is listed twice`);
    seen.add(key);
  }
}

/** Creates a cutting operation and issues its rolls, all-or-nothing. */
export async function createCuttingOperation(input: CreateCuttingInput, actorUserId: string) {
  const models = normaliseModels(input.models, input.model);
  const sizes = assignModels(input.sizes, models);
  validateSizes(sizes);
  if (input.rolls.length === 0) throw ApiError.badRequest("A cutting operation needs at least one fabric roll");
  if (input.kind === "order" && !input.orderNumber?.trim()) throw ApiError.badRequest("Order cutting needs an order number");

  return db.transaction(async (tx) => {
    const [brand] = await tx.select({ id: brands.id }).from(brands).where(eq(brands.id, input.brandId));
    if (!brand) throw ApiError.badRequest("Unknown brand");

    // Link to the brand's real order when it exists — never create one.
    let linkedOrderId: string | null = null;
    if (input.kind === "order" && input.orderNumber) {
      const [order] = await tx
        .select({ id: orders.id, brandId: orders.brandId })
        .from(orders)
        .where(eq(orders.orderNumber, input.orderNumber.trim()));
      if (order && order.brandId !== input.brandId) throw ApiError.conflict(`Order ${input.orderNumber} belongs to another brand`);
      linkedOrderId = order?.id ?? null;
    }

    // Fabric defaults to the first roll's, so a scan-driven entry doesn't retype it.
    const firstRollId = await resolveRollId(tx, input.rolls[0]!);
    const [firstRoll] = await tx.select().from(fabricRolls).where(eq(fabricRolls.id, firstRollId));

    const [cutting] = await tx
      .insert(cuttingOperations)
      .values({
        code: await nextCode(tx, "cutting_operation_code_seq", "CUT-"),
        kind: input.kind,
        cutDate: input.cutDate,
        cutterName: input.cutterName?.trim() || null,
        brandId: input.brandId,
        productType: input.productType ?? null,
        model: modelLabel(models),
        fabricType: input.fabricType?.trim() || firstRoll!.fabricType,
        fabricColor: input.fabricColor?.trim() || firstRoll!.color,
        layers: input.layers ?? null,
        orderNumber: input.orderNumber?.trim() || null,
        linkedOrderId,
        specialLength: input.specialLength?.trim() || null,
        adjustments: input.adjustments?.trim() || null,
        notes: input.notes?.trim() || null,
        createdBy: actorUserId,
      })
      .returning();

    for (const roll of input.rolls) await issueRoll(tx, cutting!, roll, actorUserId);

    await tx.insert(cuttingModels).values(
      models.map((m, index) => ({
        cuttingId: cutting!.id,
        model: m.model,
        modelCode: m.modelCode,
        fabricShare: m.fabricShare === null ? null : m.fabricShare.toFixed(2),
        sortOrder: index,
      })),
    );
    const sizeRows = sizes.filter((line) => line.quantity > 0);
    if (sizeRows.length > 0) {
      await tx.insert(cuttingSizeQuantities).values(
        sizeRows.map((line) => ({ cuttingId: cutting!.id, model: line.model, color: line.color.trim(), size: line.size, quantity: line.quantity })),
      );
    }
    return cutting!;
  });
}

async function lockOpenCutting(tx: Tx, cuttingId: string) {
  const [cutting] = await tx.select().from(cuttingOperations).where(eq(cuttingOperations.id, cuttingId)).for("update");
  if (!cutting) throw ApiError.notFound("Cutting operation not found");
  if (cutting.status !== "issued") throw ApiError.conflict(`${cutting.code} is already ${cutting.status}`);
  return cutting;
}

/** The scanner's "issue to cutting": add a roll (or more metres from one) to an open operation. */
export async function issueRollToCutting(cuttingId: string, input: RollIssueInput, actorUserId: string) {
  return db.transaction(async (tx) => {
    const cutting = await lockOpenCutting(tx, cuttingId);
    await issueRoll(tx, cutting, input, actorUserId);
    return { issued: true };
  });
}

/** Replaces an open operation's size breakdown (counts are often finalised after the cut). */
export async function updateCuttingSizes(cuttingId: string, input: SizeLineInput[]) {
  return db.transaction(async (tx) => {
    const listed = await tx.select({ model: cuttingModels.model }).from(cuttingModels).where(eq(cuttingModels.cuttingId, cuttingId)).orderBy(asc(cuttingModels.sortOrder));
    const [own] = await tx.select({ model: cuttingOperations.model }).from(cuttingOperations).where(eq(cuttingOperations.id, cuttingId));
    if (!own) throw ApiError.notFound("Cutting operation not found");
    const sizes = assignModels(input, listed.length ? listed : [own]);
    validateSizes(sizes);
    const [cutting] = await tx.select().from(cuttingOperations).where(eq(cuttingOperations.id, cuttingId)).for("update");
    if (!cutting) throw ApiError.notFound("Cutting operation not found");
    if (cutting.status === "cancelled") throw ApiError.conflict(`${cutting.code} was cancelled`);
    const [batch] = await tx.select({ id: garmentProductionBatches.id }).from(garmentProductionBatches).where(eq(garmentProductionBatches.cuttingId, cuttingId));
    if (batch) throw ApiError.conflict(`${cutting.code} is already in production, so its piece counts are locked`);
    await tx.delete(cuttingSizeQuantities).where(eq(cuttingSizeQuantities.cuttingId, cuttingId));
    const rows = sizes.filter((line) => line.quantity > 0);
    if (rows.length > 0) {
      await tx.insert(cuttingSizeQuantities).values(rows.map((line) => ({ cuttingId, model: line.model, color: line.color.trim(), size: line.size, quantity: line.quantity })));
    }
    return { updated: true };
  });
}

export interface ReconcileInput {
  allocations: { allocationId: string; consumedLength: number | string; returnedLength: number | string; wasteLength: number | string }[];
  /** Required (and recorded with the approver) when issued ≠ consumed + returned + waste. */
  discrepancyReason?: string | null;
}

/**
 * Closes a cutting operation: for every roll, what was issued must equal
 * what was consumed + returned + wasted. Returned fabric goes back on the
 * same roll's store balance. Any unexplained shortfall is refused unless a
 * reason is given, in which case it's booked as an approved adjustment
 * against the roll. Material cost = consumed metres × that roll's own
 * purchase price; returned fabric is never costed as consumed.
 */
export async function reconcileCuttingOperation(cuttingId: string, input: ReconcileInput, actorUserId: string) {
  return db.transaction(async (tx) => {
    const cutting = await lockOpenCutting(tx, cuttingId);
    const allocations = await tx.select().from(cuttingRollAllocations).where(eq(cuttingRollAllocations.cuttingId, cuttingId));
    const byId = new Map(input.allocations.map((a) => [a.allocationId, a]));
    if (allocations.some((a) => !byId.has(a.id)) || input.allocations.length !== allocations.length) {
      throw ApiError.badRequest("Enter consumed / returned / waste metres for every roll on this operation");
    }

    const rollCodes = new Map(
      (await tx.select({ id: fabricRolls.id, code: fabricRolls.rollCode }).from(fabricRolls).where(inArray(fabricRolls.id, allocations.map((a) => a.rollId)))).map(
        (r) => [r.id, r.code],
      ),
    );

    const plan = allocations.map((allocation) => {
      const entry = byId.get(allocation.id)!;
      const issued = toUnits(allocation.issuedLength, METERS);
      const consumed = toUnits(entry.consumedLength, METERS);
      const returned = toUnits(entry.returnedLength, METERS);
      const waste = toUnits(entry.wasteLength, METERS);
      if (consumed < 0n || returned < 0n || waste < 0n) throw ApiError.badRequest("Metres can't be negative");
      const discrepancy = issued - consumed - returned - waste;
      const code = rollCodes.get(allocation.rollId) ?? "roll";
      if (discrepancy < 0n) {
        throw ApiError.conflict(
          `${code}: consumed + returned + waste (${fromUnits(consumed + returned + waste, METERS)} m) is more than the ${fromUnits(issued, METERS)} m issued`,
        );
      }
      return { allocation, issued, consumed, returned, waste, discrepancy, code };
    });

    const totalDiscrepancy = plan.reduce((sum, p) => sum + p.discrepancy, 0n);
    const reason = input.discrepancyReason?.trim();
    if (totalDiscrepancy > 0n && !reason) {
      throw ApiError.conflict(
        `${fromUnits(totalDiscrepancy, METERS)} m issued aren't accounted for (${plan
          .filter((p) => p.discrepancy > 0n)
          .map((p) => `${p.code}: ${fromUnits(p.discrepancy, METERS)} m`)
          .join(", ")}). Correct the figures, or approve the difference with a reason.`,
        { discrepancy: fromUnits(totalDiscrepancy, METERS) },
      );
    }

    for (const p of plan) {
      const base = { cuttingId, brandId: cutting.brandId };
      if (p.consumed > 0n) {
        await applyRollChange(tx, p.allocation.rollId, { issued: -p.consumed, consumed: p.consumed }, { ...base, movementType: "consume", quantity: p.consumed, notes: `Consumed in ${cutting.code}` }, actorUserId);
      }
      if (p.waste > 0n) {
        await applyRollChange(tx, p.allocation.rollId, { issued: -p.waste, waste: p.waste }, { ...base, movementType: "waste", quantity: p.waste, notes: `Waste from ${cutting.code}` }, actorUserId);
      }
      if (p.discrepancy > 0n) {
        await applyRollChange(
          tx,
          p.allocation.rollId,
          { issued: -p.discrepancy, adjustedOut: p.discrepancy },
          { ...base, movementType: "adjustment", quantity: p.discrepancy, notes: `Approved discrepancy on ${cutting.code}: ${reason}` },
          actorUserId,
        );
      }
      // Return last, so the roll's status reads "returned" once it's back on the shelf.
      if (p.returned > 0n) {
        await applyRollChange(
          tx,
          p.allocation.rollId,
          { issued: -p.returned, onHand: p.returned },
          { ...base, movementType: "return", quantity: p.returned, fromLocation: "Cutting floor", notes: `Returned from ${cutting.code}` },
          actorUserId,
        );
      }

      await tx
        .update(cuttingRollAllocations)
        .set({
          consumedLength: fromUnits(p.consumed, METERS),
          returnedLength: fromUnits(p.returned, METERS),
          wasteLength: fromUnits(p.waste, METERS),
          discrepancyLength: fromUnits(p.discrepancy, METERS),
          materialCost: fromUnits(multiply(p.consumed, METERS, toUnits(p.allocation.pricePerMeter, PRICE), PRICE, MONEY), MONEY),
        })
        .where(eq(cuttingRollAllocations.id, p.allocation.id));
    }

    const [updated] = await tx
      .update(cuttingOperations)
      .set({
        status: "reconciled",
        discrepancyLength: fromUnits(totalDiscrepancy, METERS),
        discrepancyReason: totalDiscrepancy > 0n ? reason! : null,
        approvedBy: totalDiscrepancy > 0n ? actorUserId : null,
        reconciledAt: new Date(),
        reconciledBy: actorUserId,
        updatedAt: new Date(),
      })
      .where(eq(cuttingOperations.id, cuttingId))
      .returning();
    return updated!;
  });
}

/** Cancels an operation before it's reconciled: every issued metre goes straight back to its roll. */
export async function cancelCuttingOperation(cuttingId: string, reason: string, actorUserId: string) {
  return db.transaction(async (tx) => {
    const cutting = await lockOpenCutting(tx, cuttingId);
    const allocations = await tx.select().from(cuttingRollAllocations).where(eq(cuttingRollAllocations.cuttingId, cuttingId));
    for (const allocation of allocations) {
      const issued = toUnits(allocation.issuedLength, METERS);
      await applyRollChange(
        tx,
        allocation.rollId,
        { issued: -issued, onHand: issued },
        { movementType: "return", quantity: issued, cuttingId, brandId: cutting.brandId, fromLocation: "Cutting floor", notes: `${cutting.code} cancelled: ${reason}` },
        actorUserId,
      );
      await tx
        .update(cuttingRollAllocations)
        .set({ consumedLength: "0", returnedLength: allocation.issuedLength, wasteLength: "0", materialCost: "0" })
        .where(eq(cuttingRollAllocations.id, allocation.id));
    }
    const [updated] = await tx
      .update(cuttingOperations)
      .set({ status: "cancelled", notes: [cutting.notes, `Cancelled: ${reason}`].filter(Boolean).join("\n"), updatedAt: new Date() })
      .where(eq(cuttingOperations.id, cuttingId))
      .returning();
    return updated!;
  });
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export interface CuttingFilters {
  from?: string;
  to?: string;
  brandId?: string;
  kind?: "bulk" | "order";
  status?: string;
  fabric?: string;
  color?: string;
}

/** Operations with their roll, metre, piece and cost totals — the list view and the daily report both build on this. */
export async function listCuttingOperations(filters: CuttingFilters = {}) {
  const rows = await db.execute<{
    id: string;
    code: string;
    kind: "bulk" | "order";
    cut_date: string;
    cutter_name: string | null;
    brand_id: string;
    brand_name: string;
    product_type: string | null;
    model: string;
    fabric_type: string;
    fabric_color: string | null;
    layers: number | null;
    order_number: string | null;
    linked_order_id: string | null;
    special_length: string | null;
    adjustments: string | null;
    notes: string | null;
    status: string;
    discrepancy_length: string;
    discrepancy_reason: string | null;
    roll_count: number;
    issued: string;
    consumed: string;
    returned: string;
    waste: string;
    material_cost: string;
    pieces: number;
    batch_id: string | null;
    created_by_name: string;
  }>(sql`
    select c.id, c.code, c.kind, c.cut_date::text, c.cutter_name, c.brand_id, b.name as brand_name, c.product_type, c.model,
      c.fabric_type, c.fabric_color, c.layers, c.order_number, c.linked_order_id, c.special_length, c.adjustments, c.notes,
      c.status, c.discrepancy_length::text, c.discrepancy_reason,
      coalesce(a.roll_count, 0) as roll_count, coalesce(a.issued, 0)::text as issued, coalesce(a.consumed, 0)::text as consumed,
      coalesce(a.returned, 0)::text as returned, coalesce(a.waste, 0)::text as waste, coalesce(a.material_cost, 0)::text as material_cost,
      coalesce((select sum(q.quantity)::int from cutting_size_quantities q where q.cutting_id = c.id), 0) as pieces,
      (select p.id from garment_production_batches p where p.cutting_id = c.id) as batch_id,
      u.full_name as created_by_name
    from cutting_operations c
    join brands b on b.id = c.brand_id
    join users u on u.id = c.created_by
    left join lateral (
      select count(*)::int as roll_count, sum(issued_length) as issued, sum(consumed_length) as consumed,
        sum(returned_length) as returned, sum(waste_length) as waste, sum(material_cost) as material_cost
      from cutting_roll_allocations where cutting_id = c.id
    ) a on true
    where true
      ${filters.from ? sql`and c.cut_date >= ${filters.from}` : sql``}
      ${filters.to ? sql`and c.cut_date <= ${filters.to}` : sql``}
      ${filters.brandId ? sql`and c.brand_id = ${filters.brandId}` : sql``}
      ${filters.kind ? sql`and c.kind = ${filters.kind}` : sql``}
      ${filters.status ? sql`and c.status = ${filters.status}` : sql``}
      ${filters.fabric ? sql`and c.fabric_type ilike ${`%${filters.fabric}%`}` : sql``}
      ${filters.color ? sql`and c.fabric_color ilike ${`%${filters.color}%`}` : sql``}
    order by c.cut_date desc, c.created_at desc
  `);
  return rows.rows.map((r) => ({
    id: r.id,
    code: r.code,
    kind: r.kind,
    cutDate: r.cut_date,
    cutterName: r.cutter_name,
    brandId: r.brand_id,
    brandName: r.brand_name,
    productType: r.product_type,
    model: r.model,
    fabricType: r.fabric_type,
    fabricColor: r.fabric_color,
    layers: r.layers,
    orderNumber: r.order_number,
    linkedOrderId: r.linked_order_id,
    specialLength: r.special_length,
    adjustments: r.adjustments,
    notes: r.notes,
    status: r.status,
    discrepancyLength: num(r.discrepancy_length),
    discrepancyReason: r.discrepancy_reason,
    rollCount: r.roll_count,
    issued: num(r.issued),
    consumed: num(r.consumed),
    returned: num(r.returned),
    waste: num(r.waste),
    materialCost: num(r.material_cost),
    pieces: r.pieces,
    batchId: r.batch_id,
    createdByName: r.created_by_name,
  }));
}

type SizeRow = { model: string; color: string; size: GarmentSize; quantity: number };
async function sizesFor(cuttingIds: string[]) {
  if (cuttingIds.length === 0) return new Map<string, SizeRow[]>();
  const rows = await db
    .select()
    .from(cuttingSizeQuantities)
    .where(inArray(cuttingSizeQuantities.cuttingId, cuttingIds))
    .orderBy(asc(cuttingSizeQuantities.model), asc(cuttingSizeQuantities.color));
  const map = new Map<string, SizeRow[]>();
  for (const row of rows) map.set(row.cuttingId, [...(map.get(row.cuttingId) ?? []), { model: row.model, color: row.color, size: row.size, quantity: row.quantity }]);
  return map;
}

/** A cut's models, in entry order, with their codes and fabric shares. */
export async function modelsFor(cuttingId: string) {
  const rows = await db.select().from(cuttingModels).where(eq(cuttingModels.cuttingId, cuttingId)).orderBy(asc(cuttingModels.sortOrder));
  if (rows.length === 0) {
    const [own] = await db.select({ model: cuttingOperations.model }).from(cuttingOperations).where(eq(cuttingOperations.id, cuttingId));
    return own ? [{ model: own.model, modelCode: null, fabricShare: null }] : [];
  }
  return rows.map((m) => ({ model: m.model, modelCode: m.modelCode, fabricShare: m.fabricShare === null ? null : num(m.fabricShare) }));
}

async function allocationsFor(cuttingIds: string[]) {
  if (cuttingIds.length === 0) return [];
  return db
    .select({
      id: cuttingRollAllocations.id,
      cuttingId: cuttingRollAllocations.cuttingId,
      rollId: cuttingRollAllocations.rollId,
      rollCode: fabricRolls.rollCode,
      fabricType: fabricRolls.fabricType,
      color: fabricRolls.color,
      startingLength: cuttingRollAllocations.startingLength,
      issuedLength: cuttingRollAllocations.issuedLength,
      consumedLength: cuttingRollAllocations.consumedLength,
      returnedLength: cuttingRollAllocations.returnedLength,
      wasteLength: cuttingRollAllocations.wasteLength,
      discrepancyLength: cuttingRollAllocations.discrepancyLength,
      pricePerMeter: cuttingRollAllocations.pricePerMeter,
      materialCost: cuttingRollAllocations.materialCost,
      rollOnHand: fabricRolls.onHandLength,
    })
    .from(cuttingRollAllocations)
    .innerJoin(fabricRolls, eq(fabricRolls.id, cuttingRollAllocations.rollId))
    .where(inArray(cuttingRollAllocations.cuttingId, cuttingIds))
    .orderBy(asc(fabricRolls.rollCode));
}

export async function getCuttingDetail(cuttingId: string) {
  const [operation] = (await listCuttingOperations()).filter((op) => op.id === cuttingId);
  if (!operation) throw ApiError.notFound("Cutting operation not found");
  const [sizes, models, allocations, reconciler] = await Promise.all([
    sizesFor([cuttingId]),
    modelsFor(cuttingId),
    allocationsFor([cuttingId]),
    db
      .select({ reconciledAt: cuttingOperations.reconciledAt, name: users.fullName })
      .from(cuttingOperations)
      .leftJoin(users, eq(users.id, cuttingOperations.reconciledBy))
      .where(eq(cuttingOperations.id, cuttingId)),
  ]);
  return {
    ...operation,
    reconciledAt: reconciler[0]?.reconciledAt ?? null,
    reconciledByName: reconciler[0]?.name ?? null,
    sizes: sizes.get(cuttingId) ?? [],
    models,
    allocations: allocations.map((a) => ({
      ...a,
      startingLength: num(a.startingLength),
      issuedLength: num(a.issuedLength),
      consumedLength: a.consumedLength === null ? null : num(a.consumedLength),
      returnedLength: a.returnedLength === null ? null : num(a.returnedLength),
      wasteLength: a.wasteLength === null ? null : num(a.wasteLength),
      discrepancyLength: num(a.discrepancyLength),
      pricePerMeter: num(a.pricePerMeter),
      materialCost: a.materialCost === null ? null : num(a.materialCost),
      rollOnHand: num(a.rollOnHand),
    })),
  };
}

/**
 * The electronic version of the paper "تقرير المقص دار اليومي": front side
 * = bulk cuts with their colour × size grids, back side = order-by-order
 * cuts, then the day's summary. Unlimited cuts and orders per day.
 * Cancelled operations are left out.
 */
export async function getDailyCuttingReport(date: string, brandId?: string) {
  const operations = (await listCuttingOperations({ from: date, to: date, brandId })).filter((op) => op.status !== "cancelled").reverse();
  const ids = operations.map((op) => op.id);
  const [sizes, allocations] = await Promise.all([sizesFor(ids), allocationsFor(ids)]);

  const withDetail = operations.map((op) => ({
    ...op,
    sizes: sizes.get(op.id) ?? [],
    rollCodes: allocations.filter((a) => a.cuttingId === op.id).map((a) => a.rollCode),
  }));
  const bulk = withDetail.filter((op) => op.kind === "bulk");
  const orderCuts = withDetail.filter((op) => op.kind === "order");

  const sum = (values: number[]) => num(fromUnits(values.reduce((s, v) => s + toUnits(v, METERS), 0n), METERS));
  const cutters = [...new Set(operations.map((op) => op.cutterName).filter(Boolean))];
  return {
    date,
    cutters,
    bulk,
    orders: orderCuts,
    summary: {
      bulkPieces: bulk.reduce((s, op) => s + op.pieces, 0),
      orderPieces: orderCuts.reduce((s, op) => s + op.pieces, 0),
      totalPieces: operations.reduce((s, op) => s + op.pieces, 0),
      rollsOpened: new Set(allocations.map((a) => a.rollId)).size,
      issued: sum(operations.map((op) => op.issued)),
      consumed: sum(operations.map((op) => op.consumed)),
      returned: sum(operations.map((op) => op.returned)),
      waste: sum(operations.map((op) => op.waste)),
      materialCost: num(fromUnits(operations.reduce((s, op) => s + toUnits(op.materialCost, MONEY), 0n), MONEY)),
      openOperations: operations.filter((op) => op.status === "issued").length,
    },
  };
}

/** Operations still open on the cutting floor — the scanner's "issue to which cut?" list. */
export async function listOpenCuttingOperations() {
  return db
    .select({ id: cuttingOperations.id, code: cuttingOperations.code, model: cuttingOperations.model, brandName: brands.name, cutDate: cuttingOperations.cutDate, kind: cuttingOperations.kind })
    .from(cuttingOperations)
    .innerJoin(brands, eq(brands.id, cuttingOperations.brandId))
    .where(eq(cuttingOperations.status, "issued"))
    .orderBy(desc(cuttingOperations.createdAt));
}
