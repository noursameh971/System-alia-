/**
 * Factory reports. Every report is { title, columns, rows } so one table
 * component renders all of them, one Excel writer exports all of them, and
 * the browser's print-to-PDF prints all of them.
 */
import { sql } from "drizzle-orm";
import * as XLSX from "xlsx";
import { db } from "../../../db/client.js";
import { ApiError } from "../../../utils/apiError.js";
import { getBrandAccounts, listBrandTransactions, listFactoryExpenses } from "./accounts.service.js";
import { listCuttingOperations } from "./cutting.service.js";
import { num } from "./decimal.js";
import { listGarmentStock, listProductionBatches } from "./garments.service.js";
import { listInvoices, listSupplierPayments, listSuppliers } from "./purchasing.service.js";
import { listRolls } from "./rolls.service.js";

export interface ReportFilters {
  from?: string;
  to?: string;
  brandId?: string;
  fabric?: string;
  color?: string;
  supplierId?: string;
}

type Column = { key: string; label: string; kind?: "money" | "meters" | "number" | "text" | "date" };
type Row = Record<string, string | number | null>;
export interface Report {
  key: string;
  title: string;
  columns: Column[];
  rows: Row[];
  totals?: Row;
}

export const REPORTS = [
  { key: "supplier-purchases", title: "Supplier purchase report", filters: ["date", "supplier", "fabric", "color"] },
  { key: "supplier-balances", title: "Supplier balance report", filters: [] },
  { key: "fabric-inventory", title: "Fabric inventory report", filters: ["fabric", "color", "supplier"] },
  { key: "rolls", title: "Roll-by-roll inventory report", filters: ["date", "fabric", "color", "supplier"] },
  { key: "fabric-consumption", title: "Fabric consumption report", filters: ["date", "brand", "fabric", "color"] },
  { key: "roll-movements", title: "Fabric movement history", filters: ["date", "brand", "fabric", "color"] },
  { key: "roll-tracking", title: "QR roll tracking report", filters: ["date", "fabric", "color", "supplier"] },
  { key: "cutting-daily", title: "Daily cutting report", filters: ["date", "brand"] },
  { key: "cutting-bulk", title: "Bulk cutting report", filters: ["date", "brand", "fabric", "color"] },
  { key: "cutting-orders", title: "Individual order cutting report", filters: ["date", "brand", "fabric", "color"] },
  { key: "production-daily", title: "Daily production report", filters: ["date", "brand"] },
  { key: "production-monthly", title: "Monthly production report", filters: ["date", "brand"] },
  { key: "garment-stock", title: "Finished goods inventory report", filters: ["brand", "color"] },
  { key: "brand-production", title: "Brand production report", filters: ["date", "brand"] },
  { key: "brand-statement", title: "Brand financial statement", filters: ["date", "brand"] },
  { key: "manufacturing-cost", title: "Manufacturing cost report", filters: ["date", "brand", "fabric", "color"] },
  { key: "waste", title: "Fabric waste report", filters: ["date", "brand", "fabric", "color"] },
  { key: "reconciliation", title: "Inventory reconciliation report", filters: ["fabric", "color", "supplier"] },
] as const;
export type ReportKey = (typeof REPORTS)[number]["key"];

const meters = (key: string, label: string): Column => ({ key, label, kind: "meters" });
const money = (key: string, label: string): Column => ({ key, label, kind: "money" });
const count = (key: string, label: string): Column => ({ key, label, kind: "number" });
const text = (key: string, label: string): Column => ({ key, label });
const date = (key: string, label: string): Column => ({ key, label, kind: "date" });

function totalsOf(rows: Row[], columns: Column[], labelKey: string): Row {
  const totals: Row = { [labelKey]: "Total" };
  for (const column of columns) {
    if (column.kind === "money" || column.kind === "meters" || column.kind === "number") {
      // Summed in hundredths so money/metre totals don't pick up float noise.
      const hundredths = rows.reduce((sum, row) => sum + Math.round(Number(row[column.key] ?? 0) * 100), 0);
      totals[column.key] = hundredths / 100;
    }
  }
  return totals;
}

