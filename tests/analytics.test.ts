import { describe, expect, it } from "vitest";
import { analytics, earliestDate, resolveFilters, type AnalyticsData } from "@/lib/domain/analytics";
import type { Customer, Expense, Invoice, Package, Payment } from "@/lib/schema";

const TODAY = "2026-12-25";

const pkg = (id: string, name: string): Package => ({ package_id: id, package_name: name, speed: "", base_price: 1000, sell_price: 1500, duration_days: 30, is_active: true, parent_company: "", notes: "", request_id: "", billing_cycle: "monthly" });
const cust = (id: string, area: string, package_id = "PKG-1", joined_on = "2026-01-01"): Customer =>
  ({ customer_id: id, name: id, whatsapp: "", email: "", address: "", area, package_id, connection_type: "", activated_on: "", expires_on: "", bill_status: "paid", last_invoice_no: "", account_status: "active", joined_on, notes: "", request_id: "", billing_day: 0 }) as Customer;
let n = 0;
const pay = (customer_id: string, paid_on: string, amount: number, base: number, extra: Partial<Payment> = {}): Payment =>
  ({ payment_id: `PAY-${String(++n).padStart(6, "0")}`, customer_id, invoice_no: "INV-1", package_id: "PKG-1", amount, base_price_at_payment: base, sell_price_at_payment: amount, profit_at_payment: amount - base, method: "cash", paid_on, period_from: paid_on, period_to: paid_on, recorded_by: "S-001", reverses_payment_id: "", notes: "", request_id: "", ...extra }) as Payment;
const exp = (date: string, amount: number, category: Expense["category"], extra: Partial<Expense> = {}): Expense =>
  ({ expense_id: `EXP-${String(++n).padStart(5, "0")}`, date, category, parent_company: "", amount, related_package_id: "", invoice_ref: "", recorded_by: "S-001", notes: "", request_id: "", ...extra }) as Expense;

function data(): AnalyticsData {
  return {
    packages: [pkg("PKG-1", "Basic"), pkg("PKG-2", "Premium")],
    customers: [cust("C-1", "Clifton"), cust("C-2", "Malir", "PKG-2", "2026-12-10")],
    payments: [
      pay("C-1", "2026-12-05", 1500, 1000),
      pay("C-2", "2026-12-20", 3000, 2000, { package_id: "PKG-2", method: "easypaisa" }),
      pay("C-1", "2026-11-05", 1500, 1000),
    ],
    expenses: [exp("2026-12-25", 5000, "hardware", { related_package_id: "PKG-2" }), exp("2026-12-02", 2000, "parent_company"), exp("2026-11-10", 300, "fuel")],
    invoices: [] as Invoice[],
  };
}

describe("dashboard analytics", () => {
  it("net profit = gross profit − expenses; parent-company bills only when asked", () => {
    const a = analytics(data(), resolveFilters({ range: "month" }, TODAY, ""));
    expect(a.totals).toMatchObject({ collected: 4500, packageCost: 3000, grossProfit: 1500, expenses: 5000, parentCompanyExpenses: 2000, netProfit: -3500, payments: 2 });
    const withParent = analytics(data(), resolveFilters({ range: "month", parent: "1" }, TODAY, ""));
    expect(withParent.totals).toMatchObject({ expenses: 7000, netProfit: -5500 });
  });

  it("compares with the same length of time before", () => {
    const a = analytics(data(), resolveFilters({ range: "month" }, TODAY, ""));
    expect(a.filters).toMatchObject({ from: "2026-12-01", to: "2026-12-25" });
    expect(a.previous).toEqual({ from: "2026-11-06", to: "2026-11-30" });
    expect(a.previousTotals).toMatchObject({ collected: 0, expenses: 300, netProfit: -300 });
  });

  it("filters by package, area and method", () => {
    const byPkg = analytics(data(), resolveFilters({ range: "month", pkg: "PKG-2" }, TODAY, ""));
    expect(byPkg.totals).toMatchObject({ collected: 3000, expenses: 5000 }); // the hardware was for PKG-2
    expect(byPkg.expensesFiltered).toBe("package");
    const byArea = analytics(data(), resolveFilters({ range: "month", area: "Clifton" }, TODAY, ""));
    expect(byArea.totals).toMatchObject({ collected: 1500, expenses: 0 });
    expect(byArea.expensesFiltered).toBe("none");
    const byMethod = analytics(data(), resolveFilters({ range: "month", method: "easypaisa" }, TODAY, ""));
    expect(byMethod.totals.collected).toBe(3000);
    expect(analytics(data(), resolveFilters({ range: "month", cat: "fuel" }, TODAY, "")).totals.expenses).toBe(0);
  });

  it("resolves every preset and a custom range; bad input falls back to this month", () => {
    const r = (raw: Record<string, string>) => resolveFilters(raw, TODAY, "2026-03-04");
    expect(r({ range: "today" })).toMatchObject({ from: TODAY, to: TODAY });
    expect(r({ range: "7d" })).toMatchObject({ from: "2026-12-19", to: TODAY });
    expect(r({ range: "last_month" })).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(r({ range: "3m" })).toMatchObject({ from: "2026-10-01", to: TODAY });
    expect(r({ range: "year" })).toMatchObject({ from: "2026-01-01", to: TODAY });
    expect(r({ range: "all" })).toMatchObject({ from: "2026-03-04", to: TODAY });
    expect(r({ range: "custom", from: "2026-12-10", to: "2026-12-01" })).toMatchObject({ from: "2026-12-01", to: "2026-12-10" });
    expect(r({ range: "custom", from: "nope" })).toMatchObject({ preset: "month", from: "2026-12-01" });
    expect(r({ range: "bogus" }).preset).toBe("month");
  });

  it("buckets by day, week or month and the buckets add up to the totals", () => {
    const day = analytics(data(), resolveFilters({ range: "month" }, TODAY, ""));
    expect(day.granularity).toBe("day");
    expect(day.buckets).toHaveLength(25);
    expect(day.buckets.reduce((s, b) => s + b.netProfit, 0)).toBe(day.totals.netProfit);
    const year = analytics(data(), resolveFilters({ range: "year" }, TODAY, ""));
    expect(year.granularity).toBe("month");
    expect(year.buckets).toHaveLength(12);
    expect(year.buckets.reduce((s, b) => s + b.collected, 0)).toBe(year.totals.collected);
    expect(analytics(data(), resolveFilters({ range: "3m" }, TODAY, "")).granularity).toBe("week");
  });

  it("breaks down by package, area, method and category, and counts new customers", () => {
    const a = analytics(data(), resolveFilters({ range: "month" }, TODAY, ""));
    expect(a.byPackage.map((s) => [s.label, s.amount, s.profit])).toEqual([
      ["Premium", 3000, 1000],
      ["Basic", 1500, 500],
    ]);
    expect(a.byArea.map((s) => s.label)).toEqual(["Malir", "Clifton"]);
    expect(a.byMethod.map((s) => s.label)).toEqual(["Easypaisa", "Cash"]);
    expect(a.byCategory.map((s) => [s.label, s.amount])).toEqual([
      ["Hardware", 5000],
      ["Parent company", 2000],
    ]);
    expect(a.newCustomers).toBe(1);
    expect(a.recent[0]).toMatchObject({ kind: "expense", amount: -5000 });
    expect(earliestDate(data())).toBe("2026-11-05");
  });
});
