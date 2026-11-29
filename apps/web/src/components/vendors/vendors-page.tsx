"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { listVendors } from "../../lib/api/vendors";
import { useAuth } from "../../lib/auth/auth-context";
import { useResource } from "../../lib/use-resource";
import {
  Alert,
  Badge,
  Card,
  EmptyState,
  PageHeader,
  Pagination,
  ResourceView,
  TableWrap,
  Td,
  Th,
  buttonClass,
  inputClass,
} from "../ui";
import { VendorDialog } from "./vendor-dialog";

const PAGE_SIZE = 10;

export function VendorsPage() {
  const { canWrite } = useAuth();
  const [page, setPage] = useState(1);
  const [searchInput, setSearchInput] = useState("");
  const [search, setSearch] = useState("");
  const [dialogOpen, setDialogOpen] = useState(false);
  const [created, setCreated] = useState<string | null>(null);

  const { state, reload } = useResource(
    (client) => listVendors(client, { page, pageSize: PAGE_SIZE, search: search || undefined }),
    `vendors:${page}:${search}`,
  );

  function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setPage(1);
    setSearch(searchInput.trim());
  }

  return (
    <>
      <PageHeader
        actions={
          canWrite && (
            <button
              className={buttonClass("primary")}
              onClick={() => setDialogOpen(true)}
              type="button"
            >
              Nuevo proveedor
            </button>
          )
        }
        description="Directorio de proveedores. El NIT identifica a cada proveedor y no se puede repetir."
        eyebrow="Compras"
        title="Proveedores"
      />

      {created && (
        <div className="mb-4">
          <Alert tone="success">Proveedor «{created}» creado. Ya puedes crear una orden de compra.</Alert>
        </div>
      )}

      <Card>
        <form className="mb-4 flex flex-wrap items-end gap-3" onSubmit={handleSearch} role="search">
          <div className="min-w-64 flex-1">
            <label className="mb-1.5 block text-sm font-medium text-slate-700" htmlFor="vendor-search">
              Buscar por nombre o NIT
            </label>
            <input
              className={inputClass}
              id="vendor-search"
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Ej. Comercial o 900123456"
              value={searchInput}
            />
          </div>
          <button className={buttonClass("secondary")} type="submit">
            Buscar
          </button>
          {search && (
            <button
              className={buttonClass("ghost")}
              onClick={() => {
                setSearchInput("");
                setSearch("");
                setPage(1);
              }}
              type="button"
            >
              Limpiar
            </button>
          )}
        </form>

        <ResourceView onRetry={reload} state={state}>
          {(result) =>
            result.data.length === 0 ? (
              <EmptyState
                action={
                  canWrite && !search ? (
                    <button
                      className={buttonClass("primary")}
                      onClick={() => setDialogOpen(true)}
                      type="button"
                    >
                      Crear el primer proveedor
                    </button>
                  ) : undefined
                }
                description={
                  search
                    ? "Ningún proveedor coincide con la búsqueda."
                    : "Todavía no hay proveedores registrados."
                }
                title="Sin proveedores"
              />
            ) : (
              <>
                <TableWrap>
                  <caption className="sr-only">Proveedores</caption>
                  <thead>
                    <tr>
                      <Th>Nombre</Th>
                      <Th>NIT</Th>
                      <Th>País</Th>
                      <Th>Ciudad</Th>
                      <Th>Correo</Th>
                      <Th>Origen</Th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {result.data.map((vendor) => (
                      <tr className="hover:bg-slate-50" key={vendor.id}>
                        <Td>
                          <Link
                            className="font-semibold text-indigo-700 hover:underline"
                            href={`/vendors/${vendor.id}`}
                          >
                            {vendor.name}
                          </Link>
                        </Td>
                        <Td mono>{vendor.taxIdentifier ?? "—"}</Td>
                        <Td>{vendor.countryCode}</Td>
                        <Td>{vendor.city ?? "—"}</Td>
                        <Td>{vendor.email ?? "—"}</Td>
                        <Td>
                          {vendor.readOnly ? (
                            <Badge>Importado (ETL)</Badge>
                          ) : (
                            <Badge tone="accent">Creado en la app</Badge>
                          )}
                        </Td>
                      </tr>
                    ))}
                  </tbody>
                </TableWrap>
                <Pagination
                  onPage={setPage}
                  page={result.pagination.page}
                  totalItems={result.pagination.totalItems}
                  totalPages={result.pagination.totalPages}
                />
              </>
            )
          }
        </ResourceView>
      </Card>

      <VendorDialog
        onClose={() => setDialogOpen(false)}
        onSaved={(vendor) => {
          setDialogOpen(false);
          setCreated(vendor.name);
          setPage(1);
          reload();
        }}
        open={dialogOpen}
      />
    </>
  );
}
