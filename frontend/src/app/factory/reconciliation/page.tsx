"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import {
  getScanReconciliation,
  listCuttingImports,
  type ReconciliationStatus,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  Loading,
  LoadError,
  Panel,
  fmtM,
  fmtN,
  todayCairo,
} from "@/components/factory/fabric/shared";

const STATUS: Record<
  ReconciliationStatus,
  {
    label: string;
    variant: "success" | "warning" | "danger" | "orange" | "info" | "neutral";
  }
> = {
  ok: { label: "Matches", variant: "success" },
  variance: { label: "Variance", variant: "danger" },
  not_scanned: { label: "In report, not scanned", variant: "orange" },
  not_in_report: { label: "Scanned, not in report", variant: "warning" },
  open: { label: "Scanned — cut still open", variant: "info" },
  no_roll_id: { label: "No roll ID", variant: "neutral" },
};

/** A "report / scanned" pair with the difference highlighted when it's beyond the tolerance. */
function Pair({
  report,
  scanned,
  diff,
  tolerance,
}: {
  report: number | null | undefined;
  scanned: number | null | undefined;
  diff: number;
  tolerance: number;
}) {
  const flagged =
    report !== undefined &&
    report !== null &&
    scanned !== undefined &&
    scanned !== null &&
    Math.abs(diff) > tolerance;
  return (
    <div
      className={`tabular-nums ${flagged ? "font-semibold text-rose-700" : ""}`}
    >
      {report === null || report === undefined ? "—" : fmtN(report)} /{" "}
      {scanned === null || scanned === undefined ? "—" : fmtN(scanned)}
      {flagged ? (
        <span className="ms-1 text-xs">
          ({diff > 0 ? "+" : ""}
          {fmtN(diff)})
        </span>
      ) : null}
    </div>
  );
}

