"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { AlertTriangle, Download, FileSpreadsheet, Upload } from "lucide-react";
import {
  downloadInvoiceTemplate,
  importInvoiceFile,
  remapInvoiceFile,
  type InvoiceMapping,
  type InvoicePreview,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  InvoiceEditor,
  emptyDraft,
  type InvoiceDraft,
} from "@/components/factory/fabric/InvoiceEditor";
import {
  Field,
  Panel,
  errorMessage,
  fmtM,
} from "@/components/factory/fabric/shared";

const columnLetter = (index: number) => String.fromCharCode(65 + index);

function draftFromPreview(preview: InvoicePreview): InvoiceDraft {
  const base = emptyDraft();
  return {
    ...base,
    supplierId: preview.header.supplierId ?? "",
    newSupplierName: preview.header.supplierId
      ? ""
      : (preview.header.supplierName ?? ""),
    newSupplierPhone: preview.header.supplierPhone ?? "",
    invoiceNumber: preview.header.invoiceNumber ?? "",
    invoiceDate: preview.header.invoiceDate ?? base.invoiceDate,
    fabricType: preview.header.fabricType ?? "",
    color: preview.header.color ?? "",
    pricePerUnit:
      preview.header.pricePerUnit === null
        ? ""
        : String(preview.header.pricePerUnit),
    rolls: preview.rolls.length
      ? preview.rolls.map((r) => ({
          measurement1: String(r.measurement1),
          measurement2: r.measurement2 === null ? "" : String(r.measurement2),
        }))
      : base.rolls,
  };
}

