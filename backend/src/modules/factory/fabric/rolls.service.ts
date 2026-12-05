import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { brands, cuttingOperations, fabricRollTransactions, fabricRolls, users, type RollStatus } from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { METERS, MONEY, PRICE, fromUnits, multiply, num, toUnits } from "./decimal.js";
import { applyRollChange, deriveRollStatus, lockRoll } from "./rollLedger.js";

export interface RollFilters {
  fabric?: string;
  color?: string;
  supplierId?: string;
  invoiceId?: string;
  status?: string;
  from?: string;
  to?: string;
  search?: string;
}

function mapRoll(r: Record<string, unknown>) {
  const onHand = toUnits(r.on_hand_length as string, METERS);
  const price = toUnits(r.price_per_meter as string, PRICE);
  return {
    id: r.id as string,
    rollCode: r.roll_code as string,
    rollNumber: r.roll_number as number,
    invoiceId: r.invoice_id as string,
    invoiceNumber: r.invoice_number as string,
    supplierId: r.supplier_id as string,
    supplierName: r.supplier_name as string,
    fabricType: r.fabric_type as string,
    color: (r.color as string | null) ?? null,
    description: (r.description as string | null) ?? null,
    measurement1: num(r.measurement_1 as string),
    measurement2: r.measurement_2 === null ? null : num(r.measurement_2 as string),
    originalLength: num(r.original_length as string),
    onHandLength: num(r.on_hand_length as string),
    issuedLength: num(r.issued_length as string),
    consumedLength: num(r.consumed_length as string),
    wasteLength: num(r.waste_length as string),
    adjustedOutLength: num(r.adjusted_out_length as string),
    pricePerMeter: num(r.price_per_meter as string),
    purchaseValue: num(fromUnits(multiply(toUnits(r.original_length as string, METERS), METERS, price, PRICE, MONEY), MONEY)),
    onHandValue: num(fromUnits(multiply(onHand, METERS, price, PRICE, MONEY), MONEY)),
    location: r.location as string,
    status: r.status as RollStatus,
    receivedDate: r.received_date as string,
  };
}
export type RollView = ReturnType<typeof mapRoll>;

const ROLL_SELECT = sql`
  select r.*, r.received_date::text as received_date, i.invoice_number, s.name as supplier_name
  from fabric_rolls r
  join factory_purchase_invoices i on i.id = r.invoice_id
  join factory_suppliers s on s.id = r.supplier_id
`;

export async function listRolls(filters: RollFilters = {}) {
  const rows = await db.execute(sql`
    ${ROLL_SELECT}
    where i.deleted_at is null
      ${filters.fabric ? sql`and r.fabric_type ilike ${`%${filters.fabric}%`}` : sql``}
      ${filters.color ? sql`and r.color ilike ${`%${filters.color}%`}` : sql``}
      ${filters.supplierId ? sql`and r.supplier_id = ${filters.supplierId}` : sql``}
      ${filters.invoiceId ? sql`and r.invoice_id = ${filters.invoiceId}` : sql``}
      ${filters.status ? sql`and r.status = ${filters.status}` : sql``}
      ${filters.from ? sql`and r.received_date >= ${filters.from}` : sql``}
      ${filters.to ? sql`and r.received_date <= ${filters.to}` : sql``}
      ${filters.search ? sql`and (r.roll_code ilike ${`%${filters.search}%`} or i.invoice_number ilike ${`%${filters.search}%`} or r.fabric_type ilike ${`%${filters.search}%`})` : sql``}
    order by r.received_date desc, r.roll_code
  `);
  return rows.rows.map(mapRoll);
}

