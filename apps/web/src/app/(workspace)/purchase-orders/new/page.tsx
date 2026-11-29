import type { Metadata } from "next";
import { Suspense } from "react";
import { NewPurchaseOrderPage } from "../../../../components/purchase-orders/purchase-order-form-pages";
import { LoadingBlock } from "../../../../components/ui";

export const metadata: Metadata = {
  title: "Nueva orden de compra · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <NewPurchaseOrderPage />
    </Suspense>
  );
}
