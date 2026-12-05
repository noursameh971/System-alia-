"use client";

import { useEffect, useState } from "react";
import QRCode from "qrcode";
import type { Roll } from "@/lib/fabric";
import { LABEL_HEIGHT_IN, LABEL_WIDTH_IN } from "@/lib/labelDimensions";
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

export function RollQr({
  rollCode,
  size = 120,
}: {
  rollCode: string;
  size?: number;
}) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(rollQrValue(rollCode), {
      errorCorrectionLevel: "M",
      margin: 1,
      width: size * 2,
    })
      .then((url) => !cancelled && setSrc(url))
      .catch(() => !cancelled && setSrc(null));
    return () => {
      cancelled = true;
    };
  }, [rollCode, size]);
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element -- a generated data: URL; next/image adds nothing here.
    <img
      src={src}
      alt={rollCode}
      width={size}
      height={size}
      style={{ width: size, height: size }}
    />
  ) : (
    <div style={{ width: size, height: size }} className="bg-slate-100" />
  );
}

/**
 * The QR as an inline SVG at a fixed *physical* size (inches), the same
 * approach the brand inventory BarcodeImage uses: the vector is drawn 1:1 at
 * label size, so a thermal print head never has to rescale a bitmap.
 */
function RollQrSvg({ rollCode, sizeIn }: { rollCode: string; sizeIn: number }) {
  const [svg, setSvg] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toString(rollQrValue(rollCode), {
      type: "svg",
      errorCorrectionLevel: "M",
      margin: 1,
    })
      .then((markup) => !cancelled && setSvg(markup))
      .catch(() => !cancelled && setSvg(null));
    return () => {
      cancelled = true;
    };
  }, [rollCode]);
  return (
    <div
      className="shrink-0 [&>svg]:block [&>svg]:size-full"
      style={{ width: `${sizeIn}in`, height: `${sizeIn}in` }}
      role="img"
      aria-label={rollCode}
      // The markup is generated locally by the qrcode library from the roll ID.
      dangerouslySetInnerHTML={svg ? { __html: svg } : undefined}
    />
  );
}

/**
 * One thermal sticker for a fabric roll, the exact physical size, padding,
 * type scale and print behaviour of the brand inventory sticker
 * (BarcodeStickerLabel): LABEL_WIDTH_IN x LABEL_HEIGHT_IN, border-box, the
 * `barcode-sticker` class so it never splits across two labels, and
 * `breakAfter` to put each roll on its own label in a batch.
 */
export function RollLabel({
  roll,
  factoryName,
  breakAfter = false,
}: {
  roll: Roll;
  factoryName: string;
  breakAfter?: boolean;
}) {
  const qrIn = LABEL_HEIGHT_IN - 0.3;
  return (
    <div
      style={{
        width: `${LABEL_WIDTH_IN}in`,
        height: `${LABEL_HEIGHT_IN}in`,
        padding: "0.15in",
        gap: "0.12in",
      }}
      className={`barcode-sticker box-border flex shrink-0 items-center overflow-hidden border border-dashed border-slate-300 bg-white text-slate-900 print:border-none print:text-black ${breakAfter ? "print:break-after-page" : ""}`}
      dir="rtl"
    >
      <RollQrSvg rollCode={roll.rollCode} sizeIn={qrIn} />
      <div
        className="flex min-w-0 flex-1 flex-col justify-center"
        style={{ gap: "0.05in" }}
      >
        <p
          className="w-full truncate font-semibold"
          style={{ fontSize: "0.13in", lineHeight: 1.1 }}
        >
          {factoryName}
        </p>
        <p
          className="w-full truncate font-mono font-bold"
          style={{ fontSize: "0.2in", lineHeight: 1 }}
          dir="ltr"
        >
          {roll.rollCode}
        </p>
        <p
          className="w-full truncate font-semibold"
          style={{ fontSize: "0.16in", lineHeight: 1.1 }}
        >
          {roll.fabricType}
          {roll.color ? ` · ${roll.color}` : ""}
        </p>
        <p
          className="w-full truncate"
          style={{ fontSize: "0.12in", lineHeight: 1.1 }}
        >
          {roll.supplierName}
        </p>
        <p
          className="w-full truncate"
          style={{ fontSize: "0.12in", lineHeight: 1.1 }}
          dir="ltr"
        >
          INV {roll.invoiceNumber} · #{roll.rollNumber}
        </p>
        <p
          className="w-full truncate font-bold"
          style={{ fontSize: "0.16in", lineHeight: 1 }}
          dir="ltr"
        >
          {fmtM(roll.onHandLength)}{" "}
          <span className="font-normal" style={{ fontSize: "0.11in" }}>
            / {fmtM(roll.originalLength)}
          </span>
        </p>
      </div>
    </div>
  );
}
