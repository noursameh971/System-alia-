"use client";

import { useRouter } from "next/navigation";
import { InvoiceEditor, emptyDraft } from "@/components/factory/fabric/InvoiceEditor";
import { Panel } from "@/components/factory/fabric/shared";

export default function NewInvoicePage() {
  const router = useRouter();
  return (
    <Panel title="New purchase invoice" subtitle="Enter each roll's measurements. Totals are calculated for you; every roll gets its own permanent roll ID and QR code.">
      <InvoiceEditor initial={emptyDraft()} onSaved={(id) => router.push(`/factory/invoices/${id}`)} />
    </Panel>
  );
}
