"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Camera, CameraOff, ScanLine } from "lucide-react";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Panel } from "./shared";
import { RollDetailView } from "./RollDetailView";
import { RollOptions, useAvailableRolls } from "./Pickers";

// The browser's built-in QR reader (Chrome/Edge on Android, desktop Chrome; not iOS Safari yet).
interface DetectedBarcode {
  rawValue: string;
}
interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<DetectedBarcode[]>;
}
type BarcodeDetectorCtor = new (options: {
  formats: string[];
}) => BarcodeDetectorLike;

/** Accepts what a label encodes (the roll page URL) or a bare / typed roll ID. */
function toRollRef(value: string): string {
  const trimmed = value.trim();
  const fromUrl = /\/factory\/rolls\/([^/?#\s]+)/i.exec(trimmed);
  return decodeURIComponent(fromUrl ? fromUrl[1]! : trimmed).toUpperCase();
}

/**
 * Scan or type a roll ID and see the roll (with its actions) right below.
 * `page` is the standalone scanner; `inline` is the compact bar at the top of Fabric Inventory.
 */
export function RollScanner({
  variant = "page",
}: {
  variant?: "page" | "inline";
}) {
  const { t } = useLocale();
  const [manual, setManual] = useState("");
  const [rollRef, setRollRef] = useState<string | null>(null);
  const [scanKey, setScanKey] = useState(0);
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const supported =
    typeof window !== "undefined" && "BarcodeDetector" in window;

  const open = useCallback((value: string) => {
    const ref = toRollRef(value);
    if (!ref) return;
    setRollRef(ref);
    // Re-scanning the same roll re-fetches it, so the updated status shows.
    setScanKey((k) => k + 1);
  }, []);

  const stopCamera = useCallback(() => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOn(false);
  }, []);

  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    (async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
        });
        if (cancelled)
          return stream.getTracks().forEach((track) => track.stop());
        streamRef.current = stream;
        const video = videoRef.current!;
        video.srcObject = stream;
        await video.play();
        const Detector = (
          window as unknown as { BarcodeDetector: BarcodeDetectorCtor }
        ).BarcodeDetector;
        const detector = new Detector({ formats: ["qr_code", "code_128"] });
        const tick = async () => {
          if (cancelled) return;
          try {
            const codes = await detector.detect(video);
            if (codes[0]?.rawValue) {
              open(codes[0].rawValue);
              if (navigator.vibrate) navigator.vibrate(80);
              stopCamera();
              return;
            }
          } catch {
            // A frame that can't be read yet — try the next one.
          }
          timer = setTimeout(() => void tick(), 250);
        };
        void tick();
      } catch (err) {
        setCameraError(
          err instanceof Error ? err.message : "Camera unavailable",
        );
        setCameraOn(false);
      }
    })();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [cameraOn, open, stopCamera]);

  useEffect(() => stopCamera, [stopCamera]);

  const availableRolls = useAvailableRolls();
  const typeOrPick = (value: string) => {
    // Picking a roll from the list (no scanner) opens it at once.
    if (availableRolls.some((r) => r.rollCode === value)) {
      open(value);
      setManual("");
    } else setManual(value);
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    open(manual);
    setManual("");
  }

  const toggleCamera = () =>
    cameraOn ? stopCamera() : (setCameraError(null), setCameraOn(true));
  const video = cameraOn ? (
    <div className="relative overflow-hidden rounded-xl bg-black">
      <video
        ref={videoRef}
        className="aspect-[4/3] max-h-[50vh] w-full object-cover"
        playsInline
        muted
      />
      <div className="pointer-events-none absolute inset-8 rounded-xl border-2 border-white/70" />
    </div>
  ) : null;

  if (variant === "inline") {
    // One slim bar: scan box, Open, camera toggle. The camera view and the scanned roll open below it.
    return (
      <div className="flex flex-col gap-3">
        <form
          onSubmit={submit}
          className="flex items-center gap-2 rounded-xl border border-slate-200/80 bg-white/90 p-2 shadow-sm"
        >
          <div className="relative flex-1">
            <ScanLine className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
            <Input
              autoFocus
              value={manual}
              onChange={(e) => typeOrPick(e.target.value)}
              list="scanner-roll-options"
              placeholder={t("Scan, or type a roll ID, fabric or colour")}
              className="h-10 ps-9 font-mono"
              autoCapitalize="characters"
              autoComplete="off"
              aria-label={t("Roll ID")}
            />
          </div>
          <Button type="submit" className="h-10" disabled={!manual.trim()}>
            {t("Open")}
          </Button>
          {supported ? (
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="size-10"
              onClick={toggleCamera}
              aria-label={cameraOn ? t("Stop camera") : t("Scan with camera")}
              title={cameraOn ? t("Stop camera") : t("Scan with camera")}
            >
              {cameraOn ? (
                <CameraOff className="size-4" />
              ) : (
                <Camera className="size-4" />
              )}
            </Button>
          ) : null}
        </form>
        <RollOptions id="scanner-roll-options" />
        {cameraError ? (
          <p className="text-sm text-rose-600">{cameraError}</p>
        ) : null}
        {video}
        {rollRef ? (
          <RollDetailView key={scanKey} rollRef={rollRef} compact />
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-4xl flex-col gap-6">
      <Panel title="QR Scanner">
        <div className="flex flex-col gap-4">
          {supported ? (
            <div className="flex flex-col gap-3">
              {video}
              <Button
                type="button"
                size="default"
                className="h-12 text-base"
                variant={cameraOn ? "outline" : "default"}
                onClick={toggleCamera}
              >
                {cameraOn ? (
                  <CameraOff className="size-5" />
                ) : (
                  <Camera className="size-5" />
                )}
                {cameraOn ? t("Stop camera") : t("Scan with camera")}
              </Button>
            </div>
          ) : (
            <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              {t(
                "This browser can't read QR codes from the camera. Scan the label with your phone's camera app (it opens the roll directly), use a USB/Bluetooth scanner below, or type the roll ID.",
              )}
            </p>
          )}
          {cameraError ? (
            <p className="text-sm text-rose-600">{cameraError}</p>
          ) : null}

          <form onSubmit={submit} className="flex gap-2">
            <div className="relative flex-1">
              <ScanLine className="pointer-events-none absolute start-3 top-1/2 size-5 -translate-y-1/2 text-slate-400" />
              <Input
                autoFocus
                value={manual}
                onChange={(e) => typeOrPick(e.target.value)}
                list="scanner-roll-options"
                placeholder={t(
                  "Roll ID, e.g. ROLL-000123 (or scan with a USB scanner)",
                )}
                className="h-12 ps-10 font-mono text-base"
                autoCapitalize="characters"
                autoComplete="off"
              />
            </div>
            <Button
              type="submit"
              className="h-12 px-5"
              disabled={!manual.trim()}
            >
              {t("Open")}
            </Button>
          </form>
          <RollOptions id="scanner-roll-options" />
        </div>
      </Panel>

      {rollRef ? (
        <RollDetailView key={scanKey} rollRef={rollRef} compact />
      ) : null}
    </div>
  );
}
