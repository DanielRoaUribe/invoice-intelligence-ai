import { type ApiClient, queryString } from "./http";
import { type Page, Reader, parsePage } from "./reader";

export interface Vendor {
  id: string;
  name: string;
  taxIdentifier: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  countryCode: string;
  sourceSystem: string;
  /** True for vendors imported by the ETL. */
  readOnly: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface VendorInput {
  name: string;
  taxIdentifier: string;
  countryCode?: string;
  email?: string;
  phone?: string;
  address?: string;
  city?: string;
}

/** Only changed fields; `null` clears an optional field. */
export interface VendorUpdate {
  name?: string;
  taxIdentifier?: string;
  countryCode?: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
}

export function parseVendor(reader: Reader): Vendor {
  return {
    id: reader.str("id"),
    name: reader.str("name"),
    taxIdentifier: reader.optStr("taxIdentifier"),
    email: reader.optStr("email"),
    phone: reader.optStr("phone"),
    address: reader.optStr("address"),
    city: reader.optStr("city"),
    countryCode: reader.str("countryCode"),
    sourceSystem: reader.str("sourceSystem"),
    readOnly: reader.bool("readOnly"),
    createdAt: reader.str("createdAt"),
    updatedAt: reader.str("updatedAt"),
  };
}

export async function listVendors(
  client: ApiClient,
  query: { page: number; pageSize: number; search?: string },
): Promise<Page<Vendor>> {
  return parsePage(
    await client(`/api/vendors${queryString(query)}`),
    parseVendor,
  );
}

export async function getVendor(
  client: ApiClient,
  vendorId: string,
): Promise<Vendor> {
  return parseVendor(
    Reader.of(await client(`/api/vendors/${encodeURIComponent(vendorId)}`)),
  );
}

export async function createVendor(
  client: ApiClient,
  input: VendorInput,
): Promise<Vendor> {
  return parseVendor(
    Reader.of(await client("/api/vendors", { method: "POST", body: input })),
  );
}

export async function updateVendor(
  client: ApiClient,
  vendorId: string,
  input: VendorUpdate,
): Promise<Vendor> {
  return parseVendor(
    Reader.of(
      await client(`/api/vendors/${encodeURIComponent(vendorId)}`, {
        method: "PATCH",
        body: input,
      }),
    ),
  );
}
