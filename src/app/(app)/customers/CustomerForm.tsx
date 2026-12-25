"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createCustomerAction, updateCustomerAction } from "@/app/actions";
import { FormError } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import { CONNECTION_TYPES, type Customer } from "@/lib/schema";

export interface PackageOption {
  package_id: string;
  package_name: string;
  sell_price: number;
  is_active: boolean;
}

export function CustomerForm({
  customer,
  packages,
  isOwner,
}: {
  customer?: Customer;
  packages: PackageOption[];
  isOwner: boolean;
}) {
  const router = useRouter();
  const create = useAction(createCustomerAction);
  const update = useAction(updateCustomerAction);
  const { pending, error } = customer ? update : create;
  const options = packages.filter(
    (p) => p.is_active || p.package_id === customer?.package_id,
  );
  const [pkgId, setPkgId] = useState(
    customer?.package_id ?? options[0]?.package_id ?? "",
  );
  const pkgPrice = packages.find((p) => p.package_id === pkgId)?.sell_price;

  return (
    <form
      className="card divide-y divide-slate-100"
      onSubmit={(e) => {
        e.preventDefault();
        const v = formToObject(e.currentTarget);
        if (customer) {
          update.run({ ...v, customer_id: customer.customer_id }, () =>
            router.refresh(),
          );
        } else {
          create.run(v, (r) =>
            router.push(
              `/customers/${encodeURIComponent(r.customer.customer_id)}`,
            ),
          );
        }
      }}
    >
      <Section
        title="Contact"
        help="Bills and reminders go to this WhatsApp number."
      >
        <FormError error={error} />
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Full name"
            name="name"
            defaultValue={customer?.name}
            required
            maxLength={100}
          />
          <Field
            label="WhatsApp"
            name="whatsapp"
            defaultValue={customer?.whatsapp}
            required
            inputMode="tel"
            placeholder="03001234567"
          />
          <Field
            label="Email (optional)"
            name="email"
            type="email"
            defaultValue={customer?.email}
          />
          <Field
            label="Area"
            name="area"
            defaultValue={customer?.area}
            maxLength={80}
          />
        </div>
        <Field
          label="Address"
          name="address"
          defaultValue={customer?.address}
          maxLength={300}
        />
      </Section>
      <Section
        title="Connection"
        help="The package sets the usual bill. Set a monthly bill to charge this customer a different amount."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="package_id">
              Package
            </label>
            <select
              id="package_id"
              name="package_id"
              className="input"
              value={pkgId}
              onChange={(e) => setPkgId(e.target.value)}
              required
            >
              {options.map((p) => (
                <option key={p.package_id} value={p.package_id}>
                  {p.package_name} — Rs {p.sell_price.toLocaleString()}
                  {!p.is_active ? " (retired)" : ""}
                </option>
              ))}
            </select>
            {options.length === 0 && (
              <p className="mt-1 text-xs text-red-600">Add a package first.</p>
            )}
          </div>
          <div>
            <label className="label" htmlFor="monthly_price">
              Monthly bill (this customer)
            </label>
            <div className="relative">
              <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-sm text-slate-400">
                Rs
              </span>
              <input
                id="monthly_price"
                name="monthly_price"
                className="input pl-10 tabular-nums"
                inputMode="numeric"
                pattern="[0-9]*"
                maxLength={8}
                defaultValue={customer?.monthly_price || ""}
                placeholder={
                  pkgPrice !== undefined
                    ? `${pkgPrice.toLocaleString()} (package price)`
                    : "Package price"
                }
              />
            </div>
            <p className="mt-1 text-xs text-slate-500">
              Leave blank to bill the package price.
            </p>
          </div>
          <div>
            <label className="label" htmlFor="connection_type">
              Connection type
            </label>
            <select
              id="connection_type"
              name="connection_type"
              className="input"
              defaultValue={customer?.connection_type ?? ""}
            >
              <option value="">—</option>
              {CONNECTION_TYPES.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </select>
          </div>
        </div>

        {!customer && (
          <details className="rounded-lg border border-slate-200 p-3">
            <summary className="cursor-pointer text-sm font-medium text-slate-700">
              Already connected? Set the current paid term
            </summary>
            <p className="mt-2 mb-3 text-xs text-slate-500">
              For customers moving over from a paper register. Leave blank for a
              new connection — recording the first payment activates it.
            </p>
            <div className="grid gap-4 sm:grid-cols-3">
              <Field label="Joined on" name="joined_on" type="date" />
              <Field label="Activated on" name="activated_on" type="date" />
              <Field label="Expires on" name="expires_on" type="date" />
            </div>
          </details>
        )}

        {customer && isOwner && (
          <details className="rounded-lg border border-amber-200 bg-amber-50/50 p-3">
            <summary className="cursor-pointer text-sm font-medium text-amber-900">
              Correct expiry date (owner only)
            </summary>
            <p className="mt-2 mb-3 text-xs text-amber-900/80">
              Normally only a payment moves the expiry. Use this to fix a
              mistake; it is audited with your reason.
            </p>
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="New expiry date" name="expires_on" type="date" />
              <Field label="Reason" name="reason" maxLength={500} />
            </div>
          </details>
        )}
      </Section>
      <Section title="Notes" help="Only staff see these.">
        <textarea
          id="notes"
          name="notes"
          aria-label="Notes"
          className="input"
          rows={2}
          defaultValue={customer?.notes}
          maxLength={500}
          placeholder="e.g. router model, landmark, best time to call"
        />
      </Section>
      <div className="flex justify-end gap-2 bg-slate-50/70 px-4 py-3 sm:px-5">
        <button className="btn-primary w-full sm:w-auto" disabled={pending}>
          {pending ? "Saving…" : customer ? "Save changes" : "Add customer"}
        </button>
      </div>
    </form>
  );
}

function Section({
  title,
  help,
  children,
}: {
  title: string;
  help: string;
  children: React.ReactNode;
}) {
  return (
    <div className="gap-6 p-4 sm:p-5 lg:grid lg:grid-cols-[12rem_1fr]">
      <div className="mb-3 lg:mb-0">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        <p className="mt-0.5 text-xs text-slate-500">{help}</p>
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </div>
  );
}

function Field({
  label,
  name,
  ...rest
}: {
  label: string;
  name: string;
} & React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <div>
      <label className="label" htmlFor={name}>
        {label}
      </label>
      <input id={name} name={name} className="input" {...rest} />
    </div>
  );
}
