/**
 * Reads a fabric trader's Excel invoice into a reviewable preview. Nothing
 * is saved here except the original file (as an attachment) — the user
 * corrects the preview, then it goes through createInvoice like a typed one.
 *
 * Traders' sheets differ, so nothing is assumed about cell positions:
 *  - header fields are found by their labels (Arabic or English) and read
 *    from the nearest value in the same row, or the cell below;
 *  - the roll table is the row with the most "metre"-like column headers;
 *    its rows run until a total row or a gap;
 *  - every guess is reported in `mapping`, and the caller can override it
 *    (sheet, header row, measurement columns, first/last roll row).
 * Anything not found is left empty with a warning — never invented.
 */
import crypto from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import * as XLSX from "xlsx";
import { db } from "../../../db/client.js";
import { factoryAttachments, factoryPurchaseInvoices, factorySuppliers } from "../../../db/schema/index.js";
import { ApiError } from "../../../utils/apiError.js";
import { METERS, MONEY, fromUnits, num, toUnits } from "./decimal.js";
import { computeInvoiceTotals } from "./purchasing.service.js";

type Cell = string | number | boolean | Date | null;
type Grid = Cell[][];

export interface InvoiceMapping {
  sheet: string;
  /** 0-based row index of the roll table's header row. */
  headerRow: number | null;
  /** 0-based column indexes holding roll measurements, in order (first = measurement 1). */
  measurementColumns: number[];
  /** 0-based inclusive range of roll rows. */
  firstRow: number | null;
  lastRow: number | null;
}

export interface InvoicePreview {
  attachmentId: string;
  filename: string;
  sheetNames: string[];
  mapping: InvoiceMapping;
  header: {
    invoiceNumber: string | null;
    invoiceDate: string | null;
    supplierName: string | null;
    supplierId: string | null;
    supplierPhone: string | null;
    fabricType: string | null;
    color: string | null;
    pricePerUnit: number | null;
    statedRollCount: number | null;
    statedQuantity: number | null;
    statedTotal: number | null;
  };
  rolls: { rollNumber: number; measurement1: number; measurement2: number | null; length: number; sourceRow: number; statedRowTotal: number | null }[];
  computed: { rollCount: number; totalQuantity: number; subtotal: number | null };
  warnings: string[];
  duplicate: { reason: string; invoiceId: string | null } | null;
  /** The sheet's top-left corner as text, so the UI can show it for manual mapping. */
  grid: string[][];
}

const ARABIC_DIGITS = /[٠-٩۰-۹]/g;
function normalizeDigits(text: string): string {
  return text.replace(ARABIC_DIGITS, (d) => String((d.charCodeAt(0) - (d >= "۰" ? 0x06f0 : 0x0660)) % 10)).replace(/٫/g, ".").replace(/٬/g, ",");
}

function cellText(cell: Cell): string {
  if (cell === null || cell === undefined) return "";
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  return normalizeDigits(String(cell)).trim();
}

/** A number in a cell, tolerating "1,307", "ج.م 143,770", "110 جنيه". */
function cellNumber(cell: Cell): number | null {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  const text = cellText(cell).replace(/,/g, "");
  const match = /-?\d+(?:\.\d+)?/.exec(text);
  return match ? Number(match[0]) : null;
}

function isBlank(cell: Cell): boolean {
  return cellText(cell) === "";
}

