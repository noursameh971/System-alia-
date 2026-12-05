"use client";

import Link from "next/link";
import useSWR from "swr";
import { getRoll, type RollDetail } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Badge } from "@/components/ui/Badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { CuttingStatusBadge, Fact, Loading, LoadError, Panel, RollStatusBadge, fmtM } from "./shared";
import { RollActions } from "./RollActions";
import { RollQr } from "./RollLabels";

const MOVEMENT_LABEL: Record<string, string> = {
  receipt: "Purchase received",
  issue: "Issued to cutting",
  consume: "Consumed in cutting",
  return: "Remaining returned",
  waste: "Fabric waste",
  damage: "Damaged",
  adjustment: "Adjustment",
  transfer: "Moved",
  status: "Status change",
};

/** Where every metre of the roll went, as a stacked bar. */
function MetreBreakdown({ roll }: { roll: RollDetail }) {
  const { t } = useLocale();
  const parts = [
    { label: "In store", value: roll.onHandLength, color: "bg-emerald-500" },
    { label: "On cutting floor", value: roll.issuedLength, color: "bg-blue-500" },
    { label: "Consumed", value: roll.consumedLength, color: "bg-indigo-500" },
    { label: "Waste", value: roll.wasteLength, color: "bg-amber-500" },
    { label: "Damaged / adjusted", value: roll.adjustedOutLength, color: "bg-rose-500" },
  ];
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
        {parts.map((p) => (p.value > 0 ? <div key={p.label} className={p.color} style={{ width: `${(p.value / roll.originalLength) * 100}%` }} /> : null))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
        {parts.map((p) => (
          <span key={p.label} className="flex items-center gap-1.5">
            <span className={`size-2 rounded-full ${p.color}`} />
            {t(p.label)}: <strong className="tabular-nums">{fmtM(p.value)}</strong>
          </span>
        ))}
      </div>
    </div>
  );
}

