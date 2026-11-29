import type { Metadata } from "next";
import { Suspense } from "react";
import { DocumentsPage } from "../../../components/documents-page";
import { LoadingBlock } from "../../../components/ui";

export const metadata: Metadata = {
  title: "Documentos · Invoice Intelligence AI",
};

export default function Page() {
  return (
    <Suspense fallback={<LoadingBlock />}>
      <DocumentsPage />
    </Suspense>
  );
}
