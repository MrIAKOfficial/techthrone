import type { BillingCycle, Customer, Invoice } from "@/lib/schema";
import type { Snapshot, SettingsMap } from "@/lib/snapshot";
import { billUrl, reminderMessage, waLink } from "@/lib/billing/links";
import { balanceOf, daysLeft, expiryLabel, isDue, isOpenBill } from "./derive";

/** One customer as the Customers screen shows it (and as the joined CSV exports it). */
export interface CustomerRow extends Customer {
  days_left: number | null;
  expiry_label: string;
  package_name: string;
  /** What this customer pays a month: their own price, else the package's. */
  sell_price: number;
  package_price: number;
  open_invoice_no: string;
  open_invoice_amount: number;
  open_invoice_due: string;
  open_period_from: string;
  open_period_to: string;
  open_package_amount: number;
  open_extra_charges: string;
  billing_cycle: BillingCycle;
  duration_days: number;
  dues: DueBill[];
  dues_amount: number;
  remind_url: string;
}

/** A pay-later bill: service given, payment owed. */
export interface DueBill {
  invoice_no: string;
  /** Still owed (after any part payments). */
  amount: number;
  /** The bill's full amount, and what has been paid towards it. */
  total: number;
  paid: number;
  label: string;
  period_from: string;
  period_to: string;
  due_on: string;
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
  dues: DueBill[];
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
    dues: r.dues,
  };
}

/** Customer rows for screens. Archived customers are left out unless asked for. */
export function customerRows(snapshot: Snapshot, today: string, origin: string, settings: SettingsMap, opts: { archived?: "exclude" | "include" | "only" } = {}): CustomerRow[] {
  const which = opts.archived ?? "exclude";
  const pkgs = new Map(snapshot.packages.map((p) => [p.data.package_id, p.data]));
  const open = new Map<string, Invoice>();
  const dues = new Map<string, DueBill[]>();
  for (const { data: i } of snapshot.invoices) {
    if (isOpenBill(i)) open.set(i.customer_id, i);
    else if (isDue(i)) dues.set(i.customer_id, [...(dues.get(i.customer_id) ?? []), { invoice_no: i.invoice_no, amount: balanceOf(i), total: i.amount, paid: i.amount_paid || 0, label: i.package_name, period_from: i.period_from, period_to: i.period_to, due_on: i.due_on }]);
  }
  const rows = snapshot.customers.filter(({ data: c }) => (which === "include" ? true : which === "only" ? !!c.archived_on : !c.archived_on));
  return rows.map(({ data: c }) => {
    const d = daysLeft(c.expires_on, today);
    const inv = open.get(c.customer_id);
    const url = inv ? billUrl(origin, inv) : null;
    const pkg = pkgs.get(c.package_id);
    const owed = (dues.get(c.customer_id) ?? []).sort((a, b) => a.period_from.localeCompare(b.period_from));
    return {
      ...c,
      days_left: d,
      expiry_label: c.account_status === "active" ? expiryLabel(d) : c.account_status === "suspended" ? "Suspended" : "Cancelled",
      package_name: pkgs.get(c.package_id)?.package_name ?? c.package_id,
      sell_price: c.monthly_price > 0 ? c.monthly_price : (pkg?.sell_price ?? 0),
      package_price: pkg?.sell_price ?? 0,
      open_invoice_no: inv?.invoice_no ?? "",
      open_invoice_amount: inv?.amount ?? 0,
      open_invoice_due: inv?.due_on ?? "",
      open_period_from: inv?.period_from ?? "",
      open_period_to: inv?.period_to ?? "",
      open_package_amount: inv?.package_amount ?? 0,
      open_extra_charges: inv?.extra_charges ?? "",
      billing_cycle: pkg?.billing_cycle ?? "monthly",
      duration_days: pkg?.duration_days ?? 30,
      dues: owed,
      dues_amount: owed.reduce((s, x) => s + x.amount, 0),
      remind_url: c.whatsapp ? waLink(c.whatsapp, reminderMessage(settings, c, d, inv, url, owed)) : "",
    };
  });
}
