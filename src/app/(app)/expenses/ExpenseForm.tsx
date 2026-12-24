"use client";

import { useRouter } from "next/navigation";
import { useRef } from "react";
import { recordExpenseAction } from "@/app/actions";
import { FormError } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import { EXPENSE_CATEGORIES } from "@/lib/schema";

export function ExpenseForm({ today, packages }: { today: string; packages: { package_id: string; package_name: string }[] }) {
  const router = useRouter();
  const form = useRef<HTMLFormElement>(null);
  const { run, pending, error } = useAction(recordExpenseAction);
  return (
    <form
      ref={form}
      className="card mb-6 space-y-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        run(formToObject(e.currentTarget), () => {
          form.current?.reset();
          router.refresh();
        });
      }}
    >
      <h2 className="font-semibold">Record an expense</h2>
      <FormError error={error} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div>
          <label className="label" htmlFor="date">
            Date
          </label>
          <input id="date" name="date" type="date" className="input" defaultValue={today} max={today} required />
        </div>
        <div>
          <label className="label" htmlFor="category">
            Category
          </label>
          <select id="category" name="category" className="input">
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c.replace("_", " ")}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="amount">
            Amount (Rs)
          </label>
          <input id="amount" name="amount" className="input" inputMode="numeric" pattern="[0-9]*" required />
        </div>
        <div>
          <label className="label" htmlFor="parent_company">
            Parent company
          </label>
          <input id="parent_company" name="parent_company" className="input" maxLength={80} />
        </div>
        <div>
          <label className="label" htmlFor="related_package_id">
            Package
          </label>
          <select id="related_package_id" name="related_package_id" className="input">
            <option value="">—</option>
            {packages.map((p) => (
              <option key={p.package_id} value={p.package_id}>
                {p.package_name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="invoice_ref">
            Their invoice ref
          </label>
          <input id="invoice_ref" name="invoice_ref" className="input" maxLength={80} />
        </div>
        <div className="col-span-2">
          <label className="label" htmlFor="enotes">
            Notes
          </label>
          <input id="enotes" name="notes" className="input" maxLength={500} />
        </div>
      </div>
      <button className="btn-primary" disabled={pending}>
        {pending ? "Saving…" : "Add expense"}
      </button>
    </form>
  );
}
