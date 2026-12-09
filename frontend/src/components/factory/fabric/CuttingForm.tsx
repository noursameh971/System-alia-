"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus, Trash2 } from "lucide-react";
import {
  GARMENT_SIZES,
  createCutting,
  getRoll,
  type GarmentSize,
  type Roll,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import {
  Field,
  Panel,
  RollStatusBadge,
  errorMessage,
  fmtM,
  todayCairo,
  useBrands,
} from "./shared";
import { DesignPicker, RollOptions, useAvailableRolls } from "./Pickers";
import {
  SizeGrid,
  emptyColorRow,
  linesFromRows,
  type ColorRow,
} from "./SizeGrid";

interface RollLine {
  code: string;
  meters: string;
  roll: Roll | null;
  error: string | null;
}

const toRollCode = (value: string) => {
  const fromUrl = /\/factory\/rolls\/([^/?#\s]+)/i.exec(value.trim());
  return decodeURIComponent(fromUrl ? fromUrl[1]! : value.trim()).toUpperCase();
};

export function CuttingForm({
  initialKind,
  initialRoll,
}: {
  initialKind: "bulk" | "order";
  initialRoll?: string;
}) {
  const { t } = useLocale();
  const router = useRouter();
  const brands = useBrands();
  const [kind, setKind] = useState<"bulk" | "order">(initialKind);
  const [header, setHeader] = useState({
    cutDate: todayCairo(),
    cutterName: "",
    brandId: "",
    productType: "" as "" | "abaya" | "casual",
    model: "",
    fabricType: "",
    fabricColor: "",
    layers: "",
    orderNumber: "",
    specialLength: "",
    adjustments: "",
    notes: "",
  });
  const [rolls, setRolls] = useState<RollLine[]>([
    { code: initialRoll ?? "", meters: "", roll: null, error: null },
  ]);
  const [colorRows, setColorRows] = useState<ColorRow[]>([emptyColorRow()]);
  const [orderLine, setOrderLine] = useState<{
    color: string;
    size: GarmentSize;
    quantity: string;
  }>({ color: "", size: "M", quantity: "1" });
  const [saving, setSaving] = useState(false);
  const availableRolls = useAvailableRolls();
  const set = (key: keyof typeof header, value: string) =>
    setHeader((h) => ({ ...h, [key]: value }));

  async function lookup(index: number, raw: string) {
    const code = toRollCode(raw);
    if (!code) return;
    try {
      const roll = await getRoll(code);
      setRolls((lines) =>
        lines.map((l, i) =>
          i === index
            ? {
                ...l,
                code: roll.rollCode,
                roll,
                error: null,
                meters: l.meters || String(roll.onHandLength),
              }
            : l,
        ),
      );
      // The first roll fills in the fabric, so a scan-driven entry doesn't retype it.
      setHeader((h) => ({
        ...h,
        fabricType: h.fabricType || roll.fabricType,
        fabricColor: h.fabricColor || (roll.color ?? ""),
      }));
    } catch (err) {
      setRolls((lines) =>
        lines.map((l, i) =>
          i === index ? { ...l, roll: null, error: errorMessage(err) } : l,
        ),
      );
    }
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    const rollLines = rolls.filter((r) => r.code.trim());
    if (rollLines.length === 0) return toast.error(t("Add at least one roll"));
    const sizes =
      kind === "bulk"
        ? linesFromRows(colorRows)
        : orderLine.color.trim() && Number(orderLine.quantity) > 0
          ? [
              {
                color: orderLine.color.trim(),
                size: orderLine.size,
                quantity: Number(orderLine.quantity),
              },
            ]
          : [];
    setSaving(true);
    try {
      const created = await createCutting({
        kind,
        cutDate: header.cutDate,
        cutterName: header.cutterName || undefined,
        brandId: header.brandId,
        productType: header.productType || null,
        model: header.model,
        fabricType: header.fabricType || undefined,
        fabricColor: header.fabricColor || undefined,
        layers: header.layers ? Number(header.layers) : null,
        orderNumber: kind === "order" ? header.orderNumber : undefined,
        specialLength: header.specialLength || undefined,
        adjustments: header.adjustments || undefined,
        notes: header.notes || undefined,
        sizes,
        rolls: rollLines.map((r) => ({
          rollCode: toRollCode(r.code),
          issuedLength: Number(r.meters),
        })),
      });
      toast.success(`${created.code} ${t("created — fabric issued")}`);
      router.push(`/factory/cutting/${created.id}`);
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  const totalIssued =
    rolls.reduce(
      (sum, r) => sum + Math.round((Number(r.meters) || 0) * 100),
      0,
    ) / 100;

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <Panel
        title={
          kind === "bulk"
            ? "New bulk cutting (قصات الكميات)"
            : "New order cutting (قص الأوردرات)"
        }
      >
        <div className="mb-4 flex max-w-sm rounded-lg border border-slate-200 bg-white p-1">
          {(["bulk", "order"] as const).map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setKind(k)}
              className={`flex-1 rounded-md py-1.5 text-sm font-medium ${kind === k ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {t(k === "bulk" ? "Bulk cutting" : "Order cutting")}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Date">
            <Input
              required
              type="date"
              value={header.cutDate}
              onChange={(e) => set("cutDate", e.target.value)}
            />
          </Field>
          <Field label="Brand / client">
            <Select
              required
              value={header.brandId}
              onChange={(e) => set("brandId", e.target.value)}
            >
              <option value="">{t("Choose brand...")}</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Cutting employee">
            <Input
              value={header.cutterName}
              onChange={(e) => set("cutterName", e.target.value)}
            />
          </Field>
          <Field label="Product type">
            <Select
              value={header.productType}
              onChange={(e) => set("productType", e.target.value)}
            >
              <option value="">—</option>
              <option value="abaya">{t("Abaya")}</option>
              <option value="casual">{t("Casual")}</option>
            </Select>
          </Field>
          {kind === "order" ? (
            <Field
              label="Order number"
              hint="Linked to the brand's order when it exists."
            >
              <Input
                required
                value={header.orderNumber}
                onChange={(e) => set("orderNumber", e.target.value)}
              />
            </Field>
          ) : null}
          <Field label="Model / design">
            <DesignPicker
              required
              brandId={header.brandId}
              value={header.model}
              onChange={(value) => set("model", value)}
            />
          </Field>
          <Field label="Fabric type">
            <Input
              value={header.fabricType}
              onChange={(e) => set("fabricType", e.target.value)}
              placeholder={t("From the first roll")}
            />
          </Field>
          <Field label="Fabric color">
            <Input
              value={header.fabricColor}
              onChange={(e) => set("fabricColor", e.target.value)}
            />
          </Field>
          {kind === "bulk" ? (
            <Field label="Number of layers">
              <Input
                inputMode="numeric"
                value={header.layers}
                onChange={(e) =>
                  set("layers", e.target.value.replace(/[^0-9]/g, ""))
                }
              />
            </Field>
          ) : (
            <>
              <Field label="Special length">
                <Input
                  value={header.specialLength}
                  onChange={(e) => set("specialLength", e.target.value)}
                />
              </Field>
              <Field label="Adjustments">
                <Input
                  value={header.adjustments}
                  onChange={(e) => set("adjustments", e.target.value)}
                />
              </Field>
            </>
          )}
          <Field label="Notes" className="sm:col-span-2">
            <Input
              value={header.notes}
              onChange={(e) => set("notes", e.target.value)}
            />
          </Field>
        </div>
      </Panel>

      <Panel title="Fabric rolls issued">
        <RollOptions id="cutting-roll-options" />
        <div className="flex flex-col gap-2">
          {rolls.map((line, index) => (
            <div
              key={index}
              className="grid grid-cols-1 items-start gap-2 rounded-lg border border-slate-200 p-3 sm:grid-cols-[1fr_14rem_1fr_auto]"
            >
              <Input
                className="font-mono"
                list="cutting-roll-options"
                autoComplete="off"
                placeholder={t("Roll ID, fabric or colour")}
                value={line.code}
                onChange={(e) => {
                  const value = e.target.value;
                  setRolls((ls) =>
                    ls.map((l, i) => (i === index ? { ...l, code: value } : l)),
                  );
                  // Picked from the list (no scanner): load it straight away.
                  if (availableRolls.some((r) => r.rollCode === value))
                    void lookup(index, value);
                }}
                onBlur={(e) => void lookup(index, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void lookup(index, e.currentTarget.value);
                  }
                }}
              />
              <div className="flex gap-1.5">
                <Input
                  inputMode="decimal"
                  placeholder={t("Metres")}
                  value={line.meters}
                  onChange={(e) =>
                    setRolls((ls) =>
                      ls.map((l, i) =>
                        i === index
                          ? {
                              ...l,
                              meters: e.target.value.replace(/[^0-9.]/g, ""),
                            }
                          : l,
                      ),
                    )
                  }
                />
                <Button
                  type="button"
                  variant="outline"
                  className="h-10 shrink-0 px-2 text-xs"
                  disabled={!line.roll}
                  onClick={() =>
                    setRolls((ls) =>
                      ls.map((l, i) =>
                        i === index && l.roll
                          ? { ...l, meters: String(l.roll.onHandLength) }
                          : l,
                      ),
                    )
                  }
                >
                  {t("Whole roll")}
                </Button>
              </div>
              <div className="text-sm">
                {line.error ? (
                  <span className="text-rose-600">{line.error}</span>
                ) : line.roll ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <span>
                      {line.roll.fabricType}
                      {line.roll.color ? ` · ${line.roll.color}` : ""} —{" "}
                      {t("in store")}{" "}
                      <strong>{fmtM(line.roll.onHandLength)}</strong>
                    </span>
                    <RollStatusBadge status={line.roll.status} />
                    {Number(line.meters) > line.roll.onHandLength ? (
                      <span className="text-rose-600">
                        {t("More than available")}
                      </span>
                    ) : null}
                  </div>
                ) : (
                  <span className="text-slate-400">
                    {t("Roll details appear here")}
                  </span>
                )}
              </div>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="size-8"
                disabled={rolls.length === 1}
                onClick={() =>
                  setRolls((ls) => ls.filter((_, i) => i !== index))
                }
                aria-label={t("Remove roll")}
              >
                <Trash2 className="size-4 text-red-500" />
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() =>
                setRolls((ls) => [
                  ...ls,
                  { code: "", meters: "", roll: null, error: null },
                ])
              }
            >
              <Plus className="size-3.5" />
              {t("Add another roll")}
            </Button>
            <span className="text-sm text-slate-600">
              {t("Total issued")}:{" "}
              <strong className="tabular-nums">{fmtM(totalIssued)}</strong>
            </span>
          </div>
        </div>
      </Panel>

      <Panel
        title={kind === "bulk" ? "Pieces cut by color and size" : "Order piece"}
      >
        {kind === "bulk" ? (
          <SizeGrid rows={colorRows} onChange={setColorRows} />
        ) : (
          <div className="grid max-w-xl grid-cols-3 gap-3">
            <Field label="Color">
              <Input
                value={orderLine.color}
                onChange={(e) =>
                  setOrderLine((o) => ({ ...o, color: e.target.value }))
                }
              />
            </Field>
            <Field label="Size">
              <Select
                value={orderLine.size}
                onChange={(e) =>
                  setOrderLine((o) => ({
                    ...o,
                    size: e.target.value as GarmentSize,
                  }))
                }
              >
                {GARMENT_SIZES.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </Select>
            </Field>
            <Field label="Quantity">
              <Input
                inputMode="numeric"
                value={orderLine.quantity}
                onChange={(e) =>
                  setOrderLine((o) => ({
                    ...o,
                    quantity: e.target.value.replace(/[^0-9]/g, ""),
                  }))
                }
              />
            </Field>
          </div>
        )}
      </Panel>

      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving
            ? t("Saving...")
            : t("Create cutting operation & issue fabric")}
        </Button>
      </div>
    </form>
  );
}
