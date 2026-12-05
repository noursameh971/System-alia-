"use client";

import { useState, type FormEvent } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import {
  getFactorySettings,
  updateFactorySettings,
  type FactorySettings,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Field,
  Loading,
  LoadError,
  Panel,
  errorMessage,
} from "@/components/factory/fabric/shared";

type Form = Record<
  Exclude<
    keyof FactorySettings,
    | "updatedAt"
    | "includeWasteInCost"
    | "autoChargeOnDelivery"
    | "labelFactoryName"
  >,
  string
> & {
  includeWasteInCost: boolean;
  autoChargeOnDelivery: boolean;
  labelFactoryName: string;
};

const toForm = (s: FactorySettings): Form => ({
  markupPercent: String(s.markupPercent),
  rateAbaya: String(s.rateAbaya),
  rateCasual: String(s.rateCasual),
  rateDefault: String(s.rateDefault),
  lowStockMeters: String(s.lowStockMeters),
  varianceToleranceMeters: String(s.varianceToleranceMeters),
  includeWasteInCost: s.includeWasteInCost,
  autoChargeOnDelivery: s.autoChargeOnDelivery,
  labelFactoryName: s.labelFactoryName,
});

export default function FactorySettingsPage() {
  const { locale, setLocale } = useLocale();
  const { data, error, isLoading, mutate } = useSWR(
    "factory-settings",
    getFactorySettings,
  );

  return (
    <div className="flex flex-col gap-6">
      <Panel title="Language">
        <div className="flex max-w-sm rounded-lg border border-slate-200 bg-white p-1">
          {(
            [
              { value: "en", label: "English" },
              { value: "ar", label: "العربية" },
            ] as const
          ).map((option) => (
            <button
              key={option.value}
              type="button"
              onClick={() => setLocale(option.value)}
              className={`flex-1 rounded-md py-2 text-sm font-medium ${locale === option.value ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {option.label}
            </button>
          ))}
        </div>
      </Panel>

      {isLoading ? (
        <Loading />
      ) : error || !data ? (
        <LoadError error={error} />
      ) : (
        <SettingsForm
          key={data.updatedAt}
          initial={data}
          onSaved={() => void mutate()}
        />
      )}
    </div>
  );
}

function SettingsForm({
  initial,
  onSaved,
}: {
  initial: FactorySettings;
  onSaved: () => void;
}) {
  const { t } = useLocale();
  const [form, setForm] = useState<Form>(toForm(initial));
  const [saving, setSaving] = useState(false);
  const set = <K extends keyof Form>(key: K, value: Form[K]) =>
    setForm((f) => ({ ...f, [key]: value }));
  const numeric = (v: string) => v.replace(/[^0-9.]/g, "");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updateFactorySettings({
        markupPercent: Number(form.markupPercent) || 0,
        rateAbaya: Number(form.rateAbaya) || 0,
        rateCasual: Number(form.rateCasual) || 0,
        rateDefault: Number(form.rateDefault) || 0,
        lowStockMeters: Number(form.lowStockMeters) || 0,
        varianceToleranceMeters: Number(form.varianceToleranceMeters) || 0,
        includeWasteInCost: form.includeWasteInCost,
        autoChargeOnDelivery: form.autoChargeOnDelivery,
        labelFactoryName: form.labelFactoryName,
      });
      toast.success(t("Settings saved"));
      onSaved();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-6">
      <Panel title="Finished-piece pricing">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Manufacturing rate — Abaya (EGP / piece)">
            <Input
              inputMode="decimal"
              value={form.rateAbaya}
              onChange={(e) => set("rateAbaya", numeric(e.target.value))}
            />
          </Field>
          <Field label="Manufacturing rate — Casual (EGP / piece)">
            <Input
              inputMode="decimal"
              value={form.rateCasual}
              onChange={(e) => set("rateCasual", numeric(e.target.value))}
            />
          </Field>
          <Field label="Manufacturing rate — other (EGP / piece)">
            <Input
              inputMode="decimal"
              value={form.rateDefault}
              onChange={(e) => set("rateDefault", numeric(e.target.value))}
            />
          </Field>
          <Field label="Factory markup (%)">
            <Input
              inputMode="decimal"
              value={form.markupPercent}
              onChange={(e) => set("markupPercent", numeric(e.target.value))}
            />
          </Field>
        </div>
        <div className="mt-4 flex flex-col gap-2 text-sm">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-indigo-600"
              checked={form.includeWasteInCost}
              onChange={(e) => set("includeWasteInCost", e.target.checked)}
            />
            {t("Include fabric waste (هالك) in the piece cost")}
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              className="size-4 accent-indigo-600"
              checked={form.autoChargeOnDelivery}
              onChange={(e) => set("autoChargeOnDelivery", e.target.checked)}
            />
            {t(
              "Charge the brand automatically when finished pieces are delivered",
            )}
          </label>
        </div>
      </Panel>

      <Panel title="Labels, alerts and reconciliation">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="Factory name on QR labels">
            <Input
              value={form.labelFactoryName}
              onChange={(e) => set("labelFactoryName", e.target.value)}
            />
          </Field>
          <Field label="Low-stock alert below (metres)">
            <Input
              inputMode="decimal"
              value={form.lowStockMeters}
              onChange={(e) => set("lowStockMeters", numeric(e.target.value))}
            />
          </Field>
          <Field label="Reconciliation tolerance (metres)">
            <Input
              inputMode="decimal"
              value={form.varianceToleranceMeters}
              onChange={(e) =>
                set("varianceToleranceMeters", numeric(e.target.value))
              }
            />
          </Field>
        </div>
      </Panel>

      <div className="flex justify-end">
        <Button type="submit" disabled={saving}>
          {saving ? t("Saving...") : t("Save settings")}
        </Button>
      </div>
    </form>
  );
}
