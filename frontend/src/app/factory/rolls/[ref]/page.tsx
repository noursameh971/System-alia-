import { RollDetailView } from "@/components/factory/fabric/RollDetailView";

/** The page every roll's QR label opens: /factory/rolls/ROLL-000123. */
export default async function RollDetailPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  return <RollDetailView rollRef={decodeURIComponent(ref)} />;
}
