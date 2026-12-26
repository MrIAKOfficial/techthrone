"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { setStaffRightsAction } from "@/app/actions";
import { FormError, Modal } from "@/components/Modal";
import { useAction } from "@/components/hooks";
import {
  PERMISSIONS,
  PERMISSION_INFO,
  ROLE_PERMISSIONS,
  type Permission,
} from "@/lib/auth/permissions";
import type { Role } from "@/lib/schema";

const GROUPS = [...new Set(PERMISSIONS.map((p) => PERMISSION_INFO[p].group))];

/** Checkboxes for every right, grouped, with role defaults marked. */
export function RightsPicker({
  role,
  value,
  onChange,
  editable,
}: {
  role: Role;
  value: ReadonlySet<Permission>;
  onChange: (next: Set<Permission>) => void;
  /** Rights this editor may switch; others are shown but locked. */
  editable: ReadonlySet<Permission>;
}) {
  const defaults = ROLE_PERMISSIONS[role];
  const changed = PERMISSIONS.filter((p) => value.has(p) !== defaults.has(p));
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="text-slate-500">
          {changed.length === 0
            ? "Same as the role's usual rights."
            : `${changed.length} change${changed.length === 1 ? "" : "s"} from the role's usual rights.`}
        </span>
        {changed.length > 0 && (
          <button
            type="button"
            className="font-medium text-brand-700 hover:underline"
            onClick={() => {
              const next = new Set(value);
              for (const p of changed) {
                if (!editable.has(p)) continue;
                if (defaults.has(p)) next.add(p);
                else next.delete(p);
              }
              onChange(next);
            }}
          >
            Reset to role
          </button>
        )}
      </div>
      {GROUPS.map((g) => (
        <fieldset
          key={g}
          className="rounded-xl border border-slate-200 px-3 pt-1 pb-2"
        >
          <legend className="px-1 text-xs font-semibold tracking-wide text-slate-500 uppercase">
            {g}
          </legend>
          {PERMISSIONS.filter((p) => PERMISSION_INFO[p].group === g).map(
            (p) => {
              const locked = !editable.has(p);
              const on = value.has(p);
              const differs = on !== defaults.has(p);
              return (
                <label
                  key={p}
                  className={`flex items-start gap-2.5 py-1.5 text-sm ${locked ? "cursor-not-allowed opacity-60" : "cursor-pointer"}`}
                >
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0"
                    checked={on}
                    disabled={locked}
                    onChange={(e) => {
                      const next = new Set(value);
                      if (e.target.checked) next.add(p);
                      else next.delete(p);
                      onChange(next);
                    }}
                  />
                  <span className="min-w-0 flex-1 text-slate-700">
                    {PERMISSION_INFO[p].label}
                    {differs && (
                      <span
                        className={`ml-1.5 rounded px-1 py-0.5 text-[10px] font-semibold ${on ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}
                      >
                        {on ? "allowed" : "taken away"}
                      </span>
                    )}
                  </span>
                </label>
              );
            },
          )}
        </fieldset>
      ))}
    </div>
  );
}

/** The "Rights" button on a staff row. */
export function RightsButton({
  staffId,
  name,
  role,
  current,
  editable,
  className = "btn-secondary btn-sm",
}: {
  staffId: string;
  name: string;
  role: Role;
  current: Permission[];
  editable: Permission[];
  className?: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState<Set<Permission>>(() => new Set(current));
  const { run, pending, error } = useAction(setStaffRightsAction);
  return (
    <>
      <button
        type="button"
        className={className}
        onClick={() => {
          setValue(new Set(current));
          setOpen(true);
        }}
      >
        Rights
      </button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title={`Rights for ${name}`}
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run({ staff_id: staffId, rights: [...value] }, () => {
              setOpen(false);
              router.refresh();
            });
          }}
        >
          <FormError error={error} />
          <p className="text-sm text-slate-600">
            Tick what they may do. Changes apply straight away, even if they are
            signed in.
          </p>
          <RightsPicker
            role={role}
            value={value}
            onChange={setValue}
            editable={new Set(editable)}
          />
          <button className="btn-primary w-full" disabled={pending}>
            {pending ? "Saving…" : "Save rights"}
          </button>
        </form>
      </Modal>
    </>
  );
}
