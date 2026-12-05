/**
 * Downloadable Excel templates, each with a filled-in example and an
 * instructions sheet. They are laid out exactly the way the importers read
 * them (invoiceImport.ts / cuttingImport.ts), so a filled template imports
 * with no column mapping. The example rows are there to be overwritten.
 */
import * as XLSX from "xlsx";
import { businessDate } from "../../../utils/businessDate.js";

function workbook(sheets: { name: string; rows: (string | number | null)[][]; widths?: number[] }[]): Buffer {
  const wb = XLSX.utils.book_new();
  for (const sheet of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(sheet.rows);
    if (sheet.widths) ws["!cols"] = sheet.widths.map((wch) => ({ wch }));
    XLSX.utils.book_append_sheet(wb, ws, sheet.name);
  }
  // Open right-to-left, like the factory's Arabic paperwork.
  wb.Workbook = { ...(wb.Workbook ?? {}), Views: [{ RTL: true }] };
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" }) as Buffer;
}

const toDayMonthYear = (iso: string) => iso.split("-").reverse().join("/");

/** Supplier / fabric purchase invoice — same shape as the traders' "بيان بضاعة" sheets. */
export function invoiceTemplate(): Buffer {
  const today = toDayMonthYear(businessDate());
  const rolls = [
    [1, 49, 48],
    [2, 51, 74],
  ];
  const rows: (string | number | null)[][] = [
    ["بيان بضاعة — فاتورة شراء قماش (نموذج)"],
    ["رقم الفاتورة", null, null, "000158"],
    ["التاريخ", null, null, today],
    ["المطلوب من السيد", null, null, "م/ اسم المورد"],
    ["هاتف المورد", null, null, "01000000000"],
    [],
    ["م", "متر (عمود 1)", "متر (عمود 2)", "إجمالي الصف"],
    ...rolls.map(([n, a, b]) => [n!, a!, b!, a! + b!]),
    ["الإجمالي", rolls.reduce((s, r) => s + r[1]!, 0), rolls.reduce((s, r) => s + r[2]!, 0), rolls.reduce((s, r) => s + r[1]! + r[2]!, 0)],
    [],
    ["عدد الأثواب", "الصنف", "اللون", "السعر (جنيه/متر)", "الكمية (متر)", "الإجمالي (جنيه)"],
    [rolls.length, "رويال ألوا", "أسود", 110, 222, 222 * 110],
  ];
  const instructions = [
    ["طريقة ملء فاتورة الشراء / How to fill in the purchase invoice"],
    [],
    ["1", "اكتب رقم الفاتورة والتاريخ (يوم/شهر/سنة) واسم المورد وهاتفه في الخانات المخصصة.", "Enter the invoice number, date (day/month/year), supplier name and phone."],
    ["2", "كل توب في صف واحد في جدول الأمتار. لو التوب له قياسين اكتبهم في عمود 1 وعمود 2؛ لو قياس واحد اترك عمود 2 فارغًا.", "One roll per row. Two measurements go in column 1 and column 2; leave column 2 empty for a single measurement."],
    ["3", "امسح صفوف المثال واكتب صفوفك. أضف صفوفًا قبل صف (الإجمالي) بالعدد اللي تحتاجه.", "Replace the example rows with yours; add as many rows as needed above the total row."],
    ["4", "في الجدول السفلي اكتب الصنف (الخامة) واللون وسعر المتر. الإجمالي يُحسب تلقائيًا في النظام.", "In the lower table, enter the fabric, colour and price per metre. Totals are recalculated by the system."],
    ["5", "ارفع الملف من: فواتير الشراء ← استيراد فاتورة إكسل. راجع المعاينة ثم احفظ.", "Upload it from Purchase Invoices → Import Excel invoice, check the preview, then save."],
  ];
  return workbook([
    { name: "فاتورة", rows, widths: [16, 14, 14, 16, 14, 16] },
    { name: "تعليمات", rows: instructions, widths: [4, 80, 80] },
  ]);
}

