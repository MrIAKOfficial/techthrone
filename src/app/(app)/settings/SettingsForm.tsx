"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { updateSettingsAction } from "@/app/actions";
import { FormError } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import {
  MAX_ACCOUNTS,
  parseAccounts,
  serialiseAccounts,
} from "@/lib/billing/accounts";

type Field = { key: string; value: string; description: string };

/** Friendly labels; the Settings tab keeps the plain keys. */
const META: Record<
  string,
  {
    label: string;
    placeholder?: string;
    multiline?: boolean;
    inputMode?: "numeric" | "tel" | "email" | "url";
  }
> = {
  brand_name: { label: "Business name", placeholder: "MS Internet" },
  brand_tagline: { label: "Tagline", placeholder: "Powered by …" },
  support_whatsapp: {
    label: "Support WhatsApp",
    placeholder: "03001234567",
    inputMode: "tel",
  },
  support_email: { label: "Support email", inputMode: "email" },
  payment_methods: {
    label: "Payment instructions",
    placeholder: "e.g. After paying, send the screenshot on WhatsApp.",
    multiline: true,
  },
  invoice_prefix: { label: "Bill number prefix", placeholder: "INV" },
  invoice_due_days: { label: "Days to pay", inputMode: "numeric" },
  currency: { label: "Currency", placeholder: "PKR" },
  bill_note: { label: "Note at the bottom of bills", multiline: true },
  app_url: {
    label: "App address (for bill links)",
    placeholder: "https://techthrone.vercel.app",
    inputMode: "url",
  },
};

const SECTIONS: { title: string; hint?: string; keys: string[] }[] = [
  {
    title: "Business",
    hint: "Shown at the top of every bill and in WhatsApp messages.",
    keys: ["brand_name", "brand_tagline", "support_whatsapp", "support_email"],
  },
  {
    title: "Bills",
    keys: [
      "invoice_prefix",
      "invoice_due_days",
      "currency",
      "bill_note",
      "app_url",
    ],
  },
];

export function SettingsForm({ fields }: { fields: Field[] }) {
  const router = useRouter();
  const { run, pending, error } = useAction(updateSettingsAction);
  const [saved, setSaved] = useState<string | null>(null);
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const accountsField = byKey.get("payment_accounts");
  const [accounts, setAccounts] = useState(() => {
    const list = parseAccounts(accountsField?.value ?? "").map(
      ({ name, holder, number }) => ({ name, holder, number }),
    );
    return list.length ? list : [{ name: "", holder: "", number: "" }];
  });
  const setAccount = (i: number, patch: Partial<(typeof accounts)[number]>) =>
    setAccounts((a) => a.map((x, j) => (j === i ? { ...x, ...patch } : x)));

  const input = (f: Field) => {
    const m = META[f.key] ?? { label: f.key };
    return (
      <div key={f.key}>
        <label className="label" htmlFor={f.key}>
          {m.label}
        </label>
        {m.multiline ? (
          <textarea
            id={f.key}
            name={f.key}
            className="input"
            rows={2}
            defaultValue={f.value}
            maxLength={1000}
            placeholder={m.placeholder}
          />
        ) : (
          <input
            id={f.key}
            name={f.key}
            className="input"
            defaultValue={f.value}
            maxLength={1000}
            placeholder={m.placeholder}
            inputMode={m.inputMode}
          />
        )}
        <p className="mt-1 text-xs text-slate-500">{f.description}</p>
      </div>
    );
  };

  return (
    <form
      className="max-w-5xl space-y-5 pb-20 sm:pb-0"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved(null);
        run(
          {
            values: {
              ...formToObject(e.currentTarget),
              payment_accounts: serialiseAccounts(accounts),
            },
          },
          (r) => {
            setSaved(
              r.changed.length
                ? `Saved ${r.changed.length} change${r.changed.length === 1 ? "" : "s"}.`
                : "No changes.",
            );
            router.refresh();
          },
        );
      }}
    >
      <FormError error={error} />

      <Section title={SECTIONS[0]!.title} hint={SECTIONS[0]!.hint}>
        {SECTIONS[0]!.keys
          .map((k) => byKey.get(k))
          .filter((f): f is Field => !!f)
          .map(input)}
      </Section>

      <Section
        title="Payment accounts"
        hint="Customers see these on every unpaid bill, with a copy button, and in the WhatsApp message."
      >
        <ul className="space-y-3">
          {accounts.map((a, i) => (
            <li key={i} className="rounded-xl border border-slate-200 p-3">
              <div className="grid gap-2 sm:grid-cols-[1fr_1fr_1.2fr]">
                <input
                  className="input"
                  placeholder="Easypaisa / bank name"
                  aria-label="Wallet or bank"
                  value={a.name}
                  maxLength={40}
                  onChange={(e) => setAccount(i, { name: e.target.value })}
                />
                <input
                  className="input"
                  placeholder="Account holder"
                  aria-label="Account holder"
                  value={a.holder}
                  maxLength={60}
                  onChange={(e) => setAccount(i, { holder: e.target.value })}
                />
                <input
                  className="input font-mono"
                  placeholder="Account number"
                  aria-label="Account number"
                  inputMode="numeric"
                  value={a.number}
                  maxLength={40}
                  onChange={(e) => setAccount(i, { number: e.target.value })}
                />
              </div>
              <div className="mt-2 flex justify-end">
                <button
                  type="button"
                  className="text-xs font-medium text-slate-500 hover:text-red-600"
                  onClick={() =>
                    setAccounts((x) =>
                      x.length === 1
                        ? [{ name: "", holder: "", number: "" }]
                        : x.filter((_, j) => j !== i),
                    )
                  }
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
        {accounts.length < MAX_ACCOUNTS && (
          <button
            type="button"
            className="btn-secondary btn-sm"
            onClick={() =>
              setAccounts((x) => [...x, { name: "", holder: "", number: "" }])
            }
          >
            + Add account
          </button>
        )}
        {byKey.get("payment_methods") && input(byKey.get("payment_methods")!)}
      </Section>

      <Section title={SECTIONS[1]!.title}>
        {SECTIONS[1]!.keys
          .map((k) => byKey.get(k))
          .filter((f): f is Field => !!f)
          .map(input)}
      </Section>

      <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-30 border-t border-slate-200 bg-white/95 px-4 py-3 backdrop-blur sm:static sm:border-0 sm:bg-transparent sm:p-0">
        <div className="mx-auto flex max-w-6xl items-center gap-3">
          <button
            className="btn-primary flex-1 py-3 sm:flex-none sm:py-2"
            disabled={pending}
          >
            {pending ? "Saving…" : "Save settings"}
          </button>
          {saved && <p className="text-sm text-emerald-700">{saved}</p>}
        </div>
      </div>
    </form>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="card p-4 sm:p-6 lg:grid lg:grid-cols-[14rem_1fr] lg:gap-8">
      <div className="mb-4 lg:mb-0">
        <h2 className="text-base font-bold">{title}</h2>
        {hint && <p className="mt-1 text-sm text-slate-500">{hint}</p>}
      </div>
      <div className="min-w-0 space-y-4">{children}</div>
    </section>
  );
}
