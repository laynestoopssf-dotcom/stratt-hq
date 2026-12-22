import { Suspense } from "react";
import { KdpStudioView } from "@/components/kdp/KdpStudioView";

export default function KdpPage() {
  return (
    <Suspense>
      <KdpStudioView />
    </Suspense>
  );
}