export const BULK_HEADERS = ["التاريخ", "المقص دار", "البراند", "النوع", "الموديل", "الخامة", "اللون", "رقم التوب", "الطبقات", "الأمتار المنصرفة", "الأمتار المستهلكة", "الفضلة", "الهالك", "S", "M", "L", "XL", "XXL", "ملاحظات"];
export const ORDER_HEADERS = ["التاريخ", "المقص دار", "البراند", "رقم الأوردر", "الموديل", "الخامة", "اللون", "المقاس", "العدد", "رقم التوب", "الأمتار المستهلكة", "الفضلة", "الهالك", "ملاحظات (طول / تعديل)"];

/** Daily cutting report — front (bulk cuts) and back (order cuts), like the paper "تقرير المقص دار اليومي". */
export function cuttingReportTemplate(brandNames: string[]): Buffer {
  const today = toDayMonthYear(businessDate());
  const brand = brandNames[0] ?? "Noori";
  const bulk = [
    BULK_HEADERS,
    [today, "اسم المقص دار", brand, "عباية", "M-101", "رويال ألوا", "أسود", "ROLL-000001", 20, 97, 80, 15, 2, 10, 20, 15, 0, 0, ""],
    [today, "اسم المقص دار", brand, "عباية", "M-101", "رويال ألوا", "كحلي", "ROLL-000002", 20, null, 40, 0, 1, 0, 10, 10, 5, 0, "نفس القصة — لون ثاني"],
  ];
  const orders = [ORDER_HEADERS, [today, "اسم المقص دار", brandNames[1] ?? brand, "12345", "M-205", "رويال ألوا", "أسود", "XL", 1, "ROLL-000001", 3.5, 0, 0.2, "طول 150 سم"]];
  const instructions = [
    ["طريقة ملء تقرير القص اليومي / How to fill in the daily cutting report"],
    [],
    ["الوش", "قصات الكميات: صف لكل لون في كل قصة. القصة الواحدة = نفس التاريخ والمقص دار والبراند والموديل والخامة والنوع.", "Bulk cuts: one row per colour of each cut. Rows with the same date, cutter, brand, model, fabric and type form one cut."],
    ["الضهر", "قص الأوردرات: صف لكل أوردر (رقم الأوردر، المقاس، العدد).", "Order cuts: one row per order (order number, size, quantity)."],
    ["رقم التوب", "اكتب رقم التوب كما هو على ملصق الـQR (مثل ROLL-000001). هذا هو ما يربط التقرير بالمخزون.", "Use the roll ID printed on the QR label (e.g. ROLL-000001) — it links the report to inventory."],
    ["الأمتار", "المنصرفة = اللي اتسحب من التوب. المستهلكة = اللي اتقص فعلًا. الفضلة = اللي رجع على نفس التوب. الهالك = قماش تالف/ضائع. لو المنصرفة فاضية تُحسب = المستهلكة + الفضلة + الهالك.", "Issued = taken from the roll; consumed = actually cut; الفضلة = remaining fabric returned to the same roll; waste = lost. If issued is blank it is consumed + remaining + waste."],
    ["لو التوب خلص", "اكتب الفضلة = 0. ولو قصة جزئية اكتب الفضلة المتبقية على التوب.", "Fully used roll: remaining = 0. Partial cut: enter what is left on the roll."],
    ["البراند", `اكتب اسم البراند كما هو: ${brandNames.join(" أو ")}.`, `Brand name exactly as: ${brandNames.join(" or ")}.`],
    ["الرفع", "ارفع الملف من: القص ← استيراد تقرير القص اليومي. راجع الصفوف، ثم قارن مع المسح أو اعتمد الصفوف.", "Upload from Cutting → Import daily cutting report, review the rows, then reconcile against scans or approve them."],
    ["", "امسح صفوف المثال قبل الرفع.", "Delete the example rows before uploading."],
  ];
  return workbook([
    { name: "الوش - قصات الكميات", rows: bulk, widths: BULK_HEADERS.map((h) => Math.max(8, h.length + 4)) },
    { name: "الضهر - الأوردرات", rows: orders, widths: ORDER_HEADERS.map((h) => Math.max(8, h.length + 4)) },
    { name: "تعليمات", rows: instructions, widths: [14, 90, 90] },
  ]);
}
