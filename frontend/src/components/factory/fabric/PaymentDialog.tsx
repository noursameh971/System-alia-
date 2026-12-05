"use client";

import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { createSupplierPayment, listInvoices, type Supplier } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, errorMessage, todayCairo } from "./shared";

/** Records a payment to a fabric supplier, optionally against one of its invoices. */
export function PaymentDialog({
  supplier,
  invoiceId,
  onClose,
  onSaved,
}: {
  supplier: Pick<Supplier, "id" | "name" | "balance">;
  invoiceId?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLocale();
  const { data: invoices } = useSWR(["fabric-invoices", supplier.id], () => listInvoices({ supplierId: supplier.id }));
  const [form, setForm] = useState({ invoiceId: invoiceId ?? "", amount: "", paymentDate: todayCairo(), method: "", notes: "" });
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await createSupplierPayment({
        supplierId: supplier.id,
        invoiceId: form.invoiceId || null,
        amount: Number(form.amount),
        paymentDate: form.paymentDate,
        method: form.method || undefined,
        notes: form.notes || undefined,
      });
      toast.success(t("Payment recorded"));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t("Pay")} {supplier.name}
          </DialogTitle>
          <DialogDescription>
            {t("Outstanding")}: {formatPrice(supplier.balance)}
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="Against invoice">
            <Select value={form.invoiceId} onChange={(e) => setForm((f) => ({ ...f, invoiceId: e.target.value }))}>
              <option value="">{t("General payment (no specific invoice)")}</option>
              {(invoices ?? []).map((i) => (
                <option key={i.id} value={i.id}>
                  {i.invoiceNumber} — {i.invoiceDate} — {t("Balance")} {formatPrice(i.balance)}
                </option>
              ))}
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Amount (EGP)">
              <Input required inputMode="decimal" value={form.amount} onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value.replace(/[^0-9.]/g, "") }))} />
            </Field>
            <Field label="Date">
              <Input required type="date" value={form.paymentDate} onChange={(e) => setForm((f) => ({ ...f, paymentDate: e.target.value }))} />
            </Field>
          </div>
          <Field label="Method">
            <Input value={form.method} onChange={(e) => setForm((f) => ({ ...f, method: e.target.value }))} placeholder={t("Cash, bank transfer, cheque...")} />
          </Field>
          <Field label="Notes">
            <Input value={form.notes} onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))} />
          </Field>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={saving || !Number(form.amount)}>
              {saving ? t("Saving...") : t("Record payment")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
