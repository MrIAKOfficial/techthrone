import type { Customer, Invoice, Package, Payment } from "@/lib/schema";
import { addDays, addMonths, dayOf, daysBetween, isMonthEnd, monthOf, type IsoDate } from "@/lib/time";

/**
 * Everything derived lives here and is computed from the snapshot. Nothing in
 * this file is ever written to the sheet.
 */

/** expires_on − today. null when the customer has never been activated. */
export function daysLeft(expiresOn: string, today: IsoDate): number | null {
  if (!expiresOn) return null;
  return daysBetween(today, expiresOn);
}

export type Cycle = Pick<Package, "billing_cycle" | "duration_days">;

/** An unpaid bill for service not yet given: paying it starts the term. */
export const isOpenBill = (i: Pick<Invoice, "status" | "credit_activated_on">) => i.status === "unpaid" && !i.credit_activated_on;
/** Service already given on credit ("pay later"); payment still owed. */
export const isDue = (i: Pick<Invoice, "status" | "credit_activated_on">) => i.status === "unpaid" && !!i.credit_activated_on;
/** Old dues added by hand (an earlier balance), not a monthly bill. */
export const isOldDues = (i: Pick<Invoice, "cost">) => !!i.cost;
/**
 * A customer's whole record with you: when their service ran (from paid or
 * pay-later bills, and their own dates), how many bills, and what they paid.
 */
export function serviceHistory(
  c: Pick<Customer, "customer_id" | "activated_on" | "expires_on">,
  invoices: Pick<Invoice, "customer_id" | "status" | "period_from" | "period_to" | "credit_activated_on" | "cost">[],
  payments: { customer_id: string; amount: number }[],
) {
  const mine = invoices.filter((i) => i.customer_id === c.customer_id && i.status !== "void");
  const served = mine.filter((i) => !i.cost && (i.status === "paid" || !!i.credit_activated_on));
  const starts = [c.activated_on, ...served.map((i) => i.period_from)].filter(Boolean).sort();
  const ends = [c.expires_on, ...served.map((i) => i.period_to)].filter(Boolean).sort();
  return {
    from: starts[0] ?? "",
    to: ends[ends.length - 1] ?? "",
    bills: mine.length,
    paid: payments.filter((p) => p.customer_id === c.customer_id).reduce((s, p) => s + p.amount, 0),
  };
}

/** Anything worth keeping: service dates, bills or payments. Such customers are archived, never deleted. */
export function hasHistory(c: Pick<Customer, "customer_id" | "activated_on" | "expires_on">, invoices: { customer_id: string }[], payments: { customer_id: string }[]) {
  return !!(c.activated_on || c.expires_on) || invoices.some((i) => i.customer_id === c.customer_id) || payments.some((p) => p.customer_id === c.customer_id);
}

/** What is still owed on a bill: its amount less any part payments. */
export const balanceOf = (i: Pick<Invoice, "amount" | "amount_paid">) => Math.max(0, i.amount - (i.amount_paid || 0));

/**
 * The day of month a term starting on `from` renews on. Keeps a stored billing
 * day when `from` is consistent with it — the same day, or a month end that
 * clamped it (billing day 31 → 28 Feb) — so a 31st customer returns to the 31st
 * in March instead of drifting to the 28th. Otherwise the day of `from`.
 */
export function billingAnchor(from: IsoDate, storedDay: number): number {
  const d = dayOf(from);
  if (storedDay >= 1 && storedDay <= 31 && (storedDay === d || (storedDay > d && isMonthEnd(from)))) return storedDay;
  return d;
}

/**
 * The renewal rule (brief §6). Paying early never costs the customer days: an
 * active term continues from its expiry; a lapsed one restarts today. Monthly
 * packages run to the same date next month (28–31 days); "days" packages run
 * a fixed duration_days.
 */
export function nextPeriod(expiresOn: string, today: IsoDate, cycle: Cycle, billingDay = 0): { from: IsoDate; to: IsoDate } {
  const left = daysLeft(expiresOn, today);
  const continuing = left !== null && left > 0;
  const from = continuing ? expiresOn : today;
  if (cycle.billing_cycle === "days") return { from, to: addDays(from, Math.max(1, cycle.duration_days || 30)) };
  const anchor = continuing ? billingAnchor(from, billingDay) : dayOf(from);
  return { from, to: addMonths(from, 1, anchor) };
}

export function cycleLabel(cycle: Cycle): string {
  return cycle.billing_cycle === "days" ? `${cycle.duration_days} days` : "Monthly";
}

