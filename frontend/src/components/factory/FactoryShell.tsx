"use client";

import { useEffect, useState, type ComponentType, type ReactNode } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  ArrowLeftRight,
  BarChart3,
  Boxes,
  ClipboardCheck,
  ClipboardList,
  Factory,
  FileSpreadsheet,
  FileText,
  Handshake,
  LayoutDashboard,
  Layers,
  Menu,
  Package,
  QrCode,
  Receipt,
  Scissors,
  Settings,
  Truck,
  Wallet,
  Wrench,
} from "lucide-react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useLocale } from "@/context/LocaleContext";
import { WORKSPACE_PICKER, landingPathFor } from "@/lib/routing";
import { Spinner } from "@/components/ui/Spinner";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";

type NavItem = { href: string; label: string; icon: ComponentType<{ className?: string }> };

/** The Factory workspace's own navigation — grouped by stage of the workflow, like the brand workspace's sidebar. */
const NAV: { title: string; items: NavItem[] }[] = [
  { title: "Overview", items: [{ href: "/factory", label: "Dashboard", icon: LayoutDashboard }] },
  {
    title: "Fabrics & QR",
    items: [
      { href: "/factory/suppliers", label: "Suppliers", icon: Truck },
      { href: "/factory/invoices", label: "Purchase Invoices", icon: FileText },
      { href: "/factory/rolls", label: "Fabric Inventory", icon: Layers },
      { href: "/factory/scanner", label: "QR Scanner", icon: QrCode },
    ],
  },
  {
    title: "Cutting & Reconciliation",
    items: [
      { href: "/factory/cutting", label: "Cutting Operations", icon: Scissors },
      { href: "/factory/cutting/daily", label: "Daily Cutting Report", icon: ClipboardList },
      { href: "/factory/cutting/import", label: "Import Cutting Report", icon: FileSpreadsheet },
      { href: "/factory/reconciliation", label: "Scan Reconciliation", icon: ClipboardCheck },
    ],
  },
  {
    title: "Finished Goods & Brands",
    items: [
      { href: "/factory/production", label: "Production", icon: Factory },
      { href: "/factory/garments", label: "Finished Goods", icon: Package },
      { href: "/factory/brands", label: "Brand Accounts", icon: Handshake },
    ],
  },
  {
    title: "Factory Finance",
    items: [
      { href: "/factory/finance", label: "Finance Overview", icon: Wallet },
      { href: "/factory/accounting", label: "Expenses & Payments", icon: Receipt },
      { href: "/factory/fabric-reports", label: "Fabric Reports", icon: BarChart3 },
    ],
  },
  {
    title: "Manufacturing (BOM)",
    items: [
      { href: "/factory/materials", label: "Materials", icon: Boxes },
      { href: "/factory/boms", label: "Bill of Materials", icon: Wrench },
      { href: "/factory/work-orders", label: "Work Orders", icon: ClipboardList },
      { href: "/factory/reports", label: "Reports", icon: BarChart3 },
    ],
  },
  { title: "Factory Settings", items: [{ href: "/factory/settings", label: "Settings", icon: Settings }] },
];

const ALL_HREFS = NAV.flatMap((group) => group.items.map((item) => item.href));

/** The most specific link wins, so /factory/cutting/daily doesn't also light up "Cutting Operations". */
function activeHref(pathname: string): string {
  const matches = ALL_HREFS.filter((href) => (href === "/factory" ? pathname === "/factory" : pathname === href || pathname.startsWith(`${href}/`)));
  return matches.sort((a, b) => b.length - a.length)[0] ?? "/factory";
}

function LanguageToggle() {
  const { locale, setLocale, t } = useLocale();
  return (
    <div className="flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs font-medium" role="group" aria-label={t("Language")}>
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
  const { t } = useLocale();
  const current = activeHref(pathname);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 border-b border-slate-200 px-4 py-4">
        <span className="flex size-8 items-center justify-center rounded-lg bg-indigo-600 text-white">
          <Factory className="size-4" />
        </span>
        <p className="text-sm leading-tight font-semibold text-slate-900">{t("Factory & Manufacturing")}</p>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-3 [scrollbar-width:thin]">
        {NAV.map((group) => (
          <div key={group.title} className="mb-3">
            <p className="px-3 pb-1 text-[11px] font-semibold tracking-wide text-slate-400 uppercase">{t(group.title)}</p>
            {group.items.map((item) => {
              const active = current === item.href;
              const Icon = item.icon;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                    active ? "bg-indigo-50 text-indigo-700" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  <Icon className="size-4 shrink-0" />
                  {t(item.label)}
                </Link>
              );
            })}
          </div>
        ))}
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
  const { t } = useLocale();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const isAdmin = role === "admin";

  useEffect(() => {
    if (!isSessionLoading && role && !isAdmin) router.replace(landingPathFor(role, brandCode));
  }, [isSessionLoading, isAdmin, role, brandCode, router]);

  if (isSessionLoading || !isAdmin) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Spinner label="Redirecting..." />
      </div>
    );
  }

  const currentLabel = NAV.flatMap((g) => g.items).find((item) => item.href === activeHref(pathname))?.label ?? "Dashboard";

  return (
    <div className="flex min-h-screen bg-slate-50 print:block print:bg-white">
      <aside className="sticky top-0 hidden h-screen w-60 shrink-0 border-e border-slate-200 bg-white md:block print:hidden">
        <SidebarNav />
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/90 px-4 py-3 backdrop-blur md:hidden print:hidden">
          <button type="button" onClick={() => setDrawerOpen(true)} className="rounded-lg p-1.5 text-slate-700 hover:bg-slate-100" aria-label={t("Menu")}>
            <Menu className="size-5" />
          </button>
          <p className="truncate text-sm font-semibold text-slate-900">{t(currentLabel)}</p>
        </header>
        <main className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 sm:px-6 lg:py-8 print:max-w-none print:p-0">{children}</main>
      </div>

      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="start" className="max-w-[17rem] gap-0 p-0">
          <SheetTitle className="sr-only">{t("Factory & Manufacturing")}</SheetTitle>
          <SidebarNav onNavigate={() => setDrawerOpen(false)} />
        </SheetContent>
      </Sheet>
    </div>
  );
}
