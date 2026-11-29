"use client";

import InvoiceDocumentsPanel from "../app/invoice-documents-panel";
import { useAuth } from "../lib/auth/auth-context";
import { PageHeader } from "./ui";

/**
 * Mounts the existing document panel (upload, extraction, review, confirm and
 * reprocess) unchanged, inside the shared shell and with the shared session.
 */
export function DocumentsPage() {
  const { session, canWrite } = useAuth();
  if (!session) {
    return null;
  }
  return (
    <>
      <PageHeader
        description="Carga facturas en PDF o XML, revisa los datos extraídos y confírmalas. Al confirmar puedes asociarlas a una orden de compra."
        eyebrow="Cuentas por pagar"
        title="Documentos"
      />
      <InvoiceDocumentsPanel
        accessToken={session.token}
        canManage={canWrite}
        onInvoiceConfirmed={() => undefined}
      />
    </>
  );
}
