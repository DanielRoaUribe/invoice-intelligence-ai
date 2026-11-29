import type { Metadata } from "next";
import { Suspense } from "react";
import { EditPurchaseOrderPage } from "../../../../../components/purchase-orders/purchase-order-form-pages";
import { LoadingBlock } from "../../../../../components/ui";

export const metadata: Metadata = {
  title: "Editar orden de compra · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <EditPurchaseOrderPage />
    </Suspense>
  );
}
