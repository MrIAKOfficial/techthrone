"use server";

import { redirect } from "next/navigation";
import { portalToken, findPortalCustomer } from "@/lib/billing/portal";
import { sessionEnv } from "@/lib/env";
import { getKv } from "@/lib/server/deps";
import { rateLimit } from "@/lib/server/ratelimit";
import { getSnapshot } from "@/lib/server/read";
import { requestIpHash } from "@/lib/server/request";

export interface LookupState {
  error?: string;
  /** What was typed, so a failed try does not clear the form. */
  ref?: string;
  phone?: string;
}

/** Customer ID or bill number + registered WhatsApp → the customer's account page. */
export async function findAccountAction(
  _prev: LookupState,
  form: FormData,
): Promise<LookupState> {
  const ref = String(form.get("ref") ?? "").slice(0, 40);
  const phone = String(form.get("phone") ?? "").slice(0, 30);
  const fail = (error: string): LookupState => ({ error, ref, phone });
  if (!ref.trim() || !phone.trim()) {
    return fail(
      "Enter both your customer ID or bill number, and your WhatsApp number.",
    );
  }
  // Slow down guessing: a few tries per address per 10 minutes.
  if (
    !(await rateLimit(
      getKv(),
      `portal:${await requestIpHash()}`,
      8,
      10 * 60_000,
    ))
  ) {
    return fail("Too many tries. Please wait 10 minutes and try again.");
  }
  let target = "";
  try {
    const c = findPortalCustomer(await getSnapshot(), ref, phone);
    if (!c) {
      return fail(
        "We could not find an account with those details. Check the number on your bill and the WhatsApp number you gave us.",
      );
    }
    target = `/account/${encodeURIComponent(c.customer_id)}?k=${portalToken(c.customer_id, sessionEnv().SESSION_SECRET)}`;
  } catch (err) {
    console.error("[portal] lookup failed", err);
    return fail(
      "We could not check right now. Please try again in a few minutes.",
    );
  }
  redirect(target);
}
