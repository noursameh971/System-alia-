/**
 * Imports cutting workers' Excel sheets. Upload → rows are parsed into a
 * pending job with a status per row (ready / review / duplicate / invalid);
 * nothing touches inventory. The user fixes or maps columns, then approves:
 * only approved rows become cutting operations (issued and reconciled in
 * one transaction per operation), and only then does fabric leave a roll.
 *
 * Rows sharing date + cutter + brand + model + fabric + product type are one
 * cutting operation with a size row per colour, like a box on the paper report.
 */
import crypto from "node:crypto";
import { and, asc, eq, inArray } from "drizzle-orm";
import * as XLSX from "xlsx";
import { db } from "../../../db/client.js";
import { brands, cuttingRollAllocations, factoryImportJobs, factoryImportRows, fabricRolls, GARMENT_SIZES, type GarmentSize, type ImportRowStatus } from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { METERS, fromUnits, toUnits } from "./decimal.js";
import { createCuttingOperation, reconcileCuttingOperation } from "./cutting.service.js";
import { loadAttachment, readWorkbook } from "./invoiceImport.js";

export const CUTTING_SHEET_FIELDS = [
  "date",
  "cutter",
  "brand",
  "productType",
  "model",
  "fabricType",
  "color",
  "rollCode",
  "layers",
  "issued",
  "consumed",
  "returned",
  "waste",
  "S",
  "M",
  "L",
  "XL",
  "XXL",
  "orderNumber",
  "notes",
] as const;
export type CuttingSheetField = (typeof CUTTING_SHEET_FIELDS)[number];

const FIELD_PATTERNS: Record<CuttingSheetField, RegExp> = {
  date: /^(ال)?تاريخ|^date/i,
  cutter: /(ال)?مقص\s*دار|(ال)?قصاص|(ال)?عامل|cutter|worker|employee/i,
  brand: /(ال)?براند|(ال)?عميل|(ال)?ماركة|brand|client/i,
  productType: /^(ال)?نوع|product\s*type|^type$/i,
  model: /(ال)?موديل|model|style/i,
  fabricType: /(ال)?خامة|(ال)?قماش|fabric/i,
  color: /(ال)?لون|colou?r/i,
  rollCode: /كود|رقم\s*(ال)?توب|رقم\s*(ال)?ثوب|roll\s*(id|code|no)|qr/i,
  layers: /(ال)?طبقات|layers?/i,
  issued: /(ال)?منصرف|(ال)?مستلم|issued|(ال)?(أ|ا)متار(?!\s*(ال)?مستهلك)|^meters?$/i,
  consumed: /(ال)?مستهلك|consumed|used/i,
  returned: /(ال)?فضلة|(ال)?متبق(ي|ى)|(ال)?مرتجع|(ال)?فاضل|returned|remain/i,
  waste: /(ال)?هالك|(ال)?هدر|waste|scrap/i,
  S: /^s$/i,
  M: /^m$/i,
  L: /^l$/i,
  XL: /^xl$/i,
  XXL: /^(xxl|2xl)$/i,
  orderNumber: /رقم\s*(ال)?(أ|ا)وردر|order\s*(no|number|#)/i,
  notes: /ملاحظ|notes?|remarks?/i,
};

export interface CuttingSheetMapping {
  sheet: string;
  headerRow: number;
  columns: Partial<Record<CuttingSheetField, number>>;
}

export type CuttingSheetRow = Partial<Record<CuttingSheetField, string>>;

type Cell = string | number | boolean | Date | null;

function cellText(cell: Cell): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return String(cell)
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .trim();
}

function toIsoDate(raw: string): string | null {
  if (!raw) return null;
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const parsed = XLSX.SSF.parse_date_code(Number(raw));
    return parsed ? `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}` : null;
  }
  let m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(raw);
  if (m) return `${m[1]}-${m[2]!.padStart(2, "0")}-${m[3]!.padStart(2, "0")}`;
  m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(raw);
  if (m) return `${m[3]!.length === 2 ? `20${m[3]}` : m[3]}-${m[2]!.padStart(2, "0")}-${m[1]!.padStart(2, "0")}`;
  return null;
}

