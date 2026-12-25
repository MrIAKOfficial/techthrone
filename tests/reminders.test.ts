import { describe, expect, it } from "vitest";
import { MemoryKvStore } from "@/lib/kv/store";
import { addSubscription, listSubscriptions, removeSubscription } from "@/lib/notify/push";
import { buildReminder, type ReminderData } from "@/lib/notify/reminders";
import type { Customer, Expense, Invoice, Payment } from "@/lib/schema";
import { isPublicPath } from "@/proxy";

const TODAY = "2026-12-25";
const cust = (id: string, expires_on: string, bill_status = "paid"): Customer =>
  ({ customer_id: id, name: id, whatsapp: "", email: "", address: "", area: "", package_id: "PKG-1", connection_type: "", activated_on: "2026-11-01", expires_on, bill_status, last_invoice_no: "", account_status: "active", joined_on: "2026-01-01", notes: "", request_id: "", billing_day: 0 }) as Customer;
const pay = (paid_on: string, amount: number): Payment => ({ payment_id: `P-${paid_on}-${amount}`, customer_id: "C-1", invoice_no: "INV-1", package_id: "PKG-1", amount, base_price_at_payment: 0, sell_price_at_payment: amount, profit_at_payment: amount, method: "cash", paid_on, period_from: paid_on, period_to: paid_on, recorded_by: "S-1", reverses_payment_id: "", notes: "", request_id: "" }) as Payment;
const unpaid = (customer_id: string): Invoice => ({ invoice_no: `INV-${customer_id}`, customer_id, package_id: "PKG-1", amount: 1500, status: "unpaid", issued_on: TODAY, due_on: TODAY, period_from: TODAY, period_to: TODAY, credit_activated_on: "" }) as unknown as Invoice;

function data(): ReminderData {
  return {
    customers: [cust("C-1", "2026-12-20", "unpaid"), cust("C-2", "2026-12-26"), cust("C-3", "2027-02-01")],
    packages: [],
    payments: [pay(TODAY, 1500), pay(TODAY, 2000), pay("2026-12-24", 900)],
    invoices: [unpaid("C-1")],
    expenses: [{ expense_id: "EXP-1", date: TODAY, category: "fuel", amount: 300 } as Expense],
  };
}
const opts = { currency: "PKR", brand: "MS Internet", showMoney: true };

describe("daily reminders", () => {
  it("morning lists what needs doing", () => {
    const r = buildReminder("morning", data(), TODAY, opts);
    expect(r.title).toBe("Good morning · MS Internet");
    expect(r.body).toContain("1 expired connection");
    expect(r.body).toContain("1 unpaid bill");
    expect(r.url).toBe("/customers?chip=w1");
  });

  it("afternoon and evening count today's entries; money only when allowed", () => {
    const noon = buildReminder("afternoon", data(), TODAY, opts);
    expect(noon.body).toContain("2 payments recorded today (PKR 3,500)");
    expect(noon.body).toContain("1 expires tomorrow");
    const evening = buildReminder("evening", data(), TODAY, { ...opts, showMoney: false });
    expect(evening.body).toContain("Today: 2 payments, 1 expense.");
    expect(evening.body).not.toContain("PKR");
  });

  it("quiet day: a calm message", () => {
    const r = buildReminder("morning", { ...data(), customers: [cust("C-3", "2027-02-01")], invoices: [] }, TODAY, opts);
    expect(r.body).toMatch(/All customers are paid up/);
  });
});

describe("push subscriptions", () => {
  const sub = (n: number) => ({ endpoint: `https://push.example/${n}`, keys: { p256dh: "k", auth: "a" } });

  it("adds, replaces and removes per device; others cannot remove yours", async () => {
    const kv = new MemoryKvStore();
    await addSubscription(kv, "S-1", sub(1));
    await addSubscription(kv, "S-1", sub(1));
    await addSubscription(kv, "S-2", sub(2));
    expect(await listSubscriptions(kv)).toHaveLength(2);
    await removeSubscription(kv, sub(2).endpoint, "S-1");
    expect(await listSubscriptions(kv)).toHaveLength(2);
    await removeSubscription(kv, sub(2).endpoint, "S-2");
    expect((await listSubscriptions(kv)).map((s) => s.staffId)).toEqual(["S-1"]);
  });

  it("the reminder cron is reachable without a session (it checks CRON_SECRET)", () => {
    expect(isPublicPath("/api/cron/reminder")).toBe(true);
  });
});
