"use client";

import { useState } from "react";
import useSWR from "swr";
import {
  AlertTriangle,
  Boxes,
  Factory,
  Layers,
  PackageCheck,
  Ruler,
  Scissors,
  Trash2,
  Wallet,
} from "lucide-react";
import { getFabricDashboard, getFactorySettings } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { formatPrice } from "@/lib/formatPrice";
import { StatTile } from "@/components/dashboard/StatTile";
import { BarList, Loading, LoadError, Panel, fmtM, useBrands } from "./shared";

/** The fabric workflow's dashboard: whole factory, or one brand's share of production and money (the fabric store itself is always shared). */
export function FabricDashboard() {
  const { t } = useLocale();
  const brands = useBrands();
  const [brandId, setBrandId] = useState("");
  const { data, error, isLoading } = useSWR(["fabric-dashboard", brandId], () =>
    getFabricDashboard(brandId || undefined),
  );
  const { data: settings } = useSWR("factory-settings", getFactorySettings);

  const tabs = [
    { id: "", name: t("Whole factory") },
    ...brands.map((b) => ({ id: b.id, name: b.name })),
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap gap-1.5 rounded-xl border border-slate-200/80 bg-white/90 p-1.5 shadow-sm">
        {tabs.map((tab) => (
          <button
            key={tab.id || "all"}
            type="button"
            onClick={() => setBrandId(tab.id)}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium ${brandId === tab.id ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {tab.name}
          </button>
        ))}
      </div>

      {isLoading ? (
        <Loading />
      ) : error || !data ? (
        <LoadError error={error} />
      ) : (
        <>
          <Panel title="Factory overview">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
              <StatTile
                variant="flat"
                label={t("Open cutting operations")}
                value={String(data.activity.openCuts)}
                icon={Scissors}
                iconColor="indigo"
              />
              <StatTile
                variant="flat"
                label={t("Active production batches")}
                value={String(data.activity.activeBatches)}
                icon={Factory}
                iconColor="blue"
              />
              <StatTile
                variant="flat"
                label={t("Available fabric")}
                value={fmtM(data.store.availableMeters)}
                sublabel={t("Shared store")}
                icon={Ruler}
                iconColor="emerald"
              />
              <StatTile
                variant="flat"
                label={t("Fabric inventory value")}
                value={formatPrice(data.store.inventoryValue)}
                sublabel={t("At each roll's purchase price")}
                icon={Wallet}
                iconColor="amber"
              />
              <StatTile
                variant="flat"
                label={t("Rolls available")}
                value={`${data.store.rollsAvailable} / ${data.store.rollCount}`}
                icon={Layers}
                iconColor="violet"
              />
              <StatTile
                variant="flat"
                label={t("Rolls in use")}
                value={String(data.store.rollsInUse)}
                sublabel={`${fmtM(data.store.issuedMeters)} ${t("on the cutting floor")}`}
                icon={Scissors}
                iconColor="blue"
              />
              <StatTile
                variant="flat"
                label={t("Finished garments available")}
                value={String(data.activity.garmentsInStock)}
                icon={Boxes}
                iconColor="emerald"
              />
              <StatTile
                variant="flat"
                label={t("Pieces cut this month")}
                value={String(data.activity.monthPiecesCut)}
                sublabel={`${data.activity.monthCompleted} ${t("completed")}`}
                icon={PackageCheck}
                iconColor="indigo"
              />
              <StatTile
                variant="flat"
                label={t("Fabric consumed this month")}
                value={fmtM(data.activity.monthConsumed)}
                icon={Ruler}
                iconColor="violet"
              />
              <StatTile
                variant="flat"
                label={t("Fabric waste this month")}
                value={fmtM(data.activity.monthWaste)}
                icon={Trash2}
                iconColor="rose"
              />
              <StatTile
                variant="flat"
                label={t("Low-stock fabrics")}
                value={String(data.lowStock.length)}
                sublabel={`${t("Under")} ${fmtM(settings?.lowStockMeters ?? 50)} ${t("left")}`}
                icon={AlertTriangle}
                iconColor="rose"
              />
            </div>
            {data.lowStock.length ? (
              <div className="mt-4 rounded-lg border border-rose-200 bg-rose-50/60 p-3 text-sm">
                <p className="mb-1 font-semibold text-rose-800">
                  {t("Low inventory")}
                </p>
                <ul className="flex flex-wrap gap-x-5 gap-y-1 text-rose-900">
                  {data.lowStock.map((l) => (
                    <li key={`${l.fabricType}-${l.color}`}>
                      {l.fabricType}
                      {l.color ? ` · ${l.color}` : ""}:{" "}
                      <strong className="tabular-nums">{fmtM(l.onHand)}</strong>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </Panel>

          <Panel title="Inventory overview">
            <div className="mb-4 grid grid-cols-2 gap-2 text-sm sm:grid-cols-5">
              {[
                ["Purchased", data.store.purchasedMeters],
                ["Remaining in store", data.store.remainingMeters],
                ["Reserved", data.store.reservedMeters],
                ["Consumed", data.store.consumedMeters],
                ["Waste", data.store.wasteMeters],
              ].map(([label, value]) => (
                <div
                  key={label as string}
                  className="rounded-lg bg-slate-50 px-3 py-2"
                >
                  <p className="text-xs text-slate-500">{t(label as string)}</p>
                  <p className="font-semibold tabular-nums">
                    {fmtM(value as number)}
                  </p>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-1 gap-6 md:grid-cols-3">
              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  {t("Fabric by type (in store)")}
                </h3>
                <BarList
                  rows={data.byFabric.map((r) => ({
                    label: r.label,
                    value: r.onHand,
                  }))}
                  format={fmtM}
                />
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  {t("Fabric by color")}
                </h3>
                <BarList
                  rows={data.byColor.map((r) => ({
                    label: r.label,
                    value: r.onHand,
                  }))}
                  format={fmtM}
                />
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  {t("Fabric by supplier")}
                </h3>
                <BarList
                  rows={data.bySupplier.map((r) => ({
                    label: r.label,
                    value: r.onHand,
                  }))}
                  format={fmtM}
                />
              </div>
            </div>
          </Panel>

          <Panel title="Production overview">
            <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-4">
              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  {t("Pieces cut per day (30 days)")}
                </h3>
                <BarList
                  rows={data.production.daily
                    .slice(-10)
                    .map((d) => ({ label: d.day, value: d.pieces }))}
                />
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  {t("This month by model")}
                </h3>
                <BarList
                  rows={data.production.byModel.map((d) => ({
                    label: d.label,
                    value: d.pieces,
                  }))}
                />
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  {t("This month by size")}
                </h3>
                <BarList
                  rows={data.production.bySize.map((d) => ({
                    label: d.label,
                    value: d.pieces,
                  }))}
                />
              </div>
              <div>
                <h3 className="mb-2 text-sm font-semibold">
                  {t("By brand (all time)")}
                </h3>
                <BarList
                  rows={data.production.byBrand.map((d) => ({
                    label: d.label,
                    value: d.pieces,
                  }))}
                />
              </div>
            </div>
          </Panel>

          <Panel title="Financial overview">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              {!brandId ? (
                <>
                  <StatTile
                    variant="flat"
                    label={t("Supplier purchases")}
                    value={formatPrice(data.finance.supplierPurchases)}
                  />
                  <StatTile
                    variant="flat"
                    label={t("Owed to suppliers")}
                    value={formatPrice(data.finance.supplierOutstanding)}
                  />
                </>
              ) : null}
              <StatTile
                variant="flat"
                label={t("Fabric cost of production")}
                value={formatPrice(data.finance.materialCost)}
              />
              <StatTile
                variant="flat"
                label={t("Factory expenses")}
                value={formatPrice(data.finance.expenses)}
              />
              <StatTile
                variant="flat"
                label={t("Manufacturing cost (brands)")}
                value={formatPrice(data.finance.manufacturingCost)}
              />
              <StatTile
                variant="flat"
                label={t("Invoiced to brands")}
                value={formatPrice(data.finance.brandInvoiced)}
              />
              <StatTile
                variant="flat"
                label={t("Brand payments")}
                value={formatPrice(data.finance.brandPayments)}
              />
              <StatTile
                variant="flat"
                label={t("Brand receivables")}
                value={formatPrice(data.finance.brandReceivables)}
              />
            </div>
          </Panel>
        </>
      )}
    </div>
  );
}