export function RollDetailView({ rollRef, compact = false }: { rollRef: string; compact?: boolean }) {
  const { t } = useLocale();
  const { data: roll, error, isLoading, mutate } = useSWR(["fabric-roll", rollRef], () => getRoll(rollRef));

  if (isLoading) return <Loading />;
  if (error || !roll) return <LoadError error={error} />;

  const brands = [...new Set(roll.cuttingOperations.map((c) => c.brandName))];

  return (
    <div className="flex flex-col gap-6">
      <Panel>
        <div className="flex flex-col gap-5 sm:flex-row">
          <div className="shrink-0 self-center sm:self-start">
            <RollQr rollCode={roll.rollCode} size={compact ? 96 : 128} />
          </div>
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <h1 className="font-mono text-2xl font-bold tracking-tight text-slate-900">{roll.rollCode}</h1>
              <RollStatusBadge status={roll.status} />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              <Fact label="Supplier" value={roll.supplierName} />
              <Fact
                label="Invoice"
                value={
                  <Link className="text-indigo-700 hover:underline" href={`/factory/invoices/${roll.invoiceId}`}>
                    {roll.invoiceNumber} · #{roll.rollNumber}
                  </Link>
                }
              />
              <Fact label="Fabric" value={roll.fabricType} />
              <Fact label="Color" value={roll.color ?? "—"} />
              <Fact label="Original length" value={`${fmtM(roll.originalLength)} (${fmtM(roll.measurement1)}${roll.measurement2 !== null ? ` + ${fmtM(roll.measurement2)}` : ""})`} />
              <Fact label="Remaining in store" value={fmtM(roll.onHandLength)} strong />
              <Fact label="Consumed" value={fmtM(roll.consumedLength)} />
              <Fact label="Location" value={roll.location} />
              <Fact label="Price per metre" value={formatPrice(roll.pricePerMeter)} />
              <Fact label="Purchase value" value={formatPrice(roll.purchaseValue)} />
              <Fact label="Received" value={roll.receivedDate} />
              <Fact label="Brands served" value={brands.length ? brands.join(", ") : "—"} />
            </div>
            <MetreBreakdown roll={roll} />
            <RollActions roll={roll} onChanged={() => void mutate()} />
          </div>
        </div>
      </Panel>

      <Panel title="Cutting operations that used this roll">
        {roll.cuttingOperations.length === 0 ? (
          <p className="text-sm text-slate-500">{t("Not used in any cutting operation yet.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("Cutting")}</TableHead>
                  <TableHead>{t("Date")}</TableHead>
                  <TableHead>{t("Brand")}</TableHead>
                  <TableHead>{t("Model")}</TableHead>
                  <TableHead>{t("Colors produced")}</TableHead>
                  <TableHead className="text-end">{t("Pieces")}</TableHead>
                  <TableHead className="text-end">{t("Issued")}</TableHead>
                  <TableHead className="text-end">{t("Consumed")}</TableHead>
                  <TableHead className="text-end">{t("Returned")}</TableHead>
                  <TableHead className="text-end">{t("Waste")}</TableHead>
                  <TableHead className="text-end">{t("Material cost")}</TableHead>
                  <TableHead>{t("Status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {roll.cuttingOperations.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Link href={`/factory/cutting/${c.id}`} className="font-mono text-sm text-indigo-700 hover:underline">
                        {c.code}
                      </Link>
                      <div className="text-xs text-slate-500">{c.kind === "order" ? t("Order cutting") : t("Bulk cutting")}</div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">{c.cutDate}</TableCell>
                    <TableCell>
                      <Badge variant="brand">{c.brandName}</Badge>
                    </TableCell>
                    <TableCell>{c.model}</TableCell>
                    <TableCell className="text-sm">{c.colors ?? "—"}</TableCell>
                    <TableCell className="text-end tabular-nums">{c.pieces}</TableCell>
                    <TableCell className="text-end tabular-nums">{fmtM(c.issuedLength)}</TableCell>
                    <TableCell className="text-end tabular-nums">{c.consumedLength === null ? "—" : fmtM(c.consumedLength)}</TableCell>
                    <TableCell className="text-end tabular-nums">{c.returnedLength === null ? "—" : fmtM(c.returnedLength)}</TableCell>
                    <TableCell className="text-end tabular-nums">{c.wasteLength === null ? "—" : fmtM(c.wasteLength)}</TableCell>
                    <TableCell className="text-end tabular-nums">{c.materialCost === null ? "—" : formatPrice(c.materialCost)}</TableCell>
                    <TableCell>
                      <CuttingStatusBadge status={c.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>

      <Panel title="Full movement history">
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("Date & time")}</TableHead>
                <TableHead>{t("Movement")}</TableHead>
                <TableHead className="text-end">{t("Metres")}</TableHead>
                <TableHead className="text-end">{t("In store before")}</TableHead>
                <TableHead className="text-end">{t("In store after")}</TableHead>
                <TableHead>{t("Reference")}</TableHead>
                <TableHead>{t("By")}</TableHead>
                <TableHead>{t("Notes")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {roll.history.map((h) => (
                <TableRow key={h.id}>
                  <TableCell className="whitespace-nowrap text-sm">{new Date(h.createdAt).toLocaleString()}</TableCell>
                  <TableCell>{t(MOVEMENT_LABEL[h.movementType] ?? h.movementType)}</TableCell>
                  <TableCell className="text-end tabular-nums">{h.quantity ? fmtM(h.quantity) : "—"}</TableCell>
                  <TableCell className="text-end tabular-nums text-slate-500">{fmtM(h.onHandBefore)}</TableCell>
                  <TableCell className="text-end tabular-nums">{fmtM(h.onHandAfter)}</TableCell>
                  <TableCell className="text-sm">
                    {h.cuttingCode ? (
                      <Link href={`/factory/cutting/${h.cuttingId}`} className="text-indigo-700 hover:underline">
                        {h.cuttingCode}
                      </Link>
                    ) : null}
                    {h.brandName ? <span className="text-slate-500"> · {h.brandName}</span> : null}
                    {h.toLocation && h.movementType === "transfer" ? <span className="text-slate-500"> → {h.toLocation}</span> : null}
                  </TableCell>
                  <TableCell className="text-sm text-slate-600">{h.performedByName}</TableCell>
                  <TableCell className="max-w-xs text-sm text-slate-500">{h.notes}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>
    </div>
  );
}
