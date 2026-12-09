"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Printer } from "lucide-react";
import { listRolls, type Filters, type RollStatus } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/EmptyState";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { StatTile } from "@/components/dashboard/StatTile";
import {
  StockTakeSummary,
  normalizeSearch,
} from "@/components/factory/fabric/StockTakeSummary";
import { RollScanner } from "@/components/factory/fabric/RollScanner";
import { RollPrintButton } from "@/components/factory/fabric/RollPrintButton";
import {
  FilterBar,
  Loading,
  LoadError,
  Panel,
  ROLL_STATUS_LABEL,
  RollStatusBadge,
  fmtM,
} from "@/components/factory/fabric/shared";

const STATUS_OPTIONS = (Object.keys(ROLL_STATUS_LABEL) as RollStatus[]).map(
  (value) => ({ value, label: ROLL_STATUS_LABEL[value] }),
);

export default function FabricInventoryPage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const { data, error, isLoading } = useSWR(["fabric-rolls", filters], () =>
    listRolls(filters),
  );

  const rows = useMemo(() => {
    // Every word must match somewhere (roll, invoice, fabric, colour, supplier, location), Arabic spelling variants folded.
    const words = normalizeSearch(search).split(" ").filter(Boolean);
    return (data ?? []).filter((r) => {
      if (!words.length) return true;
      const haystack = normalizeSearch(
        [
          r.rollCode,
          r.invoiceNumber,
          r.fabricType,
          r.color ?? "",
          r.supplierName,
          r.location,
        ].join(" "),
      );
      return words.every((w) => haystack.includes(w));
    });
  }, [data, search]);

  // Aggregates are for reading only — every roll stays its own record below.
  const totals = useMemo(() => {
    const sum = (pick: (r: (typeof rows)[number]) => number) =>
      Math.round(rows.reduce((s, r) => s + pick(r) * 100, 0)) / 100;
    return {
      rolls: rows.length,
      available: sum((r) =>
        r.status === "reserved" ||
        r.status === "damaged" ||
        r.status === "under_review"
          ? 0
          : r.onHandLength,
      ),
      reserved: sum((r) => (r.status === "reserved" ? r.onHandLength : 0)),
      issued: sum((r) => r.issuedLength),
      consumed: sum((r) => r.consumedLength),
      value: sum((r) => r.onHandValue),
    };
  }, [rows]);

  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));

  return (
    <div className="flex flex-col gap-6">
      <RollScanner variant="inline" />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-6">
        <StatTile label={t("Rolls")} value={String(totals.rolls)} />
        <StatTile
          label={t("Available metres")}
          value={fmtM(totals.available)}
        />
        <StatTile label={t("Reserved metres")} value={fmtM(totals.reserved)} />
        <StatTile label={t("On cutting floor")} value={fmtM(totals.issued)} />
        <StatTile label={t("Consumed metres")} value={fmtM(totals.consumed)} />
        <StatTile
          label={t("Stock value (cost)")}
          value={formatPrice(totals.value)}
        />
      </div>

      <Panel
        title="Fabric Inventory"
        actions={
          <Link
            href={
              selected.size
                ? `/factory/rolls/labels?ids=${[...selected].join(",")}`
                : "#"
            }
            aria-disabled={!selected.size}
          >
            <Button size="sm" variant="outline" disabled={!selected.size}>
              <Printer className="size-3.5" />
              {t("Print labels")} {selected.size ? `(${selected.size})` : ""}
            </Button>
          </Link>
        }
      >
        <FilterBar
          value={filters}
          onChange={setFilters}
          show={["date", "supplier", "fabric", "color", "status"]}
          statusOptions={STATUS_OPTIONS}
        />
        <Input
          className="mb-4 max-w-sm"
          placeholder={t("Search fabric, colour, roll ID… e.g. كريب")}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {search.trim() || filters.fabric || filters.color ? (
          <StockTakeSummary rolls={rows} />
        ) : null}
        {isLoading ? (
          <Loading />
        ) : error ? (
          <LoadError error={error} />
        ) : rows.length === 0 ? (
          <EmptyState
            title={t("No rolls")}
            description={t(
              "Rolls appear here when a purchase invoice is saved.",
            )}
          />
        ) : (
          <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200">
            <Table>
              <TableHeader className="sticky top-0 z-10 bg-white">
                <TableRow className="hover:bg-transparent">
                  <TableHead className="w-8">
                    <input
                      type="checkbox"
                      className="size-4 accent-indigo-600"
                      checked={allSelected}
                      onChange={(e) =>
                        setSelected(
                          e.target.checked
                            ? new Set(rows.map((r) => r.id))
                            : new Set(),
                        )
                      }
                      aria-label={t("Select all")}
                    />
                  </TableHead>
                  <TableHead>{t("Roll ID")}</TableHead>
                  <TableHead>{t("Fabric")}</TableHead>
                  <TableHead>{t("Supplier / invoice")}</TableHead>
                  <TableHead>{t("Received")}</TableHead>
                  <TableHead className="text-end">{t("Original")}</TableHead>
                  <TableHead className="text-end">{t("Remaining")}</TableHead>
                  <TableHead className="text-end">{t("Value")}</TableHead>
                  <TableHead>{t("Location")}</TableHead>
                  <TableHead>{t("Status")}</TableHead>
                  <TableHead className="w-10">
                    <span className="sr-only">{t("Print label")}</span>
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>
                      <input
                        type="checkbox"
                        className="size-4 accent-indigo-600"
                        checked={selected.has(r.id)}
                        onChange={(e) =>
                          setSelected((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(r.id);
                            else next.delete(r.id);
                            return next;
                          })
                        }
                        aria-label={r.rollCode}
                      />
                    </TableCell>
                    <TableCell>
                      <Link
                        href={`/factory/rolls/${r.rollCode}`}
                        className="font-mono text-sm font-medium text-indigo-700 hover:underline"
                      >
                        {r.rollCode}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {r.fabricType}
                      {r.color ? (
                        <span className="text-slate-500"> · {r.color}</span>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-sm">
                      {r.supplierName}
                      <div className="text-xs text-slate-500">
                        <Link
                          href={`/factory/invoices/${r.invoiceId}`}
                          className="hover:underline"
                        >
                          {r.invoiceNumber}
                        </Link>{" "}
                        · #{r.rollNumber}
                      </div>
                    </TableCell>
                    <TableCell className="whitespace-nowrap text-sm">
                      {r.receivedDate}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {fmtM(r.originalLength)}
                    </TableCell>
                    <TableCell className="text-end font-medium tabular-nums">
                      {fmtM(r.onHandLength)}
                      {r.issuedLength > 0 ? (
                        <div className="text-xs font-normal text-blue-600">
                          +{fmtM(r.issuedLength)} {t("on floor")}
                        </div>
                      ) : null}
                    </TableCell>
                    <TableCell className="text-end tabular-nums">
                      {formatPrice(r.onHandValue)}
                    </TableCell>
                    <TableCell className="text-sm text-slate-600">
                      {r.location}
                    </TableCell>
                    <TableCell>
                      <RollStatusBadge status={r.status} />
                    </TableCell>
                    <TableCell className="py-1">
                      <RollPrintButton roll={r} />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Panel>
    </div>
  );
}
