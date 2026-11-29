"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { listPurchaseOrders } from "../../lib/api/purchase-orders";
import { getVendor } from "../../lib/api/vendors";
import { useAuth } from "../../lib/auth/auth-context";
import { formatDate, formatMoney } from "../../lib/format";
import { useResource } from "../../lib/use-resource";
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  PageHeader,
  ResourceView,
  StatusBadge,
  TableWrap,
  Td,
  Th,
  buttonClass,
} from "../ui";
import { VendorDialog } from "./vendor-dialog";

function Detail({ label, value }: { label: string; value: string | null }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className="mt-1 text-sm text-slate-900">{value || "—"}</dd>
    </div>
  );
}

export function VendorDetailPage() {
  const { id } = useParams<{ id: string }>();
  const { canWrite } = useAuth();
  const [editing, setEditing] = useState(false);
  const [saved, setSaved] = useState(false);
  const vendor = useResource((client) => getVendor(client, id), `vendor:${id}`);
  const orders = useResource(
    (client) => listPurchaseOrders(client, { page: 1, pageSize: 10, vendorId: id }),
    `vendor-orders:${id}`,
  );

  return (
    <>
      <p className="mb-3 text-sm">
        <Link className="font-medium text-indigo-700 hover:underline" href="/vendors">
          ← Proveedores
        </Link>
      </p>
      <ResourceView onRetry={vendor.reload} state={vendor.state}>
        {(value) => (
          <>
            <PageHeader
              actions={
                canWrite && !value.readOnly ? (
                  <button
                    className={buttonClass("secondary")}
                    onClick={() => setEditing(true)}
                    type="button"
                  >
                    Editar proveedor
                  </button>
                ) : undefined
              }
              description={value.taxIdentifier ? `NIT ${value.taxIdentifier}` : undefined}
              eyebrow="Proveedor"
              title={value.name}
            />
            {saved && (
              <div className="mb-4">
                <Alert tone="success">Cambios guardados.</Alert>
              </div>
            )}
            {value.readOnly && (
              <div className="mb-4">
                <Alert tone="info">
                  Este proveedor fue importado por el ETL y es de solo lectura.
                </Alert>
              </div>
            )}
            <Card title="Datos del proveedor">
              <dl className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
                <Detail label="NIT" value={value.taxIdentifier} />
                <Detail label="País" value={value.countryCode} />
                <Detail label="Ciudad" value={value.city} />
                <Detail label="Correo" value={value.email} />
                <Detail label="Teléfono" value={value.phone} />
                <Detail label="Dirección" value={value.address} />
                <Detail label="Alta" value={formatDate(value.createdAt)} />
                <div>
                  <dt className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Origen
                  </dt>
                  <dd className="mt-1">
                    {value.readOnly ? <Badge>Importado (ETL)</Badge> : <Badge tone="accent">Creado en la app</Badge>}
                  </dd>
                </div>
              </dl>
            </Card>
            <VendorDialog
              onClose={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                setSaved(true);
                vendor.reload();
              }}
              open={editing}
              vendor={value}
            />
          </>
        )}
      </ResourceView>

      <div className="mt-6">
        <Card
          actions={
            canWrite ? (
              <Link className={buttonClass("secondary")} href="/purchase-orders/new">
                Nueva orden
              </Link>
            ) : undefined
          }
          title="Órdenes de compra del proveedor"
        >
          <ResourceView onRetry={orders.reload} state={orders.state}>
            {(result) =>
              result.data.length === 0 ? (
                <EmptyState title="Este proveedor todavía no tiene órdenes" />
              ) : (
                <TableWrap>
                  <caption className="sr-only">Órdenes de compra del proveedor</caption>
                  <thead>
                    <tr>
                      <Th>Orden</Th>
                      <Th>Estado</Th>
                      <Th>Fecha</Th>
                      <Th align="right">Total</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.data.map((order) => (
                      <tr key={order.id}>
                        <Td>
                          <Link
                            className="font-semibold text-indigo-700 hover:underline"
                            href={`/purchase-orders/${order.id}`}
                          >
                            {order.orderNumber}
                          </Link>
                        </Td>
                        <Td>
                          <StatusBadge kind="purchaseOrderStatus" value={order.status} />
                        </Td>
                        <Td>{formatDate(order.orderedAt)}</Td>
                        <Td align="right">{formatMoney(order.totalAmount, order.currencyCode)}</Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
              )
            }
          </ResourceView>
        </Card>
      </div>
    </>
  );
}
