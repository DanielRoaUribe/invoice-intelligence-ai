import type { Metadata } from "next";
import { Suspense } from "react";
import { PurchaseOrderDetailPage } from "../../../../components/purchase-orders/purchase-order-detail-page";
import { LoadingBlock } from "../../../../components/ui";

export const metadata: Metadata = {
  title: "Orden de compra · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <PurchaseOrderDetailPage />
    </Suspense>
  );
}
