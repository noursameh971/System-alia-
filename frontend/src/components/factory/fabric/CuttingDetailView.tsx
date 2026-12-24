"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import {
  CheckCircle2,
  Factory,
  Pencil,
  Plus,
  Receipt,
  Undo2,
  XCircle,
} from "lucide-react";
import {
  EXPENSE_CATEGORIES,
  cancelCutting,
  changeCuttingModels,
  createExpense,
  getCutting,
  getCuttingAudit,
  revertCutting,
  issueRollToCutting,
  reconcileCutting,
  sendToProduction,
  updateCuttingSizes,
  type CuttingDetail,
  type ExpenseCategory,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { DesignPicker } from "./Pickers";
import { formatPrice } from "@/lib/formatPrice";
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
import {
  CuttingStatusBadge,
  Fact,
  Field,
  Loading,
  LoadError,
  Panel,
  errorMessage,
  fmtM,
  todayCairo,
} from "./shared";
import {
  ModelSizeGrids,
  linesFromModelRows,
  modelRowsFromLines,
  type ModelRows,
} from "./SizeGrid";

const hundredths = (value: string | number | null | undefined) =>
  Math.round((Number(value) || 0) * 100);

export function CuttingDetailView({ cuttingId }: { cuttingId: string }) {
  const { t } = useLocale();
  const { data, error, isLoading, mutate } = useSWR(
    ["fabric-cutting", cuttingId],
    () => getCutting(cuttingId),
  );
  const { data: history, mutate: refreshHistory } = useSWR(
    ["fabric-cutting-audit", cuttingId],
    () => getCuttingAudit(cuttingId),
  );
  const [editingSizes, setEditingSizes] = useState<ModelRows[] | null>(null);
  const [dialog, setDialog] = useState<
    "cancel" | "production" | "expense" | "roll" | "models" | "revert" | null
  >(null);

  if (isLoading) return <Loading />;
  if (error || !data) return <LoadError error={error} />;
  const refresh = () => {
    void mutate();
    void refreshHistory();
  };

  return (
    <div className="flex flex-col gap-6">
      <Panel
        title={`${data.code} — ${data.model}`}
        subtitle={[
          data.kind === "order" ? t("Order cutting") : t("Bulk cutting"),
          data.cutDate,
          ...data.models
            .filter((m) => m.modelCode || m.fabricShare !== null)
            .map(
              (m) =>
                `${m.model}${m.modelCode ? ` #${m.modelCode}` : ""}${m.fabricShare !== null ? ` (${m.fabricShare}%)` : ""}`,
            ),
        ].join(" · ")}
        actions={
          <>
            {data.status === "issued" ? (
              <>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setDialog("roll")}
                >
                  <Plus className="size-3.5" />
                  {t("Issue another roll")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-rose-600"
                  onClick={() => setDialog("cancel")}
                >
                  <XCircle className="size-3.5" />
                  {t("Cancel cut")}
                </Button>
              </>
            ) : null}
            {data.status === "reconciled" && !data.batchId ? (
              <Button size="sm" onClick={() => setDialog("production")}>
                <Factory className="size-3.5" />
                {t("Send to production")}
              </Button>
            ) : null}
            {data.batchId ? (
              <Link href="/factory/production">
                <Button size="sm" variant="outline">
                  <Factory className="size-3.5" />
                  {t("In production")}
                </Button>
              </Link>
            ) : null}
            {data.status !== "cancelled" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog("expense")}
              >
                <Receipt className="size-3.5" />
                {t("Book expense")}
              </Button>
            ) : null}
            {data.status !== "cancelled" ? (
              <Button
                size="sm"
                variant="outline"
                onClick={() => setDialog("models")}
              >
                <Pencil className="size-3.5" />
                {t("Edit models")}
              </Button>
            ) : null}
            {data.status === "reconciled" ? (
              <Button
                size="sm"
                variant="ghost"
                className="text-rose-600"
                onClick={() => setDialog("revert")}
              >
                <Undo2 className="size-3.5" />
                {t("Revert cut")}
              </Button>
            ) : null}
          </>
        }
      >
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <CuttingStatusBadge status={data.status} />
          <Badge variant="brand">{data.brandName}</Badge>
          {data.productType ? (
            <Badge>
              {t(data.productType === "abaya" ? "Abaya" : "Casual")}
            </Badge>
          ) : null}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          <Fact label="Cutting employee" value={data.cutterName ?? "—"} />
          <Fact
            label="Fabric"
            value={`${data.fabricType}${data.fabricColor ? ` · ${data.fabricColor}` : ""}`}
          />
          {data.kind === "bulk" ? (
            <Fact label="Layers" value={data.layers ?? "—"} />
          ) : (
            <Fact label="Order" value={data.orderNumber ?? "—"} />
          )}
          <Fact label="Rolls" value={data.rollCount} />
          <Fact label="Issued" value={fmtM(data.issued)} />
          <Fact label="Pieces" value={data.pieces} strong />
          {data.status === "reconciled" ? (
            <>
              <Fact label="Consumed" value={fmtM(data.consumed)} />
              <Fact label="Returned to store" value={fmtM(data.returned)} />
              <Fact label="Waste" value={fmtM(data.waste)} />
              <Fact
                label="Material cost"
                value={formatPrice(data.materialCost)}
                strong
              />
              <Fact
                label="Reconciled by"
                value={data.reconciledByName ?? "—"}
              />
              {data.discrepancyLength > 0 ? (
                <Fact
                  label="Approved difference"
                  value={`${fmtM(data.discrepancyLength)} — ${data.discrepancyReason}`}
                />
              ) : null}
            </>
          ) : null}
          {data.kind === "order" ? (
            <>
              <Fact label="Special length" value={data.specialLength ?? "—"} />
              <Fact label="Adjustments" value={data.adjustments ?? "—"} />
              <Fact
                label="Linked brand order"
                value={
                  data.linkedOrderId ? t("Yes") : t("Cutting-only reference")
                }
              />
            </>
          ) : null}
        </div>
        {data.notes ? (
          <p className="mt-3 whitespace-pre-line text-sm text-slate-600">
            {data.notes}
          </p>
        ) : null}
      </Panel>

      {data.status === "issued" ? (
        <ReconcilePanel cutting={data} onDone={refresh} />
      ) : (
        <AllocationsTable cutting={data} />
      )}

      <Panel
        title="Pieces by color and size"
        actions={
          !data.batchId && data.status !== "cancelled" && !editingSizes ? (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                setEditingSizes(
                  modelRowsFromLines(
                    data.sizes,
                    data.models.map((m) => m.model),
                  ),
                )
              }
            >
              <Pencil className="size-3.5" />
              {t("Edit counts")}
            </Button>
          ) : null
        }
      >
        {editingSizes ? (
          <div className="flex flex-col gap-3">
            <ModelSizeGrids groups={editingSizes} onChange={setEditingSizes} />
            <div className="flex gap-2">
              <Button
                size="sm"
                onClick={() =>
                  void updateCuttingSizes(
                    data.id,
                    linesFromModelRows(editingSizes),
                  )
                    .then(() => {
                      toast.success(t("Counts saved"));
                      setEditingSizes(null);
                      refresh();
                    })
                    .catch((err) => toast.error(errorMessage(err)))
                }
              >
                {t("Save counts")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setEditingSizes(null)}
              >
                {t("Cancel")}
              </Button>
            </div>
          </div>
        ) : data.sizes.length ? (
          <ModelSizeGrids
            groups={modelRowsFromLines(
              data.sizes,
              data.models.map((m) => m.model),
            )}
            readOnly
          />
        ) : (
          <p className="text-sm text-slate-500">
            {t("No pieces recorded yet.")}
          </p>
        )}
      </Panel>

      {dialog === "cancel" ? (
        <CancelDialog
          cutting={data}
          onClose={() => setDialog(null)}
          onDone={refresh}
        />
      ) : null}
      {dialog === "production" ? (
        <ProductionDialog
          cutting={data}
          onClose={() => setDialog(null)}
          onDone={refresh}
        />
      ) : null}
      {dialog === "expense" ? (
        <ExpenseDialog cutting={data} onClose={() => setDialog(null)} />
      ) : null}
      {dialog === "roll" ? (
        <AddRollDialog
          cutting={data}
          onClose={() => setDialog(null)}
          onDone={refresh}
        />
      ) : null}
      {dialog === "models" ? (
        <ModelsDialog
          cutting={data}
          onClose={() => setDialog(null)}
          onDone={refresh}
        />
      ) : null}
      {dialog === "revert" ? (
        <RevertDialog
          cutting={data}
          onClose={() => setDialog(null)}
          onDone={refresh}
        />
      ) : null}

      {history?.length ? (
        <Panel title="Change history">
          <ul className="flex flex-col divide-y divide-slate-100 text-sm">
            {history.map((h) => (
              <li
                key={h.id}
                className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2"
              >
                <span>
                  <strong>
                    {t(h.action === "revert" ? "Reverted" : "Models changed")}
                  </strong>
                  {h.action === "change_models" ? (
                    <span className="text-slate-600">
                      {": "}
                      {(h.before?.models ?? [])
                        .map((m) => m.model)
                        .join(" + ")}{" "}
                      →{" "}
                      {(h.after?.models ?? []).map((m) => m.model).join(" + ")}
                    </span>
                  ) : null}
                  {h.reason ? (
                    <span className="text-slate-500"> — {h.reason}</span>
                  ) : null}
                </span>
                <span className="text-xs text-slate-500">
                  {h.byName ?? "—"} · {new Date(h.createdAt).toLocaleString()}
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

/** Admin correction: rename / reassign the cut's model(s), even after it's closed. */
function ModelsDialog({
  cutting,
  onClose,
  onDone,
}: {
  cutting: CuttingDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const [rows, setRows] = useState(
    cutting.models.map((m) => ({
      previousModel: m.model,
      model: m.model,
      code: m.modelCode,
      share: m.fabricShare === null ? "" : String(m.fabricShare),
    })),
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const multi = rows.length > 1;
  const update = (index: number, patch: Partial<(typeof rows)[number]>) =>
    setRows((rs) => rs.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  async function save() {
    setSaving(true);
    try {
      const result = await changeCuttingModels(cutting.id, {
        models: rows.map((r) => ({
          previousModel: r.previousModel,
          model: r.model.trim(),
          modelCode: r.code,
          fabricShare: multi && r.share ? Number(r.share) : null,
        })),
        reason: reason.trim() || undefined,
      });
      toast.success(
        result.stockPiecesMoved
          ? `${t("Models updated")} · ${result.stockPiecesMoved} ${t("finished pieces moved")}`
          : t("Models updated"),
      );
      if (result.notMoved.length)
        toast.warning(
          `${result.notMoved.reduce((s, n) => s + n.pieces, 0)} ${t("pieces already delivered stay under the old model")}`,
        );
      onClose();
      onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {cutting.code} — {t("Edit models")}
          </DialogTitle>
        </DialogHeader>
        <div className="flex flex-col gap-3">
          {rows.map((r, index) => (
            <div key={r.previousModel} className="flex flex-col gap-1">
              {r.model !== r.previousModel ? (
                <span className="text-xs text-slate-500">
                  {r.previousModel} →
                </span>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <div className="min-w-52 flex-1">
                  <DesignPicker
                    brandId={cutting.brandId}
                    value={r.model}
                    onChange={(name, code) =>
                      update(index, { model: name, code: code ?? r.code })
                    }
                    required
                  />
                </div>
                <Input
                  className="w-24 font-mono"
                  dir="ltr"
                  placeholder={t("Model no.")}
                  value={r.code ?? ""}
                  onChange={(e) =>
                    update(index, { code: e.target.value || null })
                  }
                />
                {multi ? (
                  <Input
                    className="w-20"
                    inputMode="decimal"
                    placeholder={t("Fabric %")}
                    value={r.share}
                    onChange={(e) =>
                      update(index, {
                        share: e.target.value.replace(/[^0-9.]/g, ""),
                      })
                    }
                  />
                ) : null}
              </div>
            </div>
          ))}
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("Reason")}
          />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("Cancel")}
          </Button>
          <Button
            onClick={() => void save()}
            disabled={saving || rows.some((r) => !r.model.trim())}
          >
            {saving ? t("Saving...") : t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Admin: undo a closed cut completely — fabric back on its rolls, its finished pieces out of stock, cut cancelled. */
function RevertDialog({
  cutting,
  onClose,
  onDone,
}: {
  cutting: CuttingDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [saving, setSaving] = useState(false);
  return (
    <SimpleDialog
      title="Revert this closed cut?"
      onClose={() => !saving && onClose()}
    >
      <ul className="list-disc ps-5 text-sm text-slate-700">
        <li>
          {fmtM(cutting.consumed + cutting.waste)} {t("go back on the rolls")}
        </li>
        {cutting.batchId ? (
          <li>{t("Its production batch and finished pieces are removed")}</li>
        ) : null}
        <li>{t("The cut is marked cancelled. This can't be undone.")}</li>
      </ul>
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t("Reason")}
      />
      <Input
        value={confirm}
        onChange={(e) => setConfirm(e.target.value)}
        placeholder={`${t("Type")} ${cutting.code}`}
        dir="ltr"
        className="font-mono"
      />
      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={saving}>
          {t("Keep it")}
        </Button>
        <Button
          className="bg-red-600 text-white hover:bg-red-500"
          disabled={
            saving ||
            reason.trim().length < 3 ||
            confirm.trim().toUpperCase() !== cutting.code
          }
          onClick={() => {
            setSaving(true);
            void revertCutting(cutting.id, reason.trim())
              .then(() => {
                toast.success(t("Cut reverted — fabric back on the rolls"));
                onClose();
                onDone();
              })
              .catch((err) => toast.error(errorMessage(err)))
              .finally(() => setSaving(false));
          }}
        >
          {t("Revert cut")}
        </Button>
      </DialogFooter>
    </SimpleDialog>
  );
}

function AllocationsTable({ cutting }: { cutting: CuttingDetail }) {
  const { t } = useLocale();
  return (
    <Panel title="Fabric used">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t("Roll ID")}</TableHead>
              <TableHead className="text-end">{t("Starting length")}</TableHead>
              <TableHead className="text-end">{t("Issued")}</TableHead>
              <TableHead className="text-end">{t("Consumed")}</TableHead>
              <TableHead className="text-end">{t("Returned")}</TableHead>
              <TableHead className="text-end">{t("Waste")}</TableHead>
              <TableHead className="text-end">{t("Approved diff.")}</TableHead>
              <TableHead className="text-end">{t("Price / m")}</TableHead>
              <TableHead className="text-end">{t("Material cost")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cutting.allocations.map((a) => (
              <TableRow key={a.id}>
                <TableCell>
                  <Link
                    href={`/factory/rolls/${a.rollCode}`}
                    className="font-mono text-sm text-indigo-700 hover:underline"
                  >
                    {a.rollCode}
                  </Link>
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {fmtM(a.startingLength)}
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {fmtM(a.issuedLength)}
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {a.consumedLength === null ? "—" : fmtM(a.consumedLength)}
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {a.returnedLength === null ? "—" : fmtM(a.returnedLength)}
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {a.wasteLength === null ? "—" : fmtM(a.wasteLength)}
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {a.discrepancyLength ? fmtM(a.discrepancyLength) : "—"}
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {formatPrice(a.pricePerMeter)}
                </TableCell>
                <TableCell className="text-end tabular-nums">
                  {a.materialCost === null ? "—" : formatPrice(a.materialCost)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Panel>
  );
}

/** Closes the cut: per roll, issued must equal consumed + returned + waste, or the difference is approved with a reason. */
function ReconcilePanel({
  cutting,
  onDone,
}: {
  cutting: CuttingDetail;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const [entries, setEntries] = useState<
    Record<string, { consumed: string; returned: string; waste: string }>
  >(() =>
    Object.fromEntries(
      cutting.allocations.map((a) => [
        a.id,
        { consumed: "", returned: "", waste: "" },
      ]),
    ),
  );
  const [reason, setReason] = useState("");
  const [saving, setSaving] = useState(false);
  const numeric = (v: string) => v.replace(/[^0-9.]/g, "");

  const diffs = cutting.allocations.map((a) => {
    const e = entries[a.id]!;
    return {
      id: a.id,
      diff:
        hundredths(a.issuedLength) -
        hundredths(e.consumed) -
        hundredths(e.returned) -
        hundredths(e.waste),
    };
  });
  const over = diffs.some((d) => d.diff < 0);
  const unexplained = diffs.reduce((s, d) => s + Math.max(0, d.diff), 0) / 100;
  const allFilled = cutting.allocations.every(
    (a) => entries[a.id]!.consumed !== "",
  );

  async function submit() {
    setSaving(true);
    try {
      await reconcileCutting(cutting.id, {
        allocations: cutting.allocations.map((a) => ({
          allocationId: a.id,
          consumedLength: Number(entries[a.id]!.consumed) || 0,
          returnedLength: Number(entries[a.id]!.returned) || 0,
          wasteLength: Number(entries[a.id]!.waste) || 0,
        })),
        discrepancyReason: unexplained > 0 ? reason : undefined,
      });
      toast.success(t("Cutting reconciled — returned fabric is back in store"));
      onDone();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Panel title="Reconcile fabric">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead>{t("Roll ID")}</TableHead>
              <TableHead className="text-end">{t("Issued")}</TableHead>
              <TableHead>{t("Consumed m")}</TableHead>
              <TableHead>{t("Returned usable m")}</TableHead>
              <TableHead>{t("Waste m")}</TableHead>
              <TableHead className="text-end">{t("Unaccounted")}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {cutting.allocations.map((a, index) => {
              const e = entries[a.id]!;
              const diff = diffs[index]!.diff / 100;
              const update = (
                key: "consumed" | "returned" | "waste",
                value: string,
              ) =>
                setEntries((prev) => ({
                  ...prev,
                  [a.id]: { ...prev[a.id]!, [key]: numeric(value) },
                }));
              return (
                <TableRow key={a.id}>
                  <TableCell>
                    <Link
                      href={`/factory/rolls/${a.rollCode}`}
                      className="font-mono text-sm text-indigo-700 hover:underline"
                    >
                      {a.rollCode}
                    </Link>
                  </TableCell>
                  <TableCell className="text-end font-medium tabular-nums">
                    {fmtM(a.issuedLength)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center gap-1">
                      <Input
                        className="h-8 w-24"
                        inputMode="decimal"
                        value={e.consumed}
                        onChange={(ev) => update("consumed", ev.target.value)}
                      />
                      <button
                        type="button"
                        className="rounded-md border border-slate-200 px-1.5 py-1 text-[11px] whitespace-nowrap text-slate-600 hover:bg-slate-100"
                        title={t(
                          "Roll fully used: consumed = issued − waste, nothing returned",
                        )}
                        onClick={() =>
                          setEntries((prev) => ({
                            ...prev,
                            [a.id]: {
                              consumed: String(
                                (hundredths(a.issuedLength) -
                                  hundredths(prev[a.id]!.waste)) /
                                  100,
                              ),
                              returned: "0",
                              waste: prev[a.id]!.waste,
                            },
                          }))
                        }
                      >
                        {t("All used")}
                      </button>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-8 w-24"
                      inputMode="decimal"
                      value={e.returned}
                      onChange={(ev) => update("returned", ev.target.value)}
                      placeholder="0"
                    />
                  </TableCell>
                  <TableCell>
                    <Input
                      className="h-8 w-24"
                      inputMode="decimal"
                      value={e.waste}
                      onChange={(ev) => update("waste", ev.target.value)}
                      placeholder="0"
                    />
                  </TableCell>
                  <TableCell
                    className={`text-end font-medium tabular-nums ${diff < 0 ? "text-rose-600" : diff > 0 ? "text-amber-600" : "text-emerald-600"}`}
                  >
                    {diff === 0 ? "✓" : fmtM(diff)}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      {over ? (
        <p className="mt-3 text-sm text-rose-600">
          {t(
            "A roll's consumed + returned + waste is more than was issued — check the figures.",
          )}
        </p>
      ) : null}
      {unexplained > 0 && !over ? (
        <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3">
          <p className="text-sm text-amber-900">
            {fmtM(unexplained)}{" "}
            {t(
              "aren't accounted for. Correct the figures, or approve the difference with a reason (recorded with your name).",
            )}
          </p>
          <Input
            className="mt-2"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder={t("Reason for the difference")}
          />
        </div>
      ) : null}
      <div className="mt-4 flex justify-end">
        <Button
          onClick={() => void submit()}
          disabled={
            saving ||
            over ||
            !allFilled ||
            (unexplained > 0 && reason.trim().length < 3)
          }
        >
          <CheckCircle2 className="size-4" />
          {saving ? t("Saving...") : t("Reconcile & close cut")}
        </Button>
      </div>
    </Panel>
  );
}

function SimpleDialog({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const { t } = useLocale();
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t(title)}</DialogTitle>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function CancelDialog({
  cutting,
  onClose,
  onDone,
}: {
  cutting: CuttingDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const [reason, setReason] = useState("");
  return (
    <SimpleDialog title="Cancel this cutting operation?" onClose={onClose}>
      <p className="text-sm text-slate-600">
        {t(
          "Every issued metre goes straight back to its roll. This can't be undone.",
        )}
      </p>
      <Input
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={t("Reason")}
      />
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t("Keep it")}
        </Button>
        <Button
          className="bg-red-600 text-white hover:bg-red-500"
          disabled={reason.trim().length < 3}
          onClick={() =>
            void cancelCutting(cutting.id, reason)
              .then(() => {
                toast.success(t("Cut cancelled — fabric returned"));
                onClose();
                onDone();
              })
              .catch((err) => toast.error(errorMessage(err)))
          }
        >
          {t("Cancel cut")}
        </Button>
      </DialogFooter>
    </SimpleDialog>
  );
}

function ProductionDialog({
  cutting,
  onClose,
  onDone,
}: {
  cutting: CuttingDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const [responsible, setResponsible] = useState("");
  const [notes, setNotes] = useState("");
  return (
    <SimpleDialog title="Send to production" onClose={onClose}>
      <p className="text-sm text-slate-600">
        {cutting.pieces}{" "}
        {t(
          "pieces enter production as one batch, all waiting. A cut can only be sent once.",
        )}
      </p>
      <Field label="Responsible">
        <Input
          value={responsible}
          onChange={(e) => setResponsible(e.target.value)}
        />
      </Field>
      <Field label="Notes">
        <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={cutting.pieces === 0}
          onClick={() =>
            void sendToProduction(cutting.id, {
              responsible: responsible || undefined,
              notes: notes || undefined,
            })
              .then((batch) => {
                toast.success(`${batch.code} ${t("created")}`);
                onClose();
                onDone();
              })
              .catch((err) => toast.error(errorMessage(err)))
          }
        >
          {t("Create production batch")}
        </Button>
      </DialogFooter>
    </SimpleDialog>
  );
}

function AddRollDialog({
  cutting,
  onClose,
  onDone,
}: {
  cutting: CuttingDetail;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const [code, setCode] = useState("");
  const [meters, setMeters] = useState("");
  return (
    <SimpleDialog title="Issue another roll" onClose={onClose}>
      <Field label="Roll ID">
        <Input
          className="font-mono"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
      </Field>
      <Field label="Metres issued">
        <Input
          inputMode="decimal"
          value={meters}
          onChange={(e) => setMeters(e.target.value.replace(/[^0-9.]/g, ""))}
        />
      </Field>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={!code.trim() || !Number(meters)}
          onClick={() =>
            void issueRollToCutting(
              cutting.id,
              code.trim().toUpperCase(),
              Number(meters),
            )
              .then(() => {
                toast.success(t("Roll issued"));
                onClose();
                onDone();
              })
              .catch((err) => toast.error(errorMessage(err)))
          }
        >
          {t("Issue")}
        </Button>
      </DialogFooter>
    </SimpleDialog>
  );
}

function ExpenseDialog({
  cutting,
  onClose,
}: {
  cutting: CuttingDetail;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const [form, setForm] = useState({
    category: "cutting" as ExpenseCategory,
    amount: "",
    expenseDate: todayCairo(),
    description: "",
  });
  return (
    <SimpleDialog title="Book an expense to this cut" onClose={onClose}>
      <p className="text-sm text-slate-600">
        {t("Charged to")} {cutting.brandName} — {cutting.code}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Category">
          <Select
            value={form.category}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                category: e.target.value as ExpenseCategory,
              }))
            }
          >
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {t(c.charAt(0).toUpperCase() + c.slice(1))}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Amount (EGP)">
          <Input
            inputMode="decimal"
            value={form.amount}
            onChange={(e) =>
              setForm((f) => ({
                ...f,
                amount: e.target.value.replace(/[^0-9.]/g, ""),
              }))
            }
          />
        </Field>
      </div>
      <Field label="Date">
        <Input
          type="date"
          value={form.expenseDate}
          onChange={(e) =>
            setForm((f) => ({ ...f, expenseDate: e.target.value }))
          }
        />
      </Field>
      <Field label="Description">
        <Input
          value={form.description}
          onChange={(e) =>
            setForm((f) => ({ ...f, description: e.target.value }))
          }
        />
      </Field>
      <DialogFooter>
        <Button variant="outline" onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button
          disabled={!Number(form.amount)}
          onClick={() =>
            void createExpense({
              ...form,
              amount: Number(form.amount),
              cuttingId: cutting.id,
              description: form.description || undefined,
            })
              .then(() => {
                toast.success(t("Expense booked"));
                onClose();
              })
              .catch((err) => toast.error(errorMessage(err)))
          }
        >
          {t("Save expense")}
        </Button>
      </DialogFooter>
    </SimpleDialog>
  );
}
