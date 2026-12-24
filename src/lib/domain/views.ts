import type { Customer, Invoice } from "@/lib/schema";
import type { Snapshot, SettingsMap } from "@/lib/snapshot";
import { billUrl, reminderMessage, waLink } from "@/lib/billing/links";
import { daysLeft, expiryLabel } from "./derive";

/** One customer as the Customers screen shows it (and as the joined CSV exports it). */
export interface CustomerRow extends Customer {
  days_left: number | null;
  expiry_label: string;
  package_name: string;
  sell_price: number;
  open_invoice_no: string;
  open_invoice_amount: number;
  open_invoice_due: string;
  remind_url: string;
}

export function customerRows(snapshot: Snapshot, today: string, origin: string, settings: SettingsMap): CustomerRow[] {
  const pkgs = new Map(snapshot.packages.map((p) => [p.data.package_id, p.data]));
  const open = new Map<string, Invoice>();
  for (const i of snapshot.invoices) if (i.data.status === "unpaid") open.set(i.data.customer_id, i.data);
  return snapshot.customers.map(({ data: c }) => {
    const d = daysLeft(c.expires_on, today);
    const inv = open.get(c.customer_id);
    const url = inv ? billUrl(origin, inv) : null;
    return {
      ...c,
      days_left: d,
      expiry_label: c.account_status === "active" ? expiryLabel(d) : c.account_status === "suspended" ? "Suspended" : "Cancelled",
      package_name: pkgs.get(c.package_id)?.package_name ?? c.package_id,
      sell_price: pkgs.get(c.package_id)?.sell_price ?? 0,
      open_invoice_no: inv?.invoice_no ?? "",
      open_invoice_amount: inv?.amount ?? 0,
      open_invoice_due: inv?.due_on ?? "",
      remind_url: c.whatsapp ? waLink(c.whatsapp, reminderMessage(settings, c, d, inv, url)) : "",
    };
  });
}