const LABELS = {
  invoiceNumber: /رقم\s*(ال)?فاتور|invoice\s*(no|number|#)|^فاتورة\s*رقم/i,
  invoiceDate: /^(ال)?تاريخ|^date\b|invoice\s*date/i,
  supplierName: /المطلوب\s*من|السيد|^(ال)?مورد|^(ال)?تاجر|supplier|vendor|^from\b/i,
  supplierPhone: /هاتف|تليفون|موبايل|^phone|^mobile|^tel/i,
};
const TABLE_HEADERS = {
  fabricType: /^(ال)?صنف|^(ال)?خامة|^item\b|fabric|description|البيان/i,
  color: /^(ال)?لون|colou?r/i,
  pricePerUnit: /(ال)?سعر|price|rate/i,
  statedRollCount: /عدد\s*(ال)?(أ|ا)?ثواب|عدد\s*(ال)?توب|rolls?\b|pieces/i,
  statedQuantity: /(ال)?كمية|quantity|qty/i,
  statedTotal: /(ال)?(إ|ا)جمال(ي|ى)\s*\(?\s*جن|total\s*(amount|value|egp)|المبلغ|(ال)?قيمة/i,
};
const MEASUREMENT_HEADER = /متر|meter|metre|طول|length|قياس|^m\s*\d|عمود/i;
const NOT_MEASUREMENT = /سعر|price|كمية|quantity|qty|جنيه|egp|إجمالي|اجمالي|total|المبلغ/i;
const ROW_TOTAL_HEADER = /(إ|ا)جمال(ي|ى)\s*(ال)?صف|row\s*total|(ال)?طول\s*(ال)?كلي/i;
const TOTAL_ROW = /^(ال)?(إ|ا)جمال(ي|ى)$|^total$|^(ال)?مجموع$|^grand\s*total/i;

function excelDateToIso(value: number): string | null {
  const parsed = XLSX.SSF.parse_date_code(value);
  if (!parsed || !parsed.y) return null;
  return `${parsed.y}-${String(parsed.m).padStart(2, "0")}-${String(parsed.d).padStart(2, "0")}`;
}

/** Day-first, as Egyptian invoices are written (02/12/2026 = 2 December). */
function parseDate(cell: Cell, warnings: string[]): string | null {
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  if (typeof cell === "number" && cell > 20000 && cell < 80000) return excelDateToIso(cell);
  const text = cellText(cell);
  let match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/.exec(text);
  if (match) return `${match[1]}-${match[2]!.padStart(2, "0")}-${match[3]!.padStart(2, "0")}`;
  match = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/.exec(text);
  if (match) {
    const day = Number(match[1]);
    const month = Number(match[2]);
    const year = match[3]!.length === 2 ? 2000 + Number(match[3]) : Number(match[3]);
    if (month > 12 && day <= 12) {
      warnings.push(`The date "${text}" only makes sense month-first — read as ${year}-${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}. Please check it.`);
      return `${year}-${String(day).padStart(2, "0")}-${String(month).padStart(2, "0")}`;
    }
    if (day <= 12 && month <= 12 && day !== month) {
      warnings.push(`The date "${text}" was read day-first (${day}/${month}). Please confirm it.`);
    }
    return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }
  return null;
}

/** The value a label points at: the nearest non-blank, non-label cell in the same row, else the cell below. */
function valueNear(grid: Grid, row: number, col: number): Cell {
  const cells = grid[row] ?? [];
  const isLabel = (cell: Cell) => Object.values(LABELS).some((re) => re.test(cellText(cell)));
  for (let distance = 1; distance < cells.length; distance++) {
    for (const c of [col + distance, col - distance]) {
      const cell = cells[c];
      if (cell !== undefined && !isBlank(cell) && !isLabel(cell)) return cell;
    }
  }
  const below = grid[row + 1]?.[col];
  return below !== undefined && !isBlank(below) ? below : null;
}

function findLabel(grid: Grid, re: RegExp, maxRows = 40): { row: number; col: number } | null {
  for (let r = 0; r < Math.min(grid.length, maxRows); r++) {
    const cells = grid[r] ?? [];
    for (let c = 0; c < cells.length; c++) {
      const text = cellText(cells[c] ?? null);
      // Labels are short; a long sentence that happens to contain "تاريخ" (e.g. a footnote) isn't one.
      if (text && text.length <= 40 && re.test(text)) return { row: r, col: c };
    }
  }
  return null;
}

function detectMeasurementTable(grid: Grid): { headerRow: number; columns: number[] } | null {
  let best: { headerRow: number; columns: number[] } | null = null;
  for (let r = 0; r < Math.min(grid.length, 60); r++) {
    const columns = (grid[r] ?? [])
      .map((cell, c) => ({ text: cellText(cell), c }))
      .filter(({ text }) => text && MEASUREMENT_HEADER.test(text) && !NOT_MEASUREMENT.test(text))
      .map(({ c }) => c);
    if (columns.length === 0) continue;
    // A real header row has numbers under its measurement columns.
    const numericBelow = columns.filter((c) => cellNumber(grid[r + 1]?.[c] ?? null) !== null).length;
    if (numericBelow === 0) continue;
    if (!best || columns.length > best.columns.length) best = { headerRow: r, columns };
  }
  // Excel shows Arabic sheets right-to-left, but columns are still A→Z; the
  // header text "عمود 1"/"(1)" decides measurement order when present.
  if (best) {
    const order = (c: number) => cellNumber(grid[best!.headerRow]?.[c] ?? null) ?? c;
    best.columns.sort((a, b) => order(a) - order(b));
  }
  return best;
}

function detectRollRows(grid: Grid, headerRow: number, columns: number[]): { firstRow: number; lastRow: number } | null {
  let firstRow: number | null = null;
  let lastRow: number | null = null;
  let gap = 0;
  for (let r = headerRow + 1; r < grid.length; r++) {
    const cells = grid[r] ?? [];
    if (cells.some((cell) => TOTAL_ROW.test(cellText(cell)))) break;
    const hasMeasurement = columns.some((c) => cellNumber(cells[c] ?? null) !== null);
    if (!hasMeasurement) {
      if (firstRow !== null && ++gap >= 2) break;
      continue;
    }
    gap = 0;
    firstRow ??= r;
    lastRow = r;
  }
  return firstRow === null || lastRow === null ? null : { firstRow, lastRow };
}

/** Header cells of small "label row over value row" tables (الصنف / السعر / عدد الأثواب ...). */
function readTableHeaders(grid: Grid, skipRows: Set<number>) {
  const found: Partial<Record<keyof typeof TABLE_HEADERS, Cell>> = {};
  for (let r = 0; r < Math.min(grid.length, 80); r++) {
    if (skipRows.has(r)) continue;
    const cells = grid[r] ?? [];
    for (let c = 0; c < cells.length; c++) {
      const text = cellText(cells[c] ?? null);
      if (!text || text.length > 40) continue;
      for (const [key, re] of Object.entries(TABLE_HEADERS) as [keyof typeof TABLE_HEADERS, RegExp][]) {
        if (found[key] !== undefined || !re.test(text)) continue;
        if (key === "statedTotal" && ROW_TOTAL_HEADER.test(text)) continue;
        const below = grid[r + 1]?.[c] ?? null;
        if (!isBlank(below)) found[key] = below;
      }
    }
  }
  return found;
}

function readGrid(workbook: XLSX.WorkBook, sheet: string): Grid {
  const ws = workbook.Sheets[sheet];
  if (!ws) throw ApiError.badRequest(`Sheet "${sheet}" not found in the file`);
  return XLSX.utils.sheet_to_json<Cell[]>(ws, { header: 1, raw: true, defval: null, blankrows: true });
}

function pickSheet(workbook: XLSX.WorkBook): string {
  // The sheet with a detectable measurement table wins; otherwise the first.
  for (const name of workbook.SheetNames) {
    if (detectMeasurementTable(readGrid(workbook, name))) return name;
  }
  return workbook.SheetNames[0]!;
}

export async function storeAttachment(bytes: Buffer, filename: string, contentType: string, actorUserId: string) {
  if (bytes.length === 0) throw ApiError.badRequest("The uploaded file is empty");
  if (bytes.length > 10 * 1024 * 1024) throw ApiError.badRequest("File must be 10MB or smaller");
  const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
  const [row] = await db
    .insert(factoryAttachments)
    .values({ filename: filename.slice(0, 255) || "upload.xlsx", contentType: contentType || "application/octet-stream", sizeBytes: bytes.length, sha256, bytes, uploadedBy: actorUserId })
    .returning({ id: factoryAttachments.id, sha256: factoryAttachments.sha256 });
  return row!;
}

export async function loadAttachment(id: string) {
  const [row] = await db.select().from(factoryAttachments).where(eq(factoryAttachments.id, id));
  if (!row) throw ApiError.notFound("Attachment not found");
  return row;
}

export function readWorkbook(bytes: Buffer): XLSX.WorkBook {
  try {
    return XLSX.read(bytes, { type: "buffer", cellDates: false });
  } catch {
    throw ApiError.badRequest("That file couldn't be read as an Excel workbook (.xlsx / .xls / .csv)");
  }
}

export async function previewInvoiceFile(attachmentId: string, override?: Partial<InvoiceMapping>): Promise<InvoicePreview> {
  const attachment = await loadAttachment(attachmentId);
  const workbook = readWorkbook(attachment.bytes);
  const sheet = override?.sheet && workbook.SheetNames.includes(override.sheet) ? override.sheet : pickSheet(workbook);
  const grid = readGrid(workbook, sheet);
  const warnings: string[] = [];

  // --- Roll table -----------------------------------------------------------
  const detected = detectMeasurementTable(grid);
  const headerRow = override?.headerRow ?? detected?.headerRow ?? null;
  const measurementColumns = override?.measurementColumns?.length ? override.measurementColumns : (detected?.columns ?? []);
  const rows = headerRow !== null && measurementColumns.length > 0 ? detectRollRows(grid, headerRow, measurementColumns) : null;
  const firstRow = override?.firstRow ?? rows?.firstRow ?? null;
  const lastRow = override?.lastRow ?? rows?.lastRow ?? null;
  const mapping: InvoiceMapping = { sheet, headerRow, measurementColumns, firstRow, lastRow };

  const rowTotalColumn =
    headerRow === null ? -1 : (grid[headerRow] ?? []).findIndex((cell) => ROW_TOTAL_HEADER.test(cellText(cell)));

  const rolls: InvoicePreview["rolls"] = [];
  if (firstRow !== null && lastRow !== null && measurementColumns.length > 0) {
    if (measurementColumns.length > 2) warnings.push(`${measurementColumns.length} measurement columns found — measurement 2 holds the sum of columns 2–${measurementColumns.length}.`);
    for (let r = firstRow; r <= lastRow; r++) {
      const cells = grid[r] ?? [];
      const values = measurementColumns.map((c) => cellNumber(cells[c] ?? null));
      if (values.every((v) => v === null)) continue;
      const m1 = values[0] ?? 0;
      const rest = values.slice(1).filter((v): v is number => v !== null);
      const m2 = rest.length > 0 ? rest.reduce((a, b) => a + b, 0) : null;
      const length = num(fromUnits(toUnits(m1, METERS) + toUnits(m2 ?? 0, METERS), METERS));
      const statedRowTotal = rowTotalColumn >= 0 ? cellNumber(cells[rowTotalColumn] ?? null) : null;
      if (statedRowTotal !== null && Math.abs(statedRowTotal - length) > 0.005) {
        warnings.push(`Row ${r + 1}: the sheet's row total says ${statedRowTotal} m, the measurements add up to ${length} m.`);
      }
      if (values.some((v) => v !== null && v < 0)) warnings.push(`Row ${r + 1} has a negative measurement.`);
      rolls.push({ rollNumber: rolls.length + 1, measurement1: m1, measurement2: m2, length, sourceRow: r, statedRowTotal });
    }
  }
  if (rolls.length === 0) warnings.push("No roll measurements were found — map the measurement columns and rows manually.");

  // --- Header fields --------------------------------------------------------
  const labelValue = (re: RegExp) => {
    const at = findLabel(grid, re);
    return at ? valueNear(grid, at.row, at.col) : null;
  };
  const invoiceNumberCell = labelValue(LABELS.invoiceNumber);
  const dateCell = labelValue(LABELS.invoiceDate);
  const supplierCell = labelValue(LABELS.supplierName);
  const phoneCell = labelValue(LABELS.supplierPhone);

  const skip = new Set<number>(headerRow === null ? [] : [headerRow]);
  if (firstRow !== null && lastRow !== null) for (let r = firstRow; r <= lastRow + 1; r++) skip.add(r);
  const table = readTableHeaders(grid, skip);

  const invoiceNumber = invoiceNumberCell === null ? null : cellText(invoiceNumberCell) || null;
  const invoiceDate = dateCell === null ? null : parseDate(dateCell, warnings);
  const supplierName = supplierCell === null ? null : cellText(supplierCell) || null;
  const supplierPhone = phoneCell === null ? null : cellText(phoneCell) || null;
  const fabricType = table.fabricType !== undefined ? cellText(table.fabricType) || null : null;
  const color = table.color !== undefined ? cellText(table.color) || null : null;
  const pricePerUnit = table.pricePerUnit !== undefined ? cellNumber(table.pricePerUnit) : null;
  const statedRollCount = table.statedRollCount !== undefined ? cellNumber(table.statedRollCount) : null;
  const statedQuantity = table.statedQuantity !== undefined ? cellNumber(table.statedQuantity) : null;
  const statedTotal = table.statedTotal !== undefined ? cellNumber(table.statedTotal) : null;

  if (!invoiceNumber) warnings.push("Invoice number not found — please enter it.");
  if (!invoiceDate) warnings.push("Invoice date not found — please enter it.");
  if (!supplierName) warnings.push("Supplier not found — please choose one.");
  if (!fabricType) warnings.push("Fabric item not found — please enter it.");
  if (pricePerUnit === null) warnings.push("Price per metre not found — please enter it.");

  // --- Cross-checks against what the sheet itself states -----------------------
  const totals = computeInvoiceTotals({
    pricePerUnit: pricePerUnit ?? 0,
    rolls: rolls.map((r) => ({ measurement1: r.measurement1, measurement2: r.measurement2 })),
  });
  const totalQuantity = num(fromUnits(totals.totalQuantity, METERS));
  const subtotal = pricePerUnit === null ? null : num(fromUnits(totals.subtotal, MONEY));
  if (statedRollCount !== null && statedRollCount !== rolls.length) {
    warnings.push(`The sheet says ${statedRollCount} rolls, but ${rolls.length} roll rows were read.`);
  }
  if (statedQuantity !== null && Math.abs(statedQuantity - totalQuantity) > 0.005) {
    warnings.push(`The sheet says ${statedQuantity} m in total, the rolls add up to ${totalQuantity} m.`);
  }
  if (statedTotal !== null && subtotal !== null && Math.abs(statedTotal - subtotal) > 0.005) {
    warnings.push(`The sheet's total is ${statedTotal} EGP, the rolls × price come to ${subtotal} EGP.`);
  }

  // --- Supplier match + duplicates ---------------------------------------------
  let supplierId: string | null = null;
  if (supplierName) {
    const [match] = await db
      .select({ id: factorySuppliers.id })
      .from(factorySuppliers)
      .where(and(sql`lower(${factorySuppliers.name}) = lower(${supplierName})`, isNull(factorySuppliers.deletedAt)));
    supplierId = match?.id ?? null;
  }

  let duplicate: InvoicePreview["duplicate"] = null;
  const [sameFile] = await db
    .select({ id: factoryPurchaseInvoices.id, invoiceNumber: factoryPurchaseInvoices.invoiceNumber })
    .from(factoryPurchaseInvoices)
    .innerJoin(factoryAttachments, eq(factoryAttachments.id, factoryPurchaseInvoices.attachmentId))
    .where(and(eq(factoryAttachments.sha256, attachment.sha256), isNull(factoryPurchaseInvoices.deletedAt)))
    .limit(1);
  if (sameFile) duplicate = { reason: `This exact file was already imported as invoice ${sameFile.invoiceNumber}.`, invoiceId: sameFile.id };
  else if (supplierId && invoiceNumber) {
    const [sameNumber] = await db
      .select({ id: factoryPurchaseInvoices.id })
      .from(factoryPurchaseInvoices)
      .where(
        and(
          eq(factoryPurchaseInvoices.supplierId, supplierId),
          sql`lower(${factoryPurchaseInvoices.invoiceNumber}) = lower(${invoiceNumber})`,
          isNull(factoryPurchaseInvoices.deletedAt),
        ),
      )
      .limit(1);
    if (sameNumber) duplicate = { reason: `Invoice ${invoiceNumber} from this supplier is already registered.`, invoiceId: sameNumber.id };
  }

  return {
    attachmentId,
    filename: attachment.filename,
    sheetNames: workbook.SheetNames,
    mapping,
    header: { invoiceNumber, invoiceDate, supplierName, supplierId, supplierPhone, fabricType, color, pricePerUnit, statedRollCount, statedQuantity, statedTotal },
    rolls,
    computed: { rollCount: rolls.length, totalQuantity, subtotal },
    warnings,
    duplicate,
    grid: grid.slice(0, 80).map((row) => Array.from({ length: Math.min(Math.max(row.length, 1), 26) }, (_, c) => cellText(row[c] ?? null))),
  };
}
