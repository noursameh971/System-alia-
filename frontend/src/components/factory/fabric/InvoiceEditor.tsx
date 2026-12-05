"use client";

import { useMemo, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Plus, Split, Trash2 } from "lucide-react";
import { createInvoice, type CreateInvoiceInput } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Field, errorMessage, fmtM, todayCairo, useSuppliers } from "./shared";

export interface InvoiceDraft {
  supplierId: string;
  newSupplierName: string;
  newSupplierPhone: string;
  invoiceNumber: string;
  invoiceDate: string;
  fabricType: string;
  color: string;
  fabricDescription: string;
  unit: "meter" | "kg" | "yard";
  pricePerUnit: string;
  additionalExpenses: string;
  discount: string;
  amountPaid: string;
  paymentMethod: string;
  location: string;
  notes: string;
  rolls: { measurement1: string; measurement2: string }[];
}

export function emptyDraft(): InvoiceDraft {
  return {
    supplierId: "",
    newSupplierName: "",
    newSupplierPhone: "",
    invoiceNumber: "",
    invoiceDate: todayCairo(),
    fabricType: "",
    color: "",
    fabricDescription: "",
    unit: "meter",
    pricePerUnit: "",
    additionalExpenses: "",
    discount: "",
    amountPaid: "",
    paymentMethod: "",
    location: "Raw Material Store",
    notes: "",
    rolls: [{ measurement1: "", measurement2: "" }],
  };
}

/** Hundredths as integers, so the preview totals add up exactly like the server's. */
const cents = (value: string) => Math.round((Number(value) || 0) * 100);
const fromCents = (value: number) => value / 100;