/** Accepts a roll id, a roll code, or the full URL a printed QR label encodes. */
export function parseRollReference(reference: string): string {
  const trimmed = decodeURIComponent(reference.trim());
  const fromUrl = /\/factory\/rolls\/([^/?#]+)/i.exec(trimmed);
  return (fromUrl ? fromUrl[1]! : trimmed).toUpperCase();
}

async function findRoll(reference: string) {
  const ref = parseRollReference(reference);
  const isUuid = /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/.test(ref);
  const rows = await db.execute(sql`${ROLL_SELECT} where ${isUuid ? sql`r.id = ${ref.toLowerCase()}` : sql`r.roll_code = ${ref}`}`);
  const row = rows.rows[0];
  if (!row) throw ApiError.notFound(`No fabric roll matches "${reference.trim()}"`);
  return mapRoll(row);
}

/**
 * Everything the QR label answers: where the roll came from, every
 * movement with who/when/before/after, every cutting operation that drew on
 * it (model, colours and pieces produced, brand), and what became of each
 * metre.
 */
export async function getRollDetail(reference: string) {
  const roll = await findRoll(reference);
  const [history, cuts] = await Promise.all([
    db
      .select({
        id: fabricRollTransactions.id,
        movementType: fabricRollTransactions.movementType,
        quantity: fabricRollTransactions.quantity,
        onHandBefore: fabricRollTransactions.onHandBefore,
        onHandAfter: fabricRollTransactions.onHandAfter,
        cuttingId: fabricRollTransactions.cuttingId,
        cuttingCode: cuttingOperations.code,
        brandName: brands.name,
        fromLocation: fabricRollTransactions.fromLocation,
        toLocation: fabricRollTransactions.toLocation,
        notes: fabricRollTransactions.notes,
        performedByName: users.fullName,
        createdAt: fabricRollTransactions.createdAt,
      })
      .from(fabricRollTransactions)
      .innerJoin(users, eq(users.id, fabricRollTransactions.performedBy))
      .leftJoin(cuttingOperations, eq(cuttingOperations.id, fabricRollTransactions.cuttingId))
      .leftJoin(brands, eq(brands.id, fabricRollTransactions.brandId))
      .where(eq(fabricRollTransactions.rollId, roll.id))
      .orderBy(desc(fabricRollTransactions.createdAt), desc(fabricRollTransactions.id)),
    db.execute<{
      id: string;
      code: string;
      kind: string;
      cut_date: string;
      status: string;
      model: string;
      brand_name: string;
      issued_length: string;
      consumed_length: string | null;
      returned_length: string | null;
      waste_length: string | null;
      material_cost: string | null;
      colors: string | null;
      pieces: number;
    }>(sql`
      select c.id, c.code, c.kind, c.cut_date::text, c.status, c.model, b.name as brand_name,
        a.issued_length::text, a.consumed_length::text, a.returned_length::text, a.waste_length::text, a.material_cost::text,
        (select string_agg(distinct q.color, ', ') from cutting_size_quantities q where q.cutting_id = c.id) as colors,
        coalesce((select sum(q.quantity)::int from cutting_size_quantities q where q.cutting_id = c.id), 0) as pieces
      from cutting_roll_allocations a
      join cutting_operations c on c.id = a.cutting_id
      join brands b on b.id = c.brand_id
      where a.roll_id = ${roll.id}
      order by c.cut_date desc, c.created_at desc
    `),
  ]);

  return {
    ...roll,
    history: history.map((h) => ({ ...h, quantity: num(h.quantity), onHandBefore: num(h.onHandBefore), onHandAfter: num(h.onHandAfter) })),
    cuttingOperations: cuts.rows.map((c) => ({
      id: c.id,
      code: c.code,
      kind: c.kind,
      cutDate: c.cut_date,
      status: c.status,
      model: c.model,
      brandName: c.brand_name,
      issuedLength: num(c.issued_length),
      consumedLength: c.consumed_length === null ? null : num(c.consumed_length),
      returnedLength: c.returned_length === null ? null : num(c.returned_length),
      wasteLength: c.waste_length === null ? null : num(c.waste_length),
      materialCost: c.material_cost === null ? null : num(c.material_cost),
      colors: c.colors,
      pieces: c.pieces,
    })),
  };
}

/** Physical count correction: sets the store balance to what's actually on the shelf, recording the difference and why. */
export async function recountRoll(rollId: string, countedLength: number | string, reason: string, actorUserId: string) {
  return db.transaction(async (tx) => {
    const roll = await lockRoll(tx, rollId);
    const counted = toUnits(countedLength, METERS);
    if (counted < 0n) throw ApiError.badRequest("Counted metres can't be negative");
    const delta = counted - toUnits(roll.onHandLength, METERS);
    if (delta === 0n) return roll;
    // A count can't exceed what was ever bought minus what's accounted for elsewhere — adjusted_out absorbs the change.
    if (delta > 0n && delta > toUnits(roll.adjustedOutLength, METERS)) {
      throw ApiError.conflict(`${roll.rollCode} can't hold more than it was bought with — the most it can be counted at is ${fromUnits(toUnits(roll.onHandLength, METERS) + toUnits(roll.adjustedOutLength, METERS), METERS)} m`);
    }
    return applyRollChange(
      tx,
      rollId,
      { onHand: delta, adjustedOut: -delta },
      { movementType: "adjustment", quantity: delta < 0n ? -delta : delta, notes: `Recount to ${fromUnits(counted, METERS)} m: ${reason}` },
      actorUserId,
    );
  });
}

/** Writes off damaged metres from the store balance. */
export async function markRollDamage(rollId: string, meters: number | string, reason: string, actorUserId: string) {
  const amount = toUnits(meters, METERS);
  if (amount <= 0n) throw ApiError.badRequest("Damaged metres must be greater than 0");
  return db.transaction((tx) =>
    applyRollChange(tx, rollId, { onHand: -amount, adjustedOut: amount }, { movementType: "damage", quantity: amount, notes: `Damaged: ${reason}` }, actorUserId),
  );
}

export async function moveRoll(rollId: string, location: string, actorUserId: string) {
  return db.transaction(async (tx) => {
    const roll = await lockRoll(tx, rollId);
    if (roll.location === location.trim()) return roll;
    return applyRollChange(
      tx,
      rollId,
      {},
      { movementType: "transfer", quantity: 0n, fromLocation: roll.location, toLocation: location.trim(), notes: `Moved to ${location.trim()}` },
      actorUserId,
      { location: location.trim() },
    );
  });
}

const SETTABLE_STATUSES: ReadonlySet<RollStatus> = new Set(["reserved", "damaged", "under_review", "available"]);

/** Hand-set status (reserved / damaged / under review), or "available" to clear it. Balances don't change. */
export async function setRollStatus(rollId: string, status: RollStatus, note: string | null, actorUserId: string) {
  if (!SETTABLE_STATUSES.has(status)) throw ApiError.badRequest("That status is set automatically by the roll's movements");
  return db.transaction(async (tx) => {
    const roll = await lockRoll(tx, rollId);
    if (toUnits(roll.issuedLength, METERS) > 0n) throw ApiError.conflict(`${roll.rollCode} has fabric out on the cutting floor — reconcile that first`);
    // "available" means "clear the manual flag": let the balances decide (partially consumed, consumed, ...).
    const target =
      status === "available"
        ? deriveRollStatus(
            {
              original: toUnits(roll.originalLength, METERS),
              onHand: toUnits(roll.onHandLength, METERS),
              issued: 0n,
              consumed: toUnits(roll.consumedLength, METERS),
              waste: toUnits(roll.wasteLength, METERS),
              adjustedOut: toUnits(roll.adjustedOutLength, METERS),
            },
            "available",
            "status",
          )
        : status;
    return applyRollChange(
      tx,
      rollId,
      {},
      { movementType: "status", quantity: 0n, notes: `Status set to ${target.replace("_", " ")}${note ? `: ${note}` : ""}` },
      actorUserId,
      { status: target },
    );
  });
}

/** Rolls for printing labels: by id list, or every roll on an invoice. */
export async function getRollsForLabels(input: { rollIds?: string[]; invoiceId?: string }) {
  const rows = await db.execute(sql`
    ${ROLL_SELECT}
    where ${input.invoiceId ? sql`r.invoice_id = ${input.invoiceId}` : sql`r.id = any(${`{${(input.rollIds ?? []).join(",")}}`}::uuid[])`}
    order by r.roll_code
  `);
  return rows.rows.map(mapRoll);
}

export async function listRollLocations() {
  const rows = await db.selectDistinct({ location: fabricRolls.location }).from(fabricRolls).orderBy(asc(fabricRolls.location));
  return rows.map((r) => r.location);
}
