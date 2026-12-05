import { CuttingDetailView } from "@/components/factory/fabric/CuttingDetailView";

export default async function CuttingDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <CuttingDetailView cuttingId={id} />;
}
