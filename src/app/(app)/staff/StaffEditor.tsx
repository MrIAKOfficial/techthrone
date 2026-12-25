"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { upsertStaffAction } from "@/app/actions";
import { FormError, Modal } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import { ROLES, STAFF_STATUSES, type StaffMember } from "@/lib/schema";
import { ROLE_INFO } from "./roles";

export function StaffEditor({
  staff,
  label,
  className,
}: {
  staff?: StaffMember;
  label: string;
  className: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useAction(upsertStaffAction);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={staff ? `Edit ${staff.name || staff.email}` : "Add staff member"}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              {
                ...formToObject(e.currentTarget),
                staff_id: staff?.staff_id ?? "",
              },
              () => {
                setOpen(false);
                router.refresh();
              },
            );
          }}
        >
          <FormError error={error} />
          <div>
            <label className="label" htmlFor="semail">
              Google account email
            </label>
            <input
              id="semail"
              name="email"
              type="email"
              className="input"
              defaultValue={staff?.email}
              required
              placeholder="name@gmail.com"
            />
            <p className="mt-1 text-xs text-slate-500">
              The Google account they will sign in with.
            </p>
          </div>
          <div>
            <label className="label" htmlFor="sname">
              Name
            </label>
            <input
              id="sname"
              name="name"
              className="input"
              defaultValue={staff?.name}
              required
              maxLength={80}
            />
          </div>
          <fieldset>
            <legend className="label">Role</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {ROLES.map((r) => (
                <label
                  key={r}
                  className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-slate-200 p-3 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-50/60"
                >
                  <input
                    type="radio"
                    name="role"
                    value={r}
                    defaultChecked={(staff?.role ?? "collector") === r}
                    className="mt-0.5 h-4 w-4"
                  />
                  <span>
                    <span className="font-semibold">{ROLE_INFO[r].label}</span>
                    <span className="block text-xs text-slate-500">
                      {ROLE_INFO[r].help}
                    </span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div>
            <label className="label" htmlFor="status">
              Access
            </label>
            <select
              id="status"
              name="status"
              className="input"
              defaultValue={staff?.status ?? "active"}
            >
              {STAFF_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s === "active"
                    ? "Active: can sign in"
                    : "Disabled: cannot sign in"}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="snotes">
              Notes
            </label>
            <input
              id="snotes"
              name="notes"
              className="input"
              defaultValue={staff?.notes}
              maxLength={300}
            />
          </div>
          <button className="btn-primary w-full" disabled={pending}>
            {pending ? "Saving…" : staff ? "Save changes" : "Add staff member"}
          </button>
        </form>
      </Modal>
    </>
  );
}
