"use client";

import { Plus, Trash2 } from "lucide-react";
import { GARMENT_SIZES, type GarmentSize, type SizeLine } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

export interface ColorRow {
  color: string;
  counts: Record<GarmentSize, string>;
}

export const emptyColorRow = (color = ""): ColorRow => ({
  color,
  counts: { S: "", M: "", L: "", XL: "", XXL: "" },
});

export function rowsFromLines(lines: Omit<SizeLine, "model">[]): ColorRow[] {
  const map = new Map<string, ColorRow>();
  for (const line of lines) {
    const row = map.get(line.color) ?? emptyColorRow(line.color);
    row.counts[line.size] = String(line.quantity);
    map.set(line.color, row);
  }
  return map.size ? [...map.values()] : [emptyColorRow()];
}

export function linesFromRows(rows: ColorRow[]): Omit<SizeLine, "model">[] {
  return rows.flatMap((row) =>
    row.color.trim()
      ? GARMENT_SIZES.map((size) => ({
          color: row.color.trim(),
          size,
          quantity: Number(row.counts[size]) || 0,
        })).filter((l) => l.quantity > 0)
      : [],
  );
}

const rowTotal = (row: ColorRow) =>
  GARMENT_SIZES.reduce((sum, size) => sum + (Number(row.counts[size]) || 0), 0);

/** Colour rows × S–XXL columns, with row totals (per colour) and the operation total — unlimited colours. */
export function SizeGrid({
  rows,
  onChange,
  readOnly = false,
}: {
  rows: ColorRow[];
  onChange?: (rows: ColorRow[]) => void;
  readOnly?: boolean;
}) {
  const { t } = useLocale();
  const update = (index: number, patch: Partial<ColorRow>) =>
    onChange?.(rows.map((r, i) => (i === index ? { ...r, ...patch } : r)));
  const columnTotal = (size: GarmentSize) =>
    rows.reduce((sum, row) => sum + (Number(row.counts[size]) || 0), 0);
  const grand = rows.reduce((sum, row) => sum + rowTotal(row), 0);

  return (
    <div className="overflow-x-auto rounded-xl border border-slate-200">
      <table className="w-full min-w-[560px] text-sm">
        <thead className="bg-slate-50 text-xs font-semibold text-slate-600">
          <tr>
            <th className="px-3 py-2 text-start">{t("Color ↓ / Size →")}</th>
            {GARMENT_SIZES.map((size) => (
              <th key={size} className="w-20 px-2 py-2 text-center">
                {size}
              </th>
            ))}
            <th className="w-20 px-2 py-2 text-center">{t("Total")}</th>
            {readOnly ? null : <th className="w-10" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="border-t border-slate-100">
              <td className="px-2 py-1.5">
                {readOnly ? (
                  <span className="font-medium">{row.color}</span>
                ) : (
                  <Input
                    className="h-8"
                    value={row.color}
                    onChange={(e) => update(index, { color: e.target.value })}
                    placeholder={t("Color")}
                  />
                )}
              </td>
              {GARMENT_SIZES.map((size) => (
                <td key={size} className="px-1 py-1.5 text-center">
                  {readOnly ? (
                    <span className="tabular-nums">
                      {row.counts[size] || "—"}
                    </span>
                  ) : (
                    <Input
                      className="h-8 text-center tabular-nums"
                      inputMode="numeric"
                      value={row.counts[size]}
                      onChange={(e) =>
                        update(index, {
                          counts: {
                            ...row.counts,
                            [size]: e.target.value.replace(/[^0-9]/g, ""),
                          },
                        })
                      }
                      aria-label={`${row.color || t("Color")} ${size}`}
                    />
                  )}
                </td>
              ))}
              <td className="px-2 py-1.5 text-center font-semibold tabular-nums">
                {rowTotal(row)}
              </td>
              {readOnly ? null : (
                <td className="px-1">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-7"
                    disabled={rows.length === 1}
                    onClick={() =>
                      onChange?.(rows.filter((_, i) => i !== index))
                    }
                    aria-label={t("Remove color")}
                  >
                    <Trash2 className="size-3.5 text-red-500" />
                  </Button>
                </td>
              )}
            </tr>
          ))}
          <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
            <td className="px-3 py-2">{t("Cutting total")}</td>
            {GARMENT_SIZES.map((size) => (
              <td key={size} className="px-2 py-2 text-center tabular-nums">
                {columnTotal(size)}
              </td>
            ))}
            <td className="px-2 py-2 text-center text-indigo-700 tabular-nums">
              {grand}
            </td>
            {readOnly ? null : <td />}
          </tr>
        </tbody>
      </table>
      {readOnly ? null : (
        <div className="border-t border-slate-100 p-2">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => onChange?.([...rows, emptyColorRow()])}
          >
            <Plus className="size-3.5" />
            {t("Add color")}
          </Button>
        </div>
      )}
    </div>
  );
}

/** A cut's pieces per model: one colour × size grid for each model. */
export interface ModelRows {
  model: string;
  rows: ColorRow[];
}

export function modelRowsFromLines(
  lines: SizeLine[],
  models: string[],
): ModelRows[] {
  const names = models.length
    ? models
    : [...new Set(lines.map((l) => l.model))];
  return names.map((model) => ({
    model,
    rows: rowsFromLines(lines.filter((l) => l.model === model)),
  }));
}

export function linesFromModelRows(groups: ModelRows[]): SizeLine[] {
  return groups.flatMap((g) =>
    linesFromRows(g.rows).map((line) => ({ ...line, model: g.model })),
  );
}

/** One grid per model (headed by the model's name when there are several). */
export function ModelSizeGrids({
  groups,
  onChange,
  readOnly = false,
}: {
  groups: ModelRows[];
  onChange?: (groups: ModelRows[]) => void;
  readOnly?: boolean;
}) {
  if (groups.length === 1) {
    return (
      <SizeGrid
        rows={groups[0]!.rows}
        readOnly={readOnly}
        onChange={
          onChange ? (rows) => onChange([{ ...groups[0]!, rows }]) : undefined
        }
      />
    );
  }
  return (
    <div className="flex flex-col gap-5">
      {groups.map((g, index) => (
        <div key={g.model || index}>
          <p className="mb-1.5 text-sm font-semibold text-slate-800">
            {g.model || "—"}
          </p>
          <SizeGrid
            rows={g.rows}
            readOnly={readOnly}
            onChange={
              onChange
                ? (rows) =>
                    onChange(
                      groups.map((x, i) => (i === index ? { ...x, rows } : x)),
                    )
                : undefined
            }
          />
        </div>
      ))}
    </div>
  );
}
