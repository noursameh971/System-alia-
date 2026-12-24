/** Client for /api/factory/fabric — mirrors backend/src/modules/factory/fabric/. */
import { API_BASE_URL } from "./env";
import { getAuthHeaders } from "./auth";
import { ApiError, apiFetch, apiFetchBlob } from "./apiClient";

const BASE = "/api/factory/fabric";

export type RollStatus = "available" | "reserved" | "issued" | "partially_consumed" | "returned" | "consumed" | "damaged" | "under_review";
export type GarmentSize = "S" | "M" | "L" | "XL" | "XXL";
export const GARMENT_SIZES: GarmentSize[] = ["S", "M", "L", "XL", "XXL"];
export type ProductionStage = "waiting" | "in_production" | "quality_control" | "rework" | "completed" | "rejected";
export const PRODUCTION_STAGES: ProductionStage[] = ["waiting", "in_production", "quality_control", "rework", "completed", "rejected"];
export const EXPENSE_CATEGORIES = ["labor", "cutting", "manufacturing", "transport", "packaging", "other"] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface Filters {
  from?: string;
  to?: string;
  brandId?: string;
  supplierId?: string;
  invoiceId?: string;
  fabric?: string;
  color?: string;
  status?: string;
  kind?: "bulk" | "order";
  category?: string;
  search?: string;
  model?: string;
}

function qs(filters: Filters = {}): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) if (value) params.set(key, String(value));
  const s = params.toString();
  return s ? `?${s}` : "";
}

const post = <T>(path: string, body: unknown, method = "POST") => apiFetch<T>(`${BASE}${path}`, { method, body: JSON.stringify(body) });

