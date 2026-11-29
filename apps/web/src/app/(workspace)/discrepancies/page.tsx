import type { Metadata } from "next";
import { Suspense } from "react";
import { DiscrepanciesPage } from "../../../components/discrepancies/discrepancies-page";
import { LoadingBlock } from "../../../components/ui";

export const metadata: Metadata = {
  title: "Discrepancias · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <DiscrepanciesPage />
    </Suspense>
  );
}