export default function ScanReconciliationPage() {
  const { t } = useLocale();
  const [date, setDate] = useState(todayCairo());
  const [jobId, setJobId] = useState("");
  const { data: imports } = useSWR("cutting-imports", listCuttingImports);
  const { data, error, isLoading } = useSWR(
    ["scan-reconciliation", date, jobId],
    () => getScanReconciliation(date, jobId || undefined),
  );

  return (
    <div className="flex flex-col gap-6">
      <Panel title="Scan vs cutting report">
        <div className="flex flex-wrap items-end gap-2">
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
            wrapperClassName="w-72"
            value={jobId}
            onChange={(e) => setJobId(e.target.value)}
            aria-label={t("Report")}
          >
            <option value="">{t("All uploaded reports")}</option>
            {(imports ?? []).map((job) => (
              <option key={job.id} value={job.id}>
                {job.filename} — {new Date(job.createdAt).toLocaleDateString()}
              </option>
            ))}
          </Select>
          <Link
            href="/factory/cutting/import"
            className="ms-auto text-sm text-indigo-700 hover:underline"
          >
            {t("Upload a cutting report →")}
          </Link>
        </div>
      </Panel>

      {isLoading ? (
        <Loading />
      ) : error || !data ? (
        <LoadError error={error} />
      ) : (
        <>
          <div className="flex flex-wrap gap-2 text-sm">
            <Badge>
              {t("Rolls")}: {data.summary.rolls}
            </Badge>
            <Badge variant="success">
              {t("Matches")}: {data.summary.ok}
            </Badge>
            <Badge variant="danger">
              {t("Variance")}: {data.summary.variance}
            </Badge>
            <Badge variant="orange">
              {t("In report, not scanned")}: {data.summary.notScanned}
            </Badge>
            <Badge variant="warning">
              {t("Scanned, not in report")}: {data.summary.notInReport}
            </Badge>
            <Badge variant="info">
              {t("Open cuts")}: {data.summary.open}
            </Badge>
            <Badge
              variant={data.summary.pieceMismatches ? "danger" : "success"}
            >
              {t("Piece mismatches")}: {data.summary.pieceMismatches}
            </Badge>
            <span className="text-xs text-slate-500">
              {t("Tolerance")}: {fmtM(data.toleranceMeters)} ·{" "}
              {data.reportRowCount} {t("report rows")}
              {data.rowsWithoutRoll
                ? ` · ${data.rowsWithoutRoll} ${t("without roll ID")}`
                : ""}
            </span>
          </div>

          <Panel title="Per roll (report / scanned, metres)">
            {data.rolls.length === 0 ? (
              <p className="text-sm text-slate-500">
                {t("Nothing scanned or reported for this day.")}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("Roll ID")}</TableHead>
                      <TableHead>{t("Status")}</TableHead>
                      <TableHead>{t("Issued")}</TableHead>
                      <TableHead>{t("Consumed")}</TableHead>
                      <TableHead>{t("Remaining (الفضلة)")}</TableHead>
                      <TableHead>{t("Waste")}</TableHead>
                      <TableHead className="text-end">
                        {t("On roll now")}
                      </TableHead>
                      <TableHead>{t("Models")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.rolls.map((r) => (
                      <TableRow
                        key={r.rollCode}
                        className={
                          r.status === "variance"
                            ? "bg-rose-50/60"
                            : r.status === "not_scanned" ||
                                r.status === "not_in_report"
                              ? "bg-amber-50/60"
                              : undefined
                        }
                      >
                        <TableCell>
                          <Link
                            href={`/factory/rolls/${r.rollCode}`}
                            className="font-mono text-sm text-indigo-700 hover:underline"
                          >
                            {r.rollCode}
                          </Link>
                        </TableCell>
                        <TableCell>
                          <Badge variant={STATUS[r.status].variant}>
                            {t(STATUS[r.status].label)}
                          </Badge>
                          {r.scanned?.cuts ? (
                            <div className="mt-0.5 text-xs text-slate-500">
                              {r.scanned.cuts}
                            </div>
                          ) : null}
                        </TableCell>
                        <TableCell>
                          <Pair
                            report={r.report?.issued}
                            scanned={r.scanned?.issued}
                            diff={r.difference.issued}
                            tolerance={data.toleranceMeters}
                          />
                        </TableCell>
                        <TableCell>
                          <Pair
                            report={r.report?.consumed}
                            scanned={r.scanned?.consumed}
                            diff={r.difference.consumed}
                            tolerance={data.toleranceMeters}
                          />
                        </TableCell>
                        <TableCell>
                          <Pair
                            report={r.report?.returned}
                            scanned={r.scanned?.returned}
                            diff={r.difference.returned}
                            tolerance={data.toleranceMeters}
                          />
                        </TableCell>
                        <TableCell>
                          <Pair
                            report={r.report?.waste}
                            scanned={r.scanned?.waste}
                            diff={r.difference.waste}
                            tolerance={data.toleranceMeters}
                          />
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {fmtM(r.onHandNow)}
                        </TableCell>
                        <TableCell className="text-sm text-slate-600">
                          {r.report?.models || r.scanned?.models || "—"}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Panel>

          <Panel title="Pieces by model and color">
            {data.pieces.length === 0 ? (
              <p className="text-sm text-slate-500">
                {t("No pieces reported or recorded.")}
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="hover:bg-transparent">
                    <TableHead>{t("Model")}</TableHead>
                    <TableHead>{t("Color")}</TableHead>
                    <TableHead className="text-end">{t("Report")}</TableHead>
                    <TableHead className="text-end">
                      {t("Scanned cuts")}
                    </TableHead>
                    <TableHead className="text-end">
                      {t("Difference")}
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.pieces.map((p) => (
                    <TableRow
                      key={`${p.model}-${p.color}`}
                      className={p.difference ? "bg-rose-50/60" : undefined}
                    >
                      <TableCell>{p.model}</TableCell>
                      <TableCell>{p.color}</TableCell>
                      <TableCell className="text-end tabular-nums">
                        {p.report}
                      </TableCell>
                      <TableCell className="text-end tabular-nums">
                        {p.scanned}
                      </TableCell>
                      <TableCell
                        className={`text-end font-medium tabular-nums ${p.difference ? "text-rose-700" : "text-emerald-700"}`}
                      >
                        {p.difference === 0 ? "✓" : p.difference}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
