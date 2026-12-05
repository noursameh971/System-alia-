"use client";

import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import {
  EXPENSE_CATEGORIES,
  createExpense,
  deleteExpense,
  deleteSupplierPayment,
  listExpenses,
  listSupplierPayments,
  type ExpenseCategory,
  type Filters,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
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
  Field,
  FilterBar,
  Loading,
  LoadError,
  Panel,
  errorMessage,
  todayCairo,
  useBrands,
  useSuppliers,
} from "@/components/factory/fabric/shared";
import { PaymentDialog } from "@/components/factory/fabric/PaymentDialog";

const CATEGORY_LABEL: Record<ExpenseCategory, string> = {
  labor: "Labor",
  cutting: "Cutting",
  manufacturing: "Manufacturing",
  transport: "Transportation",
  packaging: "Packaging",
  other: "Other",
};

export default function FactoryAccountingPage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const {
    data: expenses,
    error,
    isLoading,
    mutate: refreshExpenses,
  } = useSWR(["factory-expenses", filters], () => listExpenses(filters));
  const { data: payments, mutate: refreshPayments } = useSWR(
    ["supplier-payments", filters],
    () =>
      listSupplierPayments({
        from: filters.from,
        to: filters.to,
        supplierId: filters.supplierId,
      }),
  );
  const { suppliers, refreshSuppliers } = useSuppliers();
  const [addingExpense, setAddingExpense] = useState(false);
  const [paySupplierId, setPaySupplierId] = useState("");
  const paying = suppliers.find((s) => s.id === paySupplierId);

  const sum = (values: number[]) =>
    Math.round(values.reduce((s, v) => s + v * 100, 0)) / 100;
  const byCategory = EXPENSE_CATEGORIES.map((c) => ({
    category: c,
    total: sum(
      (expenses ?? []).filter((e) => e.category === c).map((e) => e.amount),
    ),
  }));

  return (
    <div className="flex flex-col gap-6">
      <Panel
        title="Factory expenses"
        actions={
          <Button size="sm" onClick={() => setAddingExpense(true)}>
            <Plus className="size-3.5" />
            {t("Add expense")}
          </Button>
        }
      >
        <FilterBar
          value={filters}
          onChange={setFilters}
          show={["date", "brand", "supplier"]}
        />
        <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {byCategory.map((c) => (
            <div
              key={c.category}
              className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2"
            >
              <p className="text-xs text-slate-500">
                {t(CATEGORY_LABEL[c.category])}
              </p>
              <p className="font-semibold tabular-nums">
                {formatPrice(c.total)}
              </p>
            </div>
          ))}
        </div>
        {isLoading ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : !expenses?.length ? (
          <p className="text-sm text-slate-500">
            {t("No expenses recorded for this period.")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("Date")}</TableHead>
                  <TableHead>{t("Category")}</TableHead>
                  <TableHead>{t("Charged to")}</TableHead>
                  <TableHead>{t("Description")}</TableHead>
                  <TableHead className="text-end">{t("Amount")}</TableHead>
                  <TableHead>{t("By")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {expenses.map((e) => (
                  <TableRow key={e.id}>
                    <TableCell>{e.expenseDate}</TableCell>
                    <TableCell>
                      <Badge>{t(CATEGORY_LABEL[e.category])}</Badge>
                    </TableCell>
                    <TableCell className="text-sm">
                      {e.brandName
                        ? `${e.brandName}${e.cuttingCode ? ` · ${e.cuttingCode}` : ""}`
                        : t("Factory overhead")}
                    </TableCell>
                    <TableCell className="text-sm text-slate-600">
                      {e.description}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {formatPrice(e.amount)}
                    </TableCell>
                    <TableCell className="text-sm text-slate-500">
                      {e.createdByName}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        aria-label={t("Delete")}
                        onClick={() =>
                          void deleteExpense(e.id)
                            .then(() => {
                              toast.success(t("Removed"));
                              void refreshExpenses();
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
          </div>
        )}
      </Panel>

      <Panel
        title="Supplier payments"
        actions={
          <Select
            wrapperClassName="w-60"
            value={paySupplierId}
            onChange={(e) => setPaySupplierId(e.target.value)}
            aria-label={t("Pay a supplier")}
          >
            <option value="">{t("Pay a supplier...")}</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} — {formatPrice(s.balance)}
              </option>
            ))}
          </Select>
        }
      >
        {!payments?.length ? (
          <p className="text-sm text-slate-500">
            {t("No supplier payments for this period.")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("Date")}</TableHead>
                  <TableHead>{t("Supplier")}</TableHead>
                  <TableHead>{t("Invoice")}</TableHead>
                  <TableHead>{t("Method")}</TableHead>
                  <TableHead className="text-end">{t("Amount")}</TableHead>
                  <TableHead>{t("By")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.map((p) => (
                  <TableRow key={p.id}>
                    <TableCell>{p.paymentDate}</TableCell>
                    <TableCell>{p.supplierName}</TableCell>
                    <TableCell>{p.invoiceNumber ?? "—"}</TableCell>
                    <TableCell>{p.method ?? "—"}</TableCell>
                    <TableCell className="text-end tabular-nums">
                      {formatPrice(p.amount)}
                    </TableCell>
                    <TableCell className="text-sm text-slate-500">
                      {p.createdByName}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        aria-label={t("Delete")}
                        onClick={() =>
                          void deleteSupplierPayment(p.id)
                            .then(() => {
                              toast.success(t("Removed"));
                              void refreshPayments();
                              void refreshSuppliers();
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
          </div>
        )}
      </Panel>

      {addingExpense ? (
        <ExpenseDialog
          onClose={() => setAddingExpense(false)}
          onSaved={() => void refreshExpenses()}
        />
      ) : null}
      {paying ? (
        <PaymentDialog
          supplier={paying}
          onClose={() => setPaySupplierId("")}
          onSaved={() => {
            void refreshPayments();
            void refreshSuppliers();
          }}
        />
      ) : null}
    </div>
  );
}

function ExpenseDialog({
  onClose,
  onSaved,
}: {
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLocale();
  const brands = useBrands();
  const [form, setForm] = useState({
    category: "labor" as ExpenseCategory,
    amount: "",
    expenseDate: todayCairo(),
    brandId: "",
    description: "",
  });
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await createExpense({
        category: form.category,
        amount: Number(form.amount),
        expenseDate: form.expenseDate,
        brandId: form.brandId || null,
        description: form.description || undefined,
      });
      toast.success(t("Expense saved"));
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
          <DialogTitle>{t("Add expense")}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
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
                    {t(CATEGORY_LABEL[c])}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Amount (EGP)">
              <Input
                required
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
          <div className="grid grid-cols-2 gap-3">
            <Field label="Date">
              <Input
                required
                type="date"
                value={form.expenseDate}
                onChange={(e) =>
                  setForm((f) => ({ ...f, expenseDate: e.target.value }))
                }
              />
            </Field>
            <Field label="Charge to">
              <Select
                value={form.brandId}
                onChange={(e) =>
                  setForm((f) => ({ ...f, brandId: e.target.value }))
                }
              >
                <option value="">{t("Factory overhead (no brand)")}</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <Field label="Description">
            <Input
              value={form.description}
              onChange={(e) =>
                setForm((f) => ({ ...f, description: e.target.value }))
              }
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
            <Button type="submit" disabled={saving || !Number(form.amount)}>
              {saving ? t("Saving...") : t("Save expense")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
