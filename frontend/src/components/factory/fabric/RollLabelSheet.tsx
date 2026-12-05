"use client";

import { useSyncExternalStore } from "react";
import useSWR from "swr";
import { Printer } from "lucide-react";
import { getRollsForLabels } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/EmptyState";
import { Field, Loading, LoadError, Panel } from "./shared";
import { RollLabel } from "./RollLabels";

const FACTORY_NAME_KEY = "factory-label-name";
const DEFAULT_FACTORY_NAME = "Factory";
const nameListeners = new Set<() => void>();

function readSavedName(): string {
  try {
    return localStorage.getItem(FACTORY_NAME_KEY) || DEFAULT_FACTORY_NAME;
  } catch {
    // Private mode / blocked storage: keep the default.
    return DEFAULT_FACTORY_NAME;
  }
}

function saveName(value: string) {
  try {
    localStorage.setItem(FACTORY_NAME_KEY, value);
  } catch {
    // Not critical — the name just won't be remembered.
  }
  nameListeners.forEach((listener) => listener());
}

function subscribeName(listener: () => void) {
  nameListeners.add(listener);
  return () => nameListeners.delete(listener);
}

/** A sheet of QR labels for an invoice's rolls or a hand-picked set. Reprinting produces the identical label — same roll ID, same QR. */
export function RollLabelSheet({ invoiceId, rollIds }: { invoiceId?: string; rollIds?: string[] }) {
  const { t } = useLocale();
  const { data, error, isLoading } = useSWR(["roll-labels", invoiceId, rollIds?.join(",")], () => getRollsForLabels({ invoiceId, rollIds }));
  const factoryName = useSyncExternalStore(subscribeName, readSavedName, () => DEFAULT_FACTORY_NAME);
  const rename = saveName;

  return (
    <Panel
      title="Roll QR labels"
      subtitle="Each label is permanently tied to its roll ID. Reprinting a lost label prints the same QR — no new roll is created."
      actions={
        <Button size="sm" onClick={() => window.print()} disabled={!data?.length}>
          <Printer className="size-3.5" />
          {t("Print labels")}
        </Button>
      }
    >
      <div className="mb-4 max-w-xs print:hidden">
        <Field label="Factory name on labels">
          <Input value={factoryName} onChange={(e) => rename(e.target.value)} />
        </Field>
      </div>
      {isLoading ? (
        <Loading />
      ) : error ? (
        <LoadError error={error} />
      ) : !data?.length ? (
        <EmptyState title={t("No rolls selected")} description={t("Open an invoice or the fabric inventory and choose rolls to print.")} />
      ) : (
        <div className="factory-print flex flex-wrap gap-3 print:gap-2">
          {data.map((roll) => (
            <RollLabel key={roll.id} roll={roll} factoryName={factoryName} />
          ))}
        </div>
      )}
    </Panel>
  );
}