function detectMapping(grid: Cell[][], sheet: string): CuttingSheetMapping | null {
  let best: CuttingSheetMapping | null = null;
  let bestScore = 0;
  for (let r = 0; r < Math.min(grid.length, 30); r++) {
    const columns: Partial<Record<CuttingSheetField, number>> = {};
    (grid[r] ?? []).forEach((cell, c) => {
      const text = cellText(cell);
      if (!text || text.length > 40) return;
      // Sizes first: "M" must not be swallowed by a looser pattern.
      const field =
        (GARMENT_SIZES as readonly string[]).find((size) => FIELD_PATTERNS[size as GarmentSize].test(text)) ??
        CUTTING_SHEET_FIELDS.find((f) => !(GARMENT_SIZES as readonly string[]).includes(f) && FIELD_PATTERNS[f].test(text));
      if (field && columns[field as CuttingSheetField] === undefined) columns[field as CuttingSheetField] = c;
    });
    const score = Object.keys(columns).length;
    if (score > bestScore) {
      bestScore = score;
      best = { sheet, headerRow: r, columns };
    }
  }
  return bestScore >= 3 ? best : null;
}

function grid(workbook: XLSX.WorkBook, sheet: string): Cell[][] {
  const ws = workbook.Sheets[sheet];
  if (!ws) throw ApiError.badRequest(`Sheet "${sheet}" not found`);
  return XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
}

/** Stable identity of a row's content — the same line submitted twice (in this file or an earlier one) is flagged. */
function fingerprint(row: CuttingSheetRow): string {
  const normalized = CUTTING_SHEET_FIELDS.filter((f) => f !== "notes").map((f) => (row[f] ?? "").toLowerCase().replace(/\s+/g, " ").trim());
  return crypto.createHash("sha256").update(normalized.join("|")).digest("hex");
}

interface Validation {
  status: ImportRowStatus;
  message: string | null;
}

async function validateRows(rows: { rowNumber: number; data: CuttingSheetRow; fingerprint: string }[], jobId: string | null) {
  const brandRows = await db.select({ id: brands.id, name: brands.name, code: brands.code }).from(brands);
  const rollCodes = [...new Set(rows.map((r) => r.data.rollCode?.trim().toUpperCase()).filter((c): c is string => Boolean(c)))];
  const knownRolls = rollCodes.length
    ? new Set((await db.select({ code: fabricRolls.rollCode }).from(fabricRolls).where(inArray(fabricRolls.rollCode, rollCodes))).map((r) => r.code))
    : new Set<string>();
  const fingerprints = rows.map((r) => r.fingerprint);
  const imported = fingerprints.length
    ? new Set(
        (
          await db
            .select({ fingerprint: factoryImportRows.fingerprint, jobId: factoryImportRows.jobId })
            .from(factoryImportRows)
            .where(and(inArray(factoryImportRows.fingerprint, fingerprints), eq(factoryImportRows.status, "imported")))
        )
          .filter((r) => r.jobId !== jobId)
          .map((r) => r.fingerprint),
      )
    : new Set<string>();

  const seen = new Set<string>();
  return rows.map((row): Validation => {
    const d = row.data;
    const problems: string[] = [];
    if (imported.has(row.fingerprint)) return { status: "duplicate", message: "Already imported from an earlier sheet" };
    if (seen.has(row.fingerprint)) return { status: "duplicate", message: "Same as an earlier row in this file" };
    seen.add(row.fingerprint);

    const pieces = GARMENT_SIZES.map((s) => d[s] ?? "").filter(Boolean);
    if (pieces.some((p) => !/^\d+$/.test(p))) return { status: "invalid", message: "Size quantities must be whole numbers" };
    for (const field of ["issued", "consumed", "returned", "waste", "layers"] as const) {
      if (d[field] && !/^\d+(\.\d+)?$/.test(d[field]!.replace(/,/g, ""))) return { status: "invalid", message: `"${d[field]}" isn't a number (${field})` };
    }
    if (!d.date || !toIsoDate(d.date)) problems.push("date");
    if (!d.model) problems.push("model");
    if (!d.color) problems.push("colour");
    if (!d.rollCode) problems.push("roll ID (scan or type the QR roll ID)");
    else if (!knownRolls.has(d.rollCode.trim().toUpperCase())) problems.push(`roll ${d.rollCode} doesn't exist`);
    const brand = d.brand
      ? brandRows.find((b) => [b.name, b.code].some((v) => v.toLowerCase() === d.brand!.trim().toLowerCase()))
      : null;
    if (!d.brand) problems.push("brand");
    else if (!brand) problems.push(`brand "${d.brand}" isn't ${brandRows.map((b) => b.name).join(" or ")}`);
    const consumed = d.consumed ? toUnits(d.consumed.replace(/,/g, ""), METERS) : null;
    if (consumed === null) problems.push("consumed metres");
    if (d.issued && consumed !== null) {
      const accounted = consumed + toUnits(d.returned?.replace(/,/g, "") || 0, METERS) + toUnits(d.waste?.replace(/,/g, "") || 0, METERS);
      if (accounted > toUnits(d.issued.replace(/,/g, ""), METERS)) problems.push("consumed + returned + waste is more than issued");
    }
    return problems.length ? { status: "review", message: `Needs: ${problems.join(", ")}` } : { status: "ready", message: null };
  });
}