export const CHIPS = ["all", "active", "d1", "d2", "d3", "w1", "expired", "unpaid", "dues", "inactive"] as const;
export type Chip = (typeof CHIPS)[number];

export const CHIP_LABELS: Record<Chip, string> = {
  all: "All",
  active: "Active",
  d1: "Expiring ≤ 1 day",
  d2: "Expiring ≤ 2 days",
  d3: "Expiring ≤ 3 days",
  w1: "Expiring ≤ 1 week",
  expired: "Expired",
  unpaid: "Unpaid bill",
  dues: "Owes dues",
  inactive: "Suspended / cancelled",
};

export interface ChipSubject {
  days_left: number | null;
  bill_status: string;
  account_status: string;
  /** Outstanding pay-later dues, PKR. */
  dues_amount?: number;
}

/** Cumulative buckets: "≤ 3 days" includes everyone in "≤ 1 day". */
export function inChip(chip: Chip, c: ChipSubject): boolean {
  const live = c.account_status === "active";
  const d = c.days_left;
  switch (chip) {
    case "all":
      return true;
    case "inactive":
      return !live;
    case "unpaid":
      return c.account_status !== "cancelled" && c.bill_status !== "paid";
    case "dues":
      return (c.dues_amount ?? 0) > 0;
    case "expired":
      return live && (d === null || d < 0);
    case "active":
      return live && d !== null && d > 7;
    case "d1":
      return live && d !== null && d >= 0 && d <= 1;
    case "d2":
      return live && d !== null && d >= 0 && d <= 2;
    case "d3":
      return live && d !== null && d >= 0 && d <= 3;
    case "w1":
      return live && d !== null && d >= 0 && d <= 7;
  }
}

export function chipCounts(rows: ChipSubject[]): Record<Chip, number> {
  const counts = Object.fromEntries(CHIPS.map((c) => [c, 0])) as Record<Chip, number>;
  for (const r of rows) for (const chip of CHIPS) if (inChip(chip, r)) counts[chip]++;
  return counts;
}

/** Has service today (not expired, account active). */
export function isLive(c: Pick<Customer, "account_status" | "expires_on">, today: IsoDate): boolean {
  const d = daysLeft(c.expires_on, today);
  return c.account_status === "active" && d !== null && d >= 0;
}

export function expiryLabel(d: number | null): string {
  if (d === null) return "Never activated";
  if (d < 0) return `Expired ${-d} day${d === -1 ? "" : "s"} ago`;
  if (d === 0) return "Expires today";
  if (d === 1) return "Expires tomorrow";
  return `${d} days left`;
}

export interface PackageStats {
  /** Package list price minus base price (what a customer without their own price earns you). */
  profit: number;
  margin: number | null;
  activeCount: number;
  /** What active customers actually pay per bill: lowest, highest, average. Package price when nobody is active. */
  minPrice: number;
  maxPrice: number;
  avgPrice: number;
  /** Average real profit per active customer, and the real margin across them. */
  avgProfit: number;
  actualMargin: number | null;
  /** How many active customers pay each price, most common first. */
  tiers: { price: number; count: number }[];
  monthlyProfit: number;
  monthlyRevenue: number;
  monthlyCost: number;
}

/** A package's price per month: monthly as-is; fixed-day packages scaled to an average month. */
const perMonth = (amount: number, cycle: Cycle) =>
  cycle.billing_cycle !== "days" ? amount : cycle.duration_days > 0 ? (amount * 30.44) / cycle.duration_days : 0;

export function packageStats(pkg: Package, customers: Customer[], today: IsoDate): PackageStats {
  const profit = pkg.sell_price - pkg.base_price;
  const live = customers.filter((c) => c.package_id === pkg.package_id && isLive(c, today));
  const activeCount = live.length;
  // Customers on their own price bill that, not the package price.
  const prices = live.map((c) => ((c.monthly_price ?? 0) > 0 ? c.monthly_price : pkg.sell_price));
  const billed = prices.reduce((sum, p) => sum + p, 0);
  const counts = new Map<number, number>();
  for (const p of prices) counts.set(p, (counts.get(p) ?? 0) + 1);
  const avgPrice = activeCount ? billed / activeCount : pkg.sell_price;
  return {
    profit,
    margin: pkg.sell_price > 0 ? profit / pkg.sell_price : null,
    activeCount,
    minPrice: activeCount ? Math.min(...prices) : pkg.sell_price,
    maxPrice: activeCount ? Math.max(...prices) : pkg.sell_price,
    avgPrice: Math.round(avgPrice),
    avgProfit: Math.round(avgPrice - pkg.base_price),
    actualMargin: avgPrice > 0 ? (avgPrice - pkg.base_price) / avgPrice : null,
    tiers: [...counts.entries()].map(([price, count]) => ({ price, count })).sort((a, b) => b.count - a.count || a.price - b.price),
    monthlyProfit: Math.round(perMonth(billed - activeCount * pkg.base_price, pkg)),
    monthlyRevenue: Math.round(perMonth(billed, pkg)),
    monthlyCost: Math.round(activeCount * perMonth(pkg.base_price, pkg)),
  };
}

