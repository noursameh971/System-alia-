"use client";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  Factory,
  Handshake,
  LayoutDashboard,
  Layers,
  Menu,
  Scissors,
  Settings,
  Wallet,
} from "lucide-react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useLocale } from "@/context/LocaleContext";
import { WORKSPACE_PICKER, landingPathFor } from "@/lib/routing";
import { Spinner } from "@/components/ui/Spinner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

type Label = { en: string; ar: string };
/** A link inside a section. `match` lists every route prefix that belongs to it (its own href is always included). */
type Tab = Label & {
  href: string;
  match?: string[];
  pills?: (Label & { href: string; match?: string[] })[];
};
type Section = Label & {
  href: string;
  icon: ComponentType<{ className?: string }>;
  tabs: Tab[];
};

/**
 * The Factory workspace's six sections. Every existing page still exists at
 * its own URL — the sidebar only lists the sections, and each section shows
 * its pages as sub-tabs above the content.
 */
const SECTIONS: Section[] = [
  {
    en: "Dashboard",
    ar: "لوحة التحكم",
    href: "/factory",
    icon: LayoutDashboard,
    tabs: [],
  },
  {
    en: "Fabrics & QR",
    ar: "الأقمشة والـ QR",
    href: "/factory/rolls",
    icon: Layers,
    tabs: [
      // The scanner and the supplier accounts keep their own URLs but live inside these two tabs.
      {
        en: "Rolls & QR",
        ar: "الأثواب والباركود",
        href: "/factory/rolls",
        match: ["/factory/scanner"],
      },
      {
        en: "Invoices & Suppliers",
        ar: "الفواتير والموردون",
        href: "/factory/invoices",
        match: ["/factory/suppliers"],
      },
    ],
  },
  {
    en: "Cutting & Reconciliation",
    ar: "القص والمطابقة",
    href: "/factory/cutting",
    icon: Scissors,
    tabs: [
      // Cutting entries, the daily report and the report import/upload all live under /factory/cutting/*.
      {
        en: "Cutting & Daily Reports",
        ar: "القص والتقارير",
        href: "/factory/cutting",
      },
      {
        en: "Scan Reconciliation",
        ar: "مطابقة المسح",
        href: "/factory/reconciliation",
      },
    ],
  },
  {
    en: "Finished Goods & Brands",
    ar: "المنتجات والبراندات",
    href: "/factory/finished-goods",
    icon: Handshake,
    tabs: [
      {
        en: "Brand Accounts — Noori & Alia",
        ar: "حسابات البراندات",
        href: "/factory/finished-goods",
        match: ["/factory/brands"],
      },
      {
        en: "Production & Finished Goods",
        ar: "الإنتاج والمنتجات التامة",
        href: "/factory/production",
        match: ["/factory/garments"],
        pills: [
          { en: "Production", ar: "الإنتاج", href: "/factory/production" },
          {
            en: "Finished goods",
            ar: "المنتجات التامة",
            href: "/factory/garments",
          },
        ],
      },
    ],
  },
  {
    en: "Factory Finance",
    ar: "مالية المصنع",
    href: "/factory/finance",
    icon: Wallet,
    tabs: [
      {
        en: "Financial Overview",
        ar: "النظرة المالية",
        href: "/factory/finance",
      },
      {
        en: "Expenses & Supplier Payments",
        ar: "المصروفات والمدفوعات",
        href: "/factory/accounting",
      },
      { en: "Reports", ar: "التقارير", href: "/factory/fabric-reports" },
    ],
  },
  {
    en: "Settings",
    ar: "الإعدادات",
    href: "/factory/settings",
    icon: Settings,
    tabs: [],
  },
];

const covers = (pathname: string, prefix: string) =>
  prefix === "/factory"
    ? pathname === "/factory"
    : pathname === prefix || pathname.startsWith(`${prefix}/`);

/** Longest matching prefix wins, so /factory/cutting/import is "Import", not "Cutting Operations". */
function bestMatch<T extends { href: string; match?: string[] }>(
  items: T[],
  pathname: string,
): T | undefined {
  let best: T | undefined;
  let bestLength = -1;
  for (const item of items) {
    for (const prefix of [item.href, ...(item.match ?? [])]) {
      if (covers(pathname, prefix) && prefix.length > bestLength) {
        best = item;
        bestLength = prefix.length;
      }
    }
  }
  return best;
}

/** The section and sub-tab a URL belongs to. Pages outside the six sections (e.g. the legacy BOM screens) highlight nothing. */
function locate(pathname: string): { section?: Section; tab?: Tab } {
  if (pathname === "/factory") return { section: SECTIONS[0] };
  const entries: {
    section: Section;
    tab?: Tab;
    href: string;
    match?: string[];
  }[] = SECTIONS.flatMap((section) => [
    { section, href: section.href },
    ...section.tabs.map((tab) => ({
      section,
      tab,
      href: tab.href,
      match: tab.match,
    })),
  ]);
  const hit = bestMatch(entries, pathname);
  if (!hit) return {};
  return {
    section: hit.section,
    tab:
      hit.tab ?? hit.section.tabs.find((tab) => tab.href === hit.section.href),
  };
}

