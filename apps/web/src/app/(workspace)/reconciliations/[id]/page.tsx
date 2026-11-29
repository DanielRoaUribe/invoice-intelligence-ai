import type { Metadata } from "next";
import { Suspense } from "react";
import { ReconciliationPage } from "../../../../components/reconciliations/reconciliation-page";
import { LoadingBlock } from "../../../../components/ui";

export const metadata: Metadata = {
  title: "Conciliación · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <ReconciliationPage />
    </Suspense>
  );
}
