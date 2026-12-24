/**
 * /api/factory/fabric/* — mounted under factoryRouter, which already
 * applies requireAuth + requireRole("admin") (the whole Factory module is
 * admin-only), so every route here inherits that.
 */
import { Router, type Request, type Response } from "express";
import { z } from "zod";
import { validateBody } from "../../../middleware/validate.js";
import { rawBody } from "../../../middleware/rawBody.js";
import { ApiError } from "../../../utils/apiError.js";
import { sendSuccess } from "../../../utils/apiResponse.js";
import { asyncHandler } from "../../../utils/asyncHandler.js";
import { FACTORY_EXPENSE_CATEGORIES, GARMENT_SIZES, PRODUCTION_STAGES, ROLL_STATUSES } from "../../../db/schema/index.js";
import {
  createBrandTransaction,
  createFactoryExpense,
  deleteBrandTransaction,
  deleteFactoryExpense,
  getBrandAccounts,
  getFabricDashboard,
  listBrandTransactions,
  listFactoryExpenses,
} from "./accounts.service.js";
import { createBrandDesign, listBrandDesigns } from "./designs.service.js";
import { changeCuttingModels, listCuttingAudit, revertClosedCut } from "./cuttingAdmin.service.js";
import { requireRole } from "../../../middleware/auth.js";
import {
  cancelCuttingOperation,
  createCuttingOperation,
  getCuttingDetail,
  getDailyCuttingReport,
  issueRollToCutting,
  listCuttingOperations,
  listOpenCuttingOperations,
  reconcileCuttingOperation,
  updateCuttingSizes,
} from "./cutting.service.js";
import {
  CUTTING_SHEET_FIELDS,
  approveCuttingSheetRows,
  getCuttingSheetImport,
  listCuttingSheetImports,
  remapCuttingSheetImport,
  skipCuttingSheetRows,
  startCuttingSheetImport,
  updateCuttingSheetRow,
} from "./cuttingImport.js";
import { adjustGarmentStock, deliverGarments, listDeliveries, listGarmentStock, listProductionBatches, moveProductionStage, sendCuttingToProduction } from "./garments.service.js";
import { loadAttachment, previewInvoiceFile, storeAttachment } from "./invoiceImport.js";
import {
  createInvoice,
  createSupplier,
  createSupplierPayment,
  deleteSupplierPayment,
  getInvoiceDetail,
  getSupplierDetail,
  listInvoices,
  listSupplierPayments,
  listSuppliers,
  updateSupplier,
  voidInvoice,
} from "./purchasing.service.js";
import { REPORTS, buildReport, reportToWorkbook } from "./reports.service.js";
import { getFactoryFinance } from "./finance.service.js";
import { getFactorySettings, priceCut, settingsView, updateFactorySettings } from "./pricing.service.js";
import { getScanReconciliation } from "./reconciliation.service.js";
import { cuttingReportTemplate, invoiceTemplate } from "./templates.js";
import { db } from "../../../db/client.js";
import { brands as brandsTable } from "../../../db/schema/index.js";
import { getRollDetail, getRollsForLabels, listRollLocations, listRolls, markRollDamage, moveRoll, recountRoll, setRollStatus } from "./rolls.service.js";

export const fabricRouter = Router();

const dateOnly = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a YYYY-MM-DD date");
const amount = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)]).refine((v) => Number(v) >= 0, "Must be 0 or more");
const positive = z.union([z.number(), z.string().regex(/^\d+(\.\d+)?$/)]).refine((v) => Number(v) > 0, "Must be greater than 0");
const optionalText = (max: number) => z.string().trim().max(max).nullish();

/** Query-string filters shared by the list endpoints and reports — dates strictly validated. */
const filtersSchema = z.object({
  from: dateOnly.optional(),
  to: dateOnly.optional(),
  brandId: z.string().uuid().optional(),
  supplierId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
  fabric: z.string().max(150).optional(),
  color: z.string().max(80).optional(),
  status: z.string().max(30).optional(),
  kind: z.enum(["bulk", "order"]).optional(),
  category: z.string().max(30).optional(),
  search: z.string().max(100).optional(),
  model: z.string().max(150).optional(),
});
function filters(req: Request) {
  const clean = Object.fromEntries(Object.entries(req.query).filter(([, v]) => typeof v === "string" && v !== ""));
  const parsed = filtersSchema.safeParse(clean);
  if (!parsed.success) throw ApiError.badRequest("Invalid filters", parsed.error.flatten());
  return parsed.data;
}
const param = (req: Request, name: string) => String(req.params[name] ?? "");
const actor = (req: Request) => req.user!.id;
const ok = (handler: (req: Request) => Promise<unknown>, status = 200) =>
  asyncHandler(async (req: Request, res: Response) => sendSuccess(res, status, await handler(req)));

