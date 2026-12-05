"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { FileSpreadsheet, Plus, UserPlus } from "lucide-react";
import { listInvoices, type Filters } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  SuppliersPanel,
  type SupplierEditing,
} from "@/components/factory/fabric/SuppliersPanel";
import {
  FilterBar,
  Loading,
  LoadError,
  Panel,
  fmtM,
} from "@/components/factory/fabric/shared";

export default function InvoicesPage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const { data, error, isLoading } = useSWR(["fabric-invoices", filters], () =>
    listInvoices(filters),
  );
  const [supplierEditing, setSupplierEditing] = useState<SupplierEditing>(null);

  return (
    <div className="flex flex-col gap-6">
      {/* Every purchasing action in one place: invoices (Excel or by hand) and suppliers. */}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-white/90 p-3 shadow-sm">
        <Link href="/factory/invoices/import">
          <Button size="sm">
            <FileSpreadsheet className="size-3.5" />
            {t("Import Excel invoice")}
          </Button>
        </Link>
        <Link href="/factory/invoices/new">
          <Button size="sm" variant="outline">
            <Plus className="size-3.5" />
            {t("New invoice")}
          </Button>
        </Link>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setSupplierEditing("new")}
        >
          <UserPlus className="size-3.5" />
          {t("Add supplier")}
        </Button>
      </div>
      <Panel
        title="Purchase Invoices"
        subtitle="Fabric bought from traders. Saving an invoice registers every roll on it with its own QR identity."
      >
        <FilterBar
          value={filters}
          onChange={setFilters}
          show={["date", "supplier"]}
        />
        {isLoading ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : !data?.length ? (
          <EmptyState
            title={t("No invoices yet")}
            description={t(
              "Import a trader's Excel invoice or enter one by hand.",
            )}
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("Date")}</TableHead>
                  <TableHead>{t("Invoice")}</TableHead>
                  <TableHead>{t("Supplier")}</TableHead>
                  <TableHead>{t("Fabric")}</TableHead>
                  <TableHead className="text-end">{t("Rolls")}</TableHead>
                  <TableHead className="text-end">{t("Metres")}</TableHead>
                  <TableHead className="text-end">{t("Price / m")}</TableHead>
                  <TableHead className="text-end">{t("Total")}</TableHead>
                  <TableHead className="text-end">{t("Remaining")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((i) => (
                  <TableRow key={i.id}>
                    <TableCell className="whitespace-nowrap">
                      {i.invoiceDate}
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/factory/invoices/${i.id}`}
                        className="font-medium text-indigo-700 hover:underline"
                      >
                        {i.invoiceNumber}
                      </Link>
                    </TableCell>
                    <TableCell>{i.supplierName}</TableCell>
                    <TableCell>
                      {i.fabricType}
                      {i.color ? (
                        <span className="text-slate-500"> · {i.color}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {i.rollCount}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {fmtM(i.totalQuantity)}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {formatPrice(i.pricePerUnit)}
                    </TableCell>
                    <TableCell className="text-end font-medium tabular-nums">
                      {formatPrice(i.total)}
                    </TableCell>
                    <TableCell
                      className={`text-end tabular-nums ${i.balance > 0 ? "text-rose-700" : "text-emerald-700"}`}
                    >
                      {formatPrice(i.balance)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
      <SuppliersPanel
        editing={supplierEditing}
        onEditingChange={setSupplierEditing}
        hideAddButton
      />
    </div>
  );
}
