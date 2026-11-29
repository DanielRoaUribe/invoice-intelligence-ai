import type { Metadata } from "next";
import { Suspense } from "react";
import { PurchaseOrdersPage } from "../../../components/purchase-orders/purchase-orders-page";
import { LoadingBlock } from "../../../components/ui";

export const metadata: Metadata = {
  title: "Órdenes de compra · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <PurchaseOrdersPage />
    </Suspense>
  );
}
