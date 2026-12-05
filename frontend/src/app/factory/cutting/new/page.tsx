import { CuttingForm } from "@/components/factory/fabric/CuttingForm";

/** /factory/cutting/new?kind=bulk|order&roll=ROLL-000123 */
export default async function NewCuttingPage({ searchParams }: { searchParams: Promise<{ kind?: string; roll?: string }> }) {
  const { kind, roll } = await searchParams;
  return <CuttingForm initialKind={kind === "order" ? "order" : "bulk"} initialRoll={roll} />;
}