export function InvoiceEditor({ initial, attachmentId, onSaved }: { initial: InvoiceDraft; attachmentId?: string | null; onSaved: (id: string) => void }) {
  const { t } = useLocale();
  const { suppliers, refreshSuppliers } = useSuppliers();
  const [draft, setDraft] = useState<InvoiceDraft>(initial);
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof InvoiceDraft>(key: K, value: InvoiceDraft[K]) => setDraft((d) => ({ ...d, [key]: value }));
  const numeric = (value: string) => value.replace(/[^0-9.]/g, "");

  const totals = useMemo(() => {
    const lengths = draft.rolls.map((r) => cents(r.measurement1) + cents(r.measurement2));
    const quantity = lengths.reduce((a, b) => a + b, 0);
    // metres (2 dp) × price (up to 4 dp), rounded to piastres like the server.
    const priceTenThousandths = Math.round((Number(draft.pricePerUnit) || 0) * 10000);
    const subtotal = Math.round((quantity * priceTenThousandths) / 10000);
    const total = subtotal + cents(draft.additionalExpenses) - cents(draft.discount);
    return { lengths, quantity, subtotal, total, balance: total - cents(draft.amountPaid) };
  }, [draft]);

  function updateRoll(index: number, key: "measurement1" | "measurement2", value: string) {
    setDraft((d) => ({ ...d, rolls: d.rolls.map((r, i) => (i === index ? { ...r, [key]: numeric(value) } : r)) }));
  }

  /** For traders who list one roll per measurement: every measurement becomes its own roll. */
  function splitMeasurements() {
    setDraft((d) => ({
      ...d,
      rolls: d.rolls.flatMap((r) => [r.measurement1, r.measurement2].filter((m) => Number(m) > 0).map((m) => ({ measurement1: m, measurement2: "" }))),
    }));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const rolls = draft.rolls.filter((r) => Number(r.measurement1) > 0 || Number(r.measurement2) > 0);
    if (rolls.length === 0) return toast.error(t("Add at least one roll with a length"));
    setSaving(true);
    try {
      const payload: CreateInvoiceInput = {
        supplierId: draft.supplierId || undefined,
        newSupplierName: draft.supplierId ? undefined : draft.newSupplierName,
        newSupplierPhone: draft.supplierId ? undefined : draft.newSupplierPhone || undefined,
        invoiceNumber: draft.invoiceNumber,
        invoiceDate: draft.invoiceDate,
        fabricType: draft.fabricType,
        color: draft.color || undefined,
        fabricDescription: draft.fabricDescription || undefined,
        unit: draft.unit,
        pricePerUnit: Number(draft.pricePerUnit),
        additionalExpenses: Number(draft.additionalExpenses) || 0,
        discount: Number(draft.discount) || 0,
        amountPaid: Number(draft.amountPaid) || 0,
        paymentMethod: draft.paymentMethod || undefined,
        location: draft.location || undefined,
        notes: draft.notes || undefined,
        attachmentId: attachmentId ?? null,
        rolls: rolls.map((r) => ({ measurement1: Number(r.measurement1) || 0, measurement2: r.measurement2 === "" ? null : Number(r.measurement2) })),
      };
      const created = await createInvoice(payload);
      toast.success(`${t("Invoice saved")} — ${rolls.length} ${t("rolls registered")}`);
      void refreshSuppliers();
      onSaved(created.id);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Supplier">
          <Select value={draft.supplierId} onChange={(e) => set("supplierId", e.target.value)}>
            <option value="">{t("+ New supplier")}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </Field>
        {!draft.supplierId ? (
          <>
            <Field label="New supplier name">
              <Input required value={draft.newSupplierName} onChange={(e) => set("newSupplierName", e.target.value)} />
            </Field>
            <Field label="Supplier phone">
              <Input value={draft.newSupplierPhone} onChange={(e) => set("newSupplierPhone", e.target.value)} inputMode="tel" />
            </Field>
          </>
        ) : null}
        <Field label="Invoice number">
          <Input required value={draft.invoiceNumber} onChange={(e) => set("invoiceNumber", e.target.value)} />
        </Field>
        <Field label="Invoice date">
          <Input required type="date" value={draft.invoiceDate} onChange={(e) => set("invoiceDate", e.target.value)} />
        </Field>
        <Field label="Fabric type">
          <Input required value={draft.fabricType} onChange={(e) => set("fabricType", e.target.value)} placeholder="رويال ألوا" />
        </Field>
        <Field label="Fabric color">
          <Input value={draft.color} onChange={(e) => set("color", e.target.value)} />
        </Field>
        <Field label="Unit">
          <Select value={draft.unit} onChange={(e) => set("unit", e.target.value as InvoiceDraft["unit"])}>
            <option value="meter">{t("Metre")}</option>
            <option value="yard">{t("Yard")}</option>
            <option value="kg">{t("Kilogram")}</option>
          </Select>
        </Field>
        <Field label="Price per unit (EGP)">
          <Input required inputMode="decimal" value={draft.pricePerUnit} onChange={(e) => set("pricePerUnit", numeric(e.target.value))} />
        </Field>
        <Field label="Description" className="sm:col-span-2">
          <Input value={draft.fabricDescription} onChange={(e) => set("fabricDescription", e.target.value)} />
        </Field>
        <Field label="Store location">
          <Input value={draft.location} onChange={(e) => set("location", e.target.value)} />
        </Field>
      </div>

      <div>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-slate-900">
            {t("Rolls (toobs)")} — {draft.rolls.length}
          </h3>
          <div className="flex gap-2">
            <Button type="button" size="sm" variant="outline" onClick={splitMeasurements} title={t("Use when each measurement column is a separate physical roll")}>
              <Split className="size-3.5" />
              {t("Each measurement is a separate roll")}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => set("rolls", [...draft.rolls, { measurement1: "", measurement2: "" }])}>
              <Plus className="size-3.5" />
              {t("Add roll")}
            </Button>
          </div>
        </div>
        <div className="max-h-[28rem] overflow-y-auto rounded-xl border border-slate-200">
          <Table>
            <TableHeader className="sticky top-0 z-10 bg-slate-50">
              <TableRow className="hover:bg-transparent">
                <TableHead className="w-12">#</TableHead>
                <TableHead>{t("Measurement 1 (m)")}</TableHead>
                <TableHead>{t("Measurement 2 (m)")}</TableHead>
                <TableHead className="text-end">{t("Roll length")}</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {draft.rolls.map((roll, index) => (
                <TableRow key={index}>
                  <TableCell className="text-slate-500 tabular-nums">{index + 1}</TableCell>
                  <TableCell>
                    <Input className="h-8 w-28" inputMode="decimal" value={roll.measurement1} onChange={(e) => updateRoll(index, "measurement1", e.target.value)} />
                  </TableCell>
                  <TableCell>
                    <Input className="h-8 w-28" inputMode="decimal" value={roll.measurement2} onChange={(e) => updateRoll(index, "measurement2", e.target.value)} placeholder={t("optional")} />
                  </TableCell>
                  <TableCell className="text-end font-medium tabular-nums">{fmtM(fromCents(totals.lengths[index] ?? 0))}</TableCell>
                  <TableCell>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      disabled={draft.rolls.length === 1}
                      onClick={() => set("rolls", draft.rolls.filter((_, i) => i !== index))}
                      aria-label={t("Remove roll")}
                    >
                      <Trash2 className="size-3.5 text-red-500" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Additional expenses (EGP)">
          <Input inputMode="decimal" value={draft.additionalExpenses} onChange={(e) => set("additionalExpenses", numeric(e.target.value))} placeholder="0" />
        </Field>
        <Field label="Discount (EGP)">
          <Input inputMode="decimal" value={draft.discount} onChange={(e) => set("discount", numeric(e.target.value))} placeholder="0" />
        </Field>
        <Field label="Amount paid now (EGP)">
          <Input inputMode="decimal" value={draft.amountPaid} onChange={(e) => set("amountPaid", numeric(e.target.value))} placeholder="0" />
        </Field>
        <Field label="Payment method">
          <Input value={draft.paymentMethod} onChange={(e) => set("paymentMethod", e.target.value)} />
        </Field>
        <Field label="Notes" className="sm:col-span-2 lg:col-span-4">
          <Input value={draft.notes} onChange={(e) => set("notes", e.target.value)} />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-2 rounded-xl border border-indigo-100 bg-indigo-50/60 p-4 text-sm sm:grid-cols-5">
        <Total label="Rolls" value={String(draft.rolls.filter((r) => Number(r.measurement1) || Number(r.measurement2)).length)} />
        <Total label="Total metres" value={fmtM(fromCents(totals.quantity))} />
        <Total label="Subtotal" value={formatPrice(fromCents(totals.subtotal))} />
        <Total label="Final invoice value" value={formatPrice(fromCents(totals.total))} strong />
        <Total label="Remaining payable" value={formatPrice(fromCents(totals.balance))} />
      </div>

      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving ? t("Saving...") : t("Save invoice & register rolls")}
        </Button>
      </div>
    </form>
  );
}

function Total({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  const { t } = useLocale();
  return (
    <div>
      <p className="text-xs text-slate-500">{t(label)}</p>
      <p className={strong ? "text-base font-semibold text-indigo-900 tabular-nums" : "font-medium text-slate-900 tabular-nums"}>{value}</p>
    </div>
  );
}