function rowsFromGrid(cells: Cell[][], mapping: CuttingSheetMapping) {
  const out: { rowNumber: number; data: CuttingSheetRow; fingerprint: string }[] = [];
  for (let r = mapping.headerRow + 1; r < cells.length; r++) {
    const raw = cells[r] ?? [];
    const data: CuttingSheetRow = {};
    for (const [field, col] of Object.entries(mapping.columns) as [CuttingSheetField, number][]) {
      const cell = raw[col] ?? null;
      const text = cellText(cell);
      if (text) data[field] = field === "date" && typeof cell === "number" ? String(cell) : text;
    }
    if (Object.keys(data).length === 0) continue; // blank line
    // Every non-blank row is kept — a total line or a stray note becomes "invalid", never silently dropped.
    out.push({ rowNumber: r + 1, data, fingerprint: fingerprint(data) });
  }
  return out;
}

async function writeRows(jobId: string, rows: { rowNumber: number; data: CuttingSheetRow; fingerprint: string }[]) {
  const validations = await validateRows(rows, jobId);
  await db.transaction(async (tx) => {
    await tx.delete(factoryImportRows).where(eq(factoryImportRows.jobId, jobId));
    if (rows.length === 0) return;
    await tx.insert(factoryImportRows).values(
      rows.map((row, i) => ({ jobId, rowNumber: row.rowNumber, data: row.data as Record<string, unknown>, fingerprint: row.fingerprint, status: validations[i]!.status, message: validations[i]!.message })),
    );
  });
}

export async function startCuttingSheetImport(attachmentId: string, actorUserId: string) {
  const attachment = await loadAttachment(attachmentId);
  const workbook = readWorkbook(attachment.bytes);
  let mapping: CuttingSheetMapping | null = null;
  for (const sheet of workbook.SheetNames) {
    mapping = detectMapping(grid(workbook, sheet), sheet);
    if (mapping) break;
  }
  const [job] = await db.insert(factoryImportJobs).values({ kind: "cutting_sheet", attachmentId, createdBy: actorUserId }).returning();
  if (mapping) await writeRows(job!.id, rowsFromGrid(grid(workbook, mapping.sheet), mapping));
  return getCuttingSheetImport(job!.id, mapping);
}

export async function remapCuttingSheetImport(jobId: string, mapping: CuttingSheetMapping) {
  const job = await loadJob(jobId);
  const workbook = readWorkbook((await loadAttachment(job.attachmentId)).bytes);
  await writeRows(jobId, rowsFromGrid(grid(workbook, mapping.sheet), mapping));
  return getCuttingSheetImport(jobId, mapping);
}

async function loadJob(jobId: string) {
  const [job] = await db.select().from(factoryImportJobs).where(eq(factoryImportJobs.id, jobId));
  if (!job) throw ApiError.notFound("Import not found");
  return job;
}

export async function getCuttingSheetImport(jobId: string, mapping?: CuttingSheetMapping | null) {
  const job = await loadJob(jobId);
  const attachment = await loadAttachment(job.attachmentId);
  const workbook = readWorkbook(attachment.bytes);
  const resolved = mapping ?? (() => {
    for (const sheet of workbook.SheetNames) {
      const m = detectMapping(grid(workbook, sheet), sheet);
      if (m) return m;
    }
    return null;
  })();
  const sheet = resolved?.sheet ?? workbook.SheetNames[0]!;
  const rows = await db.select().from(factoryImportRows).where(eq(factoryImportRows.jobId, jobId)).orderBy(asc(factoryImportRows.rowNumber));
  const count = (status: ImportRowStatus) => rows.filter((r) => r.status === status).length;
  return {
    id: job.id,
    status: job.status,
    filename: attachment.filename,
    sheetNames: workbook.SheetNames,
    mapping: resolved,
    fields: CUTTING_SHEET_FIELDS,
    grid: grid(workbook, sheet).slice(0, 40).map((row) => Array.from({ length: Math.min(Math.max(row.length, 1), 30) }, (_, c) => cellText(row[c] ?? null))),
    rows: rows.map((r) => ({ id: r.id, rowNumber: r.rowNumber, data: r.data as CuttingSheetRow, status: r.status, message: r.message, cuttingId: r.cuttingId })),
    summary: {
      detected: rows.length,
      ready: count("ready"),
      review: count("review"),
      duplicate: count("duplicate"),
      invalid: count("invalid"),
      imported: count("imported"),
      skipped: count("skipped"),
    },
  };
}

