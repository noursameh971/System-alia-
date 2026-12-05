"use client";

import { useState } from "react";
import useSWR from "swr";
import { ArrowDownLeft, ArrowUpRight, Landmark } from "lucide-react";
import { getFactoryFinance, type Filters } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Badge } from "@/components/ui/Badge";
import { StatTile } from "@/components/dashboard/StatTile";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  BarList,
  FilterBar,
  Loading,
  LoadError,
  Panel,
} from "@/components/factory/fabric/shared";

const KIND: Record<
  string,
  {
    label: string;
    variant: "info" | "success" | "orange" | "neutral" | "danger" | "brand";
  }
> = {
  supplier_payment: { label: "Supplier payment", variant: "orange" },
  expense: { label: "Factory expense", variant: "danger" },
  brand_payment: { label: "Brand payment", variant: "success" },
  brand_invoice: { label: "Brand charge", variant: "info" },
  brand_credit: { label: "Brand credit", variant: "neutral" },
  supplier_invoice: { label: "Supplier invoice", variant: "brand" },
};
const CATEGORY: Record<string, string> = {
  labor: "Labor",
  cutting: "Cutting",
  manufacturing: "Manufacturing",
  transport: "Transportation",
  packaging: "Packaging",
  other: "Other",
};

export default function FactoryFinancePage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const { data, error, isLoading } = useSWR(
    ["factory-finance", filters.from, filters.to],
    () => getFactoryFinance({ from: filters.from, to: filters.to }),
  );

  return (
    <div className="flex flex-col gap-6">
      <Panel title="Factory Finance">
        <FilterBar value={filters} onChange={setFilters} show={["date"]} />
        {isLoading ? (
          <Loading />
        ) : error || !data ? (
          <LoadError error={error} />
        ) : (
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile
              variant="flat"
              label={t("Cash in")}
              value={formatPrice(data.period.cashIn)}
              icon={ArrowDownLeft}
              iconColor="emerald"
            />
            <StatTile
              variant="flat"
              label={t("Cash out")}
              value={formatPrice(data.period.cashOut)}
              icon={ArrowUpRight}
              iconColor="rose"
            />
            <StatTile
              variant="flat"
              label={t("Owed to suppliers")}
              value={formatPrice(data.balances.payables)}
              icon={Landmark}
              iconColor="rose"
            />
            <StatTile
              variant="flat"
              label={t("Owed by brands")}
              value={formatPrice(data.balances.receivables)}
              icon={Landmark}
              iconColor="emerald"
            />
          </div>
        )}
      </Panel>

      {data ? (
        <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Panel title="Monthly cash flow" className="lg:col-span-2">
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("Month")}</TableHead>
                      <TableHead className="text-end">{t("Cash in")}</TableHead>
                      <TableHead className="text-end">
                        {t("Cash out")}
                      </TableHead>
                      <TableHead className="text-end">{t("Net")}</TableHead>
                      <TableHead className="text-end">
                        {t("Charged to brands")}
                      </TableHead>
                      <TableHead className="text-end">
                        {t("Fabric purchases")}
                      </TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.monthly.map((m) => (
                      <TableRow key={m.month}>
                        <TableCell>{m.month}</TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(m.cashIn)}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(m.cashOut)}
                        </TableCell>
                        <TableCell
                          className={`text-end font-medium tabular-nums ${m.net < 0 ? "text-rose-700" : "text-emerald-700"}`}
                        >
                          {formatPrice(m.net)}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(m.charged)}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(m.purchases)}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </Panel>
            <Panel title="Expenses by category">
              <BarList
                rows={data.expensesByCategory.map((c) => ({
                  label: t(CATEGORY[c.category] ?? c.category),
                  value: c.total,
                }))}
                format={(v) => formatPrice(v)}
              />
            </Panel>
          </div>

          <details className="group rounded-xl border border-slate-200/80 bg-white/90 shadow-sm">
            <summary className="cursor-pointer px-4 py-3 text-sm font-semibold text-slate-800 sm:px-6">
              {t("More figures")}
            </summary>
            <div className="grid grid-cols-2 gap-2 px-4 pb-4 text-sm sm:grid-cols-4 sm:px-6">
              {(
                [
                  ["Net cash", data.period.netCash],
                  ["Operating result", data.period.operatingResult],
                  ["Supplier invoices", data.period.supplierInvoiced],
                  ["Paid to suppliers", data.period.supplierPaid],
                  ["Factory expenses", data.period.expenses],
                  ["Fabric consumed (cost)", data.period.fabricConsumedCost],
                  ["Charged to brands", data.period.brandCharged],
                  ["Received from brands", data.period.brandReceived],
                  ["Brand credits", data.period.brandCredits],
                  ["Fabric in store (cost)", data.balances.fabricStockValue],
                  [
                    "Fabric on cutting floor (cost)",
                    data.balances.fabricOnFloorValue,
                  ],
                  ["Finished goods (cost)", data.balances.garmentStockCost],
                  [
                    "Finished goods (at brand price)",
                    data.balances.garmentStockPrice,
                  ],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="rounded-lg bg-slate-50 px-3 py-2">
                  <p className="text-xs text-slate-500">{t(label)}</p>
                  <p className="font-semibold tabular-nums">
                    {formatPrice(value)}
                  </p>
                </div>
              ))}
            </div>
          </details>

          <Panel title="Factory ledger">
            {data.ledger.length === 0 ? (
              <p className="text-sm text-slate-500">
                {t("No money movements in this period.")}
              </p>
            ) : (
              <div className="max-h-[60vh] overflow-auto rounded-xl border border-slate-200">
                <Table>
                  <TableHeader className="sticky top-0 bg-white">
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("Date")}</TableHead>
                      <TableHead>{t("Entry")}</TableHead>
                      <TableHead>{t("Party")}</TableHead>
                      <TableHead>{t("Reference")}</TableHead>
                      <TableHead className="text-end">{t("Cash in")}</TableHead>
                      <TableHead className="text-end">
                        {t("Cash out")}
                      </TableHead>
                      <TableHead className="text-end">
                        {t("Owed (+ to us / − by us)")}
                      </TableHead>
                      <TableHead>{t("Notes")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.ledger.map((l, i) => (
                      <TableRow key={i}>
                        <TableCell className="whitespace-nowrap">
                          {l.date}
                        </TableCell>
                        <TableCell>
                          <Badge variant={KIND[l.kind]?.variant ?? "neutral"}>
                            {t(KIND[l.kind]?.label ?? l.kind)}
                          </Badge>
                        </TableCell>
                        <TableCell>{l.party}</TableCell>
                        <TableCell className="text-sm">
                          {l.reference
                            ? t(CATEGORY[l.reference] ?? l.reference)
                            : "—"}
                        </TableCell>
                        <TableCell className="text-end tabular-nums text-emerald-700">
                          {l.cashIn ? formatPrice(l.cashIn) : ""}
                        </TableCell>
                        <TableCell className="text-end tabular-nums text-rose-700">
                          {l.cashOut ? formatPrice(l.cashOut) : ""}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {l.accrual ? formatPrice(l.accrual) : ""}
                        </TableCell>
                        <TableCell className="max-w-xs truncate text-sm text-slate-500">
                          {l.notes}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Panel>
        </>
      ) : null}
    </div>
  );
}