export interface DashboardStats {
  activeCustomers: number;
  expiringThisWeek: number;
  expired: number;
  unpaidBills: number;
  mrr: number;
  monthlyCost: number;
  monthlyProfit: number;
  collectedThisMonth: number;
  profitBookedThisMonth: number;
  /** Pay-later dues still owed, and by how many customers. */
  duesAmount: number;
  duesCustomers: number;
}

export function dashboardStats(
  data: { customers: Customer[]; packages: Package[]; payments: Payment[]; invoices: Invoice[] },
  today: IsoDate,
): DashboardStats {
  const subjects = data.customers.map((c) => ({ ...c, days_left: daysLeft(c.expires_on, today) }));
  const counts = chipCounts(subjects);
  let mrr = 0;
  let cost = 0;
  let profit = 0;
  for (const p of data.packages) {
    const s = packageStats(p, data.customers, today);
    mrr += s.monthlyRevenue;
    cost += s.monthlyCost;
    profit += s.monthlyProfit;
  }
  const month = monthOf(today);
  const thisMonth = data.payments.filter((p) => monthOf(p.paid_on || "0000-00") === month);
  return {
    activeCustomers: data.customers.filter((c) => isLive(c, today)).length,
    expiringThisWeek: counts.w1,
    expired: counts.expired,
    unpaidBills: data.invoices.filter(isOpenBill).length,
    mrr,
    monthlyCost: cost,
    monthlyProfit: profit,
    collectedThisMonth: thisMonth.reduce((s, p) => s + p.amount, 0),
    profitBookedThisMonth: thisMonth.reduce((s, p) => s + p.profit_at_payment, 0),
    duesAmount: data.invoices.filter(isDue).reduce((s, i) => s + i.amount, 0),
    duesCustomers: new Set(data.invoices.filter(isDue).map((i) => i.customer_id)).size,
  };
}

export interface AttentionItem {
  customerId: string;
  name: string;
  reason: string;
  severity: "high" | "medium";
  sort: number;
}

export function needsAttention(customers: Customer[], invoices: Invoice[], today: IsoDate): AttentionItem[] {
  const items: AttentionItem[] = [];
  const openByCustomer = new Map(invoices.filter(isOpenBill).map((i) => [i.customer_id, i]));
  const overdueDues = new Map<string, Invoice[]>();
  for (const i of invoices) if (isDue(i) && i.due_on && i.due_on < today) overdueDues.set(i.customer_id, [...(overdueDues.get(i.customer_id) ?? []), i]);
  for (const c of customers) {
    const owed = overdueDues.get(c.customer_id);
    if (owed && c.account_status !== "cancelled") {
      const total = owed.reduce((s, i) => s + balanceOf(i), 0);
      const since = owed.map((i) => i.due_on).sort()[0]!;
      items.push({ customerId: c.customer_id, name: c.name, reason: `Owes PKR ${total.toLocaleString("en-US")} (dues) — promised by ${since}`, severity: "high", sort: 0 });
      continue;
    }
    if (c.account_status !== "active") continue;
    const d = daysLeft(c.expires_on, today);
    const open = openByCustomer.get(c.customer_id);
    if (open && open.due_on && open.due_on < today) {
      items.push({ customerId: c.customer_id, name: c.name, reason: `Bill ${open.invoice_no} overdue since ${open.due_on}`, severity: "high", sort: 0 });
    } else if (d !== null && d < 0 && d >= -14) {
      items.push({ customerId: c.customer_id, name: c.name, reason: expiryLabel(d), severity: "high", sort: 1 });
    } else if (d !== null && d >= 0 && d <= 3 && !open) {
      items.push({ customerId: c.customer_id, name: c.name, reason: `${expiryLabel(d)} — no bill sent`, severity: "medium", sort: 2 + d });
    }
  }
  return items.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
}
