import { createHmac } from "node:crypto";
import { normaliseWhatsapp } from "@/lib/format";
import type { Customer, Invoice } from "@/lib/schema";
import type { Snapshot } from "@/lib/snapshot";
import { tokenMatches } from "./links";

/**
 * The customer's own account page: every bill and payment of one customer.
 * Reached by a signed link (on each bill, PDF and WhatsApp message) or by
 * entering a customer ID / bill number together with the registered WhatsApp
 * number. IDs are sequential, so an ID alone is never enough.
 */

export function portalToken(customerId: string, secret: string): string {
  return createHmac("sha256", secret).update(`portal:${customerId}`).digest("hex").slice(0, 32);
}

export function portalUrl(base: string, customerId: string, secret: string): string {
  return `${base.replace(/\/+$/, "")}/account/${encodeURIComponent(customerId)}?k=${portalToken(customerId, secret)}`;
}

export function portalTokenOk(customerId: string, token: string | null | undefined, secret: string): boolean {
  return tokenMatches(portalToken(customerId, secret), token);
}

/** Digits of an ID or bill number without leading zeros: "C-0012", "c12", "12" → "12". */
const core = (s: string) => s.replace(/\D/g, "").replace(/^0+/, "");

/**
 * Find the customer for a customer ID or bill number plus their WhatsApp
 * number. Null when either does not match — the caller shows one generic error.
 */
export function findPortalCustomer(snapshot: Pick<Snapshot, "customers" | "invoices">, ref: string, phone: string): Customer | null {
  const wa = normaliseWhatsapp(phone);
  const r = ref.trim().toUpperCase();
  if (!wa || !r) return null;
  const n = core(r);
  const byWa = snapshot.customers.filter((c) => c.data.whatsapp === wa).map((c) => c.data);
  if (!byWa.length) return null;
  const isId = (c: Customer) => c.customer_id.toUpperCase() === r || (!!n && core(c.customer_id) === n && !/^INV|^[A-Z]{2,}-/.test(r));
  const hasBill = (c: Customer) =>
    snapshot.invoices.some((i: { data: Invoice }) => i.data.customer_id === c.customer_id && (i.data.invoice_no.toUpperCase() === r || (!!n && core(i.data.invoice_no) === n && !/^C-/.test(r))));
  return byWa.find((c) => isId(c) || hasBill(c)) ?? null;
}
