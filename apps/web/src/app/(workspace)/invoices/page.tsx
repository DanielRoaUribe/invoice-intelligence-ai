import type { Metadata } from "next";
import { Suspense } from "react";
import { InvoicesPage } from "../../../components/invoices/invoices-page";
import { LoadingBlock } from "../../../components/ui";

export const metadata: Metadata = {
  title: "Facturas · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <InvoicesPage />
    </Suspense>
  );
}