async function upload<T>(path: string, file: File): Promise<T> {
  const res = await fetch(`${API_BASE_URL}${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": file.type || "application/octet-stream", "X-Filename": encodeURIComponent(file.name), ...getAuthHeaders() },
    body: file,
  });
  const body = (await res.json().catch(() => null)) as { success: boolean; data?: T; error?: { message: string; details?: unknown } } | null;
  if (!res.ok || !body?.success) throw new ApiError(body?.error?.message ?? `Upload failed (${res.status})`, res.status, body?.error?.details);
  return body.data as T;
}

/** Downloads a binary endpoint as a file in the browser. */
export async function downloadFile(path: string, filename: string): Promise<void> {
  const blob = await apiFetchBlob(`${BASE}${path}`);
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// --- Suppliers ---------------------------------------------------------------
export interface Supplier {
  id: string;
  code: string;
  name: string;
  contactPerson: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  invoiceCount: number;
  totalPurchases: number;
  totalPayments: number;
  balance: number;
}
export interface SupplierInput {
  name: string;
  contactPerson?: string;
  phone?: string;
  address?: string;
  notes?: string;
}
export interface SupplierPayment {
  id: string;
  supplierId: string;
  supplierName: string;
  invoiceId: string | null;
  invoiceNumber: string | null;
  amount: number;
  paymentDate: string;
  method: string | null;
  notes: string | null;
  createdByName: string;
}
export const listSuppliers = () => apiFetch<Supplier[]>(`${BASE}/suppliers`);
export const getSupplier = (id: string) => apiFetch<Supplier & { invoices: InvoiceSummary[]; payments: SupplierPayment[] }>(`${BASE}/suppliers/${id}`);
export const createSupplier = (input: SupplierInput) => post<Supplier>("/suppliers", input);
export const updateSupplier = (id: string, input: SupplierInput) => post<Supplier>(`/suppliers/${id}`, input, "PUT");
export const listSupplierPayments = (f?: Filters) => apiFetch<SupplierPayment[]>(`${BASE}/supplier-payments${qs(f)}`);
export const createSupplierPayment = (input: { supplierId: string; invoiceId?: string | null; amount: number; paymentDate: string; method?: string; notes?: string }) =>
  post<SupplierPayment>("/supplier-payments", input);
export const deleteSupplierPayment = (id: string) => post<{ deleted: true }>(`/supplier-payments/${id}`, {}, "DELETE");

// --- Invoices ------------------------------------------------------------------
export interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  supplierId: string;
  supplierName: string;
  fabricType: string;
  color: string | null;
  unit: string;
  pricePerUnit: number;
  totalQuantity: number;
  subtotal: number;
  additionalExpenses: number;
  discount: number;
  total: number;
  paid: number;
  balance: number;
  rollCount: number;
  attachmentId: string | null;
}
export interface RollRecord {
  id: string;
  rollCode: string;
  rollNumber: number;
  fabricType: string;
  color: string | null;
  measurement1: string;
  measurement2: string | null;
  originalLength: string;
  onHandLength: string;
  issuedLength: string;
  consumedLength: string;
  wasteLength: string;
  pricePerMeter: string;
  location: string;
  status: RollStatus;
}
export interface InvoiceDetail {
  id: string;
  supplierId: string;
  supplierName: string;
  invoiceNumber: string;
  invoiceDate: string;
  fabricType: string;
  fabricDescription: string | null;
  color: string | null;
  unit: string;
  pricePerUnit: string;
  totalQuantity: string;
  subtotal: string;
  additionalExpenses: string;
  discount: string;
  total: string;
  notes: string | null;
  attachmentId: string | null;
  attachmentName: string | null;
  createdByName: string;
  createdAt: string;
  paid: number;
  balance: number;
  rolls: RollRecord[];
  payments: SupplierPayment[];
}
export interface CreateInvoiceInput {
  supplierId?: string;
  newSupplierName?: string;
  newSupplierPhone?: string;
  invoiceNumber: string;
  invoiceDate: string;
  fabricType: string;
  fabricDescription?: string;
  color?: string;
  unit?: "meter" | "kg" | "yard";
  pricePerUnit: number;
  additionalExpenses?: number;
  discount?: number;
  amountPaid?: number;
  paymentMethod?: string;
  notes?: string;
  attachmentId?: string | null;
  location?: string;
  rolls: { measurement1: number; measurement2?: number | null }[];
}
export interface InvoiceMapping {
  sheet: string;
  headerRow: number | null;
  measurementColumns: number[];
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
  grid: string[][];
}
export const listInvoices = (f?: Filters) => apiFetch<InvoiceSummary[]>(`${BASE}/invoices${qs(f)}`);
export const getInvoice = (id: string) => apiFetch<InvoiceDetail>(`${BASE}/invoices/${id}`);
export const createInvoice = (input: CreateInvoiceInput) => post<{ id: string }>("/invoices", input);
export const voidInvoice = (id: string) => post<{ voided: true; removedRolls: number }>(`/invoices/${id}`, {}, "DELETE");
export const importInvoiceFile = (file: File) => upload<InvoicePreview>("/invoices/import", file);
export const remapInvoiceFile = (attachmentId: string, mapping: InvoiceMapping) => post<InvoicePreview>(`/invoices/import/${attachmentId}/remap`, mapping);
export const downloadAttachment = (id: string, filename: string) => downloadFile(`/attachments/${id}`, filename);

// --- Rolls -----------------------------------------------------------------------
export interface Roll {
  id: string;
  rollCode: string;
  rollNumber: number;
  invoiceId: string;
  invoiceNumber: string;
  supplierId: string;
  supplierName: string;
  fabricType: string;
  color: string | null;
  description: string | null;
  measurement1: number;
  measurement2: number | null;
  originalLength: number;
  onHandLength: number;
  issuedLength: number;
  consumedLength: number;
  wasteLength: number;
  adjustedOutLength: number;
  pricePerMeter: number;
  purchaseValue: number;
  onHandValue: number;
  location: string;
  status: RollStatus;
  receivedDate: string;
}
export interface RollDetail extends Roll {
  history: {
    id: string;
    movementType: string;
    quantity: number;
    onHandBefore: number;
    onHandAfter: number;
    cuttingId: string | null;
    cuttingCode: string | null;
    brandName: string | null;
    fromLocation: string | null;
    toLocation: string | null;
    notes: string | null;
    performedByName: string;
    createdAt: string;
  }[];
  cuttingOperations: {
    id: string;
    code: string;
    kind: string;
    cutDate: string;
    status: string;
    model: string;
    brandName: string;
    issuedLength: number;
    consumedLength: number | null;
    returnedLength: number | null;
    wasteLength: number | null;
    materialCost: number | null;
    colors: string | null;
    pieces: number;
  }[];
}
export const listRolls = (f?: Filters) => apiFetch<Roll[]>(`${BASE}/rolls${qs(f)}`);
export const getRoll = (ref: string) => apiFetch<RollDetail>(`${BASE}/rolls/${encodeURIComponent(ref)}`);
export const listRollLocations = () => apiFetch<string[]>(`${BASE}/rolls/locations`);
export const getRollsForLabels = (input: { rollIds?: string[]; invoiceId?: string }) => post<Roll[]>("/rolls/labels", input);
export const recountRoll = (id: string, countedLength: number, reason: string) => post(`/rolls/${id}/recount`, { countedLength, reason });
export const markRollDamage = (id: string, meters: number, reason: string) => post(`/rolls/${id}/damage`, { meters, reason });
export const moveRoll = (id: string, location: string) => post(`/rolls/${id}/move`, { location });
export const setRollStatus = (id: string, status: RollStatus, note?: string) => post(`/rolls/${id}/status`, { status, note });

// --- Cutting ---------------------------------------------------------------------
export interface CuttingSummary {
  id: string;
  code: string;
  kind: "bulk" | "order";
  cutDate: string;
  cutterName: string | null;
  brandId: string;
  brandName: string;
  productType: "abaya" | "casual" | null;
  model: string;
  fabricType: string;
  fabricColor: string | null;
  layers: number | null;
  orderNumber: string | null;
  linkedOrderId: string | null;
  specialLength: string | null;
  adjustments: string | null;
  notes: string | null;
  status: "issued" | "reconciled" | "cancelled";
  discrepancyLength: number;
  discrepancyReason: string | null;
  rollCount: number;
  issued: number;
  consumed: number;
  returned: number;
  waste: number;
  materialCost: number;
  pieces: number;
  batchId: string | null;
  createdByName: string;
}
export interface SizeLine {
  /** Which of the cut's models (omitted when sending = the first model). */
  model: string;
  color: string;
  size: GarmentSize;
  quantity: number;
}
export interface CuttingAllocation {
  id: string;
  rollId: string;
  rollCode: string;
  fabricType: string;
  color: string | null;
  startingLength: number;
  issuedLength: number;
  consumedLength: number | null;
  returnedLength: number | null;
  wasteLength: number | null;
  discrepancyLength: number;
  pricePerMeter: number;
  materialCost: number | null;
  rollOnHand: number;
}
export interface CuttingDetail extends CuttingSummary {
  reconciledAt: string | null;
  reconciledByName: string | null;
  sizes: SizeLine[];
  models: CuttingModel[];
  allocations: CuttingAllocation[];
}
export interface CuttingModel {
  model: string;
  modelCode: string | null;
  /** % of the cut's fabric cost; null = split evenly per piece. */
  fabricShare: number | null;
}
export interface CreateCuttingInput {
  kind: "bulk" | "order";
  cutDate: string;
  cutterName?: string;
  brandId: string;
  productType?: "abaya" | "casual" | null;
  model: string;
  models?: { model: string; modelCode?: string | null; fabricShare?: number | null }[];
  fabricType?: string;
  fabricColor?: string;
  layers?: number | null;
  orderNumber?: string;
  specialLength?: string;
  adjustments?: string;
  notes?: string;
  sizes: SizeLine[];
  rolls: { rollCode: string; issuedLength: number }[];
}
export interface DailyCuttingReport {
  date: string;
  cutters: string[];
  bulk: (CuttingSummary & { sizes: SizeLine[]; rollCodes: string[] })[];
  orders: (CuttingSummary & { sizes: SizeLine[]; rollCodes: string[] })[];
  summary: {
    bulkPieces: number;
    orderPieces: number;
    totalPieces: number;
    rollsOpened: number;
    issued: number;
    consumed: number;
    returned: number;
    waste: number;
    materialCost: number;
    openOperations: number;
  };
}
export const listCutting = (f?: Filters) => apiFetch<CuttingSummary[]>(`${BASE}/cutting${qs(f)}`);
export interface BrandDesign {
  id: string;
  name: string;
  patternNumber: string | null;
  /** Model number shown next to the name (pattern number, or the number in the brand's SKUs). */
  code: string | null;
  source: "product" | "factory";
}
export const listBrandDesigns = (brandId: string) => apiFetch<BrandDesign[]>(`${BASE}/designs?brandId=${encodeURIComponent(brandId)}`);
export const createBrandDesign = (input: { brandId: string; name: string; patternNumber?: string }) => post<BrandDesign>("/designs", input);
export const listOpenCutting = () => apiFetch<{ id: string; code: string; model: string; brandName: string; cutDate: string; kind: string }[]>(`${BASE}/cutting/open`);
export const getCutting = (id: string) => apiFetch<CuttingDetail>(`${BASE}/cutting/${id}`);
export const getDailyCutting = (date: string, brandId?: string) => apiFetch<DailyCuttingReport>(`${BASE}/cutting/daily${qs({ brandId })}${brandId ? "&" : "?"}date=${date}`);
export const changeCuttingModels = (id: string, input: { models: { previousModel: string; model: string; modelCode?: string | null; fabricShare?: number | null }[]; reason?: string }) =>
  post<{ updated: true; stockPiecesMoved: number; notMoved: { model: string; color: string; size: string; pieces: number }[] }>(`/cutting/${id}/models`, input, "PUT");
export const revertCutting = (id: string, reason: string) => post<{ reverted: true }>(`/cutting/${id}/revert`, { reason });
export interface CuttingAuditEntry {
  id: string;
  action: "change_models" | "revert" | string;
  reason: string | null;
  before: { models?: CuttingModel[]; status?: string; consumed?: string; waste?: string } | null;
  after: { models?: CuttingModel[]; status?: string; stockPiecesMoved?: number; stockPiecesRemoved?: number } | null;
  createdAt: string;
  byName: string | null;
}
export const getCuttingAudit = (id: string) => apiFetch<CuttingAuditEntry[]>(`${BASE}/cutting/${id}/audit`);
export const createCutting = (input: CreateCuttingInput) => post<{ id: string; code: string }>("/cutting", input);
export const issueRollToCutting = (id: string, rollCode: string, issuedLength: number) => post(`/cutting/${id}/rolls`, { rollCode, issuedLength });
export const updateCuttingSizes = (id: string, sizes: SizeLine[]) => post(`/cutting/${id}/sizes`, { sizes }, "PUT");
export const reconcileCutting = (
  id: string,
  input: { allocations: { allocationId: string; consumedLength: number; returnedLength: number; wasteLength: number }[]; discrepancyReason?: string },
) => post(`/cutting/${id}/reconcile`, input);
export const cancelCutting = (id: string, reason: string) => post(`/cutting/${id}/cancel`, { reason });
export const sendToProduction = (id: string, input: { responsible?: string; notes?: string }) => post<{ id: string; code: string }>(`/cutting/${id}/production`, input);

// --- Worker sheet imports ----------------------------------------------------------
export type SheetField =
  | "date" | "cutter" | "brand" | "productType" | "model" | "fabricType" | "color" | "rollCode" | "layers"
  | "issued" | "consumed" | "returned" | "waste" | "S" | "M" | "L" | "XL" | "XXL" | "size" | "quantity" | "orderNumber" | "notes";
export interface SheetMapping {
  sheet: string;
  headerRow: number;
  columns: Partial<Record<SheetField, number>>;
}
export interface CuttingImport {
  id: string;
  status: "pending" | "completed";
  filename: string;
  sheetNames: string[];
  /** One per sheet whose columns were recognised (front = bulk cuts, back = orders). */
  mappings: SheetMapping[];
  fields: SheetField[];
  grids: Record<string, string[][]>;
  rows: {
    id: string;
    rowNumber: number;
    sheet: string;
    data: Partial<Record<SheetField, string>>;
    status: "ready" | "review" | "duplicate" | "invalid" | "imported" | "skipped";
    message: string | null;
    cuttingId: string | null;
  }[];
  summary: { detected: number; ready: number; review: number; duplicate: number; invalid: number; imported: number; skipped: number };
}
export const listCuttingImports = () =>
  apiFetch<{ id: string; filename: string; status: string; createdAt: string; summary: CuttingImport["summary"] }[]>(`${BASE}/cutting-imports`);
export const startCuttingImport = (file: File) => upload<CuttingImport>("/cutting-imports", file);
export const getCuttingImport = (id: string) => apiFetch<CuttingImport>(`${BASE}/cutting-imports/${id}`);
export const remapCuttingImport = (id: string, mapping: SheetMapping) => post<CuttingImport>(`/cutting-imports/${id}/mapping`, mapping, "PUT");
export const updateCuttingImportRow = (id: string, rowId: string, data: Partial<Record<SheetField, string>>) => post<CuttingImport>(`/cutting-imports/${id}/rows/${rowId}`, { data }, "PUT");
export const approveCuttingImportRows = (id: string, rowIds: string[]) =>
  post<{ results: { rowNumbers: number[]; cuttingCode?: string; error?: string }[]; job: CuttingImport }>(`/cutting-imports/${id}/approve`, { rowIds });
export const skipCuttingImportRows = (id: string, rowIds: string[]) => post<CuttingImport>(`/cutting-imports/${id}/skip`, { rowIds });

// --- Production + garments ---------------------------------------------------------
export interface BatchLine {
  id: string;
  batchId: string;
  model: string;
  color: string;
  size: string;
  cutQuantity: number;
  waiting: number;
  inProduction: number;
  qualityControl: number;
  rework: number;
  completed: number;
  rejected: number;
}
export interface ProductionBatch {
  id: string;
  code: string;
  cuttingId: string;
  cuttingCode: string;
  cutDate: string;
  brandId: string;
  brandName: string;
  model: string;
  fabricType: string;
  color: string | null;
  responsible: string | null;
  notes: string | null;
  createdAt: string;
  status: string;
  totals: { cut: number; waiting: number; inProduction: number; qualityControl: number; rework: number; completed: number; rejected: number };
  lines: BatchLine[];
  /** What a completed piece from this batch is costed and charged at, with today's settings. */
  pricing: PieceCost;
  /** Per model, for a batch with several models. */
  modelPricing: { model: string; fabricShare: number | null; pricing: PieceCost }[];
}
export interface PieceCost {
  materialPerPiece: number;
  manufacturingRate: number;
  unitCost: number;
  markupPercent: number;
  unitPrice: number;
}
export interface GarmentStockLine {
  id: string;
  brandId: string;
  brandName: string;
  model: string;
  fabricType: string;
  color: string;
  size: string;
  quantity: number;
  delivered: number;
  unitCost: number;
  unitPrice: number;
  stockValue: number;
  updatedAt: string;
}
export const listProduction = (f?: Filters) => apiFetch<ProductionBatch[]>(`${BASE}/production${qs(f)}`);
export const moveStage = (input: { lineId: string; fromStage: ProductionStage; toStage: ProductionStage; quantity: number; notes?: string }) => post("/production/move", input);
export const listGarments = (f?: Filters) => apiFetch<GarmentStockLine[]>(`${BASE}/garments${qs(f)}`);
export const deliverGarments = (input: { stockId: string; quantity: number; unitPrice?: number; deliveryDate?: string; notes?: string }) =>
  post<{ delivered: true; amount: number; charged: boolean }>("/garments/deliver", input);
export interface Delivery {
  id: string;
  deliveredAt: string;
  brandId: string;
  brandName: string;
  model: string;
  fabricType: string;
  color: string;
  size: string;
  quantity: number;
  unitPrice: number | null;
  amount: number | null;
  charged: boolean;
  notes: string | null;
  deliveredBy: string;
}
export const listDeliveries = (f?: Filters) => apiFetch<Delivery[]>(`${BASE}/deliveries${qs(f)}`);
export const adjustGarments = (stockId: string, delta: number, reason: string) => post("/garments/adjust", { stockId, delta, reason });

// --- Brand accounts + expenses -------------------------------------------------------
export interface BrandAccount {
  brandId: string;
  brandName: string;
  brandCode: string;
  orderCuts: number;
  bulkCuts: number;
  piecesCut: number;
  garmentsCompleted: number;
  garmentsRejected: number;
  garmentsDelivered: number;
  garmentsInStock: number;
  fabricIssued: number;
  fabricConsumed: number;
  fabricWaste: number;
  materialCost: number;
  expenses: number;
  manufacturingCost: number;
  invoiced: number;
  paid: number;
  credits: number;
  balance: number;
  margin: number;
}
export interface BrandTransaction {
  id: string;
  brandId: string;
  brandName: string;
  kind: "invoice" | "payment" | "credit";
  amount: number;
  transactionDate: string;
  reference: string | null;
  notes: string | null;
  createdByName: string;
}
export interface FactoryExpense {
  id: string;
  category: ExpenseCategory;
  amount: number;
  expenseDate: string;
  brandId: string | null;
  brandName: string | null;
  cuttingId: string | null;
  cuttingCode: string | null;
  description: string | null;
  createdByName: string;
}
export const getBrandAccounts = (f?: Filters) => apiFetch<BrandAccount[]>(`${BASE}/brand-accounts${qs(f)}`);
export const listBrandTransactions = (f?: Filters) => apiFetch<BrandTransaction[]>(`${BASE}/brand-transactions${qs(f)}`);
export const createBrandTransaction = (input: { brandId: string; kind: BrandTransaction["kind"]; amount: number; transactionDate: string; reference?: string; notes?: string }) =>
  post<BrandTransaction>("/brand-transactions", input);
export const deleteBrandTransaction = (id: string) => post(`/brand-transactions/${id}`, {}, "DELETE");
export const listExpenses = (f?: Filters) => apiFetch<FactoryExpense[]>(`${BASE}/expenses${qs(f)}`);
export const createExpense = (input: { category: ExpenseCategory; amount: number; expenseDate: string; brandId?: string | null; cuttingId?: string | null; description?: string }) =>
  post<FactoryExpense>("/expenses", input);
export const deleteExpense = (id: string) => post(`/expenses/${id}`, {}, "DELETE");

// --- Dashboard + reports ----------------------------------------------------------------
export interface FabricDashboard {
  store: {
    rollCount: number;
    rollsAvailable: number;
    rollsInUse: number;
    availableMeters: number;
    reservedMeters: number;
    issuedMeters: number;
    consumedMeters: number;
    wasteMeters: number;
    remainingMeters: number;
    purchasedMeters: number;
    inventoryValue: number;
    issuedValue: number;
  };
  byFabric: { label: string; rolls: number; onHand: number; consumed: number; value: number }[];
  byColor: { label: string; rolls: number; onHand: number; consumed: number; value: number }[];
  bySupplier: { label: string; rolls: number; onHand: number; consumed: number; value: number }[];
  lowStock: { fabricType: string; color: string | null; onHand: number; rolls: number }[];
  activity: { openCuts: number; activeBatches: number; garmentsInStock: number; monthCompleted: number; monthPiecesCut: number; monthConsumed: number; monthWaste: number };
  production: {
    daily: { day: string; pieces: number }[];
    byModel: { label: string; pieces: number }[];
    bySize: { label: string; pieces: number }[];
    byBrand: { label: string; pieces: number; completed: number }[];
  };
  finance: {
    supplierPurchases: number;
    supplierOutstanding: number;
    materialCost: number;
    expenses: number;
    manufacturingCost: number;
    brandInvoiced: number;
    brandPayments: number;
    brandReceivables: number;
  };
  brands: BrandAccount[];
}
export const getFabricDashboard = (brandId?: string) => apiFetch<FabricDashboard>(`${BASE}/dashboard${qs({ brandId })}`);

export interface ReportMeta {
  key: string;
  title: string;
  filters: ("date" | "brand" | "fabric" | "color" | "supplier")[];
}
export interface ReportData {
  key: string;
  title: string;
  columns: { key: string; label: string; kind?: "money" | "meters" | "number" | "text" | "date" }[];
  rows: Record<string, string | number | null>[];
  totals?: Record<string, string | number | null>;
}
export const listReports = () => apiFetch<ReportMeta[]>(`${BASE}/reports`);
export const getReport = (key: string, f?: Filters) => apiFetch<ReportData>(`${BASE}/reports/${key}${qs(f)}`);
export const downloadReport = (key: string, f?: Filters) => downloadFile(`/reports/${key}${qs(f)}${qs(f) ? "&" : "?"}format=xlsx`, `${key}.xlsx`);

// --- Settings, pricing, finance, reconciliation, templates ------------------------------
export interface FactorySettings {
  markupPercent: number;
  rateAbaya: number;
  rateCasual: number;
  rateDefault: number;
  includeWasteInCost: boolean;
  autoChargeOnDelivery: boolean;
  lowStockMeters: number;
  varianceToleranceMeters: number;
  labelFactoryName: string;
  updatedAt: string;
}
export const getFactorySettings = () => apiFetch<FactorySettings>(`${BASE}/settings`);
export const updateFactorySettings = (input: Omit<FactorySettings, "updatedAt">) => post<FactorySettings>("/settings", input, "PUT");

export interface FactoryFinance {
  period: {
    cashIn: number;
    cashOut: number;
    netCash: number;
    supplierInvoiced: number;
    supplierPaid: number;
    expenses: number;
    brandCharged: number;
    brandReceived: number;
    brandCredits: number;
    fabricConsumedCost: number;
    operatingResult: number;
  };
  balances: { payables: number; receivables: number; fabricStockValue: number; fabricOnFloorValue: number; garmentStockCost: number; garmentStockPrice: number };
  expensesByCategory: { category: string; total: number }[];
  monthly: { month: string; cashIn: number; cashOut: number; net: number; charged: number; purchases: number }[];
  ledger: { date: string; kind: string; party: string; reference: string | null; cashIn: number; cashOut: number; accrual: number; notes: string | null }[];
}
export const getFactoryFinance = (f?: Filters) => apiFetch<FactoryFinance>(`${BASE}/finance${qs(f)}`);

export type ReconciliationStatus = "ok" | "variance" | "not_scanned" | "not_in_report" | "open" | "no_roll_id";
export interface ScanReconciliation {
  date: string;
  toleranceMeters: number;
  reportRowCount: number;
  rowsWithoutRoll: number;
  summary: { rolls: number; ok: number; variance: number; notScanned: number; notInReport: number; open: number; pieceMismatches: number };
  rolls: {
    rollCode: string;
    status: ReconciliationStatus;
    report: { issued: number; consumed: number; returned: number; waste: number; models: string; rows: number } | null;
    scanned: { issued: number; consumed: number | null; returned: number | null; waste: number | null; cuts: string; models: string } | null;
    difference: { issued: number; consumed: number; returned: number; waste: number };
    onHandNow: number;
  }[];
  pieces: { model: string; color: string; report: number; scanned: number; difference: number }[];
}
export const getScanReconciliation = (date: string, jobId?: string) =>
  apiFetch<ScanReconciliation>(`${BASE}/reconciliation?date=${date}${jobId ? `&jobId=${jobId}` : ""}`);

export const downloadInvoiceTemplate = () => downloadFile("/templates/invoice", "purchase-invoice-template.xlsx");
export const downloadCuttingReportTemplate = () => downloadFile("/templates/cutting-report", "daily-cutting-report-template.xlsx");
