"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ActionResult } from "@/lib/server/run";
import { FormError, Modal } from "./Modal";
import { useAction } from "./hooks";

/** A destructive-ish action (void, reverse, rollback) that needs a written reason. */
export function ReasonButton<R>({
  action,
  payload,
  label,
  title,
  description,
  confirmLabel,
  className = "btn-secondary btn-sm",
  redirectTo,
  tone = "danger",
}: {
  action: (
    rid: string,
    input: Record<string, unknown>,
  ) => Promise<ActionResult<R>>;
  payload: Record<string, unknown>;
  label: string;
  title: string;
  description?: string;
  confirmLabel?: string;
  className?: string;
  /** Go here after success (e.g. the list, once the item is deleted); otherwise the page refreshes. */
  redirectTo?: string;
  tone?: "danger" | "primary";
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useAction(action);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        {label}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={title}>
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const reason = String(
              new FormData(e.currentTarget).get("reason") ?? "",
            );
            run({ ...payload, reason }, () => {
              setOpen(false);
              if (redirectTo) router.push(redirectTo);
              router.refresh();
            });
          }}
        >
          <FormError error={error} />
          {description && (
            <p className="text-sm text-slate-600">{description}</p>
          )}
          <div>
            <label className="label" htmlFor="reason">
              Reason
            </label>
            <input
              id="reason"
              name="reason"
              className="input"
              required
              minLength={3}
              maxLength={500}
              autoFocus
            />
          </div>
          <button className={`${tone === "danger" ? "btn-danger" : "btn-primary"} w-full`} disabled={pending}>
            {pending ? "Saving…" : (confirmLabel ?? label)}
          </button>
        </form>
      </Modal>
    </>
  );
}
