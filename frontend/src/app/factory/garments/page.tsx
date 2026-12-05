"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Truck, Wrench } from "lucide-react";
import {
  adjustGarments,
  deliverGarments,
  getFactorySettings,
  listGarments,
  type Filters,
  type GarmentStockLine,
} from "@/lib/fabric";
import { formatPrice } from "@/lib/formatPrice";
import { useLocale } from "@/context/LocaleContext";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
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
  Field,
  FilterBar,
  Loading,
  LoadError,
  Panel,
  errorMessage,
  todayCairo,
} from "@/components/factory/fabric/shared";

export default function GarmentsPage() {
  const { t } = useLocale();
  const [filters, setFilters] = useState<Filters>({});
  const { data, error, isLoading, mutate } = useSWR(
    ["fabric-garments", filters],
    () => listGarments(filters),
  );
  const [action, setAction] = useState<{
    kind: "deliver" | "adjust";
    line: GarmentStockLine;
  } | null>(null);

  // Grouped per brand: each brand's finished stock is separate.
  const byBrand = useMemo(() => {
    const map = new Map<string, GarmentStockLine[]>();
    for (const line of data ?? [])
      map.set(line.brandName, [...(map.get(line.brandName) ?? []), line]);
    return [...map.entries()];
  }, [data]);

  return (
    <Panel title="Finished Goods">
      <FilterBar
        value={filters}
        onChange={setFilters}
        show={["brand", "color"]}
      />
      {isLoading ? (
        <Loading />
      ) : error ? (
        <LoadError error={error} />
      ) : byBrand.length === 0 ? (
        <EmptyState
          title={t("No finished garments yet")}
          description={t(
            "Pieces moved to Completed in Production appear here.",
          )}
        />
      ) : (
        <div className="flex flex-col gap-6">
          {byBrand.map(([brand, lines]) => (
            <div key={brand}>
              <div className="mb-2 flex items-center gap-2">
                <Badge variant="brand">{brand}</Badge>
                <span className="text-sm text-slate-600">
                  {lines.reduce((s, l) => s + l.quantity, 0)} {t("in stock")} ·{" "}
                  {lines.reduce((s, l) => s + l.delivered, 0)} {t("delivered")}{" "}
                  · {t("Stock value")}{" "}
                  {formatPrice(
                    lines.reduce((s, l) => s + l.stockValue * 100, 0) / 100,
                  )}
                </span>
              </div>
              <div className="overflow-hidden rounded-xl border border-slate-200">
                <Table>
                  <TableHeader>
                    <TableRow className="hover:bg-transparent">
                      <TableHead>{t("Model")}</TableHead>
                      <TableHead>{t("Fabric")}</TableHead>
                      <TableHead>{t("Color")}</TableHead>
                      <TableHead>{t("Size")}</TableHead>
                      <TableHead className="text-end">
                        {t("In stock")}
                      </TableHead>
                      <TableHead className="text-end">
                        {t("Delivered")}
                      </TableHead>
                      <TableHead className="text-end">
                        {t("Unit cost")}
                      </TableHead>
                      <TableHead className="text-end">
                        {t("Brand price")}
                      </TableHead>
                      <TableHead className="text-end">{t("Actions")}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {lines.map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className="font-medium">
                          {line.model}
                        </TableCell>
                        <TableCell>{line.fabricType}</TableCell>
                        <TableCell>{line.color}</TableCell>
                        <TableCell>{line.size}</TableCell>
                        <TableCell className="text-end font-semibold tabular-nums">
                          {line.quantity}
                        </TableCell>
                        <TableCell className="text-end tabular-nums text-slate-500">
                          {line.delivered}
                        </TableCell>
                        <TableCell className="text-end tabular-nums">
                          {formatPrice(line.unitCost)}
                        </TableCell>
                        <TableCell className="text-end font-medium tabular-nums">
                          {formatPrice(line.unitPrice)}
                        </TableCell>
                        <TableCell className="text-end">
                          <div className="flex justify-end gap-1">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs"
                              disabled={line.quantity === 0}
                              onClick={() =>
                                setAction({ kind: "deliver", line })
                              }
                            >
                              <Truck className="size-3.5" />
                              {t("Deliver")}
                            </Button>
                            <Button
                              size="icon"
                              variant="ghost"
                              className="size-7"
                              onClick={() =>
                                setAction({ kind: "adjust", line })
                              }
                              aria-label={t("Adjust")}
                            >
                              <Wrench className="size-3.5" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </div>
          ))}
        </div>
      )}
      {action ? (
        <StockDialog
          {...action}
          onClose={() => setAction(null)}
          onDone={() => void mutate()}
        />
      ) : null}
    </Panel>
  );
}

function StockDialog({
  kind,
  line,
  onClose,
  onDone,
}: {
  kind: "deliver" | "adjust";
  line: GarmentStockLine;
  onClose: () => void;
  onDone: () => void;
}) {
  const { t } = useLocale();
  const [quantity, setQuantity] = useState(
    kind === "deliver" ? String(line.quantity) : "",
  );
  const [unitPrice, setUnitPrice] = useState(String(line.unitPrice));
  const [deliveryDate, setDeliveryDate] = useState(todayCairo());
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const { data: settings } = useSWR("factory-settings", getFactorySettings);
  const value = Number(quantity);
  const amount =
    (Math.round((Number(unitPrice) || 0) * 100) *
      (Number.isInteger(value) ? value : 0)) /
    100;
  const valid =
    kind === "deliver"
      ? Number.isInteger(value) && value > 0 && value <= line.quantity
      : Number.isInteger(value) && value !== 0 && notes.trim().length >= 3;
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>
            {t(kind === "deliver" ? "Deliver to brand" : "Adjust stock")}
          </DialogTitle>
          <DialogDescription>
            {line.brandName} — {line.model} · {line.color} / {line.size} ·{" "}
            {line.quantity} {t("in stock")}
          </DialogDescription>
        </DialogHeader>
        <Field
          label={kind === "deliver" ? "Pieces delivered" : "Change (+ or −)"}
        >
          <Input
            inputMode="numeric"
            value={quantity}
            onChange={(e) =>
              setQuantity(
                e.target.value.replace(
                  kind === "deliver" ? /[^0-9]/g : /[^0-9-]/g,
                  "",
                ),
              )
            }
          />
        </Field>
        {kind === "deliver" ? (
          <>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Price per piece (EGP)">
                <Input
                  inputMode="decimal"
                  value={unitPrice}
                  onChange={(e) =>
                    setUnitPrice(e.target.value.replace(/[^0-9.]/g, ""))
                  }
                />
              </Field>
              <Field label="Delivery date">
                <Input
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                />
              </Field>
            </div>
            <div className="rounded-lg bg-indigo-50/70 px-3 py-2 text-sm">
              {settings?.autoChargeOnDelivery === false
                ? t(
                    "Automatic charging is off in Factory Settings — no charge will be added.",
                  )
                : `${t("Charged to")} ${line.brandName}:`}{" "}
              {settings?.autoChargeOnDelivery === false ? null : (
                <strong className="tabular-nums">{formatPrice(amount)}</strong>
              )}
            </div>
          </>
        ) : null}
        <Field label={kind === "deliver" ? "Notes" : "Reason"}>
          <Input value={notes} onChange={(e) => setNotes(e.target.value)} />
        </Field>
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("Cancel")}
          </Button>
          <Button
            disabled={saving || !valid}
            onClick={async () => {
              setSaving(true);
              try {
                if (kind === "deliver") {
                  const result = await deliverGarments({
                    stockId: line.id,
                    quantity: value,
                    unitPrice: Number(unitPrice) || 0,
                    deliveryDate,
                    notes: notes || undefined,
                  });
                  if (result.charged)
                    toast.success(
                      `${line.brandName} ${t("charged")} ${formatPrice(result.amount)}`,
                    );
                } else await adjustGarments(line.id, value, notes);
                toast.success(t("Saved"));
                onDone();
                onClose();
              } catch (err) {
                toast.error(errorMessage(err));
              } finally {
                setSaving(false);
              }
            }}
          >
            {t(kind === "deliver" ? "Deliver" : "Save adjustment")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