export default function ImportInvoicePage() {
  const { t } = useLocale();
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<InvoicePreview | null>(null);
  const [mapping, setMapping] = useState<InvoiceMapping | null>(null);
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);

  async function handleFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBusy(true);
    try {
      const result = await importInvoiceFile(file);
      setPreview(result);
      setMapping(result.mapping);
      setVersion((v) => v + 1);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function applyMapping() {
    if (!preview || !mapping) return;
    setBusy(true);
    try {
      const result = await remapInvoiceFile(preview.attachmentId, mapping);
      setPreview(result);
      setMapping(result.mapping);
      setVersion((v) => v + 1);
      toast.success(`${result.rolls.length} ${t("rolls read")}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const rowNumber = (value: number | null) =>
    value === null ? "" : String(value + 1);
  const parseRow = (value: string) =>
    value.trim() === "" ? null : Math.max(0, Number(value) - 1);

  return (
    <div className="flex flex-col gap-6">
      <Panel
        title="Import a trader's Excel invoice"
        actions={
          <Button
            size="sm"
            variant="outline"
            onClick={() =>
              void downloadInvoiceTemplate().catch((err) =>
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
        <Button onClick={() => inputRef.current?.click()} disabled={busy}>
          <Upload className="size-4" />
          {busy
            ? t("Reading...")
            : preview
              ? t("Upload a different file")
              : t("Choose Excel file")}
        </Button>

        {preview ? (
          <div className="mt-5 flex flex-col gap-4">
            <div className="flex items-center gap-2 text-sm text-slate-600">
              <FileSpreadsheet className="size-4 text-emerald-600" />
              {preview.filename} · {t("Sheet")}: {preview.mapping.sheet}
            </div>

            {preview.duplicate ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                <strong>{t("Possible duplicate")}:</strong>{" "}
                {preview.duplicate.reason}{" "}
                {preview.duplicate.invoiceId ? (
                  <a
                    className="underline"
                    href={`/factory/invoices/${preview.duplicate.invoiceId}`}
                  >
                    {t("Open the existing invoice")}
                  </a>
                ) : null}
              </div>
            ) : null}

            {preview.warnings.length ? (
              <ul className="flex flex-col gap-1 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                {preview.warnings.map((w) => (
                  <li key={w} className="flex gap-2">
                    <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                    {w}
                  </li>
                ))}
              </ul>
            ) : null}

            <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
              <Stat
                label="Rolls read"
                value={String(preview.computed.rollCount)}
                stated={
                  preview.header.statedRollCount === null
                    ? null
                    : String(preview.header.statedRollCount)
                }
              />
              <Stat
                label="Total metres"
                value={fmtM(preview.computed.totalQuantity)}
                stated={
                  preview.header.statedQuantity === null
                    ? null
                    : fmtM(preview.header.statedQuantity)
                }
              />
              <Stat
                label="Price per metre"
                value={
                  preview.header.pricePerUnit === null
                    ? "—"
                    : formatPrice(preview.header.pricePerUnit)
                }
              />
              <Stat
                label="Rolls × price"
                value={
                  preview.computed.subtotal === null
                    ? "—"
                    : formatPrice(preview.computed.subtotal)
                }
                stated={
                  preview.header.statedTotal === null
                    ? null
                    : formatPrice(preview.header.statedTotal)
                }
              />
            </div>

            <details
              className="rounded-xl border border-slate-200 bg-slate-50/60 p-4"
              open={preview.rolls.length === 0}
            >
              <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                {t("Column mapping (if something was read wrong)")}
              </summary>
              {mapping ? (
                <div className="mt-4 flex flex-col gap-4">
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Field label="Sheet">
                      <Select
                        value={mapping.sheet}
                        onChange={(e) =>
                          setMapping({ ...mapping, sheet: e.target.value })
                        }
                      >
                        {preview.sheetNames.map((name) => (
                          <option key={name}>{name}</option>
                        ))}
                      </Select>
                    </Field>
                    <Field label="Header row">
                      <Input
                        inputMode="numeric"
                        value={rowNumber(mapping.headerRow)}
                        onChange={(e) =>
                          setMapping({
                            ...mapping,
                            headerRow: parseRow(e.target.value),
                          })
                        }
                      />
                    </Field>
                    <Field label="First roll row">
                      <Input
                        inputMode="numeric"
                        value={rowNumber(mapping.firstRow)}
                        onChange={(e) =>
                          setMapping({
                            ...mapping,
                            firstRow: parseRow(e.target.value),
                          })
                        }
                      />
                    </Field>
                    <Field label="Last roll row">
                      <Input
                        inputMode="numeric"
                        value={rowNumber(mapping.lastRow)}
                        onChange={(e) =>
                          setMapping({
                            ...mapping,
                            lastRow: parseRow(e.target.value),
                          })
                        }
                      />
                    </Field>
                  </div>
                  <div>
                    <p className="mb-1.5 text-sm font-medium text-slate-700">
                      {t("Measurement columns (in order)")}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {Array.from(
                        {
                          length: Math.max(
                            ...preview.grid.map((r) => r.length),
                            1,
                          ),
                        },
                        (_, c) => {
                          const position =
                            mapping.measurementColumns.indexOf(c);
                          return (
                            <button
                              key={c}
                              type="button"
                              onClick={() =>
                                setMapping({
                                  ...mapping,
                                  measurementColumns:
                                    position >= 0
                                      ? mapping.measurementColumns.filter(
                                          (x) => x !== c,
                                        )
                                      : [...mapping.measurementColumns, c],
                                })
                              }
                              className={`rounded-md border px-2.5 py-1 text-xs font-medium ${position >= 0 ? "border-indigo-500 bg-indigo-600 text-white" : "border-slate-300 bg-white text-slate-700"}`}
                            >
                              {columnLetter(c)}
                              {position >= 0 ? ` · ${position + 1}` : ""}
                            </button>
                          );
                        },
                      )}
                    </div>
                  </div>
                  <div className="max-h-80 overflow-auto rounded-lg border border-slate-200 bg-white text-xs">
                    <table className="w-full border-collapse">
                      <thead className="sticky top-0 bg-slate-100">
                        <tr>
                          <th className="border-b px-2 py-1 text-slate-500">
                            #
                          </th>
                          {Array.from(
                            {
                              length: Math.max(
                                ...preview.grid.map((r) => r.length),
                                1,
                              ),
                            },
                            (_, c) => (
                              <th
                                key={c}
                                className={`border-b px-2 py-1 ${mapping.measurementColumns.includes(c) ? "bg-indigo-100 text-indigo-800" : "text-slate-500"}`}
                              >
                                {columnLetter(c)}
                              </th>
                            ),
                          )}
                        </tr>
                      </thead>
                      <tbody>
                        {preview.grid.map((row, r) => {
                          const inRange =
                            mapping.firstRow !== null &&
                            mapping.lastRow !== null &&
                            r >= mapping.firstRow &&
                            r <= mapping.lastRow;
                          return (
                            <tr
                              key={r}
                              className={
                                r === mapping.headerRow
                                  ? "bg-amber-50 font-semibold"
                                  : inRange
                                    ? "bg-emerald-50/60"
                                    : ""
                              }
                            >
                              <td className="border-b px-2 py-1 text-slate-400">
                                {r + 1}
                              </td>
                              {row.map((cell, c) => (
                                <td
                                  key={c}
                                  className="border-b px-2 py-1 whitespace-nowrap"
                                  dir="auto"
                                >
                                  {cell}
                                </td>
                              ))}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                  <div>
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() => void applyMapping()}
                      disabled={busy}
                    >
                      {t("Re-read with this mapping")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </details>
          </div>
        ) : null}
      </Panel>

      {preview ? (
        <Panel title="Review and save">
          <InvoiceEditor
            key={`${preview.attachmentId}-${version}`}
            initial={draftFromPreview(preview)}
            attachmentId={preview.attachmentId}
            onSaved={(id) => router.push(`/factory/invoices/${id}`)}
          />
        </Panel>
      ) : null}
    </div>
  );
}

function Stat({
  label,
  value,
  stated,
}: {
  label: string;
  value: string;
  stated?: string | null;
}) {
  const { t } = useLocale();
  const mismatch = stated !== undefined && stated !== null && stated !== value;
  return (
    <div
      className={`rounded-lg border px-3 py-2 ${mismatch ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-white"}`}
    >
      <p className="text-xs text-slate-500">{t(label)}</p>
      <p className="font-semibold tabular-nums">{value}</p>
      {stated !== undefined && stated !== null ? (
        <p className="text-xs text-slate-500">
          {t("Sheet says")}: {stated}
        </p>
      ) : null}
    </div>
  );
}
