import type { Metadata } from "next";
import { Suspense } from "react";
import { VendorDetailPage } from "../../../../components/vendors/vendor-detail-page";
import { LoadingBlock } from "../../../../components/ui";

export const metadata: Metadata = {
  title: "Proveedor · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <VendorDetailPage />
    </Suspense>
  );
}
