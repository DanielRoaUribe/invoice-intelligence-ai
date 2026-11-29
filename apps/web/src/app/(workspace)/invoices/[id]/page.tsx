import type { Metadata } from "next";
import { Suspense } from "react";
import { InvoiceDetailPage } from "../../../../components/invoices/invoice-detail-page";
import { LoadingBlock } from "../../../../components/ui";

export const metadata: Metadata = {
  title: "Factura · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <InvoiceDetailPage />
    </Suspense>
  );
}
