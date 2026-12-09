"use client";

import { useId } from "react";
import useSWR from "swr";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import {
  createBrandDesign,
  listBrandDesigns,
  listRolls,
  type Roll,
} from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { errorMessage, fmtM } from "./shared";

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

/** Model / design for a cut: the selected brand's designs to pick from, or type a new one and add it to that brand's list. */
export function DesignPicker({
  brandId,
  value,
  onChange,
  required,
}: {
  brandId: string;
  value: string;
  onChange: (value: string) => void;
  required?: boolean;
}) {
  const { t } = useLocale();
  const listId = useId();
  const { data: designs, mutate } = useSWR(
    brandId ? ["brand-designs", brandId] : null,
    () => listBrandDesigns(brandId),
  );
  const typed = value.trim();
  const known =
    !typed ||
    (designs ?? []).some((d) => d.name.toLowerCase() === typed.toLowerCase());

  async function add() {
    try {
      await createBrandDesign({ brandId, name: typed });
      await mutate();
      toast.success(t("Design added"));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  }

  return (
    <div className="flex flex-col gap-1">
      <div className="flex gap-1.5">
        <Input
          required={required}
          list={listId}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={
            brandId
              ? `${t("Search designs")} (${designs?.length ?? 0})`
              : t("Choose brand first")
          }
          autoComplete="off"
        />
        {brandId && !known ? (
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
      </div>
      <datalist id={listId}>
        {(designs ?? []).map((d) => (
          <option
            key={`${d.source}-${d.id}`}
            value={d.name}
            label={d.patternNumber ?? undefined}
          />
        ))}
      </datalist>
    </div>
  );
}
