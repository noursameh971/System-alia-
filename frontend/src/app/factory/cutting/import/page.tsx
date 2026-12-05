"use client";

import { useRef, useState, type ChangeEvent } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { CheckCircle2, Download, Pencil, Upload } from "lucide-react";
import {
  approveCuttingImportRows,
  downloadCuttingReportTemplate,
  getCuttingImport,
  listCuttingImports,
  remapCuttingImport,
  skipCuttingImportRows,
  startCuttingImport,
  updateCuttingImportRow,
  type CuttingImport,
  type SheetField,
  type SheetMapping,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Field, Panel, errorMessage } from "@/components/factory/fabric/shared";

const FIELD_LABEL: Record<SheetField, string> = {
  date: "Date",
  cutter: "Cutter",
  brand: "Brand",
  productType: "Type (abaya/casual)",
  model: "Model",
  fabricType: "Fabric",
  color: "Color",
  rollCode: "Roll ID (QR)",
  layers: "Layers",
  issued: "Issued m",
  consumed: "Consumed m",
  returned: "Remaining / returned m",
  waste: "Waste m",
  S: "S",
  M: "M",
  L: "L",
  XL: "XL",
  XXL: "XXL",
  size: "Size (orders)",
  quantity: "Quantity (orders)",
  orderNumber: "Order number",
  notes: "Notes",
};
const STATUS_VARIANT = {
  ready: "success",
  review: "warning",
  duplicate: "orange",
  invalid: "danger",
  imported: "info",
  skipped: "neutral",
} as const;
const columnLetter = (index: number) =>
  index < 26
    ? String.fromCharCode(65 + index)
    : `A${String.fromCharCode(65 + index - 26)}`;

export default function CuttingImportPage() {
  const { t } = useLocale();
  const inputRef = useRef<HTMLInputElement>(null);
  const [jobId, setJobId] = useState<string | null>(null);
  const { data: history, mutate: refreshHistory } = useSWR(
    "cutting-imports",
    listCuttingImports,
  );
  const { data: job, mutate } = useSWR(
    jobId ? ["cutting-import", jobId] : null,
    () => getCuttingImport(jobId!),
  );
  const [busy, setBusy] = useState(false);

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const created = await startCuttingImport(file);
      setJobId(created.id);
      void mutate(created, { revalidate: false });
      void refreshHistory();
      if (created.mappings.length === 0)
        toast.warning(
          t("Columns couldn't be recognised automatically — map them below."),
        );
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-6">
      <Panel
        title="Import daily cutting report"
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void downloadCuttingReportTemplate().catch((err) =>
                toast.error(errorMessage(err)),
              )
            }
          >
            <Download className="size-3.5" />
            {t("Download Excel template")}
          </Button>
        }
      >
        <input
          ref={inputRef}
          type="file"
          accept=".xlsx,.xls,.csv"
          className="hidden"
          onChange={handleFile}
        />
        <div className="flex flex-wrap items-center gap-3">
          <Button onClick={() => inputRef.current?.click()} disabled={busy}>
            <Upload className="size-4" />
            {busy ? t("Reading...") : t("Upload cutting report")}
          </Button>
          {history?.length ? (
            <Select
              wrapperClassName="w-72"
              value={jobId ?? ""}
              onChange={(e) => setJobId(e.target.value || null)}
              aria-label={t("Earlier imports")}
            >
              <option value="">{t("Open an earlier import...")}</option>
              {history.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.filename} — {new Date(h.createdAt).toLocaleDateString()} (
                  {h.summary.imported}/{h.summary.detected})
                </option>
              ))}
            </Select>
          ) : null}
        </div>
        <p className="mt-3 text-xs text-slate-500">
          {t(
            "Recognised columns (Arabic or English): date, cutter, brand, type, model, fabric, color, roll ID, layers, issued / consumed / remaining (الفضلة) / waste metres, S M L XL XXL, order number, size, quantity, notes.",
          )}
        </p>
      </Panel>

      {job ? (
        <ImportJob
          key={job.id}
          job={job}
          onChange={(next) => void mutate(next, { revalidate: false })}
          onRefreshHistory={() => void refreshHistory()}
        />
      ) : null}
    </div>
  );
}

