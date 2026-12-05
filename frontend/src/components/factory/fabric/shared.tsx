"use client";

import type { ReactNode } from "react";
import useSWR from "swr";
import { listBrands } from "@/lib/brands";
import { listSuppliers, type Filters, type RollStatus } from "@/lib/fabric";
import { ApiError } from "@/lib/apiClient";
import { useLocale } from "@/context/LocaleContext";
import { Badge } from "@/components/ui/Badge";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/Spinner";
import { cn } from "@/lib/utils";

/** Today's date in Cairo, YYYY-MM-DD — the factory's business day. */
export function todayCairo(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
}

const meterFormat = new Intl.NumberFormat("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
export function fmtM(value: number | string | null | undefined): string {
  return `${meterFormat.format(Number(value ?? 0))} m`;
}
export function fmtN(value: number | string | null | undefined): string {
  return meterFormat.format(Number(value ?? 0));
}

export function errorMessage(err: unknown, fallback = "Something went wrong"): string {
  return err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback;
}

export function Panel({ title, subtitle, actions, children, className }: { title?: string; subtitle?: string; actions?: ReactNode; children: ReactNode; className?: string }) {
  const { t } = useLocale();
  return (
    <section className={cn("rounded-xl border border-slate-200/80 bg-white/90 p-4 shadow-sm sm:p-6 print:border-0 print:p-0 print:shadow-none", className)}>
      {title || actions ? (
        <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
          <div>
            {title ? <h2 className="text-lg font-semibold tracking-tight text-slate-900">{t(title)}</h2> : null}
            {subtitle ? <p className="mt-0.5 text-sm text-slate-500">{t(subtitle)}</p> : null}
          </div>
          {actions ? <div className="flex flex-wrap items-center gap-2 print:hidden">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

export function Loading({ label = "Loading..." }: { label?: string }) {
  return (
    <div className="flex justify-center py-12">
      <Spinner label={label} />
    </div>
  );
}

export function LoadError({ error }: { error: unknown }) {
  return <EmptyState title="Couldn't load this data" description={errorMessage(error, "Check that the backend API is running.")} />;
}

export function Field({ label, children, hint, className }: { label: string; children: ReactNode; hint?: string; className?: string }) {
  const { t } = useLocale();
  return (
    <div className={cn("flex flex-col gap-1.5", className)}>
      <Label>{t(label)}</Label>
      {children}
      {hint ? <p className="text-xs text-slate-500">{t(hint)}</p> : null}
    </div>
  );
}

export function useBrands() {
  const { data } = useSWR("brands", listBrands, { revalidateOnFocus: false });
  return data ?? [];
}

export function useSuppliers() {
  const { data, mutate } = useSWR("fabric-suppliers", listSuppliers);
  return { suppliers: data ?? [], refreshSuppliers: mutate };
}

const ROLL_STATUS_VARIANT: Record<RollStatus, "success" | "info" | "warning" | "danger" | "neutral" | "purple" | "orange" | "brand"> = {
  available: "success",
  reserved: "purple",
  issued: "info",
  partially_consumed: "brand",
  returned: "orange",
  consumed: "neutral",
  damaged: "danger",
  under_review: "warning",
};
export const ROLL_STATUS_LABEL: Record<RollStatus, string> = {
  available: "Available",
  reserved: "Reserved",
  issued: "Issued to cutting",
  partially_consumed: "Partially consumed",
  returned: "Remaining returned",
  consumed: "Fully consumed",
  damaged: "Damaged",
  under_review: "Under review",
};
export function RollStatusBadge({ status }: { status: RollStatus }) {
  const { t } = useLocale();
  return <Badge variant={ROLL_STATUS_VARIANT[status]}>{t(ROLL_STATUS_LABEL[status])}</Badge>;
}

export function CuttingStatusBadge({ status }: { status: string }) {
  const { t } = useLocale();
  const variant = status === "reconciled" ? "success" : status === "cancelled" ? "neutral" : "info";
  const label = status === "reconciled" ? "Reconciled" : status === "cancelled" ? "Cancelled" : "Open — fabric issued";
  return <Badge variant={variant}>{t(label)}</Badge>;
}

export const BATCH_STATUS_LABEL: Record<string, string> = {
  waiting: "Waiting for production",
  in_production: "In production",
  quality_control: "Quality control",
  partially_completed: "Partially completed",
  completed: "Completed",
  rejected: "Rejected",
  delivered: "Delivered to brand",
};

type FilterKey = "date" | "brand" | "supplier" | "fabric" | "color" | "status";

/** A row of filter inputs bound to a Filters object. Which ones show is up to the page. */
export function FilterBar({
  value,
  onChange,
  show,
  statusOptions,
}: {
  value: Filters;
  onChange: (next: Filters) => void;
  show: FilterKey[];
  statusOptions?: { value: string; label: string }[];
}) {
  const { t } = useLocale();
  const brands = useBrands();
  const { suppliers } = useSuppliers();
  const set = (patch: Partial<Filters>) => onChange({ ...value, ...patch });
  return (
    <div className="mb-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6 print:hidden">
      {show.includes("date") ? (
        <>
          <Input type="date" value={value.from ?? ""} onChange={(e) => set({ from: e.target.value || undefined })} aria-label={t("From")} title={t("From")} />
          <Input type="date" value={value.to ?? ""} onChange={(e) => set({ to: e.target.value || undefined })} aria-label={t("To")} title={t("To")} />
        </>
      ) : null}
      {show.includes("brand") ? (
        <Select value={value.brandId ?? ""} onChange={(e) => set({ brandId: e.target.value || undefined })} aria-label={t("Brand")}>
          <option value="">{t("All brands")}</option>
          {brands.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </Select>
      ) : null}
      {show.includes("supplier") ? (
        <Select value={value.supplierId ?? ""} onChange={(e) => set({ supplierId: e.target.value || undefined })} aria-label={t("Supplier")}>
          <option value="">{t("All suppliers")}</option>
          {suppliers.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
      ) : null}
      {show.includes("fabric") ? <Input placeholder={t("Fabric")} value={value.fabric ?? ""} onChange={(e) => set({ fabric: e.target.value || undefined })} /> : null}
      {show.includes("color") ? <Input placeholder={t("Color")} value={value.color ?? ""} onChange={(e) => set({ color: e.target.value || undefined })} /> : null}
      {show.includes("status") && statusOptions ? (
        <Select value={value.status ?? ""} onChange={(e) => set({ status: e.target.value || undefined })} aria-label={t("Status")}>
          <option value="">{t("All statuses")}</option>
          {statusOptions.map((o) => (
            <option key={o.value} value={o.value}>
              {t(o.label)}
            </option>
          ))}
        </Select>
      ) : null}
    </div>
  );
}

/** Small "label: value" tile used in detail headers. */
export function Fact({ label, value, strong }: { label: string; value: ReactNode; strong?: boolean }) {
  const { t } = useLocale();
  return (
    <div className="rounded-lg border border-slate-200 bg-slate-50/60 px-3 py-2">
      <p className="text-[11px] font-medium tracking-wide text-slate-500 uppercase">{t(label)}</p>
      <p className={cn("mt-0.5 text-sm text-slate-900 tabular-nums", strong && "text-base font-semibold")}>{value}</p>
    </div>
  );
}

/** Simple horizontal bar list — a readable "chart" that works on phones and prints cleanly. */
export function BarList({ rows, format = fmtN }: { rows: { label: string; value: number }[]; format?: (v: number) => string }) {
  const { t } = useLocale();
  const max = Math.max(1, ...rows.map((r) => r.value));
  if (rows.length === 0) return <p className="py-4 text-sm text-slate-500">{t("No data yet")}</p>;
  return (
    <ul className="flex flex-col gap-2">
      {rows.map((row) => (
        <li key={row.label} className="text-sm">
          <div className="flex justify-between gap-2">
            <span className="truncate text-slate-700">{row.label}</span>
            <span className="shrink-0 font-medium text-slate-900 tabular-nums">{format(row.value)}</span>
          </div>
          <div className="mt-1 h-1.5 rounded-full bg-slate-100">
            <div className="h-1.5 rounded-full bg-indigo-500" style={{ width: `${(row.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}
