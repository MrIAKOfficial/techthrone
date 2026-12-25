"use client";

import { useCallback, useRef, useState, useTransition } from "react";
import type { ActionResult } from "@/lib/server/run";

function uuid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto)
    return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Calls a pipeline-backed server action with a request id that is stable
 * across retries of the same submission (double taps, flaky networks) and
 * renewed only after success.
 */
export function useAction<I, R>(
  action: (requestId: string, input: I) => Promise<ActionResult<R>>,
) {
  const requestId = useRef<string>("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    (input: I, onSuccess?: (result: R) => void) => {
      if (!requestId.current) requestId.current = uuid();
      setError(null);
      startTransition(async () => {
        try {
          const res = await action(requestId.current, input);
          if (res.ok) {
            requestId.current = "";
            onSuccess?.(res.result);
          } else {
            if (
              res.code !== "busy" &&
              res.code !== "stale_lock" &&
              res.code !== "sheets"
            )
              requestId.current = "";
            setError(res.error);
          }
        } catch {
          // Outcome unknown: keep the same request id so a retry cannot double-apply.
          setError(
            "Network problem — the change may or may not have saved. Tap again to retry safely.",
          );
        }
      });
    },
    [action],
  );

  return { run, pending, error, setError };
}

export function formToObject(form: HTMLFormElement): Record<string, string> {
  const out: Record<string, string> = {};
  new FormData(form).forEach((v, k) => {
    if (typeof v === "string") out[k] = v;
  });
  return out;
}
