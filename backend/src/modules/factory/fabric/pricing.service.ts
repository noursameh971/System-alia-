/**
 * Factory settings and automatic finished-piece pricing.
 *
 *   material per piece = (consumed fabric cost [+ waste & approved-difference
 *                         cost when enabled] + expenses booked to the cut)
 *                        / pieces cut
 *   unit cost          = material per piece + manufacturing rate (by product type)
 *   unit price         = unit cost × (1 + markup %)
 *
 * Every figure is computed with exact decimals and rounded to piastres.
 */
import { eq, sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { cuttingOperations, factorySettings } from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { MONEY, fromUnits, num, rescale, toUnits } from "./decimal.js";
import type { Tx } from "./rollLedger.js";

export type FactorySettingsRow = typeof factorySettings.$inferSelect;

export async function getFactorySettings(tx: Tx | typeof db = db): Promise<FactorySettingsRow> {
  const [row] = await tx.select().from(factorySettings).where(eq(factorySettings.id, 1));
  if (row) return row;
  // The migration seeds the row; this only covers a database that skipped that insert.
  const [created] = await tx.insert(factorySettings).values({ id: 1 }).onConflictDoNothing().returning();
  return created ?? (await tx.select().from(factorySettings).where(eq(factorySettings.id, 1)))[0]!;
}

export function settingsView(row: FactorySettingsRow) {
  return {
    markupPercent: num(row.markupPercent),
    rateAbaya: num(row.rateAbaya),
    rateCasual: num(row.rateCasual),
    rateDefault: num(row.rateDefault),
    includeWasteInCost: row.includeWasteInCost,
    autoChargeOnDelivery: row.autoChargeOnDelivery,
    lowStockMeters: num(row.lowStockMeters),
    varianceToleranceMeters: num(row.varianceToleranceMeters),
    labelFactoryName: row.labelFactoryName,
    updatedAt: row.updatedAt,
  };
}

export interface FactorySettingsInput {
  markupPercent: number | string;
  rateAbaya: number | string;
  rateCasual: number | string;
  rateDefault: number | string;
  includeWasteInCost: boolean;
  autoChargeOnDelivery: boolean;
  lowStockMeters: number | string;
  varianceToleranceMeters: number | string;
  labelFactoryName: string;
}

export async function updateFactorySettings(input: FactorySettingsInput, actorUserId: string) {
  await getFactorySettings();
  const money = (v: number | string) => fromUnits(toUnits(v, MONEY), MONEY);
  const [row] = await db
    .update(factorySettings)
    .set({
      markupPercent: money(input.markupPercent),
      rateAbaya: money(input.rateAbaya),
      rateCasual: money(input.rateCasual),
      rateDefault: money(input.rateDefault),
      includeWasteInCost: input.includeWasteInCost,
      autoChargeOnDelivery: input.autoChargeOnDelivery,
      lowStockMeters: money(input.lowStockMeters),
      varianceToleranceMeters: money(input.varianceToleranceMeters),
      labelFactoryName: input.labelFactoryName.trim() || "Factory",
      updatedBy: actorUserId,
      updatedAt: new Date(),
    })
    .where(eq(factorySettings.id, 1))
    .returning();
  return settingsView(row!);
}

/** a / b rounded half up, for non-negative a and positive b. */
function divideRounded(a: bigint, b: bigint): bigint {
  return (2n * a + b) / (2n * b);
}

export interface PiecePricing {
  cuttingId: string;
  model: string | null;
  /** The model's fabric share %, when the cut's cost is split by shares. */
  fabricShare: number | null;
  pieces: number;
  fabricCost: number;
  wasteCost: number;
  directExpenses: number;
  materialPerPiece: number;
  manufacturingRate: number;
  unitCost: number;
  markupPercent: number;
  unitPrice: number;
  /** Exact strings for storage. */
  exact: { unitCost: string; unitPrice: string };
}

/**
 * Prices one piece from a reconciled cut, using the current settings. For a
 * multi-model cut, pass the model: when every model has a fabric share the
 * cut's cost is split by those shares and then over that model's pieces;
 * otherwise every piece in the cut carries the same material cost.
 */
export async function priceCut(tx: Tx | typeof db, cuttingId: string, model?: string): Promise<PiecePricing> {
  const settings = await getFactorySettings(tx);
  const [cutting] = await tx.select().from(cuttingOperations).where(eq(cuttingOperations.id, cuttingId));
  if (!cutting) throw ApiError.notFound("Cutting operation not found");

  const [totals] = (
    await tx.execute<{ fabric: string; waste: string; expenses: string; pieces: number }>(sql`
      select
        coalesce((select sum(material_cost) from cutting_roll_allocations where cutting_id = ${cuttingId}), 0)::text as fabric,
        coalesce((select sum(round((coalesce(waste_length, 0) + discrepancy_length) * price_per_meter, 2)) from cutting_roll_allocations where cutting_id = ${cuttingId}), 0)::text as waste,
        coalesce((select sum(amount) from factory_expenses where cutting_id = ${cuttingId} and deleted_at is null), 0)::text as expenses,
        coalesce((select sum(quantity)::int from cutting_size_quantities where cutting_id = ${cuttingId}), 0) as pieces
    `)
  ).rows;

  let pieces = totals!.pieces;
  const fabric = toUnits(totals!.fabric, MONEY);
  const waste = settings.includeWasteInCost ? toUnits(totals!.waste, MONEY) : 0n;
  const expenses = toUnits(totals!.expenses, MONEY);
  let pool = fabric + waste + expenses;
  let shareUnits: bigint | null = null; // share % at 2 dp, when the cost is split by model shares

  if (model) {
    type ShareRow = { model: string; fabric_share: string | null; pieces: number };
    const shares: ShareRow[] = (
      await tx.execute<ShareRow>(sql`
        select m.model, m.fabric_share::text as fabric_share,
          coalesce((select sum(q.quantity)::int from cutting_size_quantities q where q.cutting_id = m.cutting_id and q.model = m.model), 0) as pieces
        from cutting_models m where m.cutting_id = ${cuttingId}
      `)
    ).rows;
    const mine = shares.find((s: ShareRow) => s.model === model);
    if (shares.length > 1 && mine && shares.every((s: ShareRow) => s.fabric_share !== null)) {
      shareUnits = toUnits(mine.fabric_share!, MONEY);
      pool = divideRounded(pool * shareUnits * 100n, 10000n); // 4 dp
      pieces = mine.pieces;
    }
  }
  // Material per piece kept at 4 dp until the final rounding, so splitting 100.00 across 3 pieces doesn't lose a piastre per piece early.
  const pool4 = shareUnits === null ? pool * 100n : pool;
  const materialPerPiece4 = pieces > 0 ? divideRounded(pool4, BigInt(pieces)) : 0n;
  const rate = toUnits(cutting.productType === "abaya" ? settings.rateAbaya : cutting.productType === "casual" ? settings.rateCasual : settings.rateDefault, MONEY);
  const unitCost4 = materialPerPiece4 + rate * 100n;
  const markup = toUnits(settings.markupPercent, MONEY); // percent at 2 dp
  const unitPrice4 = unitCost4 + divideRounded(unitCost4 * markup, 10000n);
  const unitCost = rescale(unitCost4, 4, MONEY);
  const unitPrice = rescale(unitPrice4, 4, MONEY);

  return {
    cuttingId,
    model: model ?? null,
    fabricShare: shareUnits === null ? null : num(fromUnits(shareUnits, MONEY)),
    pieces,
    fabricCost: num(totals!.fabric),
    wasteCost: settings.includeWasteInCost ? num(totals!.waste) : 0,
    directExpenses: num(totals!.expenses),
    materialPerPiece: num(fromUnits(rescale(materialPerPiece4, 4, MONEY), MONEY)),
    manufacturingRate: num(fromUnits(rate, MONEY)),
    unitCost: num(fromUnits(unitCost, MONEY)),
    markupPercent: num(settings.markupPercent),
    unitPrice: num(fromUnits(unitPrice, MONEY)),
    exact: { unitCost: fromUnits(unitCost, MONEY), unitPrice: fromUnits(unitPrice, MONEY) },
  };
}
