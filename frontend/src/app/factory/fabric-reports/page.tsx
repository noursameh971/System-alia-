"use client";

import { useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { FileSpreadsheet, Printer } from "lucide-react";
import { downloadReport, getReport, listReports, type Filters, type ReportData } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/select";
import { FilterBar, Loading, LoadError, Panel, errorMessage, fmtN } from "@/components/factory/fabric/shared";

function formatCell(value: string | number | null | undefined, kind?: ReportData["columns"][number]["kind"]) {
  if (value === null || value === undefined || value === "") return "—";
  if (kind === "money") return formatPrice(Number(value));
  if (kind === "meters" || kind === "number") return fmtN(value);
  return String(value);
}

export default function FabricReportsPage() {
  const { t } = useLocale();
  const { data: reports } = useSWR("fabric-report-list", listReports);
  const [key, setKey] = useState("supplier-purchases");
  const [filters, setFilters] = useState<Filters>({});
  const meta = reports?.find((r) => r.key === key);
  // Only send the filters this report understands.
  const applied: Filters = {
    from: meta?.filters.includes("date") ? filters.from : undefined,
    to: meta?.filters.includes("date") ? filters.to : undefined,
    brandId: meta?.filters.includes("brand") ? filters.brandId : undefined,
    supplierId: meta?.filters.includes("supplier") ? filters.supplierId : undefined,
    fabric: meta?.filters.includes("fabric") ? filters.fabric : undefined,
    color: meta?.filters.includes("color") ? filters.color : undefined,
  };
  const { data, error, isLoading } = useSWR(meta ? ["fabric-report", key, applied] : null, () => getReport(key, applied));

  return (
    <Panel
      title="Fabric Reports"
      actions={
        <>
          <Button size="sm" variant="outline" disabled={!data} onClick={() => void downloadReport(key, applied).catch((err) => toast.error(errorMessage(err)))}>
            <FileSpreadsheet className="size-3.5" />
            {t("Export Excel")}
          </Button>
          <Button size="sm" variant="outline" disabled={!data} onClick={() => window.print()}>
            <Printer className="size-3.5" />
            {t("Print / PDF")}
          </Button>
        </>
      }
    >
      <div className="mb-3 max-w-md print:hidden">
        <Select value={key} onChange={(e) => setKey(e.target.value)} aria-label={t("Report")}>
          {(reports ?? []).map((r, i) => (
            <option key={r.key} value={r.key}>
              {i + 1}. {t(r.title)}
            </option>
          ))}
        </Select>
      </div>
      {meta ? <FilterBar value={filters} onChange={setFilters} show={meta.filters.map((f) => (f === "date" ? "date" : f))} /> : null}
      {isLoading || !meta ? (
        <Loading />
      ) : error || !data ? (
        <LoadError error={error} />
      ) : (
        <div className="factory-print">
          <h3 className="mb-1 text-base font-semibold">{t(data.title)}</h3>
          <p className="mb-3 text-xs text-slate-500">
            {[applied.from && `${t("From")} ${applied.from}`, applied.to && `${t("To")} ${applied.to}`].filter(Boolean).join(" · ") || t("All dates")} · {data.rows.length} {t("rows")}
          </p>
          {data.rows.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">{t("No data for these filters")}</p>
          ) : (
            <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200 print:max-h-none print:overflow-visible">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-slate-50 text-xs font-semibold text-slate-600">
                  <tr>
                    {data.columns.map((c) => (
                      <th key={c.key} className={`px-3 py-2 whitespace-nowrap ${c.kind && c.kind !== "text" && c.kind !== "date" ? "text-end" : "text-start"}`}>
                        {t(c.label)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row, i) => (
                    <tr key={i} className="border-t border-slate-100">
                      {data.columns.map((c) => (
                        <td key={c.key} className={`px-3 py-1.5 ${c.kind && c.kind !== "text" && c.kind !== "date" ? "text-end tabular-nums" : ""} ${row[c.key] === "MISMATCH" ? "font-semibold text-rose-600" : ""}`} dir="auto">
                          {formatCell(row[c.key], c.kind)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
                {data.totals ? (
                  <tfoot className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
                    <tr>
                      {data.columns.map((c) => (
                        <td key={c.key} className={`px-3 py-2 ${c.kind && c.kind !== "text" && c.kind !== "date" ? "text-end tabular-nums" : ""}`}>
                          {data.totals![c.key] === undefined ? "" : c.kind && c.kind !== "text" && c.kind !== "date" ? formatCell(data.totals![c.key], c.kind) : t(String(data.totals![c.key] ?? ""))}
                        </td>
                      ))}
                    </tr>
                  </tfoot>
                ) : null}
              </table>
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}