function LanguageToggle() {
  const { locale, setLocale, t } = useLocale();
  return (
    <div
      className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium"
      role="group"
      aria-label={t("Language")}
    >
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
          className={`flex-1 rounded-md px-2 py-1 ${locale === option.value ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const { t, locale } = useLocale();
  const current = locate(pathname).section;
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-4">
        <span className="flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
          <Factory className="size-4" />
        </span>
        <p className="text-sm leading-tight font-semibold text-slate-900">
          {t("Factory & Manufacturing")}
        </p>
      </div>
      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto px-3 py-3">
        {SECTIONS.map((section) => {
          const active = current === section;
          const Icon = section.icon;
          return (
            <Link
              key={section.href}
              href={section.href}
              onClick={onNavigate}
              aria-current={active ? "page" : undefined}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors ${
                active
                  ? "bg-indigo-50 text-indigo-700"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              <Icon className="size-4 shrink-0" />
              {locale === "ar" ? section.ar : section.en}
            </Link>
          );
        })}
      </nav>
      <div className="flex flex-col gap-2 border-t border-slate-200 p-3">
        <LanguageToggle />
        <Link
          href={WORKSPACE_PICKER}
          onClick={onNavigate}
          className="flex items-center justify-center gap-2 rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white transition hover:bg-slate-700"
        >
          <ArrowLeftRight className="size-4" />
          {t("Workspaces")}
        </Link>
      </div>
    </div>
  );
}

/** The current section's pages as tabs above the content (plus pills for a tab that holds two pages). */
function SectionTabs({ section, tab }: { section: Section; tab?: Tab }) {
  const pathname = usePathname();
  const { locale } = useLocale();
  const name = (label: Label) => (locale === "ar" ? label.ar : label.en);
  const pill = tab?.pills ? bestMatch(tab.pills, pathname) : undefined;
  return (
    <div className="flex flex-col gap-2 print:hidden">
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 [scrollbar-width:none]">
        {section.tabs.map((item) => {
          const active = item === tab;
          return (
            <Link
              key={item.href}
              href={item.href}
              aria-current={active ? "page" : undefined}
              className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium whitespace-nowrap transition-colors ${
                active
                  ? "border-indigo-600 text-indigo-700"
                  : "border-transparent text-slate-500 hover:border-slate-300 hover:text-slate-800"
              }`}
            >
              {name(item)}
            </Link>
          );
        })}
      </div>
      {tab?.pills ? (
        <div className="flex flex-wrap gap-1.5">
          {tab.pills.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              aria-current={item === pill ? "page" : undefined}
              className={`rounded-full px-3 py-1 text-xs font-medium ${item === pill ? "bg-indigo-600 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200 hover:bg-slate-100"}`}
            >
              {name(item)}
            </Link>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Standalone chrome for every /factory page: a grouped left sidebar on
 * desktop (a slide-in drawer on phones), with its own language switch so
 * nobody has to go back to a brand workspace to change it. Admin-only, like
 * the whole Factory module.
 */
export function FactoryShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const { role, brandCode, isLoading: isSessionLoading } = useCurrentUser();
  const { t, locale } = useLocale();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const isAdmin = role === "admin";

  useEffect(() => {
    if (!isSessionLoading && role && !isAdmin)
      router.replace(landingPathFor(role, brandCode));
  }, [isSessionLoading, isAdmin, role, brandCode, router]);

  if (isSessionLoading || !isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner label="Redirecting..." />
      </div>
    );
  }

  const { section, tab } = locate(pathname);
  const currentLabel = section
    ? locale === "ar"
      ? section.ar
      : section.en
    : t("Factory & Manufacturing");

  return (
    <div className="flex min-h-screen bg-slate-50 print:block print:bg-white">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-e border-slate-200 bg-white md:block print:hidden">
        <SidebarNav />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur md:hidden print:hidden">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-100"
            aria-label={t("Menu")}
          >
            <Menu className="size-5" />
          </button>
          <p className="truncate text-sm font-semibold text-slate-900">
            {currentLabel}
          </p>
        </header>
        <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8 print:max-w-none print:p-0">
          {section?.tabs.length ? (
            <SectionTabs section={section} tab={tab} />
          ) : null}
          {children}
        </main>
      </div>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="start" className="max-w-[17rem] gap-0 p-0">
          <SheetTitle className="sr-only">
            {t("Factory & Manufacturing")}
          </SheetTitle>
          <SidebarNav onNavigate={() => setDrawerOpen(false)} />
        </SheetContent>
      </Sheet>
    </div>
  );
}