function withTotals(report: Omit<Report, "totals">, labelKey: string): Report {
  return { ...report, totals: report.rows.length ? totalsOf(report.rows, report.columns, labelKey) : undefined };
}

export async function buildReport(key: string, f: ReportFilters): Promise<Report> {
  const meta = REPORTS.find((r) => r.key === key);
  if (!meta) throw ApiError.notFound("Unknown report");
  const title = meta.title;

  switch (meta.key) {
    case "supplier-purchases": {
      const invoices = (await listInvoices({ supplierId: f.supplierId, from: f.from, to: f.to })).filter(
        (i) => (!f.fabric || i.fabricType.toLowerCase().includes(f.fabric.toLowerCase())) && (!f.color || (i.color ?? "").toLowerCase().includes(f.color.toLowerCase())),
      );
      const columns = [date("invoiceDate", "Date"), text("invoiceNumber", "Invoice"), text("supplierName", "Supplier"), text("fabricType", "Fabric"), text("color", "Color"), count("rollCount", "Rolls"), meters("totalQuantity", "Metres"), money("pricePerUnit", "Price / m"), money("total", "Total"), money("paid", "Paid"), money("balance", "Balance")];
      return withTotals({ key, title, columns, rows: invoices.map((i) => ({ ...i })) as Row[] }, "invoiceDate");
    }
    case "supplier-balances": {
      const columns = [text("code", "Code"), text("name", "Supplier"), text("phone", "Phone"), count("invoiceCount", "Invoices"), money("totalPurchases", "Purchases"), money("totalPayments", "Payments"), money("balance", "Outstanding")];
      return withTotals({ key, title, columns, rows: (await listSuppliers()) as unknown as Row[] }, "code");
    }
    case "fabric-inventory": {
      const rows = await db.execute<Row>(sql`
        select r.fabric_type as "fabricType", coalesce(r.color, '—') as color, count(*)::int as rolls,
          count(*) filter (where r.on_hand_length > 0)::int as "rollsWithStock",
          sum(r.original_length)::float as purchased, sum(r.on_hand_length)::float as "onHand", sum(r.issued_length)::float as issued,
          sum(r.consumed_length)::float as consumed, sum(r.waste_length)::float as waste,
          sum(round(r.on_hand_length * r.price_per_meter, 2))::float as "onHandValue"
        from fabric_rolls r join factory_purchase_invoices i on i.id = r.invoice_id
        where i.deleted_at is null
          ${f.fabric ? sql`and r.fabric_type ilike ${`%${f.fabric}%`}` : sql``}
          ${f.color ? sql`and r.color ilike ${`%${f.color}%`}` : sql``}
          ${f.supplierId ? sql`and r.supplier_id = ${f.supplierId}` : sql``}
        group by 1, 2 order by 1, 2
      `);
      const columns = [text("fabricType", "Fabric"), text("color", "Color"), count("rolls", "Rolls"), count("rollsWithStock", "Rolls with stock"), meters("purchased", "Purchased m"), meters("onHand", "On hand m"), meters("issued", "On cutting floor m"), meters("consumed", "Consumed m"), meters("waste", "Waste m"), money("onHandValue", "Stock value")];
      return withTotals({ key, title, columns, rows: rows.rows }, "fabricType");
    }
    case "rolls":
    case "roll-tracking": {
      const rolls = await listRolls({ fabric: f.fabric, color: f.color, supplierId: f.supplierId, from: f.from, to: f.to });
      const columns =
        meta.key === "rolls"
          ? [text("rollCode", "Roll ID"), text("fabricType", "Fabric"), text("color", "Color"), text("supplierName", "Supplier"), text("invoiceNumber", "Invoice"), date("receivedDate", "Received"), meters("originalLength", "Original m"), meters("onHandLength", "On hand m"), money("pricePerMeter", "Price / m"), money("onHandValue", "Stock value"), text("location", "Location"), text("status", "Status")]
          : [text("rollCode", "Roll ID"), text("supplierName", "Supplier"), text("invoiceNumber", "Invoice"), meters("originalLength", "Original m"), meters("issuedLength", "On floor m"), meters("consumedLength", "Consumed m"), meters("wasteLength", "Waste m"), meters("adjustedOutLength", "Damaged / adjusted m"), meters("onHandLength", "Remaining m"), text("location", "Location"), text("status", "Status")];
      return withTotals({ key, title, columns, rows: rolls as unknown as Row[] }, "rollCode");
    }
    case "fabric-consumption":
    case "manufacturing-cost":
    case "waste": {
      const rows = await db.execute<Row>(sql`
        select c.cut_date::text as "cutDate", c.code, b.name as brand, c.model, r.roll_code as "rollCode", r.fabric_type as "fabricType", r.color,
          a.issued_length::float as issued, coalesce(a.consumed_length, 0)::float as consumed, coalesce(a.returned_length, 0)::float as returned,
          coalesce(a.waste_length, 0)::float as waste, a.discrepancy_length::float as discrepancy, a.price_per_meter::float as "pricePerMeter",
          coalesce(a.material_cost, 0)::float as "materialCost",
          round((coalesce(a.waste_length, 0) + a.discrepancy_length) * a.price_per_meter, 2)::float as "wasteCost",
          coalesce((select sum(e.amount) from factory_expenses e where e.cutting_id = c.id and e.deleted_at is null), 0)::float as "directExpenses",
          c.status, coalesce(c.discrepancy_reason, '') as "discrepancyReason"
        from cutting_roll_allocations a
        join cutting_operations c on c.id = a.cutting_id
        join fabric_rolls r on r.id = a.roll_id
        join brands b on b.id = c.brand_id
        where c.status = 'reconciled'
          ${f.from ? sql`and c.cut_date >= ${f.from}` : sql``}
          ${f.to ? sql`and c.cut_date <= ${f.to}` : sql``}
          ${f.brandId ? sql`and c.brand_id = ${f.brandId}` : sql``}
          ${f.fabric ? sql`and r.fabric_type ilike ${`%${f.fabric}%`}` : sql``}
          ${f.color ? sql`and r.color ilike ${`%${f.color}%`}` : sql``}
          ${meta.key === "waste" ? sql`and (coalesce(a.waste_length, 0) + a.discrepancy_length) > 0` : sql``}
        order by c.cut_date desc, c.code, r.roll_code
      `);
      const base = [date("cutDate", "Date"), text("code", "Cutting"), text("brand", "Brand"), text("model", "Model"), text("rollCode", "Roll ID"), text("fabricType", "Fabric")];
      const columns =
        meta.key === "fabric-consumption"
          ? [...base, text("color", "Color"), meters("issued", "Issued m"), meters("consumed", "Consumed m"), meters("returned", "Returned m"), meters("waste", "Waste m"), meters("discrepancy", "Approved diff. m")]
          : meta.key === "manufacturing-cost"
            ? [...base, meters("consumed", "Consumed m"), money("pricePerMeter", "Roll price / m"), money("materialCost", "Material cost"), money("wasteCost", "Waste cost")]
            : [...base, meters("waste", "Waste m"), meters("discrepancy", "Approved diff. m"), money("wasteCost", "Waste cost"), text("discrepancyReason", "Reason")];
      return withTotals({ key, title, columns, rows: rows.rows }, "cutDate");
    }
    case "roll-movements": {
      const rows = await db.execute<Row>(sql`
        select t.created_at::text as "at", r.roll_code as "rollCode", r.fabric_type as "fabricType", r.color, t.movement_type as type,
          t.quantity::float as quantity, t.on_hand_before::float as before, t.on_hand_after::float as after,
          i.invoice_number as invoice, c.code as cutting, b.name as brand, u.full_name as "user", t.notes
        from fabric_roll_transactions t
        join fabric_rolls r on r.id = t.roll_id
        join users u on u.id = t.performed_by
        left join factory_purchase_invoices i on i.id = t.invoice_id
        left join cutting_operations c on c.id = t.cutting_id
        left join brands b on b.id = t.brand_id
        where true
          ${f.from ? sql`and t.created_at >= ${f.from}::date` : sql``}
          ${f.to ? sql`and t.created_at < (${f.to}::date + 1)` : sql``}
          ${f.brandId ? sql`and t.brand_id = ${f.brandId}` : sql``}
          ${f.fabric ? sql`and r.fabric_type ilike ${`%${f.fabric}%`}` : sql``}
          ${f.color ? sql`and r.color ilike ${`%${f.color}%`}` : sql``}
        order by t.created_at desc limit 5000
      `);
      const columns = [text("at", "Date & time"), text("rollCode", "Roll ID"), text("fabricType", "Fabric"), text("type", "Movement"), meters("quantity", "Metres"), meters("before", "Before"), meters("after", "After"), text("invoice", "Invoice"), text("cutting", "Cutting"), text("brand", "Brand"), text("user", "User"), text("notes", "Notes")];
      return { key, title, columns, rows: rows.rows };
    }
    case "cutting-daily":
    case "cutting-bulk":
    case "cutting-orders": {
      const ops = (await listCuttingOperations({ from: f.from, to: f.to, brandId: f.brandId, fabric: f.fabric, color: f.color })).filter(
        (op) => op.status !== "cancelled" && (meta.key === "cutting-bulk" ? op.kind === "bulk" : meta.key === "cutting-orders" ? op.kind === "order" : true),
      );
      if (meta.key === "cutting-daily") {
        const byDay = new Map<string, Row>();
        for (const op of ops) {
          const row = byDay.get(op.cutDate) ?? { cutDate: op.cutDate, operations: 0, bulkPieces: 0, orderPieces: 0, pieces: 0, rolls: 0, consumed: 0, returned: 0, waste: 0 };
          row.operations = Number(row.operations) + 1;
          row[op.kind === "bulk" ? "bulkPieces" : "orderPieces"] = Number(row[op.kind === "bulk" ? "bulkPieces" : "orderPieces"]) + op.pieces;
          row.pieces = Number(row.pieces) + op.pieces;
          row.rolls = Number(row.rolls) + op.rollCount;
          row.consumed = Math.round((Number(row.consumed) + op.consumed) * 100) / 100;
          row.returned = Math.round((Number(row.returned) + op.returned) * 100) / 100;
          row.waste = Math.round((Number(row.waste) + op.waste) * 100) / 100;
          byDay.set(op.cutDate, row);
        }
        const columns = [date("cutDate", "Date"), count("operations", "Operations"), count("bulkPieces", "Bulk pieces"), count("orderPieces", "Order pieces"), count("pieces", "Total pieces"), count("rolls", "Rolls used"), meters("consumed", "Consumed m"), meters("returned", "Returned m"), meters("waste", "Waste m")];
        return withTotals({ key, title, columns, rows: [...byDay.values()] }, "cutDate");
      }
      const columns =
        meta.key === "cutting-bulk"
          ? [date("cutDate", "Date"), text("code", "Cutting"), text("brandName", "Brand"), text("cutterName", "Cutter"), text("productType", "Type"), text("model", "Model"), text("fabricType", "Fabric"), text("fabricColor", "Color"), count("rollCount", "Rolls"), count("layers", "Layers"), meters("consumed", "Consumed m"), meters("returned", "Remaining m"), count("pieces", "Pieces"), text("status", "Status")]
          : [date("cutDate", "Date"), text("code", "Cutting"), text("orderNumber", "Order"), text("brandName", "Brand"), text("model", "Model"), text("fabricType", "Fabric"), text("fabricColor", "Color"), count("pieces", "Qty"), meters("consumed", "Consumed m"), meters("returned", "Remaining m"), text("specialLength", "Special length"), text("adjustments", "Adjustments"), text("notes", "Notes")];
      return withTotals({ key, title, columns, rows: ops as unknown as Row[] }, "cutDate");
    }
    case "production-daily":
    case "production-monthly": {
      const bucket = meta.key === "production-daily" ? sql.raw("to_char(m.created_at at time zone 'Africa/Cairo', 'YYYY-MM-DD')") : sql.raw("to_char(m.created_at at time zone 'Africa/Cairo', 'YYYY-MM')");
      const rows = await db.execute<Row>(sql`
        select ${bucket} as period, b.name as brand,
          coalesce(sum(m.quantity) filter (where m.to_stage = 'in_production'), 0)::int as started,
          coalesce(sum(m.quantity) filter (where m.to_stage = 'quality_control'), 0)::int as "toQc",
          coalesce(sum(m.quantity) filter (where m.to_stage = 'completed'), 0)::int as completed,
          coalesce(sum(m.quantity) filter (where m.to_stage = 'rejected'), 0)::int as rejected,
          coalesce(sum(m.quantity) filter (where m.to_stage = 'rework'), 0)::int as rework
        from garment_production_moves m
        join garment_batch_lines l on l.id = m.line_id
        join garment_production_batches p on p.id = l.batch_id
        join brands b on b.id = p.brand_id
        where true
          ${f.from ? sql`and m.created_at >= ${f.from}::date` : sql``}
          ${f.to ? sql`and m.created_at < (${f.to}::date + 1)` : sql``}
          ${f.brandId ? sql`and p.brand_id = ${f.brandId}` : sql``}
        group by 1, 2 order by 1 desc, 2
      `);
      const columns = [text("period", meta.key === "production-daily" ? "Date" : "Month"), text("brand", "Brand"), count("started", "Started"), count("toQc", "Sent to QC"), count("completed", "Completed"), count("rejected", "Rejected"), count("rework", "Sent to rework")];
      return withTotals({ key, title, columns, rows: rows.rows }, "period");
    }
    case "garment-stock": {
      const stock = await listGarmentStock({ brandId: f.brandId, color: f.color });
      const columns = [text("brandName", "Brand"), text("model", "Model"), text("fabricType", "Fabric"), text("color", "Color"), text("size", "Size"), count("quantity", "In stock"), count("delivered", "Delivered")];
      return withTotals({ key, title, columns, rows: stock as unknown as Row[] }, "brandName");
    }
    case "brand-production": {
      const batches = await listProductionBatches({ brandId: f.brandId, from: f.from, to: f.to });
      const rows = batches.map((b) => ({ code: b.code, cuttingCode: b.cuttingCode, brandName: b.brandName, model: b.model, fabricType: b.fabricType, status: b.status, ...b.totals }));
      const columns = [text("code", "Batch"), text("cuttingCode", "Cutting"), text("brandName", "Brand"), text("model", "Model"), text("fabricType", "Fabric"), text("status", "Status"), count("cut", "Cut"), count("waiting", "Waiting"), count("inProduction", "In production"), count("qualityControl", "QC"), count("rework", "Rework"), count("completed", "Completed"), count("rejected", "Rejected")];
      return withTotals({ key, title, columns, rows }, "code");
    }
    case "brand-statement": {
      const [transactions, expenses, accounts] = await Promise.all([
        listBrandTransactions({ brandId: f.brandId, from: f.from, to: f.to }),
        listFactoryExpenses({ brandId: f.brandId, from: f.from, to: f.to }),
        getBrandAccounts({ from: f.from, to: f.to }),
      ]);
      const rows: Row[] = [
        ...transactions.map((t) => ({
          date: t.transactionDate,
          brand: t.brandName,
          entry: t.kind === "invoice" ? "Invoice" : t.kind === "payment" ? "Payment received" : "Credit",
          reference: t.reference,
          charges: t.kind === "invoice" ? t.amount : 0,
          credits: t.kind === "invoice" ? 0 : t.amount,
          cost: 0,
          notes: t.notes,
        })),
        ...expenses
          .filter((e) => e.brandId)
          .map((e) => ({ date: e.expenseDate, brand: e.brandName, entry: `Expense (${e.category})`, reference: e.cuttingCode, charges: 0, credits: 0, cost: e.amount, notes: e.description })),
      ].sort((a, b) => String(b.date).localeCompare(String(a.date)));
      const columns = [date("date", "Date"), text("brand", "Brand"), text("entry", "Entry"), text("reference", "Reference"), money("charges", "Invoiced"), money("credits", "Paid / credited"), money("cost", "Direct expense"), text("notes", "Notes")];
      const report = withTotals({ key, title, columns, rows }, "date");
      const scoped = f.brandId ? accounts.filter((a) => a.brandId === f.brandId) : accounts;
      return { ...report, totals: { ...report.totals, notes: scoped.map((a) => `${a.brandName}: balance ${a.balance.toFixed(2)} EGP, fabric cost ${a.materialCost.toFixed(2)} EGP`).join(" · ") } };
    }
    case "reconciliation": {
      const rolls = await listRolls({ fabric: f.fabric, color: f.color, supplierId: f.supplierId });
      const ledger = await db.execute<{ roll_id: string; received: number; issued: number; consumed: number; returned: number; waste: number; adjusted: number }>(sql`
        select roll_id,
          coalesce(sum(quantity) filter (where movement_type = 'receipt'), 0)::float as received,
          coalesce(sum(quantity) filter (where movement_type = 'issue'), 0)::float as issued,
          coalesce(sum(quantity) filter (where movement_type = 'consume'), 0)::float as consumed,
          coalesce(sum(quantity) filter (where movement_type = 'return'), 0)::float as returned,
          coalesce(sum(quantity) filter (where movement_type = 'waste'), 0)::float as waste,
          coalesce(sum(on_hand_after - on_hand_before) filter (where movement_type in ('adjustment', 'damage')), 0)::float as adjusted
        from fabric_roll_transactions group by roll_id
      `);
      const byRoll = new Map(ledger.rows.map((r) => [r.roll_id, r]));
      const rows = rolls.map((roll) => {
        const l = byRoll.get(roll.id);
        // Store balance rebuilt purely from the movement history, compared to the stored balance.
        const fromLedger = l ? Math.round((l.received - l.issued + l.returned + l.adjusted) * 100) / 100 : 0;
        const difference = Math.round((roll.onHandLength - fromLedger) * 100) / 100;
        return {
          rollCode: roll.rollCode,
          fabricType: roll.fabricType,
          color: roll.color,
          received: l?.received ?? 0,
          issued: l?.issued ?? 0,
          returned: l?.returned ?? 0,
          consumed: l?.consumed ?? 0,
          waste: l?.waste ?? 0,
          adjusted: l?.adjusted ?? 0,
          ledgerOnHand: fromLedger,
          recordedOnHand: roll.onHandLength,
          difference,
          check: difference === 0 ? "OK" : "MISMATCH",
        };
      });
      const columns = [text("rollCode", "Roll ID"), text("fabricType", "Fabric"), text("color", "Color"), meters("received", "Received"), meters("issued", "Issued"), meters("returned", "Returned"), meters("consumed", "Consumed"), meters("waste", "Waste"), meters("adjusted", "Adjusted"), meters("ledgerOnHand", "On hand (from history)"), meters("recordedOnHand", "On hand (recorded)"), meters("difference", "Difference"), text("check", "Check")];
      return withTotals({ key, title, columns, rows }, "rollCode");
    }
  }
}

export function reportToWorkbook(report: Report): Buffer {
  const header = report.columns.map((c) => c.label);
  const body = report.rows.map((row) => report.columns.map((c) => (c.kind && c.kind !== "text" && c.kind !== "date" ? num(row[c.key] as string | number) : (row[c.key] ?? ""))));
  const totals = report.totals ? [report.columns.map((c) => report.totals![c.key] ?? "")] : [];
  const sheet = XLSX.utils.aoa_to_sheet([[report.title], [], header, ...body, ...totals]);
  sheet["!cols"] = report.columns.map((c) => ({ wch: Math.max(10, Math.min(40, c.label.length + 4)) }));
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, report.title.slice(0, 31));
  return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

export { listSupplierPayments };
