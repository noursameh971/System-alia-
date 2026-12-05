"use client";

import { useState } from "react";
import useSWR from "swr";
import { Printer } from "lucide-react";
import { getFactorySettings, type Roll } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { clearLabelPrintPageStyle, setLabelPrintPageStyle } from "@/lib/labelPrintStyle";
import { LabelPrintPortal } from "@/components/products/LabelPrintPortal";
import { RollLabel } from "./RollLabels";

function nextFrames(count: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (left: number) => (left <= 0 ? resolve() : requestAnimationFrame(() => step(left - 1)));
    step(count);
  });
}

/**
 * One click straight to the print dialog for this roll's QR sticker — the same
 * flow as the brand inventory VariantPrintButton: the label is portaled into
 * the print-only root and the thermal `@page` size is set only for this print.
 */
export function RollPrintButton({ roll }: { roll: Roll }) {
  const { t } = useLocale();
  const { data: settings } = useSWR("factory-settings", getFactorySettings);
  const [printing, setPrinting] = useState(false);

  async function handleClick() {
    if (printing) return;
    setPrinting(true);
    // The QR SVG is generated asynchronously after mount; give it a few frames to paint.
    await nextFrames(4);
    setLabelPrintPageStyle();
    const cleanup = () => {
      clearLabelPrintPageStyle();
      setPrinting(false);
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.print();
  }

  return (
    <>
      <Button variant="ghost" size="icon" className="size-8" onClick={() => void handleClick()} disabled={printing} aria-label={`${t("Print label")} ${roll.rollCode}`} title={t("Print label")}>
        <Printer className="size-4" />
      </Button>
      {printing ? (
        <LabelPrintPortal>
          <RollLabel roll={roll} factoryName={settings?.labelFactoryName ?? "Factory"} />
        </LabelPrintPortal>
      ) : null}
    </>
  );
}
