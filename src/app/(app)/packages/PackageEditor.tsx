"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { createPackageAction, updatePackageAction } from "@/app/actions";
import { FormError, Modal } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import type { BillingCycle, Package } from "@/lib/schema";

export function PackageEditor({ pkg, label, className }: { pkg?: Package; label: string; className: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const create = useAction(createPackageAction);
  const update = useAction(updatePackageAction);
  const { pending, error } = pkg ? update : create;
  const [base, setBase] = useState(pkg?.base_price ?? 0);
  const [sell, setSell] = useState(pkg?.sell_price ?? 0);
  const [cycle, setCycle] = useState<BillingCycle>(pkg?.billing_cycle ?? "monthly");
  const profit = sell - base;

  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={pkg ? `Edit ${pkg.package_name}` : "New package"}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const v = { ...formToObject(e.currentTarget), is_active: (e.currentTarget.elements.namedItem("is_active") as HTMLInputElement).checked };
            const done = () => {
              setOpen(false);
              router.refresh();
            };
            if (pkg) update.run({ ...v, package_id: pkg.package_id }, done);
            else create.run(v, done);
          }}
        >
          <FormError error={error} />
          <div className="grid grid-cols-2 gap-3">
            <div className="col-span-2">
              <label className="label" htmlFor="package_name">
                Name
              </label>
              <input id="package_name" name="package_name" className="input" defaultValue={pkg?.package_name} required maxLength={80} />
            </div>
            <div>
              <label className="label" htmlFor="speed">
                Speed
              </label>
              <input id="speed" name="speed" className="input" defaultValue={pkg?.speed} placeholder="20 Mbps" maxLength={40} />
            </div>
            <div>
              <label className="label" htmlFor="billing_cycle">
                Billing
              </label>
              <select id="billing_cycle" name="billing_cycle" className="input" value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)}>
                <option value="monthly">Monthly</option>
                <option value="days">Fixed number of days</option>
              </select>
            </div>
            {cycle === "days" ? (
              <div className="col-span-2">
                <label className="label" htmlFor="duration_days">
                  Duration (days)
                </label>
                <input id="duration_days" name="duration_days" className="input" inputMode="numeric" defaultValue={pkg?.duration_days ?? 30} required />
              </div>
            ) : (
              <p className="col-span-2 -mt-1 text-xs text-slate-500">Each term ends on the same date next month (15 Jan → 15 Feb → 15 Mar), so it is 28–31 days depending on the month.</p>
            )}
            <div>
              <label className="label" htmlFor="base_price">
                Base price (you pay)
              </label>
              <input id="base_price" name="base_price" className="input" inputMode="numeric" value={base} onChange={(e) => setBase(Number(e.target.value) || 0)} required />
            </div>
            <div>
              <label className="label" htmlFor="sell_price">
                Sell price (customer pays)
              </label>
              <input id="sell_price" name="sell_price" className="input" inputMode="numeric" value={sell} onChange={(e) => setSell(Number(e.target.value) || 0)} required />
            </div>
          </div>
          <p className={`text-sm ${profit < 0 ? "text-red-600" : "text-slate-600"}`}>
            Profit per {cycle === "monthly" ? "month" : "term"}: <strong>Rs {profit.toLocaleString()}</strong>
            {sell > 0 && ` (${((profit / sell) * 100).toFixed(1)}% margin)`}
          </p>
          <div>
            <label className="label" htmlFor="parent_company">
              Parent company
            </label>
            <input id="parent_company" name="parent_company" className="input" defaultValue={pkg?.parent_company} maxLength={80} />
          </div>
          <div>
            <label className="label" htmlFor="pnotes">
              Notes
            </label>
            <input id="pnotes" name="notes" className="input" defaultValue={pkg?.notes} maxLength={500} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" name="is_active" defaultChecked={pkg?.is_active ?? true} className="h-4 w-4" /> Offered to new customers
          </label>
          <button className="btn-primary w-full" disabled={pending}>
            {pending ? "Saving…" : "Save package"}
          </button>
        </form>
      </Modal>
    </>
  );
}
