"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { Download, Printer, Trash2, Wallet } from "lucide-react";
import { deleteSupplierPayment, downloadAttachment, getInvoice, voidInvoice } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/ConfirmDialog";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Fact, Loading, LoadError, Panel, RollStatusBadge, errorMessage, fmtM } from "./shared";
import { PaymentDialog } from "./PaymentDialog";

export function InvoiceDetailView({ invoiceId }: { invoiceId: string }) {
  const { t } = useLocale();
  const router = useRouter();
  const { data, error, isLoading, mutate } = useSWR(["fabric-invoice", invoiceId], () => getInvoice(invoiceId));
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [paying, setPaying] = useState(false);
  const [voiding, setVoiding] = useState(false);

  if (isLoading) return <Loading />;
  if (error || !data) return <LoadError error={error} />;

  const allSelected = selected.size === data.rolls.length && data.rolls.length > 0;
  const labelHref = selected.size > 0 ? `/factory/rolls/labels?ids=${[...selected].join(",")}` : `/factory/rolls/labels?invoice=${data.id}`;

  return (
    <div className="flex flex-col gap-6">
      <Panel
        title={`${t("Invoice")} ${data.invoiceNumber}`}
        subtitle={`${data.supplierName} · ${data.invoiceDate}`}
        actions={
          <>
            {data.attachmentId ? (
              <Button size="sm" variant="outline" onClick={() => void downloadAttachment(data.attachmentId!, data.attachmentName ?? "invoice.xlsx").catch((err) => toast.error(errorMessage(err)))}>
                <Download className="size-3.5" />
                {t("Original file")}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={() => setPaying(true)}>
              <Wallet className="size-3.5" />
              {t("Record payment")}
            </Button>
            <Button size="sm" variant="ghost" className="text-rose-600" onClick={() => setVoiding(true)}>
              <Trash2 className="size-3.5" />
              {t("Void")}
            </Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
          <Fact label="Fabric" value={`${data.fabricType}${data.color ? ` · ${data.color}` : ""}`} />
          <Fact label="Rolls" value={data.rolls.length} />
          <Fact label="Total metres" value={fmtM(data.totalQuantity)} />
          <Fact label="Price per metre" value={formatPrice(Number(data.pricePerUnit))} />
          <Fact label="Subtotal" value={formatPrice(Number(data.subtotal))} />
          <Fact label="Extras / discount" value={`+${formatPrice(Number(data.additionalExpenses))} / −${formatPrice(Number(data.discount))}`} />
          <Fact label="Final value" value={formatPrice(Number(data.total))} strong />
          <Fact label="Paid" value={formatPrice(data.paid)} />
          <Fact label="Remaining payable" value={<span className={data.balance > 0 ? "text-rose-700" : "text-emerald-700"}>{formatPrice(data.balance)}</span>} strong />
          <Fact label="Entered by" value={data.createdByName} />
        </div>
        {data.fabricDescription || data.notes ? <p className="mt-3 text-sm text-slate-600">{[data.fabricDescription, data.notes].filter(Boolean).join(" — ")}</p> : null}
      </Panel>

      <Panel
        title="Rolls on this invoice"
        actions={
          <Link href={labelHref}>
            <Button size="sm">
              <Printer className="size-3.5" />
              {selected.size > 0 ? `${t("Print selected labels")} (${selected.size})` : t("Print all labels")}
            </Button>
          </Link>
        }
      >
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-8">
                  <input
                    type="checkbox"
                    className="size-4 accent-indigo-600"
                    checked={allSelected}
                    onChange={(e) => setSelected(e.target.checked ? new Set(data.rolls.map((r) => r.id)) : new Set())}
                    aria-label={t("Select all rolls")}
                  />
                </TableHead>
                <TableHead>#</TableHead>
                <TableHead>{t("Roll ID")}</TableHead>
                <TableHead className="text-end">{t("Measurement 1")}</TableHead>
                <TableHead className="text-end">{t("Measurement 2")}</TableHead>
                <TableHead className="text-end">{t("Original")}</TableHead>
                <TableHead className="text-end">{t("Remaining")}</TableHead>
                <TableHead>{t("Location")}</TableHead>
                <TableHead>{t("Status")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.rolls.map((roll) => (
                <TableRow key={roll.id}>
                  <TableCell>
                    <input
                      type="checkbox"
                      className="size-4 accent-indigo-600"
                      checked={selected.has(roll.id)}
                      onChange={(e) =>
                        setSelected((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(roll.id);
                          else next.delete(roll.id);
                          return next;
                        })
                      }
                      aria-label={roll.rollCode}
                    />
                  </TableCell>
                  <TableCell className="text-slate-500 tabular-nums">{roll.rollNumber}</TableCell>
                  <TableCell>
                    <Link href={`/factory/rolls/${roll.rollCode}`} className="font-mono text-sm font-medium text-indigo-700 hover:underline">
                      {roll.rollCode}
                    </Link>
                  </TableCell>
                  <TableCell className="text-end tabular-nums">{fmtM(roll.measurement1)}</TableCell>
                  <TableCell className="text-end tabular-nums">{roll.measurement2 === null ? "—" : fmtM(roll.measurement2)}</TableCell>
                  <TableCell className="text-end font-medium tabular-nums">{fmtM(roll.originalLength)}</TableCell>
                  <TableCell className="text-end tabular-nums">{fmtM(roll.onHandLength)}</TableCell>
                  <TableCell className="text-sm text-slate-600">{roll.location}</TableCell>
                  <TableCell>
                    <RollStatusBadge status={roll.status} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Panel>

      <Panel title="Payments">
        {data.payments.length === 0 ? (
          <p className="text-sm text-slate-500">{t("No payments recorded against this invoice yet.")}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("Date")}</TableHead>
                <TableHead>{t("Method")}</TableHead>
                <TableHead>{t("Notes")}</TableHead>
                <TableHead className="text-end">{t("Amount")}</TableHead>
                <TableHead>{t("By")}</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.payments.map((p) => (
                <TableRow key={p.id}>
                  <TableCell>{p.paymentDate}</TableCell>
                  <TableCell>{p.method ?? "—"}</TableCell>
                  <TableCell className="text-sm text-slate-600">{p.notes ?? ""}</TableCell>
                  <TableCell className="text-end tabular-nums">{formatPrice(p.amount)}</TableCell>
                  <TableCell className="text-sm text-slate-500">{p.createdByName}</TableCell>
                  <TableCell className="text-end">
                    <Button
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      aria-label={t("Delete payment")}
                      onClick={() =>
                        void deleteSupplierPayment(p.id)
                          .then(() => {
                            toast.success(t("Payment removed"));
                            void mutate();
                          })
                          .catch((err) => toast.error(errorMessage(err)))
                      }
                    >
                      <Trash2 className="size-3.5 text-red-500" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Panel>

      {paying ? (
        <PaymentDialog supplier={{ id: data.supplierId, name: data.supplierName, balance: data.balance }} invoiceId={data.id} onClose={() => setPaying(false)} onSaved={() => void mutate()} />
      ) : null}
      <ConfirmDialog
        open={voiding}
        onOpenChange={setVoiding}
        title={t("Void this invoice?")}
        description={t("Only possible while none of its rolls has been used. Its rolls and payments are removed; the invoice is kept as voided for the record.")}
        confirmLabel={t("Void invoice")}
        onConfirm={async () => {
          try {
            await voidInvoice(data.id);
            toast.success(t("Invoice voided"));
            router.push("/factory/invoices");
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      />
    </div>
  );
}
