"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { ArrowRightLeft, Flag, MapPin, Printer, Ruler, Scissors, TriangleAlert } from "lucide-react";
import { issueRollToCutting, listOpenCutting, markRollDamage, moveRoll, recountRoll, setRollStatus, type Roll, type RollStatus } from "@/lib/fabric";
import { useLocale } from "@/context/LocaleContext";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, errorMessage, fmtM } from "./shared";

type Action = "issue" | "recount" | "damage" | "move" | "status" | null;

/** The things an authorised user can do to a scanned/opened roll. Every one is recorded with the user and time. */
export function RollActions({ roll, onChanged }: { roll: Roll; onChanged: () => void }) {
  const { t } = useLocale();
  const [action, setAction] = useState<Action>(null);
  const blocked = roll.status === "damaged" || roll.status === "under_review";

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => setAction("issue")} disabled={roll.onHandLength <= 0 || blocked} title={blocked ? t("Clear the damaged / under review status first") : undefined}>
          <Scissors className="size-3.5" />
          {t("Issue to cutting")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAction("recount")}>
          <Ruler className="size-3.5" />
          {t("Record remaining (recount)")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAction("move")}>
          <MapPin className="size-3.5" />
          {t("Move")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAction("status")}>
          <Flag className="size-3.5" />
          {t("Set status")}
        </Button>
        <Button size="sm" variant="outline" onClick={() => setAction("damage")} disabled={roll.onHandLength <= 0}>
          <TriangleAlert className="size-3.5" />
          {t("Write off damage")}
        </Button>
        <Link href={`/factory/rolls/labels?ids=${roll.id}`}>
          <Button size="sm" variant="ghost">
            <Printer className="size-3.5" />
            {t("Reprint label")}
          </Button>
        </Link>
      </div>
      {action === "issue" ? <IssueDialog roll={roll} onClose={() => setAction(null)} onDone={onChanged} /> : null}
      {action === "recount" ? <RecountDialog roll={roll} onClose={() => setAction(null)} onDone={onChanged} /> : null}
      {action === "damage" ? <DamageDialog roll={roll} onClose={() => setAction(null)} onDone={onChanged} /> : null}
      {action === "move" ? <MoveDialog roll={roll} onClose={() => setAction(null)} onDone={onChanged} /> : null}
      {action === "status" ? <StatusDialog roll={roll} onClose={() => setAction(null)} onDone={onChanged} /> : null}
    </>
  );
}

function ActionDialog({
  title,
  description,
  onClose,
  onSubmit,
  submitLabel,
  children,
}: {
  title: string;
  description?: string;
  onClose: () => void;
  onSubmit: () => Promise<void>;
  submitLabel: string;
  children: ReactNode;
}) {
  const { t } = useLocale();
  const [saving, setSaving] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await onSubmit();
      onClose();
    } catch (err) {
      toast.error(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !saving && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{t(title)}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form onSubmit={submit} className="flex flex-col gap-3">
          {children}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t("Cancel")}
            </Button>
            <Button type="submit" disabled={saving}>
              {saving ? t("Saving...") : t(submitLabel)}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

const numeric = (value: string) => value.replace(/[^0-9.]/g, "");

function IssueDialog({ roll, onClose, onDone }: { roll: Roll; onClose: () => void; onDone: () => void }) {
  const { t } = useLocale();
  const { data: open } = useSWR("open-cutting", listOpenCutting);
  const [cuttingId, setCuttingId] = useState("");
  const [mode, setMode] = useState<"full" | "partial">("full");
  const [meters, setMeters] = useState(String(roll.onHandLength));
  return (
    <ActionDialog
      title="Issue to cutting"
      description={`${roll.rollCode} · ${t("in store")}: ${fmtM(roll.onHandLength)}`}
      onClose={onClose}
      submitLabel="Confirm issue"
      onSubmit={async () => {
        if (!cuttingId) throw new Error(t("Choose a cutting operation"));
        await issueRollToCutting(cuttingId, roll.rollCode, mode === "full" ? roll.onHandLength : Number(meters));
        toast.success(`${fmtM(meters)} ${t("issued")}`);
        onDone();
      }}
    >
      <Field label="Cutting operation" hint="Only operations still open on the cutting floor. Start a new one from Cutting Operations.">
        <Select value={cuttingId} onChange={(e) => setCuttingId(e.target.value)} required>
          <option value="">{t("Choose...")}</option>
          {(open ?? []).map((op) => (
            <option key={op.id} value={op.id}>
              {op.code} — {op.model} — {op.brandName} ({op.cutDate})
            </option>
          ))}
        </Select>
      </Field>
      <div className="flex rounded-lg border border-slate-200 bg-white p-1">
        {(["full", "partial"] as const).map((m) => (
          <button
            key={m}
            type="button"
            onClick={() => setMode(m)}
            className={`flex-1 rounded-md py-1.5 text-sm font-medium ${mode === m ? "bg-indigo-600 text-white" : "text-slate-600 hover:bg-slate-100"}`}
          >
            {t(m === "full" ? "Whole roll" : "Part of the roll")}
          </button>
        ))}
      </div>
      {mode === "full" ? (
        <p className="text-sm text-slate-600">
          {t("All")} {fmtM(roll.onHandLength)} {t("go to cutting. Whatever is left after cutting (الفضلة) is entered when the cut is reconciled and goes back on this same roll.")}
        </p>
      ) : (
        <>
          <Field label="Metres issued" hint="The rest stays on this roll in the store, under the same QR.">
            <Input required inputMode="decimal" value={meters} onChange={(e) => setMeters(numeric(e.target.value))} />
          </Field>
          {Number(meters) > roll.onHandLength ? (
            <p className="text-sm text-rose-600">{t("More than this roll holds — it will be refused.")}</p>
          ) : Number(meters) > 0 ? (
            <p className="text-sm text-slate-600">
              {t("Stays on the roll")}: <strong className="tabular-nums">{fmtM(Math.round((roll.onHandLength - Number(meters)) * 100) / 100)}</strong>
            </p>
          ) : null}
        </>
      )}
      <Link href={`/factory/cutting/new?roll=${roll.rollCode}`} className="text-sm text-indigo-700 hover:underline">
        {t("Or start a new cutting operation with this roll →")}
      </Link>
    </ActionDialog>
  );
}

function RecountDialog({ roll, onClose, onDone }: { roll: Roll; onClose: () => void; onDone: () => void }) {
  const { t } = useLocale();
  const [counted, setCounted] = useState(String(roll.onHandLength));
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      title="Record remaining fabric"
      description={`${t("System says")} ${fmtM(roll.onHandLength)} ${t("in store. Enter what is physically on the roll.")}`}
      onClose={onClose}
      submitLabel="Save count"
      onSubmit={async () => {
        await recountRoll(roll.id, Number(counted), reason);
        toast.success(t("Count recorded"));
        onDone();
      }}
    >
      <Field label="Metres on the roll now">
        <Input required inputMode="decimal" value={counted} onChange={(e) => setCounted(numeric(e.target.value))} />
      </Field>
      <Field label="Reason">
        <Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t("Physical stock count")} />
      </Field>
    </ActionDialog>
  );
}

