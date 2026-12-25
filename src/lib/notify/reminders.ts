import type { Customer, Expense, Invoice, Package, Payment } from "@/lib/schema";
import { addDays } from "@/lib/time";
import { dashboardStats } from "@/lib/domain/derive";

/**
 * The three daily "check the system" reminders. Pure: snapshot in, message
 * out. Money is included only for people allowed to see reports, because a
 * notification shows on the lock screen.
 */

export const SLOTS = ["morning", "afternoon", "evening"] as const;
export type Slot = (typeof SLOTS)[number];

/** Business-time hours the crons fire at (Vercel runs them within the hour). */
export const SLOT_HOURS: Record<Slot, number> = { morning: 9, afternoon: 14, evening: 20 };

export interface ReminderData {
  customers: Customer[];
  packages: Package[];
  payments: Payment[];
  invoices: Invoice[];
  expenses: Expense[];
}

export interface Reminder {
  title: string;
  body: string;
  url: string;
  /** Same tag replaces the previous reminder instead of stacking up. */
  tag: string;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function buildReminder(slot: Slot, data: ReminderData, today: string, opts: { showMoney: boolean; currency: string; brand: string }): Reminder {
  const s = dashboardStats(data, today);
  const money = (n: number) => `${opts.currency} ${n.toLocaleString("en-US")}`;
  const paidToday = data.payments.filter((p) => p.paid_on === today && p.amount > 0);
  const collectedToday = paidToday.reduce((sum, p) => sum + p.amount, 0);
  const expensesToday = data.expenses.filter((e) => e.date === today);
  const expiringTomorrow = data.customers.filter((c) => c.account_status === "active" && c.expires_on === addDays(today, 1)).length;

  const issues: string[] = [];
  if (s.expired) issues.push(`${plural(s.expired, "expired connection")}`);
  if (s.expiringThisWeek) issues.push(`${s.expiringThisWeek} expiring this week`);
  if (s.unpaidBills) issues.push(plural(s.unpaidBills, "unpaid bill"));
  if (s.duesCustomers) issues.push(opts.showMoney ? `${money(s.duesAmount)} owed (pay later)` : `${plural(s.duesCustomers, "customer")} owing dues`);

  switch (slot) {
    case "morning":
      return {
        title: `Good morning · ${opts.brand}`,
        body: issues.length ? `To do today: ${issues.join(", ")}. Send bills and reminders.` : "All customers are paid up. Check for new connections and requests.",
        url: s.expired || s.expiringThisWeek ? "/customers?chip=w1" : "/customers",
        tag: "daily-check",
      };
    case "afternoon":
      return {
        title: "Midday check",
        body: [
          paidToday.length ? `${plural(paidToday.length, "payment")} recorded today${opts.showMoney ? ` (${money(collectedToday)})` : ""}.` : "No payments recorded yet today.",
          "Record any payments received and send reminders.",
          expiringTomorrow ? `${expiringTomorrow} expire${expiringTomorrow === 1 ? "s" : ""} tomorrow.` : "",
        ]
          .filter(Boolean)
          .join(" "),
        url: s.unpaidBills ? "/customers?chip=unpaid" : "/payments",
        tag: "daily-check",
      };
    case "evening":
      return {
        title: "End of day",
        body: [
          `Today: ${plural(paidToday.length, "payment")}${opts.showMoney ? ` (${money(collectedToday)})` : ""}, ${plural(expensesToday.length, "expense")}.`,
          "Enter any payments or expenses not yet in the system.",
          s.unpaidBills ? `${plural(s.unpaidBills, "bill")} still unpaid.` : "",
        ]
          .filter(Boolean)
          .join(" "),
        url: "/",
        tag: "daily-check",
      };
  }
}
