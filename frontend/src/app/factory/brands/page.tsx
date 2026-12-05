"use client";

import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import {
  createBrandTransaction,
  deleteBrandTransaction,
  getBrandAccounts,
  listBrandTransactions,
  listDeliveries,
  type BrandAccount,
  type BrandTransaction,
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
  Fact,
  Field,
  FilterBar,
  Loading,
  LoadError,
  Panel,
  errorMessage,
  fmtM,
  todayCairo,
} from "@/components/factory/fabric/shared";

const KIND_LABEL: Record<BrandTransaction["kind"], string> = {
  invoice: "Invoice issued",
  payment: "Payment received",
  credit: "Credit note",
};

export default function BrandAccountsPage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const {
    data: accounts,
    error,
    isLoading,
    mutate: refreshAccounts,
  } = useSWR(["brand-accounts", filters.from, filters.to], () =>
    getBrandAccounts({ from: filters.from, to: filters.to }),
  );
  const { data: transactions, mutate: refreshTransactions } = useSWR(
    ["brand-transactions", filters],
    () => listBrandTransactions(filters),
  );
  const { data: deliveries } = useSWR(["brand-deliveries", filters], () =>
    listDeliveries(filters),
  );
  const [adding, setAdding] = useState<BrandAccount | null>(null);
  const refresh = () => {
    void refreshAccounts();
    void refreshTransactions();
  };

  const shown = (accounts ?? []).filter(
    (a) => !filters.brandId || a.brandId === filters.brandId,
  );

  return (
    <div className="flex flex-col gap-6">
      <Panel title="Brand Accounts">
        <FilterBar
          value={filters}
          onChange={setFilters}
          show={["date", "brand"]}
        />
        {isLoading ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {shown.map((a) => (
              <div
                key={a.brandId}
                className="rounded-xl border border-slate-200 p-4"
              >
                <div className="mb-3 flex items-center justify-between">
                  <Badge variant="brand">{a.brandName}</Badge>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setAdding(a)}
                  >
                    <Plus className="size-3.5" />
                    {t("Add invoice / payment")}
                  </Button>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Fact
                    label="Pieces delivered"
                    value={a.garmentsDelivered}
                    strong
                  />
                  <Fact
                    label="Fabric used"
                    value={fmtM(a.fabricConsumed)}
                    strong
                  />
                  <Fact
                    label="Total billed"
                    value={formatPrice(a.invoiced)}
                    strong
                  />
                  <Fact
                    label="Balance due"
                    value={
                      <span
                        className={
                          a.balance > 0 ? "text-rose-700" : "text-emerald-700"
                        }
                      >
                        {formatPrice(a.balance)}
                      </span>
                    }
                    strong
                  />
                </div>
                <details className="mt-3">
                  <summary className="cursor-pointer text-sm font-medium text-indigo-700">
                    {t("Details")}
                  </summary>
                  <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
                    <Fact label="Orders cut" value={a.orderCuts} />
                    <Fact label="Bulk cuts" value={a.bulkCuts} />
                    <Fact label="Pieces cut" value={a.piecesCut} />
                    <Fact
                      label="Garments produced"
                      value={a.garmentsCompleted}
                    />
                    <Fact label="In finished stock" value={a.garmentsInStock} />
                    <Fact
                      label="Fabric allocated"
                      value={fmtM(a.fabricIssued)}
                    />
                    <Fact label="Fabric waste" value={fmtM(a.fabricWaste)} />
                    <Fact
                      label="Fabric cost"
                      value={formatPrice(a.materialCost)}
                    />
                    <Fact
                      label="Other production costs"
                      value={formatPrice(a.expenses)}
                    />
                    <Fact
                      label="Manufacturing cost"
                      value={formatPrice(a.manufacturingCost)}
                    />
                    <Fact label="Paid" value={formatPrice(a.paid)} />
                    <Fact label="Margin" value={formatPrice(a.margin)} />
                  </div>
                </details>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title="Deliveries to brands">
        {!deliveries?.length ? (
          <p className="text-sm text-slate-500">{t("No deliveries yet.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("Date")}</TableHead>
                  <TableHead>{t("Brand")}</TableHead>
                  <TableHead>{t("Model")}</TableHead>
                  <TableHead>{t("Color / size")}</TableHead>
                  <TableHead className="text-end">{t("Quantity")}</TableHead>
                  <TableHead className="text-end">
                    {t("Price per piece")}
                  </TableHead>
                  <TableHead className="text-end">{t("Amount")}</TableHead>
                  <TableHead>{t("Charged")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {deliveries.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="whitespace-nowrap">
                      {d.deliveredAt.slice(0, 10)}
                    </TableCell>
                    <TableCell>{d.brandName}</TableCell>
                    <TableCell>{d.model}</TableCell>
                    <TableCell>
                      {d.color} / {d.size}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {d.quantity}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {d.unitPrice === null ? "—" : formatPrice(d.unitPrice)}
                    </TableCell>
                    <TableCell className="text-end font-medium tabular-nums">
                      {d.amount === null ? "—" : formatPrice(d.amount)}
                    </TableCell>
                    <TableCell>
                      {d.charged ? (
                        <Badge variant="success">{t("Yes")}</Badge>
                      ) : (
                        <Badge>{t("No")}</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>

      <Panel title="Financial transaction history">
        {!transactions?.length ? (
          <p className="text-sm text-slate-500">
            {t("No invoices or payments recorded yet.")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("Date")}</TableHead>
                  <TableHead>{t("Brand")}</TableHead>
                  <TableHead>{t("Entry")}</TableHead>
                  <TableHead>{t("Reference")}</TableHead>
                  <TableHead className="text-end">{t("Amount")}</TableHead>
                  <TableHead>{t("Notes")}</TableHead>
                  <TableHead>{t("By")}</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {transactions.map((tx) => (
                  <TableRow key={tx.id}>
                    <TableCell>{tx.transactionDate}</TableCell>
                    <TableCell>{tx.brandName}</TableCell>
                    <TableCell>
                      <Badge
                        variant={
                          tx.kind === "invoice"
                            ? "info"
                            : tx.kind === "payment"
                              ? "success"
                              : "orange"
                        }
                      >
                        {t(KIND_LABEL[tx.kind])}
                      </Badge>
                    </TableCell>
                    <TableCell>{tx.reference ?? "—"}</TableCell>
                    <TableCell className="text-end tabular-nums">
                      {formatPrice(tx.amount)}
                    </TableCell>
                    <TableCell className="text-sm text-slate-600">
                      {tx.notes}
                    </TableCell>
                    <TableCell className="text-sm text-slate-500">
                      {tx.createdByName}
                    </TableCell>
                    <TableCell>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        aria-label={t("Delete")}
                        onClick={() =>
                          void deleteBrandTransaction(tx.id)
                            .then(() => {
                              toast.success(t("Removed"));
                              refresh();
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
      {adding ? (
        <TransactionDialog
          account={adding}
          onClose={() => setAdding(null)}
          onSaved={refresh}
        />
      ) : null}
    </div>
  );
}

function TransactionDialog({
  account,
  onClose,
  onSaved,
}: {
  account: BrandAccount;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useLocale();
  const [form, setForm] = useState({
    kind: "invoice" as BrandTransaction["kind"],
    amount: "",
    transactionDate: todayCairo(),
    reference: "",
    notes: "",
  });
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await createBrandTransaction({
        brandId: account.brandId,
        kind: form.kind,
        amount: Number(form.amount),
        transactionDate: form.transactionDate,
        reference: form.reference || undefined,
        notes: form.notes || undefined,
      });
      toast.success(t("Saved"));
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
          <DialogTitle>{account.brandName}</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          <Field label="Type">
            <Select
              value={form.kind}
              onChange={(e) =>
                setForm((f) => ({
                  ...f,
                  kind: e.target.value as BrandTransaction["kind"],
                }))
              }
            >
              <option value="invoice">
                {t("Invoice issued (brand owes the factory)")}
              </option>
              <option value="payment">
                {t("Payment received from brand")}
              </option>
              <option value="credit">
                {t("Credit note (reduces what the brand owes)")}
              </option>
            </Select>
          </Field>
          <div className="grid grid-cols-2 gap-3">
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
            <Field label="Date">
              <Input
                required
                type="date"
                value={form.transactionDate}
                onChange={(e) =>
                  setForm((f) => ({ ...f, transactionDate: e.target.value }))
                }
              />
            </Field>
          </div>
          <Field label="Reference">
            <Input
              value={form.reference}
              onChange={(e) =>
                setForm((f) => ({ ...f, reference: e.target.value }))
              }
              placeholder={t("Invoice / receipt number")}
            />
          </Field>
          <Field label="Notes">
            <Input
              value={form.notes}
              onChange={(e) =>
                setForm((f) => ({ ...f, notes: e.target.value }))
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
              {saving ? t("Saving...") : t("Save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
