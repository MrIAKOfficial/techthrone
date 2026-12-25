import type { BillingCycle, Customer, Invoice } from "@/lib/schema";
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
  open_period_from: string;
  open_period_to: string;
  open_package_amount: number;
  open_extra_charges: string;
  billing_cycle: BillingCycle;
  duration_days: number;
  remind_url: string;
}

/** What the send-bill / payment / status dialogs need about one customer. */
export interface DialogCustomer {
  customer_id: string;
  name: string;
  whatsapp: string;
  account_status: string;
  expires_on: string;
  billing_day: number;
  package_name: string;
  sell_price: number;
  billing_cycle: BillingCycle;
  duration_days: number;
  open_invoice_no: string;
  open_invoice_amount: number;
  open_period_from: string;
  open_period_to: string;
  open_package_amount: number;
  open_extra_charges: string;
}

export function dialogCustomer(r: CustomerRow): DialogCustomer {
  return {
    customer_id: r.customer_id,
    name: r.name,
    whatsapp: r.whatsapp,
    account_status: r.account_status,
    expires_on: r.expires_on,
    billing_day: r.billing_day,
    package_name: r.package_name,
    sell_price: r.sell_price,
    billing_cycle: r.billing_cycle,
    duration_days: r.duration_days,
    open_invoice_no: r.open_invoice_no,
    open_invoice_amount: r.open_invoice_amount,
    open_period_from: r.open_period_from,
    open_period_to: r.open_period_to,
    open_package_amount: r.open_package_amount,
    open_extra_charges: r.open_extra_charges,
  };
}

export function customerRows(snapshot: Snapshot, today: string, origin: string, settings: SettingsMap): CustomerRow[] {
  const pkgs = new Map(snapshot.packages.map((p) => [p.data.package_id, p.data]));
  const open = new Map<string, Invoice>();
  for (const i of snapshot.invoices) if (i.data.status === "unpaid") open.set(i.data.customer_id, i.data);
  return snapshot.customers.map(({ data: c }) => {
    const d = daysLeft(c.expires_on, today);
    const inv = open.get(c.customer_id);
    const url = inv ? billUrl(origin, inv) : null;
    const pkg = pkgs.get(c.package_id);
    return {
      ...c,
      days_left: d,
      expiry_label: c.account_status === "active" ? expiryLabel(d) : c.account_status === "suspended" ? "Suspended" : "Cancelled",
      package_name: pkgs.get(c.package_id)?.package_name ?? c.package_id,
      sell_price: pkgs.get(c.package_id)?.sell_price ?? 0,
      open_invoice_no: inv?.invoice_no ?? "",
      open_invoice_amount: inv?.amount ?? 0,
      open_invoice_due: inv?.due_on ?? "",
      open_period_from: inv?.period_from ?? "",
      open_period_to: inv?.period_to ?? "",
      open_package_amount: inv?.package_amount ?? 0,
      open_extra_charges: inv?.extra_charges ?? "",
      billing_cycle: pkg?.billing_cycle ?? "monthly",
      duration_days: pkg?.duration_days ?? 30,
      remind_url: c.whatsapp ? waLink(c.whatsapp, reminderMessage(settings, c, d, inv, url)) : "",
    };
  });
}
