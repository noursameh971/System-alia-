"use client";

import { useMemo, useState } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import {
  createBrandDesign,
  listBrandDesigns,
  listRolls,
  type BrandDesign,
  type Roll,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, fmtM } from "./shared";
import { normalizeSearch } from "./StockTakeSummary";

/** Rolls that can still be issued: fabric left and not flagged damaged / under review. */
export function useAvailableRolls(): Roll[] {
  const { data } = useSWR("fabric-rolls-available", () => listRolls());
  return (data ?? []).filter(
    (r) =>
      r.onHandLength > 0 &&
      r.status !== "damaged" &&
      r.status !== "under_review",
  );
}

/** A searchable list of available rolls for an <input list>: type a code, fabric or colour and pick — no scanner needed. */
export function RollOptions({ id }: { id: string }) {
  const rolls = useAvailableRolls();
  return (
    <datalist id={id}>
      {rolls.map((r) => (
        <option
          key={r.id}
          value={r.rollCode}
          label={`${r.fabricType}${r.color ? ` · ${r.color}` : ""} · ${fmtM(r.onHandLength)}`}
        />
      ))}
    </datalist>
  );
}

/** Model / design picker: the selected brand's designs with their model numbers, searchable by name or number; a new name can be added to the brand's list. */
export function DesignPicker({
  brandId,
  value,
  onChange,
  required,
}: {
  brandId: string;
  value: string;
  onChange: (name: string, code: string | null) => void;
  required?: boolean;
}) {
  const { t } = useLocale();
  const { data: designs, mutate } = useSWR(
    brandId ? ["brand-designs", brandId] : null,
    () => listBrandDesigns(brandId),
  );
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const typed = value.trim();
  const query = normalizeSearch(typed);
  const exact = (designs ?? []).find(
    (d) => d.name.toLowerCase() === typed.toLowerCase(),
  );
  const matches = useMemo(
    () =>
      (designs ?? [])
        .filter(
          (d) =>
            !query ||
            normalizeSearch(d.name).includes(query) ||
            (d.code ?? "")
              .toLowerCase()
              .replace(/^#/, "")
              .includes(query.replace(/^#/, "")),
        )
        .slice(0, 50),
    [designs, query],
  );

  function pick(design: BrandDesign) {
    onChange(design.name, design.code);
    setOpen(false);
  }

  async function add() {
    try {
      const created = await createBrandDesign({ brandId, name: typed });
      await mutate();
      onChange(created.name, created.code);
      toast.success(t("Design added"));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="relative flex gap-1.5">
      <Input
        required={required}
        value={value}
        disabled={!brandId}
        role="combobox"
        aria-expanded={open}
        aria-autocomplete="list"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onChange={(e) => {
          const name = e.target.value;
          const match = (designs ?? []).find(
            (d) => d.name.toLowerCase() === name.trim().toLowerCase(),
          );
          onChange(name, match?.code ?? null);
          setOpen(true);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (!open || !matches.length) return;
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((i) => Math.min(i + 1, matches.length - 1));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((i) => Math.max(i - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            pick(matches[Math.min(active, matches.length - 1)]!);
          } else if (e.key === "Escape") setOpen(false);
        }}
        placeholder={
          brandId
            ? `${t("Name or model number")} (${designs?.length ?? 0})`
            : t("Choose brand first")
        }
        autoComplete="off"
      />
      {brandId && typed && !exact ? (
        <Button
          type="button"
          size="icon"
          variant="outline"
          className="size-10 shrink-0"
          onClick={() => void add()}
          title={t("Add as a new design")}
          aria-label={t("Add as a new design")}
        >
          <Plus className="size-4" />
        </Button>
      ) : null}
      {open && brandId && matches.length ? (
        <ul
          role="listbox"
          className="absolute inset-x-0 top-full z-30 mt-1 max-h-64 overflow-auto rounded-lg border border-slate-200 bg-white py-1 shadow-lg"
        >
          {matches.map((d, index) => (
            <li
              key={`${d.source}-${d.id}`}
              role="option"
              aria-selected={index === active}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(d);
              }}
              onMouseEnter={() => setActive(index)}
              className={`flex cursor-pointer items-center justify-between gap-3 px-3 py-1.5 text-sm ${index === active ? "bg-indigo-50 text-indigo-800" : "text-slate-700"}`}
            >
              <span className="truncate">{d.name}</span>
              {d.code ? (
                <span
                  className="shrink-0 font-mono text-xs text-slate-500"
                  dir="ltr"
                >
                  #{d.code}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
