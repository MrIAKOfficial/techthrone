"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { upsertStaffAction } from "@/app/actions";
import { FormError, Modal } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import { ROLES, STAFF_STATUSES, type StaffMember } from "@/lib/schema";

export function StaffEditor({ staff, label, className }: { staff?: StaffMember; label: string; className: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useAction(upsertStaffAction);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={staff ? `Edit ${staff.name || staff.email}` : "Add staff member"}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run({ ...formToObject(e.currentTarget), staff_id: staff?.staff_id ?? "" }, () => {
              setOpen(false);
              router.refresh();
            });
          }}
        >
          <FormError error={error} />
          <div>
            <label className="label" htmlFor="semail">
              Google account email
            </label>
            <input id="semail" name="email" type="email" className="input" defaultValue={staff?.email} required />
          </div>
          <div>
            <label className="label" htmlFor="sname">
              Name
            </label>
            <input id="sname" name="name" className="input" defaultValue={staff?.name} required maxLength={80} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="role">
                Role
              </label>
              <select id="role" name="role" className="input" defaultValue={staff?.role ?? "collector"}>
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label" htmlFor="status">
                Status
              </label>
              <select id="status" name="status" className="input" defaultValue={staff?.status ?? "active"}>
                {STAFF_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="snotes">
              Notes
            </label>
            <input id="snotes" name="notes" className="input" defaultValue={staff?.notes} maxLength={300} />
          </div>
          <button className="btn-primary w-full" disabled={pending}>
            {pending ? "Saving…" : "Save"}
          </button>
        </form>
      </Modal>
    </>
  );
}
