import { createHash, timingSafeEqual } from "node:crypto";
import { formatMoney } from "@/lib/format";
import type { Customer, Invoice } from "@/lib/schema";
import type { SettingsMap } from "@/lib/snapshot";
import { formatDate } from "@/lib/time";
import { expiryLabel } from "@/lib/domain/derive";

/**
 * wa.me links carry a number and prefilled text — never a file (brief §7).
 * The bill itself lives behind a token-gated URL that renders on request.
 */

export function billUrl(base: string, invoice: Pick<Invoice, "invoice_no" | "token">): string {
  return `${base.replace(/\/+$/, "")}/bill/${encodeURIComponent(invoice.invoice_no)}?k=${invoice.token}`;
}

export function waLink(number: string, message: string): string {
  return `https://wa.me/${number.replace(/\D/g, "")}?text=${encodeURIComponent(message)}`;
}

export function billMessage(s: SettingsMap, c: Pick<Customer, "name">, inv: Invoice, url: string): string {
  return [
    `Assalam-o-Alaikum ${c.name},`,
    ``,
    `Your ${s.brand_name} internet bill ${inv.invoice_no} is ready.`,
    `Package: ${inv.package_name}`,
    `Amount: ${formatMoney(inv.amount, inv.currency || s.currency)}`,
    `Service: ${formatDate(inv.period_from)} to ${formatDate(inv.period_to)}`,
    `Please pay by ${formatDate(inv.due_on)}.`,
    ``,
    `View / download your bill:`,
    url,
    ...(s.payment_methods ? [``, `Pay via: ${s.payment_methods}`] : []),
    ...(s.support_whatsapp ? [`Questions: wa.me/${s.support_whatsapp}`] : []),
  ].join("\n");
}

export function reminderMessage(s: SettingsMap, c: Pick<Customer, "name">, daysLeft: number | null, open: Invoice | undefined, url: string | null): string {
  const status =
    daysLeft === null
      ? "Your connection is not active yet."
      : daysLeft < 0
        ? `Your ${s.brand_name} internet package expired ${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago.`
        : `Your ${s.brand_name} internet package: ${expiryLabel(daysLeft).toLowerCase()}.`;
  return [
    `Assalam-o-Alaikum ${c.name},`,
    ``,
    status,
    ...(open && url
      ? [`Bill ${open.invoice_no}: ${formatMoney(open.amount, open.currency || s.currency)}, due ${formatDate(open.due_on)}.`, url]
      : [`Please renew to stay connected.`]),
    ...(s.payment_methods ? [``, `Pay via: ${s.payment_methods}`] : []),
    ``,
    `Thank you — ${s.brand_name}`,
  ].join("\n");
}

/** Constant-time token comparison; hashing first equalises lengths. */
export function tokenMatches(expected: string, given: string | null | undefined): boolean {
  if (!expected || !given) return false;
  const a = createHash("sha256").update(expected).digest();
  const b = createHash("sha256").update(given).digest();
  return timingSafeEqual(a, b);
}
