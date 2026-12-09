"use client";

import { useMemo } from "react";
import type { Roll } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { fmtM } from "./shared";

/** Folds Arabic spelling variants so "كريب", "كريپ", "أسود"/"اسود" and "ة"/"ه" match each other. */
export function normalizeSearch(value: string): string {
  return value
    .toLowerCase()
    .replace(/[ً-ْـ]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/پ/g, "ب")
    .replace(/\s+/g, " ")
    .trim();
}

const add = (a: number, b: number) => Math.round((a + b) * 100) / 100;

/** Stock-take view of the rolls currently shown: per fabric, its colours with roll count and metres left. */
export function StockTakeSummary({ rolls }: { rolls: Roll[] }) {
  const { t } = useLocale();
  const groups = useMemo(() => {
    const byFabric = new Map<
      string,
      {
        fabric: string;
        rolls: number;
        meters: number;
        colors: Map<string, { rolls: number; meters: number }>;
      }
    >();
    for (const r of rolls) {
      if (r.onHandLength <= 0) continue;
      const g = byFabric.get(r.fabricType) ?? {
        fabric: r.fabricType,
        rolls: 0,
        meters: 0,
        colors: new Map(),
      };
      g.rolls += 1;
      g.meters = add(g.meters, r.onHandLength);
      const colorKey = r.color || "—";
      const c = g.colors.get(colorKey) ?? { rolls: 0, meters: 0 };
      c.rolls += 1;
      c.meters = add(c.meters, r.onHandLength);
      g.colors.set(colorKey, c);
      byFabric.set(r.fabricType, g);
    }
    return [...byFabric.values()].sort((a, b) => b.meters - a.meters);
  }, [rolls]);

  if (!groups.length) return null;
  const totalRolls = groups.reduce((s, g) => s + g.rolls, 0);
  const totalMeters = groups.reduce((s, g) => add(s, g.meters), 0);

  return (
    <div className="mb-4 rounded-xl border border-indigo-100 bg-indigo-50/40 p-3">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <p className="text-sm font-semibold text-slate-900">
          {t("Stock count")}
        </p>
        <p className="text-sm text-slate-700 tabular-nums">
          {groups.length} {t("fabrics")} · {totalRolls} {t("rolls")} ·{" "}
          <strong>{fmtM(totalMeters)}</strong>
        </p>
      </div>
      <div className="grid grid-cols-1 gap-2 md:grid-cols-2 xl:grid-cols-3">
        {groups.map((g) => (
          <div
            key={g.fabric}
            className="rounded-lg border border-slate-200 bg-white p-2.5"
          >
            <div className="mb-1.5 flex items-baseline justify-between gap-2">
              <span className="truncate font-medium">{g.fabric}</span>
              <span className="shrink-0 text-sm tabular-nums">
                {g.rolls} · <strong>{fmtM(g.meters)}</strong>
              </span>
            </div>
            <ul className="flex flex-col gap-0.5 text-xs text-slate-600">
              {[...g.colors.entries()]
                .sort((a, b) => b[1].meters - a[1].meters)
                .map(([color, c]) => (
                  <li
                    key={color}
                    className="flex justify-between gap-2 tabular-nums"
                  >
                    <span className="truncate">{color}</span>
                    <span className="shrink-0">
                      {c.rolls} {t("rolls")} · {fmtM(c.meters)}
                    </span>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
