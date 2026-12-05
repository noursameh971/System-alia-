"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { toast } from "sonner";
import { Download, Plus, Upload } from "lucide-react";
import { downloadCuttingReportTemplate } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { errorMessage } from "./shared";

const VIEWS = [
  { href: "/factory/cutting", en: "Cutting entries", ar: "عمليات القص" },
  {
    href: "/factory/cutting/daily",
    en: "Daily cutting report",
    ar: "سجل القص اليومي",
  },
] as const;

/**
 * The top of the "Cutting & Daily Reports" tab: every cutting action in one
 * place (new bulk cut, new order cut, Excel template, upload the daily
 * report), then a switch between the cutting entries and the daily report.
 */
export function CuttingToolbar() {
  const pathname = usePathname();
  const { t, locale } = useLocale();
  return (
    <div className="flex flex-col gap-3 print:hidden">
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-white/90 p-3 shadow-sm">
        <Link href="/factory/cutting/new?kind=bulk">
          <Button size="sm">
            <Plus className="size-3.5" />
            {t("New bulk cut")}
          </Button>
        </Link>
        <Link href="/factory/cutting/new?kind=order">
          <Button size="sm" variant="outline">
            <Plus className="size-3.5" />
            {t("New order cut")}
          </Button>
        </Link>
        <span className="mx-1 hidden h-6 w-px bg-slate-200 sm:block" />
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void downloadCuttingReportTemplate().catch((err) =>
              toast.error(errorMessage(err)),
            )
          }
        >
          <Download className="size-3.5" />
          {t("Download Excel template")}
        </Button>
        <Link href="/factory/cutting/import">
          <Button size="sm" variant="outline">
            <Upload className="size-3.5" />
            {locale === "ar"
              ? "رفع تقرير القص اليومي"
              : "Upload daily cutting report"}
          </Button>
        </Link>
      </div>
      <div className="flex rounded-lg border border-slate-200 bg-white p-1 sm:w-fit">
        {VIEWS.map((view) => {
          const active = pathname === view.href;
          return (
            <Link
              key={view.href}
              href={view.href}
              aria-current={active ? "page" : undefined}
              className={`flex-1 rounded-md px-4 py-1.5 text-center text-sm font-medium whitespace-nowrap ${active ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
            >
              {locale === "ar" ? view.ar : view.en}
            </Link>
          );
        })}
      </div>
    </div>
  );
}
