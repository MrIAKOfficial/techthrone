import { createHash, timingSafeEqual } from "node:crypto";
import { formatMoney } from "@/lib/format";
import type { Customer, Invoice } from "@/lib/schema";
import type { SettingsMap } from "@/lib/snapshot";
import { formatDate } from "@/lib/time";
import { expiryLabel } from "@/lib/domain/derive";
import { accountLines, parseAccounts } from "./accounts";
import { billLines } from "./charges";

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

/** "Pay to" block shared by bills and reminders: the accounts, else the free-text instructions. */
function payLines(s: SettingsMap): string[] {
  const accounts = parseAccounts(s.payment_accounts);
  if (accounts.length) return [``, `*Pay online to any account:*`, ...accountLines(accounts).map((l) => `• ${l}`)];
  return s.payment_methods ? [``, `Pay via: ${s.payment_methods}`] : [];
}

export function billMessage(s: SettingsMap, c: Pick<Customer, "name">, inv: Invoice, url: string, accountUrl = ""): string {
  const cur = inv.currency || s.currency;
  const lines = billLines(inv);
  const breakdown =
    lines.length > 1
      ? lines.map((l) => `• ${l.kind === "package" ? `Package (${l.label})` : l.label}: ${l.amount < 0 ? "-" : ""}${formatMoney(Math.abs(l.amount), cur)}`)
      : [`Package: ${inv.package_name}`];
  return [
    `Assalam-o-Alaikum ${c.name},`,
    ``,
    `Your ${s.brand_name} bill ${inv.invoice_no} is ready.`,
    ...breakdown,
    `*Total: ${formatMoney(inv.amount, cur)}*`,
    `Service: ${formatDate(inv.period_from)} to ${formatDate(inv.period_to)}`,
    `Please pay by ${formatDate(inv.due_on)}.`,
    ``,
    `View / download your bill:`,
    url,
    ...payLines(s),
    ...(parseAccounts(s.payment_accounts).length ? [`Please send the payment screenshot here with bill no. ${inv.invoice_no}.`] : []),
    ...(accountUrl ? [``, `All your bills and payments:`, accountUrl] : []),
    ...(s.support_whatsapp ? [``, `Questions: wa.me/${s.support_whatsapp}`] : []),
  ].join("\n");
}

export function reminderMessage(
  s: SettingsMap,
  c: Pick<Customer, "name">,
  daysLeft: number | null,
  open: Invoice | undefined,
  url: string | null,
  dues: Pick<Invoice, "invoice_no" | "amount" | "due_on">[] = [],
): string {
  const owed = dues.reduce((sum, d) => sum + d.amount, 0);
  const status =
    daysLeft === null
      ? "Your connection is not active yet."
      : daysLeft < 0
        ? `Your ${s.brand_name} package expired ${-daysLeft} day${daysLeft === -1 ? "" : "s"} ago.`
        : `Your ${s.brand_name} package: ${expiryLabel(daysLeft).toLowerCase()}.`;
  return [
    `Assalam-o-Alaikum ${c.name},`,
    ``,
    status,
    ...(open && url
      ? [`Bill ${open.invoice_no}: ${formatMoney(open.amount, open.currency || s.currency)}, due ${formatDate(open.due_on)}.`, url]
      : owed
        ? []
        : [`Please renew to stay connected.`]),
    ...(owed
      ? [
          ``,
          `*Outstanding dues: ${formatMoney(owed, s.currency)}*`,
          ...dues.map((d) => `• ${d.invoice_no}: ${formatMoney(d.amount, s.currency)}, promised by ${formatDate(d.due_on)}`),
          `Please clear the dues.`,
        ]
      : []),
    ...payLines(s),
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
