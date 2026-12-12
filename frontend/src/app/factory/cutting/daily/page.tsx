"use client";

import { useState } from "react";
import useSWR from "swr";
import { Printer } from "lucide-react";
import {
  GARMENT_SIZES,
  getDailyCutting,
  type DailyCuttingReport,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Loading,
  LoadError,
  fmtN,
  todayCairo,
  useBrands,
} from "@/components/factory/fabric/shared";
import { CuttingToolbar } from "@/components/factory/fabric/CuttingToolbar";

const AR_WEEKDAYS = [
  "الأحد",
  "الاثنين",
  "الثلاثاء",
  "الأربعاء",
  "الخميس",
  "الجمعة",
  "السبت",
];
const cell = "border border-slate-800 px-1.5 py-1";
const head = `${cell} bg-slate-100 font-semibold`;

type Cut = DailyCuttingReport["bulk"][number];

/** One bulk cut as a box, like the paper form's قصة boxes. */
function CutBox({ cut, index }: { cut: Cut; index: number }) {
  // One row per colour — per model and colour when the cut has several models.
  const multi = new Set(cut.sizes.map((s) => s.model)).size > 1;
  const rowKey = (s: { model: string; color: string }) =>
    multi ? `${s.model} — ${s.color}` : s.color;
  const colors = [...new Set(cut.sizes.map(rowKey))];
  const qty = (color: string, size: string) =>
    cut.sizes.find((s) => rowKey(s) === color && s.size === size)?.quantity ??
    0;
  const colorTotal = (color: string) =>
    cut.sizes
      .filter((s) => rowKey(s) === color)
      .reduce((sum, s) => sum + s.quantity, 0);
  const meters = cut.status === "reconciled" ? cut.consumed : cut.issued;
  return (
    <div className="break-inside-avoid border-2 border-slate-800 p-1.5 text-[11px]">
      <div className="mb-1 flex items-center justify-between font-bold">
        <span>
          قصة {index + 1}{" "}
          <span className="font-mono text-[10px] font-normal">
            ({cut.code})
          </span>
        </span>
        <span className="border border-slate-800 px-2">
          {cut.productType === "abaya" ? "☑" : "☐"} عباية &nbsp;{" "}
          {cut.productType === "casual" ? "☑" : "☐"} كاجوال
        </span>
      </div>
      <table className="w-full border-collapse text-center">
        <tbody>
          <tr>
            <td className={head}>الخامة</td>
            <td className={head}>لون الخامة</td>
            <td className={head}>الموديل</td>
            <td className={head}>عدد التوب</td>
          </tr>
          <tr>
            <td className={cell}>{cut.fabricType}</td>
            <td className={cell}>{cut.fabricColor ?? ""}</td>
            <td className={cell}>{cut.model}</td>
            <td className={cell}>{cut.rollCount}</td>
          </tr>
          <tr>
            <td className={head}>عدد الطبقات</td>
            <td className={head}>
              {cut.status === "reconciled" ? "الأمتار" : "الأمتار (منصرف)"}
            </td>
            <td className={`${head} bg-slate-800 text-white`} colSpan={2}>
              الفضلة
            </td>
          </tr>
          <tr>
            <td className={cell}>{cut.layers ?? ""}</td>
            <td className={cell}>{fmtN(meters)}</td>
            <td className={cell} colSpan={2}>
              {cut.status === "reconciled" ? fmtN(cut.returned) : "—"}
            </td>
          </tr>
        </tbody>
      </table>
      <table className="mt-1.5 w-full border-collapse text-center">
        <thead>
          <tr>
            <th className={head}>اللون ↓ / المقاس ←</th>
            {GARMENT_SIZES.map((size) => (
              <th key={size} className={head}>
                {size}
              </th>
            ))}
            <th className={head}>إجمالي</th>
          </tr>
        </thead>
        <tbody>
          {colors.map((color) => (
            <tr key={color}>
              <td className={cell}>{color}</td>
              {GARMENT_SIZES.map((size) => (
                <td key={size} className={cell}>
                  {qty(color, size) || ""}
                </td>
              ))}
              <td className={`${cell} font-semibold`}>{colorTotal(color)}</td>
            </tr>
          ))}
          <tr>
            <td className={head} colSpan={6}>
              إجمالي القصة
            </td>
            <td className={`${head} text-[12px]`}>{cut.pieces}</td>
          </tr>
        </tbody>
      </table>
      {cut.rollCodes.length ? (
        <p className="mt-1 font-mono text-[9px] text-slate-600" dir="ltr">
          {cut.rollCodes.join(" · ")}
        </p>
      ) : null}
    </div>
  );
}

