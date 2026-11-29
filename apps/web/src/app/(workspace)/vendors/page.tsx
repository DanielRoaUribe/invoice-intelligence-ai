import type { Metadata } from "next";
import { Suspense } from "react";
import { VendorsPage } from "../../../components/vendors/vendors-page";
import { LoadingBlock } from "../../../components/ui";

export const metadata: Metadata = {
  title: "Proveedores · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <VendorsPage />
    </Suspense>
  );
}
