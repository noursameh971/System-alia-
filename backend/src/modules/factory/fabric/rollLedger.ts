import { eq } from "drizzle-orm";
import type { PgTransaction } from "drizzle-orm/pg-core";
import { fabricRollTransactions, fabricRolls, type RollMovementType, type RollStatus } from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { METERS, fromUnits, toUnits } from "./decimal.js";

// PgTransaction's generic params aren't meaningfully constrainable here; see stockMovements.service.ts's identical alias.
export type Tx = PgTransaction<any, any, any>;

export type FabricRollRow = typeof fabricRolls.$inferSelect;

/** Signed metre deltas to a roll's balance columns. Their sum must be zero — metres only ever move between buckets. */
export interface RollDelta {
  onHand?: bigint;
  issued?: bigint;
  consumed?: bigint;
  waste?: bigint;
  adjustedOut?: bigint;
}

export interface RollMovement {
  movementType: RollMovementType;
  /** Metres this movement is about (always positive; direction is in movementType). */
  quantity: bigint;
  invoiceId?: string | null;
  cuttingId?: string | null;
  brandId?: string | null;
  fromLocation?: string | null;
  toLocation?: string | null;
  notes?: string | null;
}

/** Statuses a person sets by hand; the automatic ones below never override them except by issuing/consuming the roll. */
const MANUAL_STATUSES: ReadonlySet<RollStatus> = new Set(["reserved", "damaged", "under_review"]);

/**
 * The status a roll's balances imply. `lastMovement` distinguishes a roll
 * that just had fabric handed back from cutting ("returned") from one that
 * is simply partly used.
 */
export function deriveRollStatus(
  balances: { original: bigint; onHand: bigint; issued: bigint; consumed: bigint; waste: bigint; adjustedOut: bigint },
  current: RollStatus,
  lastMovement: RollMovementType,
): RollStatus {
  if (balances.issued > 0n) return "issued";
  if (balances.onHand === 0n) {
    if (balances.consumed === 0n && balances.waste === 0n) return "damaged";
    return "consumed";
  }
  if (MANUAL_STATUSES.has(current) && lastMovement !== "return") return current;
  if (balances.consumed > 0n || balances.waste > 0n) return lastMovement === "return" ? "returned" : "partially_consumed";
  return "available";
}

/** Locks a roll row for the rest of the transaction. */
export async function lockRoll(tx: Tx, rollId: string): Promise<FabricRollRow> {
  const [roll] = await tx.select().from(fabricRolls).where(eq(fabricRolls.id, rollId)).for("update");
  if (!roll) throw ApiError.notFound("Fabric roll not found");
  return roll;
}

/**
 * The one way a roll's balances change: lock, apply deltas, refuse anything
 * that would go negative, recompute status, write the audit row — all in the
 * caller's transaction. The table's CHECK constraints are the backstop.
 */
export async function applyRollChange(
  tx: Tx,
  rollId: string,
  delta: RollDelta,
  movement: RollMovement,
  actorUserId: string,
  options: { status?: RollStatus; location?: string } = {},
): Promise<FabricRollRow> {
  const roll = await lockRoll(tx, rollId);

  const before = {
    original: toUnits(roll.originalLength, METERS),
    onHand: toUnits(roll.onHandLength, METERS),
    issued: toUnits(roll.issuedLength, METERS),
    consumed: toUnits(roll.consumedLength, METERS),
    waste: toUnits(roll.wasteLength, METERS),
    adjustedOut: toUnits(roll.adjustedOutLength, METERS),
  };
  const after = {
    original: before.original,
    onHand: before.onHand + (delta.onHand ?? 0n),
    issued: before.issued + (delta.issued ?? 0n),
    consumed: before.consumed + (delta.consumed ?? 0n),
    waste: before.waste + (delta.waste ?? 0n),
    adjustedOut: before.adjustedOut + (delta.adjustedOut ?? 0n),
  };

  if (after.onHand < 0n) {
    throw ApiError.conflict(
      `${roll.rollCode} only has ${fromUnits(before.onHand, METERS)} m in store — can't take ${fromUnits(-(delta.onHand ?? 0n), METERS)} m`,
      { rollCode: roll.rollCode, available: fromUnits(before.onHand, METERS) },
    );
  }
  if (after.issued < 0n) {
    throw ApiError.conflict(`${roll.rollCode} only has ${fromUnits(before.issued, METERS)} m out on the cutting floor`);
  }
  if (after.consumed < 0n || after.waste < 0n) throw ApiError.conflict(`${roll.rollCode}: that change would make a balance negative`);

  const status = options.status ?? deriveRollStatus(after, roll.status, movement.movementType);
  const location = options.location ?? roll.location;

  const [updated] = await tx
    .update(fabricRolls)
    .set({
      onHandLength: fromUnits(after.onHand, METERS),
      issuedLength: fromUnits(after.issued, METERS),
      consumedLength: fromUnits(after.consumed, METERS),
      wasteLength: fromUnits(after.waste, METERS),
      adjustedOutLength: fromUnits(after.adjustedOut, METERS),
      status,
      location,
      updatedAt: new Date(),
    })
    .where(eq(fabricRolls.id, rollId))
    .returning();

  await tx.insert(fabricRollTransactions).values({
    rollId,
    movementType: movement.movementType,
    quantity: fromUnits(movement.quantity, METERS),
    onHandBefore: fromUnits(before.onHand, METERS),
    onHandAfter: fromUnits(after.onHand, METERS),
    invoiceId: movement.invoiceId ?? null,
    cuttingId: movement.cuttingId ?? null,
    brandId: movement.brandId ?? null,
    fromLocation: movement.fromLocation ?? null,
    toLocation: movement.toLocation ?? null,
    notes: movement.notes ?? null,
    performedBy: actorUserId,
  });

  return updated!;
}