/** Saves a corrected row (from the preview grid) and re-validates it. */
export async function updateCuttingSheetRow(jobId: string, rowId: string, data: CuttingSheetRow) {
  const [row] = await db.select().from(factoryImportRows).where(and(eq(factoryImportRows.id, rowId), eq(factoryImportRows.jobId, jobId)));
  if (!row) throw ApiError.notFound("Row not found");
  if (row.status === "imported") throw ApiError.conflict("This row was already imported");
  const clean: CuttingSheetRow = {};
  for (const field of CUTTING_SHEET_FIELDS) if (data[field]?.toString().trim()) clean[field] = data[field]!.toString().trim();
  const fp = fingerprint(clean);
  const others = (await db.select().from(factoryImportRows).where(eq(factoryImportRows.jobId, jobId)))
    .filter((r) => r.id !== rowId && r.rowNumber < row.rowNumber)
    .map((r) => ({ rowNumber: r.rowNumber, data: r.data as CuttingSheetRow, fingerprint: r.fingerprint }));
  const [validation] = (await validateRows([...others, { rowNumber: row.rowNumber, data: clean, fingerprint: fp }], jobId)).slice(-1);
  await db.update(factoryImportRows).set({ data: clean as Record<string, unknown>, fingerprint: fp, status: validation!.status, message: validation!.message }).where(eq(factoryImportRows.id, rowId));
  return getCuttingSheetImport(jobId);
}

function decimalField(value: string | undefined): string {
  return value ? fromUnits(toUnits(value.replace(/,/g, ""), METERS), METERS) : "0";
}

/**
 * Turns the chosen "ready" rows into cutting operations. Each group (one
 * operation) is created and reconciled in its own transaction pair; a group
 * that fails (e.g. the roll no longer holds enough fabric) is reported and
 * its rows stay pending — it never half-applies.
 */