function ImportJob({
  job,
  onChange,
  onRefreshHistory,
}: {
  job: CuttingImport;
  onChange: (job: CuttingImport) => void;
  onRefreshHistory: () => void;
}) {
  const { t } = useLocale();
  const mappingFor = (sheet: string): SheetMapping =>
    job.mappings.find((m) => m.sheet === sheet) ?? {
      sheet,
      headerRow: 0,
      columns: {},
    };
  const [mapping, setMapping] = useState<SheetMapping>(
    job.mappings[0] ?? mappingFor(job.sheetNames[0]!),
  );
  const sheetGrid = job.grids[mapping.sheet] ?? [];
  const [selected, setSelected] = useState<Set<string>>(
    new Set(job.rows.filter((r) => r.status === "ready").map((r) => r.id)),
  );
  const [editing, setEditing] = useState<CuttingImport["rows"][number] | null>(
    null,
  );
  const [busy, setBusy] = useState(false);
  // Every field any sheet uses, so front (S–XXL) and back (size + quantity) rows share one table.
  const shownFields = job.fields.filter(
    (f) =>
      job.mappings.some((m) => m.columns[f] !== undefined) ||
      job.rows.some((r) => r.data[f]),
  );
  const columnCount = Math.max(...sheetGrid.map((r) => r.length), 1);

  async function run<T>(fn: () => Promise<T>, success?: (result: T) => void) {
    setBusy(true);
    try {
      const result = await fn();
      success?.(result);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const s = job.summary;
  return (
    <>
      <Panel title={job.filename}>
        <div className="mb-4 flex flex-wrap gap-2 text-sm">
          <Badge>
            {t("Rows detected")}: {s.detected}
          </Badge>
          <Badge variant="success">
            {t("Ready")}: {s.ready}
          </Badge>
          <Badge variant="warning">
            {t("Needs review")}: {s.review}
          </Badge>
          <Badge variant="orange">
            {t("Duplicates")}: {s.duplicate}
          </Badge>
          <Badge variant="danger">
            {t("Invalid")}: {s.invalid}
          </Badge>
          <Badge variant="info">
            {t("Imported")}: {s.imported}
          </Badge>
          <Badge variant="neutral">
            {t("Skipped")}: {s.skipped}
          </Badge>
        </div>

        <details
          className="mb-4 rounded-xl border border-slate-200 bg-slate-50/60 p-4"
          open={job.mappings.length === 0}
        >
          <summary className="cursor-pointer text-sm font-semibold">
            {t("Column mapping")}
          </summary>
          <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            <Field label="Sheet">
              <Select
                value={mapping.sheet}
                onChange={(e) => setMapping(mappingFor(e.target.value))}
              >
                {job.sheetNames.map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </Select>
            </Field>
            <Field label="Header row">
              <Input
                inputMode="numeric"
                value={String(mapping.headerRow + 1)}
                onChange={(e) =>
                  setMapping({
                    ...mapping,
                    headerRow: Math.max(0, Number(e.target.value || 1) - 1),
                  })
                }
              />
            </Field>
            {job.fields.map((field) => (
              <Field key={field} label={FIELD_LABEL[field]}>
                <Select
                  value={
                    mapping.columns[field] === undefined
                      ? ""
                      : String(mapping.columns[field])
                  }
                  onChange={(e) => {
                    const columns = { ...mapping.columns };
                    if (e.target.value === "") delete columns[field];
                    else columns[field] = Number(e.target.value);
                    setMapping({ ...mapping, columns });
                  }}
                >
                  <option value="">—</option>
                  {Array.from({ length: columnCount }, (_, c) => (
                    <option key={c} value={c}>
                      {columnLetter(c)}{" "}
                      {sheetGrid[mapping.headerRow]?.[c]
                        ? `· ${sheetGrid[mapping.headerRow]![c]}`
                        : ""}
                    </option>
                  ))}
                </Select>
              </Field>
            ))}
          </div>
          <Button
            className="mt-3"
            variant="outline"
            disabled={busy}
            onClick={() =>
              void run(
                () => remapCuttingImport(job.id, mapping),
                (next) => (onChange(next), toast.success(t("Rows re-read"))),
              )
            }
          >
            {t("Re-read this sheet's rows with this mapping")}
          </Button>
        </details>

        <div className="mb-3 flex flex-wrap gap-2">
          <Button
            disabled={
              busy ||
              ![...selected].some(
                (id) => job.rows.find((r) => r.id === id)?.status === "ready",
              )
            }
            onClick={() =>
              void run(
                () => approveCuttingImportRows(job.id, [...selected]),
                (result) => {
                  onChange(result.job);
                  onRefreshHistory();
                  setSelected(
                    new Set(
                      result.job.rows
                        .filter((r) => r.status === "ready")
                        .map((r) => r.id),
                    ),
                  );
                  const ok = result.results.filter((r) => r.cuttingCode).length;
                  const failed = result.results.filter((r) => r.error);
                  if (ok)
                    toast.success(`${ok} ${t("cutting operations created")}`);
                  failed.forEach((f) =>
                    toast.error(
                      `${t("Rows")} ${f.rowNumbers.join(", ")}: ${f.error}`,
                    ),
                  );
                },
              )
            }
          >
            <CheckCircle2 className="size-4" />
            {t("Approve selected rows")}
          </Button>
          <Button
            variant="outline"
            disabled={busy || selected.size === 0}
            onClick={() =>
              void run(
                () => skipCuttingImportRows(job.id, [...selected]),
                (next) => (onChange(next), setSelected(new Set())),
              )
            }
          >
            {t("Skip selected")}
          </Button>
        </div>

        <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-white">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-8" />
                <TableHead>{t("Sheet / row")}</TableHead>
                <TableHead>{t("Status")}</TableHead>
                {shownFields.map((f) => (
                  <TableHead key={f}>{t(FIELD_LABEL[f])}</TableHead>
                ))}
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {job.rows.map((row) => (
                <TableRow key={row.id}>
                  <TableCell>
                    {row.status === "ready" ||
                    row.status === "review" ||
                    row.status === "invalid" ||
                    row.status === "duplicate" ? (
                      <input
                        type="checkbox"
                        className="size-4 accent-indigo-600"
                        checked={selected.has(row.id)}
                        onChange={(e) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(row.id);
                            else next.delete(row.id);
                            return next;
                          })
                        }
                        aria-label={`${t("Row")} ${row.rowNumber}`}
                      />
                    ) : null}
                  </TableCell>
                  <TableCell className="text-xs whitespace-nowrap text-slate-500">
                    {row.sheet} ·{" "}
                    <span className="tabular-nums">{row.rowNumber}</span>
                  </TableCell>
                  <TableCell>
                    <Badge variant={STATUS_VARIANT[row.status]}>
                      {t(
                        row.status === "review"
                          ? "Needs review"
                          : row.status.charAt(0).toUpperCase() +
                              row.status.slice(1),
                      )}
                    </Badge>
                    {row.message ? (
                      <div className="mt-1 max-w-[16rem] text-xs text-slate-500">
                        {row.message}
                      </div>
                    ) : null}
                    {row.cuttingId ? (
                      <Link
                        href={`/factory/cutting/${row.cuttingId}`}
                        className="text-xs text-indigo-700 hover:underline"
                      >
                        {t("Open cutting")}
                      </Link>
                    ) : null}
                  </TableCell>
                  {shownFields.map((f) => (
                    <TableCell
                      key={f}
                      className="whitespace-nowrap text-sm"
                      dir="auto"
                    >
                      {row.data[f] ?? ""}
                    </TableCell>
                  ))}
                  <TableCell>
                    {row.status !== "imported" ? (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        onClick={() => setEditing(row)}
                        aria-label={t("Edit row")}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>

      {editing ? (
        <EditRowDialog
          job={job}
          row={editing}
          onClose={() => setEditing(null)}
          onSaved={(next) => {
            onChange(next);
            const updated = next.rows.find((r) => r.id === editing.id);
            if (updated?.status === "ready")
              setSelected((prev) => new Set(prev).add(updated.id));
            setEditing(null);
          }}
        />
      ) : null}
    </>
  );
}

function EditRowDialog({
  job,
  row,
  onClose,
  onSaved,
}: {
  job: CuttingImport;
  row: CuttingImport["rows"][number];
  onClose: () => void;
  onSaved: (job: CuttingImport) => void;
}) {
  const { t } = useLocale();
  const [data, setData] = useState<Partial<Record<SheetField, string>>>(
    row.data,
  );
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {t("Correct row")} {row.rowNumber}
          </DialogTitle>
        </DialogHeader>
        {row.message ? (
          <p className="text-sm text-amber-700">{row.message}</p>
        ) : null}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {job.fields.map((field) => (
            <Field key={field} label={FIELD_LABEL[field]}>
              <Input
                value={data[field] ?? ""}
                onChange={(e) =>
                  setData((d) => ({ ...d, [field]: e.target.value }))
                }
                dir="auto"
              />
            </Field>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={saving}
            onClick={async () => {
              setSaving(true);
              try {
                onSaved(await updateCuttingImportRow(job.id, row.id, data));
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setSaving(false);
              }
            }}
          >
            {t("Save & re-check")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
