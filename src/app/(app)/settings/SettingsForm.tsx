"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { updateSettingsAction } from "@/app/actions";
import { FormError } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";

export function SettingsForm({ fields }: { fields: { key: string; value: string; description: string }[] }) {
  const router = useRouter();
  const { run, pending, error } = useAction(updateSettingsAction);
  const [saved, setSaved] = useState<string | null>(null);
  return (
    <form
      className="card space-y-4 p-5"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(null);
        run({ values: formToObject(e.currentTarget) }, (r) => {
          setSaved(r.changed.length ? `Saved: ${r.changed.join(", ")}` : "No changes.");
          router.refresh();
        });
      }}
    >
      <FormError error={error} />
      {fields.map((f) => (
        <div key={f.key}>
          <label className="label" htmlFor={f.key}>
            {f.key}
          </label>
          {f.key === "payment_methods" || f.key === "bill_note" ? (
            <textarea id={f.key} name={f.key} className="input" rows={2} defaultValue={f.value} maxLength={1000} />
          ) : (
            <input id={f.key} name={f.key} className="input" defaultValue={f.value} maxLength={1000} />
          )}
          <p className="mt-1 text-xs text-slate-500">{f.description}</p>
        </div>
      ))}
      {saved && <p className="text-sm text-emerald-700">{saved}</p>}
      <button className="btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Save settings"}
      </button>
    </form>
  );
}