export async function approveCuttingSheetRows(jobId: string, rowIds: string[], actorUserId: string) {
  const job = await loadJob(jobId);
  const rows = (await db.select().from(factoryImportRows).where(and(eq(factoryImportRows.jobId, job.id), inArray(factoryImportRows.id, rowIds)))).filter(
    (r) => r.status === "ready",
  );
  if (rows.length === 0) throw ApiError.badRequest("Select at least one row marked Ready");
  const brandRows = await db.select({ id: brands.id, name: brands.name, code: brands.code }).from(brands);

  const groups = new Map<string, typeof rows>();
  for (const row of rows) {
    const d = row.data as CuttingSheetRow;
    const key = [toIsoDate(d.date ?? ""), d.cutter, d.brand, d.model, d.fabricType, d.productType, d.orderNumber].map((v) => (v ?? "").toLowerCase().trim()).join("|");
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }

  const results: { rowNumbers: number[]; cuttingCode?: string; error?: string }[] = [];
  for (const group of groups.values()) {
    const first = group[0]!.data as CuttingSheetRow;
    const brand = brandRows.find((b) => [b.name, b.code].some((v) => v.toLowerCase() === first.brand!.trim().toLowerCase()))!;
    const sizes = new Map<string, { color: string; size: GarmentSize; quantity: number }>();
    const perRoll = new Map<string, { consumed: bigint; returned: bigint; waste: bigint; issued: bigint }>();
    for (const row of group) {
      const d = row.data as CuttingSheetRow;
      for (const size of GARMENT_SIZES) {
        const qty = Number(d[size] ?? 0);
        if (!qty) continue;
        const key = `${d.color!.toLowerCase()}|${size}`;
        const existing = sizes.get(key);
        sizes.set(key, { color: d.color!, size, quantity: (existing?.quantity ?? 0) + qty });
      }
      const code = d.rollCode!.trim().toUpperCase();
      const consumed = toUnits(decimalField(d.consumed), METERS);
      const returned = toUnits(decimalField(d.returned), METERS);
      const waste = toUnits(decimalField(d.waste), METERS);
      const issued = d.issued ? toUnits(decimalField(d.issued), METERS) : consumed + returned + waste;
      const acc = perRoll.get(code) ?? { consumed: 0n, returned: 0n, waste: 0n, issued: 0n };
      perRoll.set(code, { consumed: acc.consumed + consumed, returned: acc.returned + returned, waste: acc.waste + waste, issued: acc.issued + issued });
    }

    try {
      const productType = /عباي|abaya/i.test(first.productType ?? "") ? "abaya" : /كاجوال|casual/i.test(first.productType ?? "") ? "casual" : null;
      const cutting = await createCuttingOperation(
        {
          kind: first.orderNumber ? "order" : "bulk",
          cutDate: toIsoDate(first.date!)!,
          cutterName: first.cutter ?? null,
          brandId: brand.id,
          productType,
          model: first.model!,
          fabricType: first.fabricType ?? null,
          fabricColor: group.length === 1 ? (first.color ?? null) : null,
          layers: first.layers ? Number(first.layers) : null,
          orderNumber: first.orderNumber ?? null,
          notes: [`Imported from worker sheet (rows ${group.map((g) => g.rowNumber).join(", ")})`, first.notes].filter(Boolean).join(" — "),
          sizes: [...sizes.values()],
          rolls: [...perRoll.entries()].map(([rollCode, m]) => ({ rollCode, issuedLength: fromUnits(m.issued, METERS) })),
        },
        actorUserId,
      );
      const detail = await db.select({ id: fabricRolls.id, code: fabricRolls.rollCode }).from(fabricRolls).where(inArray(fabricRolls.rollCode, [...perRoll.keys()]));
      const allocations = await db.select().from(cuttingRollAllocations).where(eq(cuttingRollAllocations.cuttingId, cutting.id));
      const discrepancy = [...perRoll.values()].some((m) => m.issued !== m.consumed + m.returned + m.waste);
      try {
        await reconcileCuttingOperation(
          cutting.id,
          {
            allocations: allocations.map((a) => {
              const code = detail.find((r) => r.id === a.rollId)!.code;
              const m = perRoll.get(code)!;
              return { allocationId: a.id, consumedLength: fromUnits(m.consumed, METERS), returnedLength: fromUnits(m.returned, METERS), wasteLength: fromUnits(m.waste, METERS) };
            }),
            // A worker sheet with issued > consumed+returned+waste is imported as issued only; a manager reconciles it with a reason.
            discrepancyReason: null,
          },
          actorUserId,
        );
      } catch (err) {
        if (!discrepancy) throw err;
      }
      await db.update(factoryImportRows).set({ status: "imported", cuttingId: cutting.id, message: discrepancy ? `Imported as ${cutting.code} — left open: issued metres don't add up, reconcile it with a reason` : `Imported as ${cutting.code}` }).where(inArray(factoryImportRows.id, group.map((g) => g.id)));
      results.push({ rowNumbers: group.map((g) => g.rowNumber), cuttingCode: cutting.code });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Import failed";
      await db.update(factoryImportRows).set({ message: `Not imported: ${message}` }).where(inArray(factoryImportRows.id, group.map((g) => g.id)));
      results.push({ rowNumbers: group.map((g) => g.rowNumber), error: message });
    }
  }

  const remaining = await db.select({ status: factoryImportRows.status }).from(factoryImportRows).where(eq(factoryImportRows.jobId, job.id));
  if (remaining.every((r) => r.status === "imported" || r.status === "skipped" || r.status === "duplicate" || r.status === "invalid")) {
    await db.update(factoryImportJobs).set({ status: "completed" }).where(eq(factoryImportJobs.id, job.id));
  }
  return { results, job: await getCuttingSheetImport(job.id) };
}

export async function skipCuttingSheetRows(jobId: string, rowIds: string[]) {
  await db
    .update(factoryImportRows)
    .set({ status: "skipped", message: "Skipped by user" })
    .where(and(eq(factoryImportRows.jobId, jobId), inArray(factoryImportRows.id, rowIds)));
  return getCuttingSheetImport(jobId);
}

export async function listCuttingSheetImports() {
  const jobs = await db.select().from(factoryImportJobs).orderBy(asc(factoryImportJobs.createdAt));
  return Promise.all(jobs.reverse().slice(0, 20).map(async (job) => {
    const s = await getCuttingSheetImport(job.id);
    return { id: job.id, filename: s.filename, status: job.status, createdAt: job.createdAt, summary: s.summary };
  }));
}
