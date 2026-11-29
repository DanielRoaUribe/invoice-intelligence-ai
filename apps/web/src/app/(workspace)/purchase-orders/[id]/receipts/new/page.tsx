import type { Metadata } from "next";
import { Suspense } from "react";
import { ReceiptFormPage } from "../../../../../../components/purchase-orders/receipt-form-page";
import { LoadingBlock } from "../../../../../../components/ui";

export const metadata: Metadata = {
  title: "Registrar recepción · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ReceiptFormPage />
    </Suspense>
  );
}