// --- Dashboard -------------------------------------------------------------
fabricRouter.get("/dashboard", ok((req) => getFabricDashboard(filters(req).brandId)));

// --- Suppliers + payments --------------------------------------------------
const supplierSchema = z.object({
  name: z.string().trim().min(1).max(200),
  contactPerson: optionalText(150),
  phone: optionalText(50),
  address: optionalText(500),
  notes: optionalText(2000),
});
fabricRouter.get("/suppliers", ok(() => listSuppliers()));
fabricRouter.post("/suppliers", validateBody(supplierSchema), ok((req) => createSupplier(req.body, actor(req)), 201));
fabricRouter.get("/suppliers/:id", ok((req) => getSupplierDetail(param(req, "id"))));
fabricRouter.put("/suppliers/:id", validateBody(supplierSchema), ok((req) => updateSupplier(param(req, "id"), req.body)));

const paymentSchema = z.object({
  supplierId: z.string().uuid(),
  invoiceId: z.string().uuid().nullish(),
  amount: positive,
  paymentDate: dateOnly,
  method: optionalText(40),
  notes: optionalText(1000),
});
fabricRouter.get("/supplier-payments", ok((req) => listSupplierPayments(filters(req))));
fabricRouter.post("/supplier-payments", validateBody(paymentSchema), ok((req) => createSupplierPayment(req.body, actor(req)), 201));
fabricRouter.delete("/supplier-payments/:id", ok((req) => deleteSupplierPayment(param(req, "id"))));

// --- Purchase invoices + Excel import --------------------------------------
const invoiceSchema = z
  .object({
    supplierId: z.string().uuid().optional(),
    newSupplierName: z.string().trim().max(200).optional(),
    newSupplierPhone: optionalText(50),
    invoiceNumber: z.string().trim().min(1).max(60),
    invoiceDate: dateOnly,
    fabricType: z.string().trim().min(1).max(150),
    fabricDescription: optionalText(2000),
    color: optionalText(80),
    unit: z.enum(["meter", "kg", "yard"]).default("meter"),
    pricePerUnit: amount,
    additionalExpenses: amount.optional(),
    discount: amount.optional(),
    amountPaid: amount.optional(),
    paymentMethod: optionalText(40),
    notes: optionalText(2000),
    attachmentId: z.string().uuid().nullish(),
    location: optionalText(120),
    rolls: z
      .array(z.object({ measurement1: positive, measurement2: amount.nullish() }))
      .min(1, "Add at least one roll")
      .max(500),
  })
  .refine((v) => v.supplierId || v.newSupplierName, { message: "Choose a supplier", path: ["supplierId"] });
fabricRouter.get("/invoices", ok((req) => listInvoices(filters(req))));
fabricRouter.post("/invoices", validateBody(invoiceSchema), ok((req) => createInvoice(req.body, actor(req)), 201));
fabricRouter.get("/invoices/:id", ok((req) => getInvoiceDetail(param(req, "id"))));
fabricRouter.delete("/invoices/:id", ok((req) => voidInvoice(param(req, "id"))));

/** Upload a trader's Excel file (raw bytes) → stored as an attachment and parsed into a preview. Nothing else is saved. */
fabricRouter.post(
  "/invoices/import",
  rawBody("10mb"),
  ok(async (req) => {
    if (!Buffer.isBuffer(req.body)) throw ApiError.badRequest("Send the Excel file as the request body");
    const filename = decodeURIComponent(String(req.headers["x-filename"] ?? "invoice.xlsx"));
    const attachment = await storeAttachment(req.body, filename, String(req.headers["content-type"] ?? ""), actor(req));
    return previewInvoiceFile(attachment.id);
  }),
);
const mappingSchema = z.object({
  sheet: z.string().max(100),
  headerRow: z.number().int().min(0).nullable(),
  measurementColumns: z.array(z.number().int().min(0)).max(10),
  firstRow: z.number().int().min(0).nullable(),
  lastRow: z.number().int().min(0).nullable(),
});
fabricRouter.post("/invoices/import/:attachmentId/remap", validateBody(mappingSchema), ok((req) => previewInvoiceFile(param(req, "attachmentId"), req.body)));

