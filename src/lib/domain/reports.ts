import type { Customer, Expense, Invoice, Payment } from "@/lib/schema";
import { monthBounds, monthOf, previousMonths } from "@/lib/time";

export interface MonthReport {
  month: string;
  collected: number;
  packageCost: number;
  bookedProfit: number;
  expenses: number;
  parentCompanyExpenses: number;
  cashNet: number;
  paymentsCount: number;
  invoicesIssued: number;
  invoicesPaid: number;
  collectionRate: number | null;
  activeAtStart: number;
  churned: number;
  churnRate: number | null;
}

/**
 * Monthly P&L, collection rate and churn. Definitions (also in PROPOSAL.md):
 * - collected / booked profit: Σ amount / Σ profit_at_payment for payments dated in the month (reversals net off)
 * - cash net: collected − all expenses dated in the month
 * - collection rate: paid ÷ (issued − void) for invoices issued in the month
 * - churn: customers active at the month's start whose term ended in the month and
 *   who have not renewed since, plus those cancelled — ÷ active at start
 */
export function monthReport(
  month: string,
  data: { payments: Payment[]; expenses: Expense[]; invoices: Invoice[]; customers: Customer[] },
  today: string,
): MonthReport {
  const { first, last } = monthBounds(month);
  const pays = data.payments.filter((p) => monthOf(p.paid_on || "0000-00") === month);
  const exps = data.expenses.filter((e) => monthOf(e.date || "0000-00") === month);
  const invs = data.invoices.filter((i) => monthOf(i.issued_on || "0000-00") === month);
  const issued = invs.filter((i) => i.status !== "void");
  const paid = issued.filter((i) => i.status === "paid");

  // Active at start: some effective payment period covers the first of the month.
  const reversed = new Set(data.payments.map((p) => p.reverses_payment_id).filter(Boolean));
  const effective = data.payments.filter((p) => p.amount > 0 && !p.reverses_payment_id && !reversed.has(p.payment_id));
  const activeAtStart = new Set(effective.filter((p) => p.period_from <= first && p.period_to >= first).map((p) => p.customer_id));
  const churned = data.customers.filter(
    (c) => activeAtStart.has(c.customer_id) && (c.account_status === "cancelled" || (c.expires_on >= first && c.expires_on <= last && c.expires_on < today)),
  ).length;

  const collected = pays.reduce((s, p) => s + p.amount, 0);
  const expenses = exps.reduce((s, e) => s + e.amount, 0);
  return {
    month,
    collected,
    packageCost: pays.reduce((s, p) => s + p.base_price_at_payment, 0),
    bookedProfit: pays.reduce((s, p) => s + p.profit_at_payment, 0),
    expenses,
    // Reversal rows copy the original's category, so they net off here too.
    parentCompanyExpenses: exps.filter((e) => e.category === "parent_company").reduce((s, e) => s + e.amount, 0),
    cashNet: collected - expenses,
    paymentsCount: pays.filter((p) => p.amount > 0).length,
    invoicesIssued: issued.length,
    invoicesPaid: paid.length,
    collectionRate: issued.length ? paid.length / issued.length : null,
    activeAtStart: activeAtStart.size,
    churned,
    churnRate: activeAtStart.size ? churned / activeAtStart.size : null,
  };
}

export function yearReport(currentMonth: string, data: Parameters<typeof monthReport>[1], today: string, months = 12): MonthReport[] {
  return previousMonths(currentMonth, months).map((m) => monthReport(m, data, today));
}
