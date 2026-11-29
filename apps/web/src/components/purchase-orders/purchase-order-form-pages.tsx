"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { getPurchaseOrder } from "../../lib/api/purchase-orders";
import { useAuth } from "../../lib/auth/auth-context";
import { useResource } from "../../lib/use-resource";
import { EmptyState, PageHeader, ResourceView, buttonClass } from "../ui";
import { PurchaseOrderForm } from "./purchase-order-form";

function ReadOnlyNotice({ backHref }: { backHref: string }) {
  return (
    <EmptyState
      action={
        <Link className={buttonClass("secondary")} href={backHref}>
          Volver
        </Link>
      }
      description="Tu rol es de solo lectura, por lo que no puedes crear ni editar órdenes."
      title="Acción no disponible"
    />
  );
}

export function NewPurchaseOrderPage() {
  const { canWrite } = useAuth();
  return (
    <>
      <PageHeader
        description="Crea la orden en borrador y emítela cuando esté lista. Los totales los calcula el servidor."
        eyebrow="Compras"
        title="Nueva orden de compra"
      />
      {canWrite ? <PurchaseOrderForm /> : <ReadOnlyNotice backHref="/purchase-orders" />}
    </>
  );
}

export function EditPurchaseOrderPage() {
  const { id } = useParams<{ id: string }>();
  const { canWrite } = useAuth();
  const order = useResource((client) => getPurchaseOrder(client, id), `po:${id}`);

  return (
    <>
      <p className="mb-3 text-sm">
        <Link className="font-medium text-indigo-700 hover:underline" href={`/purchase-orders/${id}`}>
          ← Volver a la orden
        </Link>
      </p>
      <ResourceView onRetry={order.reload} state={order.state}>
        {(po) => (
          <>
            <PageHeader
              description="Solo las órdenes en borrador permiten editar todas sus líneas."
              eyebrow={po.orderNumber}
              title="Editar orden de compra"
            />
            {canWrite && po.allowedActions.includes("EDIT") ? (
              <PurchaseOrderForm order={po} />
            ) : (
              <EmptyState
                action={
                  <Link className={buttonClass("secondary")} href={`/purchase-orders/${po.id}`}>
                    Volver a la orden
                  </Link>
                }
                description="La orden ya no está en borrador, o es una orden importada de solo lectura."
                title="Esta orden no se puede editar"
              />
            )}
          </>
        )}
      </ResourceView>
    </>
  );
}