function ReportBody({ report }: { report: DailyCuttingReport }) {
  const weekday = AR_WEEKDAYS[new Date(`${report.date}T12:00:00Z`).getUTCDay()];
  const [y, m, d] = report.date.split("-");
  const header = (section: string) => (
    <div className="mb-2 flex flex-wrap items-end justify-between gap-2 border-b-2 border-slate-800 pb-1.5">
      <h1 className="text-xl font-bold">تقرير المقص دار اليومي</h1>
      <span className="text-sm">
        اليوم: <strong>{weekday}</strong> &nbsp; التاريخ:{" "}
        <strong dir="ltr">{`${d} / ${m} / ${y}`}</strong> &nbsp; اسم المقص دار:{" "}
        <strong>{report.cutters.join("، ") || "................"}</strong>
      </span>
      <span className="border-2 border-slate-800 px-2 text-sm font-bold">
        {section}
      </span>
    </div>
  );

  return (
    <div
      className="factory-print flex flex-col gap-6 bg-white p-4 text-slate-900"
      dir="rtl"
    >
      <section className="break-after-page">
        {header("الوش: قصات الكميات")}
        <p className="mb-2 text-[11px] text-slate-600">
          كل قصة في مربع لوحدها. الفضلة = اللي فاضل من القماش بعد القصة. كل لون
          في صف، وعدد القطع تحت كل مقاس.
        </p>
        {report.bulk.length === 0 ? (
          <p className="py-6 text-center text-sm text-slate-500">
            لا توجد قصات كميات في هذا اليوم
          </p>
        ) : (
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3 print:grid-cols-3">
            {report.bulk.map((cut, i) => (
              <CutBox key={cut.id} cut={cut} index={i} />
            ))}
          </div>
        )}
      </section>

      <section>
        {header("الضهر: قص الأوردرات (قطعة بقطعة)")}
        <table className="w-full border-collapse text-center text-[11px]">
          <thead>
            <tr>
              {[
                "م",
                "رقم الأوردر",
                "البراند",
                "الموديل",
                "الخامة",
                "اللون",
                "المقاس",
                "العدد",
                "الفضلة",
                "ملاحظات (طول / تعديل)",
              ].map((h) => (
                <th key={h} className={head}>
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {report.orders.length === 0 ? (
              <tr>
                <td className={cell} colSpan={10}>
                  لا توجد أوردرات في هذا اليوم
                </td>
              </tr>
            ) : (
              report.orders.map((order, i) => {
                const line = order.sizes[0];
                return (
                  <tr key={order.id}>
                    <td className={cell}>{i + 1}</td>
                    <td className={cell}>{order.orderNumber}</td>
                    <td className={cell}>{order.brandName}</td>
                    <td className={cell}>{order.model}</td>
                    <td className={cell}>{order.fabricType}</td>
                    <td className={cell}>
                      {line?.color ?? order.fabricColor ?? ""}
                    </td>
                    <td className={cell}>
                      {order.sizes.map((s) => s.size).join(", ")}
                    </td>
                    <td className={cell}>{order.pieces}</td>
                    <td className={cell}>
                      {order.status === "reconciled"
                        ? fmtN(order.returned)
                        : "—"}
                    </td>
                    <td className={`${cell} text-start`}>
                      {[order.specialLength, order.adjustments, order.notes]
                        .filter(Boolean)
                        .join(" / ")}
                    </td>
                  </tr>
                );
              })
            )}
            <tr>
              <td className={head} colSpan={7}>
                الإجمالي
              </td>
              <td className={head}>{report.summary.orderPieces}</td>
              <td className={head}>
                {fmtN(report.orders.reduce((s, o) => s + o.returned, 0))}
              </td>
              <td className={head} />
            </tr>
          </tbody>
        </table>

        <table className="mt-4 w-full border-collapse text-center text-[12px]">
          <tbody>
            <tr>
              {[
                "قطع الكميات",
                "قطع الأوردرات",
                "إجمالي قطع اليوم",
                "عدد التوب المفتوحة",
                "إجمالي المستهلك (م)",
                "إجمالي الفضلة (م)",
                "إجمالي الهالك (م)",
              ].map((h) => (
                <td key={h} className={head}>
                  {h}
                </td>
              ))}
            </tr>
            <tr className="text-base font-bold">
              <td className={cell}>{report.summary.bulkPieces}</td>
              <td className={cell}>{report.summary.orderPieces}</td>
              <td className={cell}>{report.summary.totalPieces}</td>
              <td className={cell}>{report.summary.rollsOpened}</td>
              <td className={cell}>{fmtN(report.summary.consumed)}</td>
              <td className={cell}>{fmtN(report.summary.returned)}</td>
              <td className={cell}>{fmtN(report.summary.waste)}</td>
            </tr>
          </tbody>
        </table>
        {report.summary.openOperations > 0 ? (
          <p className="mt-2 text-[11px] text-amber-700">
            * {report.summary.openOperations} قصة لم تُسوَّ بعد — الأمتار المعروضة
            لها هي المنصرف وليست المستهلك.
          </p>
        ) : null}

        <table className="mt-6 ms-auto w-full max-w-xl border-collapse text-center text-[12px]">
          <tbody>
            <tr>
              <td className={head}>توقيع المقص دار</td>
              <td className={head}>توقيع مدير المصنع</td>
            </tr>
            <tr>
              <td className={`${cell} h-14`} />
              <td className={`${cell} h-14`} />
            </tr>
          </tbody>
        </table>
      </section>
    </div>
  );
}

export default function DailyCuttingReportPage() {
  const { t } = useLocale();
  const brands = useBrands();
  const [date, setDate] = useState(todayCairo());
  const [brandId, setBrandId] = useState("");
  const { data, error, isLoading } = useSWR(
    ["daily-cutting", date, brandId],
    () => getDailyCutting(date, brandId || undefined),
  );

  return (
    <div className="flex flex-col gap-4">
      <CuttingToolbar />
      <div className="flex flex-wrap items-end gap-2 rounded-xl border border-slate-200/80 bg-white/90 p-4 shadow-sm print:hidden">
        <div className="flex flex-col gap-1">
          <span className="text-xs font-medium text-slate-500">
            {t("Date")}
          </span>
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value || todayCairo())}
          />
        </div>
        <Select
          wrapperClassName="w-48"
          value={brandId}
          onChange={(e) => setBrandId(e.target.value)}
          aria-label={t("Brand")}
        >
          <option value="">{t("All brands")}</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
        <Button onClick={() => window.print()} disabled={!data}>
          <Printer className="size-4" />
          {t("Print / save as PDF")}
        </Button>
      </div>
      {isLoading ? (
        <Loading />
      ) : error || !data ? (
        <LoadError error={error} />
      ) : (
        <ReportBody report={data} />
      )}
    </div>
  );
}
