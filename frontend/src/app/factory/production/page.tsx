"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { ArrowRight } from "lucide-react";
import {
  PRODUCTION_STAGES,
  listProduction,
  moveStage,
  type BatchLine,
  type Filters,
  type ProductionBatch,
  type ProductionStage,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  BATCH_STATUS_LABEL,
  Field,
  FilterBar,
  Loading,
  LoadError,
  Panel,
  errorMessage,
} from "@/components/factory/fabric/shared";

const STAGE_LABEL: Record<ProductionStage, string> = {
  waiting: "Waiting",
  in_production: "In production",
  quality_control: "Quality control",
  rework: "Rework",
  completed: "Completed",
  rejected: "Rejected",
};
const STAGE_KEY: Record<ProductionStage, keyof BatchLine> = {
  waiting: "waiting",
  in_production: "inProduction",
  quality_control: "qualityControl",
  rework: "rework",
  completed: "completed",
  rejected: "rejected",
};
/** The usual next step from each stage, so one tap moves pieces forward. */
const NEXT_STAGE: Partial<Record<ProductionStage, ProductionStage>> = {
  waiting: "in_production",
  in_production: "quality_control",
  quality_control: "completed",
  rework: "quality_control",
  rejected: "rework",
};

export default function ProductionPage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const { data, error, isLoading, mutate } = useSWR(
    ["fabric-production", filters],
    () => listProduction(filters),
  );
  const [moving, setMoving] = useState<{
    batch: ProductionBatch;
    line: BatchLine;
    from: ProductionStage;
  } | null>(null);

  return (
    <Panel title="Production">
      <FilterBar
        value={filters}
        onChange={setFilters}
        show={["date", "brand"]}
      />
      {isLoading ? (
        <Loading />
      ) : error ? (
        <LoadError error={error} />
      ) : !data?.length ? (
        <EmptyState
          title={t("No production batches")}
          description={t(
            "Reconcile a cutting operation, then send it to production from its page.",
          )}
        />
      ) : (
        <div className="flex flex-col gap-4">
          {data.map((batch) => (
            <div
              key={batch.id}
              className="rounded-xl border border-slate-200 p-4"
            >
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-semibold">
                    {batch.code}
                  </span>
                  <Badge variant="brand">{batch.brandName}</Badge>
                  <Badge
                    variant={
                      batch.status === "completed"
                        ? "success"
                        : batch.status === "rejected"
                          ? "danger"
                          : "info"
                    }
                  >
                    {t(BATCH_STATUS_LABEL[batch.status] ?? batch.status)}
                  </Badge>
                  <span className="text-sm text-slate-600">
                    {batch.model} · {batch.fabricType}
                    {batch.responsible ? ` · ${batch.responsible}` : ""}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs">
                  {(batch.modelPricing.length
                    ? batch.modelPricing
                    : [{ model: "", fabricShare: null, pricing: batch.pricing }]
                  ).map((entry) => (
                    <span
                      key={entry.model || "all"}
                      className="text-slate-600"
                      title={`${t("Fabric per piece")} ${formatPrice(entry.pricing.materialPerPiece)} + ${t("rate")} ${formatPrice(entry.pricing.manufacturingRate)} → +${entry.pricing.markupPercent}%`}
                    >
                      {entry.model ? (
                        <span className="font-medium text-slate-800">
                          {entry.model}:{" "}
                        </span>
                      ) : null}
                      {t("Cost")}{" "}
                      <strong className="tabular-nums">
                        {formatPrice(entry.pricing.unitCost)}
                      </strong>{" "}
                      · {t("Brand price")}{" "}
                      <strong className="tabular-nums text-indigo-700">
                        {formatPrice(entry.pricing.unitPrice)}
                      </strong>{" "}
                      / {t("piece")}
                    </span>
                  ))}
                  <Link
                    href={`/factory/cutting/${batch.cuttingId}`}
                    className="text-indigo-700 hover:underline"
                  >
                    {t("From")} {batch.cuttingCode} ({batch.cutDate})
                  </Link>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[720px] text-sm">
                  <thead className="text-xs text-slate-500">
                    <tr>
                      <th className="py-1.5 text-start">{t("Color / size")}</th>
                      <th className="py-1.5 text-center">{t("Cut")}</th>
                      {PRODUCTION_STAGES.map((stage) => (
                        <th key={stage} className="py-1.5 text-center">
                          {t(STAGE_LABEL[stage])}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {batch.lines.map((line) => (
                      <tr key={line.id} className="border-t border-slate-100">
                        <td className="py-1.5 font-medium">
                          {batch.modelPricing.length ? (
                            <span className="text-slate-500">
                              {line.model} ·{" "}
                            </span>
                          ) : null}
                          {line.model} · {line.color} / {line.size}
                        </td>
                        <td className="py-1.5 text-center tabular-nums">
                          {line.cutQuantity}
                        </td>
                        {PRODUCTION_STAGES.map((stage) => {
                          const count = line[STAGE_KEY[stage]] as number;
                          const movable = count > 0 && stage !== "completed";
                          return (
                            <td key={stage} className="py-1 text-center">
                              {movable ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setMoving({ batch, line, from: stage })
                                  }
                                  className="rounded-md bg-indigo-50 px-2.5 py-1 font-semibold text-indigo-700 tabular-nums hover:bg-indigo-100"
                                  title={t("Move pieces")}
                                >
                                  {count}
                                </button>
                              ) : (
                                <span
                                  className={`tabular-nums ${stage === "completed" && count ? "font-semibold text-emerald-700" : "text-slate-400"}`}
                                >
                                  {count}
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                    <tr className="border-t border-slate-200 font-semibold">
                      <td className="py-1.5">{t("Total")}</td>
                      <td className="py-1.5 text-center tabular-nums">
                        {batch.totals.cut}
                      </td>
                      <td className="py-1.5 text-center tabular-nums">
                        {batch.totals.waiting}
                      </td>
                      <td className="py-1.5 text-center tabular-nums">
                        {batch.totals.inProduction}
                      </td>
                      <td className="py-1.5 text-center tabular-nums">
                        {batch.totals.qualityControl}
                      </td>
                      <td className="py-1.5 text-center tabular-nums">
                        {batch.totals.rework}
                      </td>
                      <td className="py-1.5 text-center text-emerald-700 tabular-nums">
                        {batch.totals.completed}
                      </td>
                      <td className="py-1.5 text-center text-rose-700 tabular-nums">
                        {batch.totals.rejected}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
      {moving ? (
        <MoveDialog
          {...moving}
          onClose={() => setMoving(null)}
          onDone={() => void mutate()}
        />
      ) : null}
    </Panel>
  );
}

function MoveDialog({
  line,
  from,
  onClose,
  onDone,
}: {
  batch: ProductionBatch;
  line: BatchLine;
  from: ProductionStage;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const available = line[STAGE_KEY[from]] as number;
  const [to, setTo] = useState<ProductionStage>(
    NEXT_STAGE[from] ?? "in_production",
  );
  const [quantity, setQuantity] = useState(String(available));
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {line.color} / {line.size}
          </DialogTitle>
          <DialogDescription>
            {available} {t("in")} {t(STAGE_LABEL[from])}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-end gap-2">
          <Field label="Quantity" className="w-24">
            <Input
              inputMode="numeric"
              value={quantity}
              onChange={(e) =>
                setQuantity(e.target.value.replace(/[^0-9]/g, ""))
              }
            />
          </Field>
          <ArrowRight className="mb-2.5 size-4 text-slate-400" />
          <Field label="Move to" className="flex-1">
            <Select
              value={to}
              onChange={(e) => setTo(e.target.value as ProductionStage)}
            >
              {PRODUCTION_STAGES.filter((s) => s !== from).map((s) => (
                <option key={s} value={s}>
                  {t(STAGE_LABEL[s])}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        {to === "completed" ? (
          <p className="text-xs text-emerald-700">
            {t(
              "Completed pieces are added to this brand's finished goods. This step is final.",
            )}
          </p>
        ) : null}
        <Field label="Notes">
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={
              saving || !Number(quantity) || Number(quantity) > available
            }
            onClick={async () => {
              setSaving(true);
              try {
                await moveStage({
                  lineId: line.id,
                  fromStage: from,
                  toStage: to,
                  quantity: Number(quantity),
                  notes: notes || undefined,
                });
                toast.success(t("Pieces moved"));
                onDone();
                onClose();
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setSaving(false);
              }
            }}
          >
            {t("Move pieces")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
