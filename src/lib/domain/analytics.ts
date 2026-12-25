import type { Customer, Expense, Invoice, Package, Payment } from "@/lib/schema";
import { addDays, addMonths, daysBetween, formatDate, isIsoDate, monthOf } from "@/lib/time";
import { balanceOf, isDue } from "./derive";

/**
 * Profit & expense analytics for the dashboard. Pure: snapshot data in,
 * numbers out. Definitions:
 * - collected      Σ payment amounts dated in the range (reversals net off)
 * - package cost   Σ base price at payment — what the parent company charges
 * - gross profit   collected − package cost (= Σ profit_at_payment)
 * - expenses       Σ expenses dated in the range. Parent-company bills are
 *                  excluded by default because package cost already counts them;
 *                  `includeParent` adds them.
 * - net profit     gross profit − expenses
 */

export const PRESETS = ["today", "7d", "month", "last_month", "3m", "year", "all", "custom"] as const;
export type Preset = (typeof PRESETS)[number];

export const PRESET_LABELS: Record<Preset, string> = {
  today: "Today",
  "7d": "7 days",
  month: "This month",
  last_month: "Last month",
  "3m": "3 months",
  year: "This year",
  all: "All time",
  custom: "Custom",
};

export interface Filters {
  preset: Preset;
  from: string;
  to: string;
  package_id: string;
  area: string;
  method: string;
  category: string;
  includeParent: boolean;
}

export type RawFilters = Partial<Record<"range" | "from" | "to" | "pkg" | "area" | "method" | "cat" | "parent", string | string[] | undefined>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v)?.trim() ?? "";

/** URL params → filters with a concrete [from, to] range (inclusive). */
export function resolveFilters(raw: RawFilters, today: string, earliest: string): Filters {
  const requested = one(raw.range) as Preset;
  let preset: Preset = (PRESETS as readonly string[]).includes(requested) ? requested : "month";
  let from = today;
  let to = today;
  const month = monthOf(today);
  switch (preset) {
    case "today":
      break;
    case "7d":
      from = addDays(today, -6);
      break;
    case "month":
      from = `${month}-01`;
      break;
    case "last_month": {
      from = addMonths(`${month}-01`, -1);
      to = addDays(`${month}-01`, -1);
      break;
    }
    case "3m":
      from = addMonths(`${month}-01`, -2);
      break;
    case "year":
      from = `${today.slice(0, 4)}-01-01`;
      break;
    case "all":
      from = earliest && earliest < today ? earliest : today;
      break;
    case "custom": {
      const f = one(raw.from);
      const t = one(raw.to);
      if (isIsoDate(f) && isIsoDate(t)) {
        [from, to] = f <= t ? [f, t] : [t, f];
        if (daysBetween(from, to) > 3660) from = addDays(to, -3660);
      } else {
        preset = "month";
        from = `${month}-01`;
      }
      break;
    }
  }
  return {
    preset,
    from,
    to,
    package_id: one(raw.pkg),
    area: one(raw.area),
    method: one(raw.method),
    category: one(raw.cat),
    includeParent: one(raw.parent) === "1",
  };
}

export interface Totals {
  collected: number;
  packageCost: number;
  grossProfit: number;
  expenses: number;
  parentCompanyExpenses: number;
  netProfit: number;
  payments: number;
}

export interface Bucket extends Totals {
  key: string;
  label: string;
  from: string;
  to: string;
}

export interface Slice {
  key: string;
  label: string;
  amount: number;
  /** Secondary measure where it makes sense (profit for packages and areas). */
  profit?: number;
  count: number;
}

export interface Analytics {
  filters: Filters;
  rangeLabel: string;
  previous: { from: string; to: string } | null;
  totals: Totals;
  previousTotals: Totals | null;
  margin: number | null;
  customersPaid: number;
  newCustomers: number;
  billsIssued: number;
  billsPaid: number;
  collectionRate: number | null;
  dues: { amount: number; customers: number };
  /** Expenses cannot be attributed to an area: they are left out when filtering by area. */
  expensesFiltered: "all" | "package" | "none";
  granularity: "day" | "week" | "month";
  buckets: Bucket[];
  byPackage: Slice[];
  byArea: Slice[];
  byMethod: Slice[];
  byCategory: Slice[];
  recent: { kind: "payment" | "expense"; id: string; date: string; label: string; detail: string; amount: number; href?: string }[];
}

