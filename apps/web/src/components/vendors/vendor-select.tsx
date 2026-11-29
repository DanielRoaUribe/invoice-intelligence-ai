"use client";

import { useEffect, useState } from "react";
import { listVendors } from "../../lib/api/vendors";
import { useResource } from "../../lib/use-resource";
import { inputClass } from "../ui";

const LIMIT = 100;

/**
 * Vendor picker fed by the API. It lists up to 100 vendors alphabetically and
 * has a search box (name or tax id) so any vendor stays reachable beyond that.
 */
export function VendorSelect({
  id,
  value,
  onChange,
  emptyLabel,
  disabled,
  invalid,
}: {
  id: string;
  value: string;
  onChange: (vendorId: string) => void;
  /** When set, adds an option with an empty value (for filters). */
  emptyLabel?: string;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const [searchText, setSearchText] = useState("");
  const [search, setSearch] = useState("");
  // Remember the chosen vendor so it stays selectable after the list changes.
  const [chosen, setChosen] = useState<{ id: string; label: string } | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(searchText.trim()), 300);
    return () => clearTimeout(timer);
  }, [searchText]);

  const { state } = useResource(
    (client) =>
      listVendors(client, { page: 1, pageSize: LIMIT, search: search || undefined }),
    `vendor-options:${search}`,
  );

  return (
    <>
      <input
        aria-label="Buscar proveedor por nombre o NIT"
        className={`${inputClass} mb-2`}
        disabled={disabled}
        onChange={(event) => setSearchText(event.target.value)}
        placeholder="Buscar por nombre o NIT…"
        type="search"
        value={searchText}
      />
      <select
        aria-invalid={invalid}
        className={inputClass}
        disabled={disabled || state.status !== "ready"}
        id={id}
        onChange={(event) => {
          const option = event.target.selectedOptions[0];
          setChosen(event.target.value ? { id: event.target.value, label: option.text } : null);
          onChange(event.target.value);
        }}
        value={value}
      >
        {state.status === "loading" && <option value="">Cargando proveedores…</option>}
        {state.status === "error" && <option value="">No se pudieron cargar</option>}
        {state.status === "ready" && (
          <>
            <option value="">{emptyLabel ?? "Selecciona un proveedor"}</option>
            {chosen && chosen.id === value && !state.value.data.some((vendor) => vendor.id === value) && (
              <option value={chosen.id}>{chosen.label}</option>
            )}
            {state.value.data.map((vendor) => (
              <option key={vendor.id} value={vendor.id}>
                {vendor.name}
                {vendor.taxIdentifier ? ` · ${vendor.taxIdentifier}` : ""}
              </option>
            ))}
          </>
        )}
      </select>
      {state.status === "ready" && state.value.pagination.totalItems > LIMIT && (
        <p className="mt-1 text-xs text-amber-700">
          Se muestran los primeros {LIMIT} de {state.value.pagination.totalItems} proveedores; usa la búsqueda para acotar.
        </p>
      )}
      {state.status === "error" && (
        <p className="mt-1 text-xs text-rose-700" role="alert">
          {state.message}
        </p>
      )}
    </>
  );
}
