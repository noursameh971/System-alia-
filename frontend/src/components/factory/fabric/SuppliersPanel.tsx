"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { Pencil, Plus, Wallet } from "lucide-react";
import {
  createSupplier,
  getSupplier,
  listSuppliers,
  updateSupplier,
  type Supplier,
  type SupplierInput,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/EmptyState";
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
  Field,
  Loading,
  LoadError,
  Panel,
  errorMessage,
  fmtM,
  useSuppliers,
} from "./shared";
import { PaymentDialog } from "./PaymentDialog";

export type SupplierEditing = Supplier | "new" | null;

/**
 * Supplier accounts (purchases, payments, what's still owed) with their add / edit / pay / detail dialogs.
 * The add/edit dialog can be driven from outside (`editing` + `onEditingChange`) so a page can put "Add supplier" in its own toolbar.
 */
export function SuppliersPanel({
  editing: controlled,
  onEditingChange,
  hideAddButton = false,
}: {
  editing?: SupplierEditing;
  onEditingChange?: (value: SupplierEditing) => void;
  hideAddButton?: boolean;
}) {
  const { t } = useLocale();
  const { data, error, isLoading, mutate } = useSWR(
    "fabric-suppliers",
    listSuppliers,
  );
  const [ownEditing, setOwnEditing] = useState<SupplierEditing>(null);
  const editing = controlled !== undefined ? controlled : ownEditing;
  const setEditing = onEditingChange ?? setOwnEditing;
  const [viewing, setViewing] = useState<string | null>(null);
  const [paying, setPaying] = useState<Supplier | null>(null);

  return (
    <Panel
      title="Fabric Suppliers"
      subtitle="Each trader has an independent account: purchases, payments and what's still owed."
      actions={
        hideAddButton ? undefined : (
          <Button size="sm" onClick={() => setEditing("new")}>
            <Plus className="size-3.5" />
            {t("Add supplier")}
          </Button>
        )
      }
    >
      {isLoading ? (
        <Loading />
      ) : error ? (
        <LoadError error={error} />
      ) : !data?.length ? (
        <EmptyState
          title={t("No suppliers yet")}
          description={t(
            "Add one here, or import a trader's Excel invoice — the supplier is created from it.",
          )}
        />
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200">
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead>{t("Code")}</TableHead>
                <TableHead>{t("Supplier")}</TableHead>
                <TableHead>{t("Contact")}</TableHead>
                <TableHead className="text-end">{t("Invoices")}</TableHead>
                <TableHead className="text-end">{t("Purchases")}</TableHead>
                <TableHead className="text-end">{t("Payments")}</TableHead>
                <TableHead className="text-end">{t("Outstanding")}</TableHead>
                <TableHead className="text-end">{t("Actions")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {data.map((s) => (
                <TableRow key={s.id}>
                  <TableCell className="font-mono text-xs text-slate-500">
                    {s.code}
                  </TableCell>
                  <TableCell>
                    <button
                      type="button"
                      className="font-medium text-indigo-700 hover:underline"
                      onClick={() => setViewing(s.id)}
                    >
                      {s.name}
                    </button>
                  </TableCell>
                  <TableCell className="text-sm text-slate-600">
                    {[s.contactPerson, s.phone].filter(Boolean).join(" · ") ||
                      "—"}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {s.invoiceCount}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatPrice(s.totalPurchases)}
                  </TableCell>
                  <TableCell className="text-end tabular-nums">
                    {formatPrice(s.totalPayments)}
                  </TableCell>
                  <TableCell
                    className={`text-end font-semibold tabular-nums ${s.balance > 0 ? "text-rose-700" : "text-emerald-700"}`}
                  >
                    {formatPrice(s.balance)}
                  </TableCell>
                  <TableCell className="text-end">
                    <div className="flex justify-end gap-1">
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-7 px-2 text-xs"
                        onClick={() => setPaying(s)}
                      >
                        <Wallet className="size-3.5" />
                        {t("Pay")}
                      </Button>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        onClick={() => setEditing(s)}
                        aria-label={t("Edit")}
                      >
                        <Pencil className="size-3.5" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {editing ? (
        <SupplierDialog
          supplier={editing === "new" ? null : editing}
          onClose={() => setEditing(null)}
          onSaved={() => void mutate()}
        />
      ) : null}
      {paying ? (
        <PaymentDialog
          supplier={paying}
          onClose={() => setPaying(null)}
          onSaved={() => void mutate()}
        />
      ) : null}
      {viewing ? (
        <SupplierDetailDialog
          supplierId={viewing}
          onClose={() => setViewing(null)}
        />
      ) : null}
    </Panel>
  );
}

function SupplierDialog({
  supplier,
  onClose,
  onSaved,
}: {
  supplier: Supplier | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLocale();
  const { refreshSuppliers } = useSuppliers();
  const [form, setForm] = useState<SupplierInput>({
    name: supplier?.name ?? "",
    contactPerson: supplier?.contactPerson ?? "",
    phone: supplier?.phone ?? "",
    address: supplier?.address ?? "",
    notes: supplier?.notes ?? "",
  });
  const [saving, setSaving] = useState(false);
  const set = (key: keyof SupplierInput, value: string) =>
    setForm((f) => ({ ...f, [key]: value }));

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      if (supplier) await updateSupplier(supplier.id, form);
      else await createSupplier(form);
      toast.success(t("Supplier saved"));
      onSaved();
      void refreshSuppliers();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {supplier ? t("Edit supplier") : t("Add supplier")}
          </DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="Supplier name">
            <Input
              required
              value={form.name}
              onChange={(e) => set("name", e.target.value)}
              placeholder="م/ عمر رفاعي"
            />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Contact person">
              <Input
                value={form.contactPerson}
                onChange={(e) => set("contactPerson", e.target.value)}
              />
            </Field>
            <Field label="Phone">
              <Input
                value={form.phone}
                onChange={(e) => set("phone", e.target.value)}
                inputMode="tel"
              />
            </Field>
          </div>
          <Field label="Address">
            <Input
              value={form.address}
              onChange={(e) => set("address", e.target.value)}
            />
          </Field>
          <Field label="Notes">
            <Input
              value={form.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={onClose}
              disabled={saving}
            >
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? t("Saving...") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function SupplierDetailDialog({
  supplierId,
  onClose,
}: {
  supplierId: string;
  onClose: () => void;
}) {
  const { t } = useLocale();
  const { data, error, isLoading } = useSWR(
    ["fabric-supplier", supplierId],
    () => getSupplier(supplierId),
  );
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{data?.name ?? t("Supplier")}</DialogTitle>
        </DialogHeader>
        {isLoading ? (
          <Loading />
        ) : error || !data ? (
          <LoadError error={error} />
        ) : (
          <div className="flex flex-col gap-5">
            <div className="grid grid-cols-3 gap-2 text-sm">
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t("Purchases")}</p>
                <p className="font-semibold tabular-nums">
                  {formatPrice(data.totalPurchases)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t("Payments")}</p>
                <p className="font-semibold tabular-nums">
                  {formatPrice(data.totalPayments)}
                </p>
              </div>
              <div className="rounded-lg bg-slate-50 p-3">
                <p className="text-xs text-slate-500">{t("Outstanding")}</p>
                <p className="font-semibold text-rose-700 tabular-nums">
                  {formatPrice(data.balance)}
                </p>
              </div>
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">
                {t("Purchase history")}
              </h3>
              {data.invoices.length === 0 ? (
                <p className="text-sm text-slate-500">{t("No invoices yet")}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("Date")}</TableHead>
                      <TableHead>{t("Invoice")}</TableHead>
                      <TableHead>{t("Fabric")}</TableHead>
                      <TableHead className="text-end">{t("Metres")}</TableHead>
                      <TableHead className="text-end">{t("Total")}</TableHead>
                      <TableHead className="text-end">{t("Balance")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.invoices.map((i) => (
                      <TableRow key={i.id}>
                        <TableCell>{i.invoiceDate}</TableCell>
                        <TableCell>
                          <Link
                            className="text-indigo-700 hover:underline"
                            href={`/factory/invoices/${i.id}`}
                          >
                            {i.invoiceNumber}
                          </Link>
                        </TableCell>
                        <TableCell>{i.fabricType}</TableCell>
                        <TableCell className="text-end tabular-nums">
                          {fmtM(i.totalQuantity)}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(i.total)}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(i.balance)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
            <div>
              <h3 className="mb-2 text-sm font-semibold">
                {t("Payment history")}
              </h3>
              {data.payments.length === 0 ? (
                <p className="text-sm text-slate-500">{t("No payments yet")}</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("Date")}</TableHead>
                      <TableHead>{t("Invoice")}</TableHead>
                      <TableHead>{t("Method")}</TableHead>
                      <TableHead className="text-end">{t("Amount")}</TableHead>
                      <TableHead>{t("By")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.payments.map((p) => (
                      <TableRow key={p.id}>
                        <TableCell>{p.paymentDate}</TableCell>
                        <TableCell>{p.invoiceNumber ?? "—"}</TableCell>
                        <TableCell>{p.method ?? "—"}</TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(p.amount)}
                        </TableCell>
                        <TableCell className="text-sm text-slate-500">
                          {p.createdByName}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
