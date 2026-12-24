import { yearReport } from "@/lib/domain/reports";
import { formatMoney, formatPercent } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { formatMonth, monthOf, todayIn } from "@/lib/time";
import { PageHeader, Stat } from "@/components/ui";

export const metadata = { title: "Reports" };

export default async function ReportsPage() {
  await requireActor("reports.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const months = yearReport(
    monthOf(today),
    {
      payments: snapshot.payments.map((p) => p.data),
      expenses: snapshot.expenses.map((e) => e.data),
      invoices: snapshot.invoices.map((i) => i.data),
      customers: snapshot.customers.map((c) => c.data),
    },
    today,
  );
  const cur = months[0]!;
  const year = months.reduce(
    (t, m) => ({ collected: t.collected + m.collected, profit: t.profit + m.bookedProfit, expenses: t.expenses + m.expenses, net: t.net + m.cashNet }),
    { collected: 0, profit: 0, expenses: 0, net: 0 },
  );

  return (
    <>
      <PageHeader title="Reports" subtitle="Monthly P&L, collection rate and churn — computed from the ledger, never stored" />
      <h2 className="mb-3 text-sm font-semibold tracking-wide text-slate-500 uppercase">{formatMonth(cur.month)} so far</h2>
      <div className="mb-7 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Collected" value={formatMoney(cur.collected)} />
        <Stat label="Booked profit" value={formatMoney(cur.bookedProfit)} tone="green" />
        <Stat label="Collection rate" value={formatPercent(cur.collectionRate)} hint={`${cur.invoicesPaid} of ${cur.invoicesIssued} bills paid`} />
        <Stat label="Churn" value={formatPercent(cur.churnRate)} hint={`${cur.churned} of ${cur.activeAtStart} lapsed`} tone={cur.churned ? "amber" : undefined} />
      </div>

      <h2 className="mb-3 text-sm font-semibold tracking-wide text-slate-500 uppercase">Last 12 months</h2>
      <div className="card overflow-x-auto">
        <table className="table whitespace-nowrap">
          <thead>
            <tr>
              <th>Month</th>
              <th className="text-right">Collected</th>
              <th className="text-right">Package cost</th>
              <th className="text-right">Booked profit</th>
              <th className="text-right">Expenses</th>
              <th className="text-right">Cash net</th>
              <th className="text-right">Collection</th>
              <th className="text-right">Churn</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month}>
                <td className="font-medium">{formatMonth(m.month)}</td>
                <td className="text-right tabular-nums">{formatMoney(m.collected)}</td>
                <td className="text-right text-slate-500 tabular-nums">{formatMoney(m.packageCost)}</td>
                <td className="text-right text-emerald-700 tabular-nums">{formatMoney(m.bookedProfit)}</td>
                <td className="text-right text-slate-500 tabular-nums">{formatMoney(m.expenses)}</td>
                <td className={`text-right font-semibold tabular-nums ${m.cashNet < 0 ? "text-red-600" : ""}`}>{formatMoney(m.cashNet)}</td>
                <td className="text-right tabular-nums">{formatPercent(m.collectionRate)}</td>
                <td className="text-right tabular-nums">{formatPercent(m.churnRate)}</td>
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr className="font-semibold">
              <td className="px-3 py-2.5">12 months</td>
              <td className="px-3 text-right tabular-nums">{formatMoney(year.collected)}</td>
              <td />
              <td className="px-3 text-right tabular-nums">{formatMoney(year.profit)}</td>
              <td className="px-3 text-right tabular-nums">{formatMoney(year.expenses)}</td>
              <td className="px-3 text-right tabular-nums">{formatMoney(year.net)}</td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>
      <dl className="mt-5 grid gap-2 text-xs text-slate-500 sm:grid-cols-2">
        <div>
          <dt className="font-semibold">Booked profit</dt>
          <dd>Σ profit snapshot on each payment (sell − base at that moment); reversals net off.</dd>
        </div>
        <div>
          <dt className="font-semibold">Cash net</dt>
          <dd>Collected − every expense recorded in the month. If you record parent-company bills as expenses, compare with package cost rather than adding both.</dd>
        </div>
        <div>
          <dt className="font-semibold">Collection rate</dt>
          <dd>Paid ÷ (issued − void) for bills issued in the month.</dd>
        </div>
        <div>
          <dt className="font-semibold">Churn</dt>
          <dd>Customers active on the 1st whose term ended in the month and have not renewed, plus cancellations, ÷ active on the 1st.</dd>
        </div>
      </dl>
    </>
  );
}
