"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { Roll } from "@/lib/fabric";
import { fmtM } from "./shared";

/**
 * The URL a roll's QR code encodes. Scanning it with any phone camera opens
 * the roll's page directly; the in-app scanner and the manual "Roll ID"
 * box accept the same URL or the bare roll ID. The URL is built from the
 * roll ID alone, so a reprinted label is identical to the original.
 */
export function rollQrValue(rollCode: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/factory/rolls/${rollCode}`;
}

export function RollQr({ rollCode, size = 120 }: { rollCode: string; size?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(rollQrValue(rollCode), { errorCorrectionLevel: "M", margin: 1, width: size * 2 })
      .then((url) => !cancelled && setSrc(url))
      .catch(() => !cancelled && setSrc(null));
    return () => {
      cancelled = true;
    };
  }, [rollCode, size]);
  // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL; next/image adds nothing here.
  return src ? <img src={src} alt={rollCode} width={size} height={size} style={{ width: size, height: size }} /> : <div style={{ width: size, height: size }} className="bg-slate-100" />;
}

/** One printable sticker: factory name, QR, roll ID (large, readable), fabric, colour, original length. */
export function RollLabel({ roll, factoryName }: { roll: Roll; factoryName: string }) {
  return (
    <div
      className="flex break-inside-avoid items-center gap-2 overflow-hidden rounded-md border border-slate-400 bg-white p-2 text-black"
      style={{ width: "70mm", height: "40mm" }}
      dir="rtl"
    >
      <RollQr rollCode={roll.rollCode} size={112} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 text-[11px] leading-tight">
        <p className="truncate font-semibold">{factoryName}</p>
        <p className="font-mono text-[15px] font-bold tracking-wide" dir="ltr">
          {roll.rollCode}
        </p>
        <p className="truncate">{roll.fabricType}</p>
        {roll.color ? <p className="truncate">{roll.color}</p> : null}
        <p className="font-semibold" dir="ltr">
          {fmtM(roll.originalLength)}
        </p>
        <p className="truncate text-[9px] text-slate-600" dir="ltr">
          INV {roll.invoiceNumber} · #{roll.rollNumber}
        </p>
      </div>
    </div>
  );
}
