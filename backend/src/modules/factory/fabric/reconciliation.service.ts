/**
 * Scan-vs-report reconciliation. For one day, compares what the uploaded
 * daily cutting report says happened to each roll with what was actually
 * recorded by scanning rolls out to cutting (cutting operations created on
 * the floor, not the ones made by importing that same report).
 *
 * Per roll: issued / consumed / remaining (الفضلة) / waste from both sides,
 * the differences, and a status:
 *   ok             — both agree within the tolerance in Factory Settings
 *   variance       — both have it, but metres differ
 *   not_scanned    — in the report, never scanned out
 *   not_in_report  — scanned out, missing from the report
 *   open           — scanned, cut not reconciled yet (only issued compared)
 *   no_roll_id     — report rows without a roll ID can't be matched
 * Plus pieces per model + colour from both sides.
 */
import { sql } from "drizzle-orm";
import { db } from "../../../db/client.js";
import { factoryImportRows } from "../../../db/schema/index.js";
import { METERS, fromUnits, num, toUnits } from "./decimal.js";
import { rowMeters, rowSizes, toIsoDate, type CuttingSheetRow } from "./cuttingImport.js";
import { getFactorySettings } from "./pricing.service.js";

type Status = "ok" | "variance" | "not_scanned" | "not_in_report" | "open" | "no_roll_id";

interface Side {
  issued: bigint;
  consumed: bigint;
  returned: bigint;
  waste: bigint;
}
const zero = (): Side => ({ issued: 0n, consumed: 0n, returned: 0n, waste: 0n });
const m = (units: bigint) => num(fromUnits(units, METERS));