export interface AnalyticsData {
  payments: Payment[];
  expenses: Expense[];
  invoices: Invoice[];
  customers: Customer[];
  packages: Package[];
}

const inRange = (d: string, from: string, to: string) => !!d && d >= from && d <= to;

function totalsOf(pays: Payment[], exps: Expense[], includeParent: boolean): Totals {
  const collected = pays.reduce((s, p) => s + p.amount, 0);
  const packageCost = pays.reduce((s, p) => s + p.base_price_at_payment, 0);
  const grossProfit = pays.reduce((s, p) => s + p.profit_at_payment, 0);
  const parentCompanyExpenses = exps.filter((e) => e.category === "parent_company").reduce((s, e) => s + e.amount, 0);
  const expenses = exps.filter((e) => includeParent || e.category !== "parent_company").reduce((s, e) => s + e.amount, 0);
  return { collected, packageCost, grossProfit, expenses, parentCompanyExpenses, netProfit: grossProfit - expenses, payments: pays.filter((p) => p.amount > 0).length };
}

export function analytics(data: AnalyticsData, f: Filters): Analytics {
  const customers = new Map(data.customers.map((c) => [c.customer_id, c]));
  const packages = new Map(data.packages.map((p) => [p.package_id, p]));

  const payMatch = (p: Payment) =>
    (!f.package_id || p.package_id === f.package_id) && (!f.area || customers.get(p.customer_id)?.area === f.area) && (!f.method || p.method === f.method);
  const expensesFiltered: Analytics["expensesFiltered"] = f.area ? "none" : f.package_id ? "package" : "all";
  const expMatch = (e: Expense) => expensesFiltered !== "none" && (!f.package_id || e.related_package_id === f.package_id) && (!f.category || e.category === f.category);
  const custMatch = (c: Customer) => (!f.package_id || c.package_id === f.package_id) && (!f.area || c.area === f.area);

  const pays = data.payments.filter((p) => inRange(p.paid_on, f.from, f.to) && payMatch(p));
  const exps = data.expenses.filter((e) => inRange(e.date, f.from, f.to) && expMatch(e));
  const totals = totalsOf(pays, exps, f.includeParent);

  // The same length of time just before, for the change arrows.
  const span = daysBetween(f.from, f.to) + 1;
  const previous = f.preset === "all" ? null : { from: addDays(f.from, -span), to: addDays(f.from, -1) };
  const previousTotals = previous
    ? totalsOf(
        data.payments.filter((p) => inRange(p.paid_on, previous.from, previous.to) && payMatch(p)),
        data.expenses.filter((e) => inRange(e.date, previous.from, previous.to) && expMatch(e)),
        f.includeParent,
      )
    : null;

  const issued = data.invoices.filter((i) => inRange(i.issued_on, f.from, f.to) && i.status !== "void" && (!f.package_id || i.package_id === f.package_id) && (!f.area || customers.get(i.customer_id)?.area === f.area));
  const dueBills = data.invoices.filter((i) => isDue(i) && (!f.package_id || i.package_id === f.package_id) && (!f.area || customers.get(i.customer_id)?.area === f.area));

  // Buckets: days up to a month, weeks up to ~4 months, then calendar months.
  const granularity: Analytics["granularity"] = span <= 31 ? "day" : span <= 126 ? "week" : "month";
  const buckets: Bucket[] = [];
  if (granularity === "month") {
    let start = `${monthOf(f.from)}-01`;
    while (start <= f.to) {
      const end = addDays(addMonths(start, 1), -1);
      buckets.push(bucket(start < f.from ? f.from : start, end > f.to ? f.to : end, new Date(`${start}T00:00:00Z`).toLocaleString("en-GB", { month: "short", year: "2-digit", timeZone: "UTC" })));
      start = addMonths(start, 1);
    }
  } else {
    const step = granularity === "day" ? 1 : 7;
    for (let start = f.from; start <= f.to; start = addDays(start, step)) {
      const end = addDays(start, step - 1) > f.to ? f.to : addDays(start, step - 1);
      buckets.push(bucket(start, end, formatDate(start).replace(/ \d{4}$/, "")));
    }
  }
  function bucket(from: string, to: string, label: string): Bucket {
    return { key: from, label, from, to, ...totalsOf(pays.filter((p) => inRange(p.paid_on, from, to)), exps.filter((e) => inRange(e.date, from, to)), f.includeParent) };
  }

  const group = <T,>(rows: T[], key: (r: T) => string, label: (k: string) => string, amount: (r: T) => number, profit?: (r: T) => number): Slice[] => {
    const m = new Map<string, Slice>();
    for (const r of rows) {
      const k = key(r) || "—";
      const s = m.get(k) ?? { key: k, label: label(k), amount: 0, profit: profit ? 0 : undefined, count: 0 };
      s.amount += amount(r);
      if (profit) s.profit = (s.profit ?? 0) + profit(r);
      s.count += 1;
      m.set(k, s);
    }
    return [...m.values()].filter((s) => s.amount !== 0 || (s.profit ?? 0) !== 0).sort((a, b) => b.amount - a.amount);
  };

  const recent = [
    ...pays.map((p) => ({
      kind: "payment" as const,
      id: p.payment_id,
      date: p.paid_on,
      label: customers.get(p.customer_id)?.name ?? p.customer_id,
      detail: `${p.method} · ${p.invoice_no}`,
      amount: p.amount,
      href: `/customers/${encodeURIComponent(p.customer_id)}`,
    })),
    ...exps.map((e) => ({ kind: "expense" as const, id: e.expense_id, date: e.date, label: e.category.replace("_", " "), detail: e.notes || e.parent_company || e.expense_id, amount: -e.amount, href: "/expenses" })),
  ]
    .sort((a, b) => b.date.localeCompare(a.date) || b.id.localeCompare(a.id))
    .slice(0, 8);

  return {
    filters: f,
    rangeLabel: f.from === f.to ? formatDate(f.from) : `${formatDate(f.from)} – ${formatDate(f.to)}`,
    previous,
    totals,
    previousTotals,
    margin: totals.collected > 0 ? totals.netProfit / totals.collected : null,
    customersPaid: new Set(pays.filter((p) => p.amount > 0).map((p) => p.customer_id)).size,
    newCustomers: data.customers.filter((c) => inRange(c.joined_on, f.from, f.to) && custMatch(c)).length,
    billsIssued: issued.length,
    billsPaid: issued.filter((i) => i.status === "paid").length,
    collectionRate: issued.length ? issued.filter((i) => i.status === "paid").length / issued.length : null,
    dues: { amount: dueBills.reduce((s, i) => s + balanceOf(i), 0), customers: new Set(dueBills.map((i) => i.customer_id)).size },
    expensesFiltered,
    granularity,
    buckets,
    byPackage: group(pays, (p) => p.package_id, (k) => packages.get(k)?.package_name ?? k, (p) => p.amount, (p) => p.profit_at_payment),
    byArea: group(pays, (p) => customers.get(p.customer_id)?.area ?? "", (k) => (k === "—" ? "No area" : k), (p) => p.amount, (p) => p.profit_at_payment),
    byMethod: group(pays, (p) => p.method, (k) => METHOD_LABELS[k] ?? k, (p) => p.amount),
    byCategory: group(exps, (e) => e.category, (k) => k.replace("_", " ").replace(/^./, (c) => c.toUpperCase()), (e) => e.amount),
    recent,
  };
}

export const METHOD_LABELS: Record<string, string> = { easypaisa: "Easypaisa", jazzcash: "JazzCash", bank: "Bank", cash: "Cash", other: "Other" };

/** Earliest dated record, for "All time". */
export function earliestDate(data: Pick<AnalyticsData, "payments" | "expenses">): string {
  const dates = [...data.payments.map((p) => p.paid_on), ...data.expenses.map((e) => e.date)].filter(Boolean).sort();
  return dates[0] ?? "";
}
