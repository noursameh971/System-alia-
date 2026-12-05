"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { listCutting, type Filters } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Select } from "@/components/ui/select";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { CuttingToolbar } from "@/components/factory/fabric/CuttingToolbar";
import {
  CuttingStatusBadge,
  FilterBar,
  Loading,
  LoadError,
  Panel,
  fmtM,
} from "@/components/factory/fabric/shared";

export default function CuttingListPage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const { data, error, isLoading } = useSWR(["fabric-cutting", filters], () =>
    listCutting(filters),
  );

  return (
    <>
      <CuttingToolbar />
      <Panel
        title="Cutting Operations"
        subtitle="Bulk cuts (قصات الكميات) and individual order cuts (قص الأوردرات). Each one draws fabric from specific rolls and belongs to one brand."
      >
        <FilterBar
          value={filters}
          onChange={setFilters}
          show={["date", "brand", "fabric", "color", "status"]}
          statusOptions={[
            { value: "issued", label: "Open — fabric issued" },
            { value: "reconciled", label: "Reconciled" },
            { value: "cancelled", label: "Cancelled" },
          ]}
        />
        <Select
          wrapperClassName="mb-4 max-w-[12rem]"
          value={filters.kind ?? ""}
          onChange={(e) =>
            setFilters({
              ...filters,
              kind: (e.target.value || undefined) as Filters["kind"],
            })
          }
        >
          <option value="">{t("Bulk and order")}</option>
          <option value="bulk">{t("Bulk cutting")}</option>
          <option value="order">{t("Order cutting")}</option>
        </Select>
        {isLoading ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : !data?.length ? (
          <EmptyState
            title={t("No cutting operations")}
            description={t(
              "Start one from a roll's page, the scanner, or the buttons above.",
            )}
          />
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <Table>
              <TableHeader>
                <TableRow className="hover:bg-transparent">
                  <TableHead>{t("Cutting")}</TableHead>
                  <TableHead>{t("Date")}</TableHead>
                  <TableHead>{t("Brand")}</TableHead>
                  <TableHead>{t("Model")}</TableHead>
                  <TableHead>{t("Fabric")}</TableHead>
                  <TableHead className="text-end">{t("Rolls")}</TableHead>
                  <TableHead className="text-end">{t("Issued")}</TableHead>
                  <TableHead className="text-end">{t("Consumed")}</TableHead>
                  <TableHead className="text-end">{t("Pieces")}</TableHead>
                  <TableHead className="text-end">
                    {t("Material cost")}
                  </TableHead>
                  <TableHead>{t("Status")}</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map((op) => (
                  <TableRow key={op.id}>
                    <TableCell>
                      <Link
                        href={`/factory/cutting/${op.id}`}
                        className="font-mono text-sm font-medium text-indigo-700 hover:underline"
                      >
                        {op.code}
                      </Link>
                      <div className="text-xs text-slate-500">
                        {op.kind === "order"
                          ? `${t("Order")} ${op.orderNumber}`
                          : t("Bulk")}
                        {op.cutterName ? ` · ${op.cutterName}` : ""}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {op.cutDate}
                    </TableCell>
                    <TableCell>
                      <Badge variant="brand">{op.brandName}</Badge>
                    </TableCell>
                    <TableCell>{op.model}</TableCell>
                    <TableCell>
                      {op.fabricType}
                      {op.fabricColor ? (
                        <span className="text-slate-500">
                          {" "}
                          · {op.fabricColor}
                        </span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {op.rollCount}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {fmtM(op.issued)}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {op.status === "reconciled" ? fmtM(op.consumed) : "—"}
                    </TableCell>
                    <TableCell className="text-end font-medium tabular-nums">
                      {op.pieces}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {op.status === "reconciled"
                        ? formatPrice(op.materialCost)
                        : "—"}
                    </TableCell>
                    <TableCell>
                      <CuttingStatusBadge status={op.status} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </>
  );
}
