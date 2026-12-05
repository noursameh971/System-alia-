"use client";

import { useEffect } from "react";
import Link from "next/link";
import useSWR from "swr";
import { Printer } from "lucide-react";
import { getFactorySettings, getRollsForLabels } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/EmptyState";
import { Loading, LoadError, Panel } from "./shared";
import { LabelPrintPortal } from "@/components/products/LabelPrintPortal";
import { LABEL_HEIGHT_IN, LABEL_WIDTH_IN } from "@/lib/labelDimensions";
import {
  clearLabelPrintPageStyle,
  setLabelPrintPageStyle,
} from "@/lib/labelPrintStyle";
import { RollLabel } from "./RollLabels";

/** A sheet of QR labels for an invoice's rolls or a hand-picked set. Reprinting produces the identical label — same roll ID, same QR. */
export function RollLabelSheet({
  invoiceId,
  rollIds,
}: {
  invoiceId?: string;
  rollIds?: string[];
}) {
  const { t } = useLocale();
  const { data, error, isLoading } = useSWR(
    ["roll-labels", invoiceId, rollIds?.join(",")],
    () => getRollsForLabels({ invoiceId, rollIds }),
  );
  const { data: settings } = useSWR("factory-settings", getFactorySettings);
  const factoryName = settings?.labelFactoryName ?? "Factory";

  // Same as the brand inventory batch print: the thermal label page size is active while this sheet is open.
  useEffect(() => {
    setLabelPrintPageStyle();
    return () => clearLabelPrintPageStyle();
  }, []);

  return (
    <Panel
      title="Roll QR labels"
      actions={
        <Button
          size="sm"
          onClick={() => window.print()}
          disabled={!data?.length}
        >
          <Printer className="size-3.5" />
          {t("Print labels")}
        </Button>
      }
    >
      <p className="mb-4 text-xs text-slate-500 print:hidden">
        {data?.length
          ? `${data.length} ${t("labels")} · ${LABEL_WIDTH_IN}in × ${LABEL_HEIGHT_IN}in · `
          : ""}
        {t("Factory name on labels")}: <strong>{factoryName}</strong> —{" "}
        <Link
          href="/factory/settings"
          className="text-indigo-700 hover:underline"
        >
          {t("change in Factory Settings")}
        </Link>
      </p>
      {isLoading ? (
        <Loading />
      ) : error ? (
        <LoadError error={error} />
      ) : !data?.length ? (
        <EmptyState
          title={t("No rolls selected")}
          description={t(
            "Open an invoice or the fabric inventory and choose rolls to print.",
          )}
        />
      ) : (
        <>
          <div className="flex flex-wrap justify-center gap-3">
            {data.map((roll) => (
              <RollLabel key={roll.id} roll={roll} factoryName={factoryName} />
            ))}
          </div>
          <LabelPrintPortal>
            {data.map((roll, index) => (
              <RollLabel
                key={roll.id}
                roll={roll}
                factoryName={factoryName}
                breakAfter={index < data.length - 1}
              />
            ))}
          </LabelPrintPortal>
        </>
      )}
    </Panel>
  );
}