/** Downloads an original uploaded file (the trader's invoice, a worker sheet). */
fabricRouter.get(
  "/attachments/:id",
  asyncHandler(async (req: Request, res: Response) => {
    const attachment = await loadAttachment(param(req, "id"));
    res.setHeader("Content-Type", attachment.contentType);
    res.setHeader("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`);
    res.send(attachment.bytes);
  }),
);

// --- Rolls -----------------------------------------------------------------
fabricRouter.get("/rolls", ok((req) => listRolls(filters(req))));
fabricRouter.get("/rolls/locations", ok(() => listRollLocations()));
fabricRouter.post(
  "/rolls/labels",
  validateBody(z.object({ rollIds: z.array(z.string().uuid()).max(500).optional(), invoiceId: z.string().uuid().optional() })),
  ok((req) => getRollsForLabels(req.body)),
);
fabricRouter.get("/rolls/:ref", ok((req) => getRollDetail(param(req, "ref"))));
fabricRouter.post(
  "/rolls/:id/recount",
  validateBody(z.object({ countedLength: amount, reason: z.string().trim().min(3).max(500) })),
  ok((req) => recountRoll(param(req, "id"), req.body.countedLength, req.body.reason, actor(req))),
);
fabricRouter.post(
  "/rolls/:id/damage",
  validateBody(z.object({ meters: positive, reason: z.string().trim().min(3).max(500) })),
  ok((req) => markRollDamage(param(req, "id"), req.body.meters, req.body.reason, actor(req))),
);
fabricRouter.post("/rolls/:id/move", validateBody(z.object({ location: z.string().trim().min(1).max(120) })), ok((req) => moveRoll(param(req, "id"), req.body.location, actor(req))));
fabricRouter.post(
  "/rolls/:id/status",
  validateBody(z.object({ status: z.enum(ROLL_STATUSES), note: optionalText(500) })),
  ok((req) => setRollStatus(param(req, "id"), req.body.status, req.body.note ?? null, actor(req))),
);

// --- Cutting ---------------------------------------------------------------
const sizeLine = z.object({ model: optionalText(150), color: z.string().trim().min(1).max(80), size: z.enum(GARMENT_SIZES), quantity: z.number().int().min(0).max(100000) });
const rollIssue = z
  .object({ rollId: z.string().uuid().optional(), rollCode: z.string().trim().max(200).optional(), issuedLength: positive })
  .refine((v) => v.rollId || v.rollCode, { message: "Each roll needs a roll ID" });
const cuttingSchema = z.object({
  kind: z.enum(["bulk", "order"]),
  cutDate: dateOnly,
  cutterName: optionalText(150),
  brandId: z.string().uuid(),
  productType: z.enum(["abaya", "casual"]).nullish(),
  model: z.string().trim().min(1).max(150),
  models: z
    .array(z.object({ model: z.string().trim().min(1).max(150), modelCode: optionalText(50), fabricShare: z.number().positive().max(100).nullish() }))
    .max(20)
    .optional(),
  fabricType: optionalText(150),
  fabricColor: optionalText(80),
  layers: z.number().int().min(0).max(10000).nullish(),
  orderNumber: optionalText(60),
  specialLength: optionalText(120),
  adjustments: optionalText(1000),
  notes: optionalText(2000),
  sizes: z.array(sizeLine).max(500),
  rolls: z.array(rollIssue).min(1, "Add at least one roll").max(100),
});
// --- Brand designs (model picker on cutting) ---------------------------------
fabricRouter.get(
  "/designs",
  ok(async (req) => {
    const brandId = z.string().uuid().safeParse(req.query.brandId);
    if (!brandId.success) throw ApiError.badRequest("brandId is required");
    return listBrandDesigns(brandId.data);
  }),
);
fabricRouter.post(
  "/designs",
  validateBody(z.object({ brandId: z.string().uuid(), name: z.string().trim().min(1).max(200), patternNumber: optionalText(50) })),
  ok((req) => createBrandDesign(req.body, actor(req)), 201),
);

fabricRouter.get("/cutting", ok((req) => listCuttingOperations(filters(req))));
fabricRouter.get("/cutting/open", ok(() => listOpenCuttingOperations()));
fabricRouter.get(
  "/cutting/daily",
  ok((req) => {
    const date = String(req.query.date ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw ApiError.badRequest("date must be YYYY-MM-DD");
    return getDailyCuttingReport(date, filters(req).brandId);
  }),
);
fabricRouter.post("/cutting", validateBody(cuttingSchema), ok((req) => createCuttingOperation(req.body, actor(req)), 201));
fabricRouter.get("/cutting/:id", ok((req) => getCuttingDetail(param(req, "id"))));
fabricRouter.post("/cutting/:id/rolls", validateBody(rollIssue), ok((req) => issueRollToCutting(param(req, "id"), req.body, actor(req))));
fabricRouter.put("/cutting/:id/sizes", validateBody(z.object({ sizes: z.array(sizeLine).max(500) })), ok((req) => updateCuttingSizes(param(req, "id"), req.body.sizes)));
fabricRouter.post(
  "/cutting/:id/reconcile",
  validateBody(
    z.object({
      allocations: z.array(z.object({ allocationId: z.string().uuid(), consumedLength: amount, returnedLength: amount, wasteLength: amount })).min(1),
      discrepancyReason: optionalText(1000),
    }),
  ),
  ok((req) => reconcileCuttingOperation(param(req, "id"), req.body, actor(req))),
);
// Admin corrections on closed cuts (the Factory module is admin-only already; stated again here on purpose).
fabricRouter.put(
  "/cutting/:id/models",
  requireRole("admin"),
  validateBody(
    z.object({
      models: z
        .array(z.object({ previousModel: z.string().trim().min(1).max(150), model: z.string().trim().min(1).max(150), modelCode: optionalText(50), fabricShare: z.number().positive().max(100).nullish() }))
        .min(1)
        .max(20),
      reason: optionalText(500),
    }),
  ),
  ok((req) => changeCuttingModels(param(req, "id"), req.body, actor(req))),
);
fabricRouter.post(
  "/cutting/:id/revert",
  requireRole("admin"),
  validateBody(z.object({ reason: z.string().trim().min(3).max(500) })),
  ok((req) => revertClosedCut(param(req, "id"), req.body.reason, actor(req))),
);
fabricRouter.get("/cutting/:id/audit", ok((req) => listCuttingAudit(param(req, "id"))));
fabricRouter.post("/cutting/:id/cancel", validateBody(z.object({ reason: z.string().trim().min(3).max(500) })), ok((req) => cancelCuttingOperation(param(req, "id"), req.body.reason, actor(req))));
fabricRouter.post(
  "/cutting/:id/production",
  validateBody(z.object({ responsible: optionalText(150), notes: optionalText(1000) })),
  ok((req) => sendCuttingToProduction(param(req, "id"), req.body, actor(req)), 201),
);

// --- Worker cutting-sheet imports -------------------------------------------
fabricRouter.get("/cutting-imports", ok(() => listCuttingSheetImports()));
fabricRouter.post(
  "/cutting-imports",
  rawBody("10mb"),
  ok(async (req) => {
    if (!Buffer.isBuffer(req.body)) throw ApiError.badRequest("Send the Excel file as the request body");
    const filename = decodeURIComponent(String(req.headers["x-filename"] ?? "cutting-sheet.xlsx"));
    const attachment = await storeAttachment(req.body, filename, String(req.headers["content-type"] ?? ""), actor(req));
    return startCuttingSheetImport(attachment.id, actor(req));
  }, 201),
);
fabricRouter.get("/cutting-imports/:id", ok((req) => getCuttingSheetImport(param(req, "id"))));
fabricRouter.put(
  "/cutting-imports/:id/mapping",
  validateBody(
    z.object({
      sheet: z.string().max(100),
      headerRow: z.number().int().min(0),
      columns: z.record(z.enum(CUTTING_SHEET_FIELDS), z.number().int().min(0)),
    }),
  ),
  ok((req) => remapCuttingSheetImport(param(req, "id"), req.body)),
);
fabricRouter.put(
  "/cutting-imports/:id/rows/:rowId",
  validateBody(z.object({ data: z.record(z.enum(CUTTING_SHEET_FIELDS), z.string().max(500)) })),
  ok((req) => updateCuttingSheetRow(param(req, "id"), param(req, "rowId"), req.body.data)),
);
fabricRouter.post("/cutting-imports/:id/approve", validateBody(z.object({ rowIds: z.array(z.string().uuid()).min(1).max(1000) })), ok((req) => approveCuttingSheetRows(param(req, "id"), req.body.rowIds, actor(req))));
fabricRouter.post("/cutting-imports/:id/skip", validateBody(z.object({ rowIds: z.array(z.string().uuid()).min(1).max(1000) })), ok((req) => skipCuttingSheetRows(param(req, "id"), req.body.rowIds)));

// --- Production + finished garments -----------------------------------------
fabricRouter.get("/production", ok((req) => listProductionBatches(filters(req))));
fabricRouter.post(
  "/production/move",
  validateBody(
    z.object({
      lineId: z.string().uuid(),
      fromStage: z.enum(PRODUCTION_STAGES),
      toStage: z.enum(PRODUCTION_STAGES),
      quantity: z.number().int().positive().max(100000),
      notes: optionalText(500),
    }),
  ),
  ok((req) => moveProductionStage(req.body, actor(req))),
);
fabricRouter.get("/garments", ok((req) => listGarmentStock(filters(req))));
fabricRouter.post(
  "/garments/deliver",
  validateBody(
    z.object({
      stockId: z.string().uuid(),
      quantity: z.number().int().positive(),
      unitPrice: amount.nullish(),
      deliveryDate: dateOnly.nullish(),
      notes: optionalText(500),
    }),
  ),
  ok((req) => deliverGarments(req.body, actor(req))),
);
fabricRouter.get("/deliveries", ok((req) => listDeliveries(filters(req))));
fabricRouter.get("/pricing/cutting/:id", ok((req) => priceCut(db, param(req, "id"))));

// --- Settings, finance, reconciliation, templates ------------------------------
fabricRouter.get("/settings", ok(async () => settingsView(await getFactorySettings())));
fabricRouter.put(
  "/settings",
  validateBody(
    z.object({
      markupPercent: amount,
      rateAbaya: amount,
      rateCasual: amount,
      rateDefault: amount,
      includeWasteInCost: z.boolean(),
      autoChargeOnDelivery: z.boolean(),
      lowStockMeters: amount,
      varianceToleranceMeters: amount,
      labelFactoryName: z.string().trim().max(150),
    }),
  ),
  ok((req) => updateFactorySettings(req.body, actor(req))),
);
fabricRouter.get("/finance", ok((req) => getFactoryFinance(filters(req))));
fabricRouter.get(
  "/reconciliation",
  ok((req) => {
    const date = String(req.query.date ?? "");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw ApiError.badRequest("date must be YYYY-MM-DD");
    const jobId = typeof req.query.jobId === "string" && req.query.jobId ? z.string().uuid().parse(req.query.jobId) : undefined;
    return getScanReconciliation({ date, jobId });
  }),
);
const sendXlsx = (res: Response, filename: string, bytes: Buffer) => {
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
  res.send(bytes);
};
fabricRouter.get("/templates/invoice", asyncHandler(async (_req: Request, res: Response) => sendXlsx(res, "purchase-invoice-template.xlsx", invoiceTemplate())));
fabricRouter.get(
  "/templates/cutting-report",
  asyncHandler(async (_req: Request, res: Response) => {
    const names = (await db.select({ name: brandsTable.name }).from(brandsTable)).map((b) => b.name);
    sendXlsx(res, "daily-cutting-report-template.xlsx", cuttingReportTemplate(names));
  }),
);
fabricRouter.post(
  "/garments/adjust",
  validateBody(z.object({ stockId: z.string().uuid(), delta: z.number().int(), reason: z.string().trim().min(3).max(500) })),
  ok((req) => adjustGarmentStock(req.body, actor(req))),
);

// --- Brand accounts + factory expenses ---------------------------------------
fabricRouter.get("/brand-accounts", ok((req) => getBrandAccounts(filters(req))));
fabricRouter.get("/brand-transactions", ok((req) => listBrandTransactions(filters(req))));
fabricRouter.post(
  "/brand-transactions",
  validateBody(
    z.object({
      brandId: z.string().uuid(),
      kind: z.enum(["invoice", "payment", "credit"]),
      amount: positive,
      transactionDate: dateOnly,
      reference: optionalText(80),
      notes: optionalText(1000),
    }),
  ),
  ok((req) => createBrandTransaction(req.body, actor(req)), 201),
);
fabricRouter.delete("/brand-transactions/:id", ok((req) => deleteBrandTransaction(param(req, "id"))));
fabricRouter.get("/expenses", ok((req) => listFactoryExpenses(filters(req))));
fabricRouter.post(
  "/expenses",
  validateBody(
    z.object({
      category: z.enum(FACTORY_EXPENSE_CATEGORIES),
      amount: positive,
      expenseDate: dateOnly,
      brandId: z.string().uuid().nullish(),
      cuttingId: z.string().uuid().nullish(),
      description: optionalText(1000),
    }),
  ),
  ok((req) => createFactoryExpense(req.body, actor(req)), 201),
);
fabricRouter.delete("/expenses/:id", ok((req) => deleteFactoryExpense(param(req, "id"))));

// --- Reports -----------------------------------------------------------------
fabricRouter.get("/reports", ok(async () => REPORTS));
fabricRouter.get(
  "/reports/:key",
  asyncHandler(async (req: Request, res: Response) => {
    const report = await buildReport(param(req, "key"), filters(req));
    if (req.query.format === "xlsx") {
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      res.setHeader("Content-Disposition", `attachment; filename="${report.key}.xlsx"`);
      res.send(reportToWorkbook(report));
      return;
    }
    sendSuccess(res, 200, report);
  }),
);