export async function getScanReconciliation(input: { date: string; jobId?: string }) {
  const settings = await getFactorySettings();
  const tolerance = toUnits(settings.varianceToleranceMeters, METERS);

  // --- What the report says -------------------------------------------------
  const reportRows = (
    await db
      .select({ id: factoryImportRows.id, jobId: factoryImportRows.jobId, data: factoryImportRows.data, status: factoryImportRows.status })
      .from(factoryImportRows)
      .where(sql`${factoryImportRows.status} not in ('skipped', 'duplicate', 'invalid') ${input.jobId ? sql`and ${factoryImportRows.jobId} = ${input.jobId}` : sql``}`)
  ).filter((r) => toIsoDate((r.data as CuttingSheetRow).date) === input.date);

  const report = new Map<string, Side & { models: Set<string>; rows: number }>();
  const reportPieces = new Map<string, number>();
  let rowsWithoutRoll = 0;
  for (const row of reportRows) {
    const d = row.data as CuttingSheetRow;
    const pieceKey = `${(d.model ?? "—").trim()}|${(d.color ?? "—").trim()}`;
    reportPieces.set(pieceKey, (reportPieces.get(pieceKey) ?? 0) + rowSizes(d).reduce((s, x) => s + x.quantity, 0));
    const code = d.rollCode?.trim().toUpperCase();
    if (!code) {
      rowsWithoutRoll++;
      continue;
    }
    const metres = rowMeters(d);
    const acc = report.get(code) ?? { ...zero(), models: new Set<string>(), rows: 0 };
    acc.issued += metres.issued;
    acc.consumed += metres.consumed;
    acc.returned += metres.returned;
    acc.waste += metres.waste;
    if (d.model) acc.models.add(d.model);
    acc.rows++;
    report.set(code, acc);
  }

  // --- What was scanned out on the floor --------------------------------------
  const scanned = await db.execute<{
    roll_code: string;
    roll_on_hand: string;
    issued: string;
    consumed: string | null;
    returned: string | null;
    waste: string | null;
    open_cuts: number;
    cuts: string;
    models: string;
  }>(sql`
    select r.roll_code, r.on_hand_length::text as roll_on_hand,
      sum(a.issued_length)::text as issued,
      sum(a.consumed_length)::text as consumed, sum(a.returned_length)::text as returned, sum(a.waste_length + a.discrepancy_length)::text as waste,
      count(*) filter (where c.status = 'issued')::int as open_cuts,
      string_agg(distinct c.code, ', ') as cuts, string_agg(distinct c.model, ', ') as models
    from cutting_roll_allocations a
    join cutting_operations c on c.id = a.cutting_id
    join fabric_rolls r on r.id = a.roll_id
    where c.cut_date = ${input.date} and c.status <> 'cancelled' and c.import_row_id is null
    group by r.roll_code, r.on_hand_length
  `);
  const system = new Map(scanned.rows.map((r) => [r.roll_code, r]));

  const scannedPieces = await db.execute<{ model: string; color: string; pieces: number }>(sql`
    select q.model, q.color, sum(q.quantity)::int as pieces
    from cutting_size_quantities q join cutting_operations c on c.id = q.cutting_id
    where c.cut_date = ${input.date} and c.status <> 'cancelled' and c.import_row_id is null
    group by q.model, q.color
  `);

  const onHand = new Map(
    (
      await db.execute<{ roll_code: string; on_hand: string }>(sql`
        select roll_code, on_hand_length::text as on_hand from fabric_rolls
        where roll_code = any(${`{${[...report.keys()].map((c) => `"${c.replace(/"/g, "")}"`).join(",")}}`}::text[])
      `)
    ).rows.map((r) => [r.roll_code, r.on_hand]),
  );

  // --- Compare ------------------------------------------------------------------
  const codes = [...new Set([...report.keys(), ...system.keys()])].sort();
  const rolls = codes.map((code) => {
    const r = report.get(code);
    const s = system.get(code);
    const sys: Side = s
      ? { issued: toUnits(s.issued, METERS), consumed: toUnits(s.consumed, METERS), returned: toUnits(s.returned, METERS), waste: toUnits(s.waste, METERS) }
      : zero();
    const rep: Side = r ?? zero();
    const diff = { issued: rep.issued - sys.issued, consumed: rep.consumed - sys.consumed, returned: rep.returned - sys.returned, waste: rep.waste - sys.waste };
    const open = (s?.open_cuts ?? 0) > 0;
    const beyond = (v: bigint) => (v < 0n ? -v : v) > tolerance;
    let status: Status;
    if (!r) status = "not_in_report";
    else if (!s) status = "not_scanned";
    else if (open) status = beyond(diff.issued) ? "variance" : "open";
    else status = [diff.issued, diff.consumed, diff.returned, diff.waste].some(beyond) ? "variance" : "ok";
    return {
      rollCode: code,
      status,
      report: r ? { issued: m(rep.issued), consumed: m(rep.consumed), returned: m(rep.returned), waste: m(rep.waste), models: [...r.models].join(", "), rows: r.rows } : null,
      scanned: s ? { issued: m(sys.issued), consumed: s.consumed === null ? null : m(sys.consumed), returned: s.returned === null ? null : m(sys.returned), waste: s.waste === null ? null : m(sys.waste), cuts: s.cuts, models: s.models } : null,
      difference: { issued: m(diff.issued), consumed: m(diff.consumed), returned: m(diff.returned), waste: m(diff.waste) },
      onHandNow: num(s?.roll_on_hand ?? onHand.get(code) ?? 0),
    };
  });

  const pieceKeys = new Set([...reportPieces.keys(), ...scannedPieces.rows.map((p) => `${p.model.trim()}|${p.color.trim()}`)]);
  const pieces = [...pieceKeys].sort().map((key) => {
    const [model, color] = key.split("|");
    const reportCount = reportPieces.get(key) ?? 0;
    const scannedCount = scannedPieces.rows.find((p) => `${p.model.trim()}|${p.color.trim()}` === key)?.pieces ?? 0;
    return { model: model!, color: color!, report: reportCount, scanned: scannedCount, difference: reportCount - scannedCount };
  });

  const count = (status: Status) => rolls.filter((r) => r.status === status).length;
  return {
    date: input.date,
    toleranceMeters: num(settings.varianceToleranceMeters),
    reportRowCount: reportRows.length,
    rowsWithoutRoll,
    summary: {
      rolls: rolls.length,
      ok: count("ok"),
      variance: count("variance"),
      notScanned: count("not_scanned"),
      notInReport: count("not_in_report"),
      open: count("open"),
      pieceMismatches: pieces.filter((p) => p.difference !== 0).length,
    },
    rolls,
    pieces,
  };
}