function DamageDialog({ roll, onClose, onDone }: { roll: Roll; onClose: () => void; onDone: () => void }) {
  const { t } = useLocale();
  const [meters, setMeters] = useState("");
  const [reason, setReason] = useState("");
  return (
    <ActionDialog
      title="Write off damaged fabric"
      onClose={onClose}
      submitLabel="Write off"
      onSubmit={async () => {
        await markRollDamage(roll.id, Number(meters), reason);
        toast.success(t("Damage recorded"));
        onDone();
      }}
    >
      <Field label="Damaged metres">
        <Input required inputMode="decimal" value={meters} onChange={(e) => setMeters(numeric(e.target.value))} />
      </Field>
      <Field label="Reason">
        <Input required minLength={3} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
    </ActionDialog>
  );
}

function MoveDialog({ roll, onClose, onDone }: { roll: Roll; onClose: () => void; onDone: () => void }) {
  const { t } = useLocale();
  const [location, setLocation] = useState(roll.location);
  return (
    <ActionDialog
      title="Move roll"
      onClose={onClose}
      submitLabel="Move"
      onSubmit={async () => {
        await moveRoll(roll.id, location);
        toast.success(t("Location updated"));
        onDone();
      }}
    >
      <Field label="New location" hint="e.g. Store A / Shelf 3">
        <Input required value={location} onChange={(e) => setLocation(e.target.value)} />
      </Field>
      <p className="flex items-center gap-1.5 text-xs text-slate-500">
        <ArrowRightLeft className="size-3.5" />
        {t("From")}: {roll.location}
      </p>
    </ActionDialog>
  );
}

function StatusDialog({ roll, onClose, onDone }: { roll: Roll; onClose: () => void; onDone: () => void }) {
  const { t } = useLocale();
  const [status, setStatus] = useState<RollStatus>(roll.status === "reserved" || roll.status === "damaged" || roll.status === "under_review" ? "available" : "reserved");
  const [note, setNote] = useState("");
  return (
    <ActionDialog
      title="Set roll status"
      description={t("Movement statuses (issued, consumed, returned) are set automatically.")}
      onClose={onClose}
      submitLabel="Save status"
      onSubmit={async () => {
        await setRollStatus(roll.id, status, note || undefined);
        toast.success(t("Status updated"));
        onDone();
      }}
    >
      <Field label="Status">
        <Select value={status} onChange={(e) => setStatus(e.target.value as RollStatus)}>
          <option value="available">{t("Clear flag (back to normal)")}</option>
          <option value="reserved">{t("Reserved")}</option>
          <option value="under_review">{t("Under review")}</option>
          <option value="damaged">{t("Damaged")}</option>
        </Select>
      </Field>
      <Field label="Note">
        <Input value={note} onChange={(e) => setNote(e.target.value)} />
      </Field>
    </ActionDialog>
  );
}
