"use client";

import { useActionState } from "react";
import { findAccountAction, type LookupState } from "./actions";

export function LookupForm() {
  const [state, action, pending] = useActionState<LookupState, FormData>(
    findAccountAction,
    {},
  );
  return (
    <form action={action} className="space-y-4">
      {state.error && (
        <p
          role="alert"
          className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700"
        >
          {state.error}
        </p>
      )}
      <div>
        <label className="label" htmlFor="ref">
          Customer ID or bill number
        </label>
        <input
          id="ref"
          name="ref"
          className="input"
          required
          maxLength={40}
          autoCapitalize="characters"
          defaultValue={state.ref}
          placeholder="e.g. C-0012 or INV-00045"
        />
      </div>
      <div>
        <label className="label" htmlFor="phone">
          Your WhatsApp number
        </label>
        <input
          id="phone"
          name="phone"
          className="input"
          required
          inputMode="tel"
          defaultValue={state.phone}
          maxLength={30}
          placeholder="03001234567"
        />
        <p className="mt-1 text-xs text-slate-500">
          The number your bills are sent to.
        </p>
      </div>
      <button className="btn-primary w-full py-3 text-base" disabled={pending}>
        {pending ? "Checking…" : "View my bills"}
      </button>
    </form>
  );
}
