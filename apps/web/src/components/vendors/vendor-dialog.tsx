"use client";

import { useState, type FormEvent } from "react";
import { ApiError, describeError } from "../../lib/api/http";
import {
  type Vendor,
  type VendorUpdate,
  createVendor,
  updateVendor,
} from "../../lib/api/vendors";
import { useAuth } from "../../lib/auth/auth-context";
import { FORMAT_PATTERNS } from "../../lib/format";
import { Alert, Dialog, Field, buttonClass, inputClass } from "../ui";

interface FormValues {
  name: string;
  taxIdentifier: string;
  countryCode: string;
  email: string;
  phone: string;
  address: string;
  city: string;
}

function initialValues(vendor?: Vendor): FormValues {
  return {
    name: vendor?.name ?? "",
    taxIdentifier: vendor?.taxIdentifier ?? "",
    countryCode: vendor?.countryCode ?? "CO",
    email: vendor?.email ?? "",
    phone: vendor?.phone ?? "",
    address: vendor?.address ?? "",
    city: vendor?.city ?? "",
  };
}

/** Format checks only; uniqueness and every business rule belong to the API. */
function validate(values: FormValues): Partial<Record<keyof FormValues, string>> {
  const errors: Partial<Record<keyof FormValues, string>> = {};
  if (!values.name.trim()) errors.name = "Escribe el nombre del proveedor.";
  if (!FORMAT_PATTERNS.taxIdentifier.test(values.taxIdentifier)) {
    errors.taxIdentifier = "Escribe un NIT válido, por ejemplo 900123456-7.";
  }
  if (!/^[A-Z]{2}$/.test(values.countryCode)) {
    errors.countryCode = "Usa un código de país de dos letras mayúsculas.";
  }
  if (values.email && !FORMAT_PATTERNS.email.test(values.email)) {
    errors.email = "Escribe un correo válido.";
  }
  return errors;
}

function VendorForm({
  vendor,
  onClose,
  onSaved,
}: {
  vendor?: Vendor;
  onClose: () => void;
  onSaved: (vendor: Vendor) => void;
}) {
  const { client } = useAuth();
  const [values, setValues] = useState(() => initialValues(vendor));
  const [errors, setErrors] = useState<Partial<Record<keyof FormValues, string>>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const set = (field: keyof FormValues, value: string) =>
    setValues((current) => ({ ...current, [field]: value }));

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = validate(values);
    setErrors(found);
    setFormError(null);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    try {
      if (vendor) {
        const changes: VendorUpdate = {};
        if (values.name.trim() !== vendor.name) changes.name = values.name.trim();
        if (values.taxIdentifier.trim() !== (vendor.taxIdentifier ?? "")) {
          changes.taxIdentifier = values.taxIdentifier.trim();
        }
        if (values.countryCode !== vendor.countryCode) changes.countryCode = values.countryCode;
        for (const field of ["email", "phone", "address", "city"] as const) {
          if (values[field].trim() !== (vendor[field] ?? "")) {
            changes[field] = values[field].trim() || null;
          }
        }
        if (Object.keys(changes).length === 0) {
          onClose();
          return;
        }
        onSaved(await updateVendor(client, vendor.id, changes));
      } else {
        onSaved(
          await createVendor(client, {
            name: values.name.trim(),
            taxIdentifier: values.taxIdentifier.trim(),
            countryCode: values.countryCode,
            ...(values.email.trim() ? { email: values.email.trim() } : {}),
            ...(values.phone.trim() ? { phone: values.phone.trim() } : {}),
            ...(values.address.trim() ? { address: values.address.trim() } : {}),
            ...(values.city.trim() ? { city: values.city.trim() } : {}),
          }),
        );
      }
    } catch (error) {
      const message = describeError(error);
      if (error instanceof ApiError && error.code?.startsWith("VENDOR_TAX_ID")) {
        setErrors({ taxIdentifier: message });
      } else {
        setFormError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="space-y-4" noValidate onSubmit={handleSubmit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field error={errors.name} htmlFor="vendor-name" label="Nombre" required>
            <input
              aria-describedby={errors.name ? "vendor-name-error" : undefined}
              aria-invalid={Boolean(errors.name)}
              className={inputClass}
              id="vendor-name"
              maxLength={255}
              onChange={(event) => set("name", event.target.value)}
              value={values.name}
            />
          </Field>
        </div>
        <Field
          error={errors.taxIdentifier}
          hint="El NIT es único por proveedor."
          htmlFor="vendor-tax-id"
          label="NIT"
          required
        >
          <input
            aria-describedby={
              errors.taxIdentifier ? "vendor-tax-id-error" : "vendor-tax-id-hint"
            }
            aria-invalid={Boolean(errors.taxIdentifier)}
            className={inputClass}
            id="vendor-tax-id"
            onChange={(event) => set("taxIdentifier", event.target.value)}
            placeholder="900123456-7"
            value={values.taxIdentifier}
          />
        </Field>
        <Field error={errors.countryCode} htmlFor="vendor-country" label="País (ISO)" required>
          <input
            aria-invalid={Boolean(errors.countryCode)}
            className={inputClass}
            id="vendor-country"
            maxLength={2}
            onChange={(event) => set("countryCode", event.target.value.toUpperCase())}
            value={values.countryCode}
          />
        </Field>
        <Field error={errors.email} htmlFor="vendor-email" label="Correo">
          <input
            aria-invalid={Boolean(errors.email)}
            className={inputClass}
            id="vendor-email"
            onChange={(event) => set("email", event.target.value)}
            type="email"
            value={values.email}
          />
        </Field>
        <Field htmlFor="vendor-phone" label="Teléfono">
          <input
            className={inputClass}
            id="vendor-phone"
            maxLength={32}
            onChange={(event) => set("phone", event.target.value)}
            value={values.phone}
          />
        </Field>
        <Field htmlFor="vendor-address" label="Dirección">
          <input
            className={inputClass}
            id="vendor-address"
            maxLength={500}
            onChange={(event) => set("address", event.target.value)}
            value={values.address}
          />
        </Field>
        <Field htmlFor="vendor-city" label="Ciudad">
          <input
            className={inputClass}
            id="vendor-city"
            maxLength={120}
            onChange={(event) => set("city", event.target.value)}
            value={values.city}
          />
        </Field>
      </div>
      {formError && <Alert>{formError}</Alert>}
      <div className="flex justify-end gap-2">
        <button className={buttonClass("secondary")} onClick={onClose} type="button">
          Cancelar
        </button>
        <button className={buttonClass("primary")} disabled={busy} type="submit">
          {busy ? "Guardando…" : vendor ? "Guardar cambios" : "Crear proveedor"}
        </button>
      </div>
    </form>
  );
}

export function VendorDialog({
  open,
  vendor,
  onClose,
  onSaved,
}: {
  open: boolean;
  vendor?: Vendor;
  onClose: () => void;
  onSaved: (vendor: Vendor) => void;
}) {
  return (
    <Dialog
      description={
        vendor
          ? "Solo se envían los campos que cambiaste."
          : "Registra un proveedor para poder crear órdenes de compra."
      }
      onClose={onClose}
      open={open}
      title={vendor ? "Editar proveedor" : "Nuevo proveedor"}
    >
      <VendorForm onClose={onClose} onSaved={onSaved} vendor={vendor} />
    </Dialog>
  );
}
