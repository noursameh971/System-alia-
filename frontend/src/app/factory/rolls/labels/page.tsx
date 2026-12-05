import { RollLabelSheet } from "@/components/factory/fabric/RollLabelSheet";

/** /factory/rolls/labels?invoice=<id> or ?ids=<id>,<id> — printable QR label sheet. */
export default async function RollLabelsPage({ searchParams }: { searchParams: Promise<{ invoice?: string; ids?: string }> }) {
  const { invoice, ids } = await searchParams;
  return <RollLabelSheet invoiceId={invoice} rollIds={ids ? ids.split(",").filter(Boolean) : undefined} />;
}
