import { yearReport, type MonthReport } from "@/lib/domain/reports";
import { formatMoney, formatPercent } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { formatMonth, monthOf, todayIn } from "@/lib/time";
import { TrendChart } from "@/components/charts";
import { Card, PageHeader, Stat } from "@/components/ui";

export const metadata = { title: "Reports" };

/** Same definition as the dashboard: gross profit − operating expenses (parent-company bills are already in package cost). */
const operating = (m: MonthReport) => m.expenses - m.parentCompanyExpenses;
const netProfit = (m: MonthReport) => m.bookedProfit - operating(m);
const active = (m: MonthReport) =>
  m.collected !== 0 || m.expenses !== 0 || m.invoicesIssued !== 0;

export default async function ReportsPage() {
  await requireActor("reports.read");
  const snapshot = await getSnapshot();
  const settings = settingsOf(snapshot);
  const money = (n: number) => formatMoney(n, settings.currency);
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
  const prev = months[1];
  const year = months.reduce(
    (t, m) => ({
      collected: t.collected + m.collected,
      cost: t.cost + m.packageCost,
      profit: t.profit + m.bookedProfit,
      expenses: t.expenses + operating(m),
      net: t.net + netProfit(m),
    }),
    { collected: 0, cost: 0, profit: 0, expenses: 0, net: 0 },
  );
  const delta = (now: number, before?: number) =>
    before ? (now - before) / Math.abs(before) : null;

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle="Monthly profit, collection rate and churn, worked out from your payments and expenses"
      />

      <h2 className="section-title">{formatMonth(cur.month)} so far</h2>
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          emphasis
          label="Net profit"
          value={money(netProfit(cur))}
          tone={netProfit(cur) < 0 ? "red" : "green"}
          hint="Gross profit − expenses"
          delta={
            prev && active(prev)
              ? {
                  change: delta(netProfit(cur), netProfit(prev)),
                  good: "up",
                  label: "vs last month",
                }
              : undefined
          }
        />
        <Stat
          label="Collected"
          value={money(cur.collected)}
          hint={`${cur.paymentsCount} payment${cur.paymentsCount === 1 ? "" : "s"}`}
          delta={
            prev && active(prev)
              ? {
                  change: delta(cur.collected, prev.collected),
                  good: "up",
                  label: "vs last month",
                }
              : undefined
          }
        />
        <Stat
          label="Collection rate"
          value={formatPercent(cur.collectionRate)}
          hint={`${cur.invoicesPaid} of ${cur.invoicesIssued} bills paid`}
        />
        <Stat
          label="Churn"
          value={formatPercent(cur.churnRate)}
          hint={`${cur.churned} of ${cur.activeAtStart} lapsed`}
          tone={cur.churned ? "amber" : undefined}
        />
      </div>

      <Card title="Last 12 months" className="mb-4">
        <TrendChart
          currency={settings.currency}
          granularity="month"
          points={[...months].reverse().map((m) => ({
            key: m.month,
            label: new Date(`${m.month}-01T00:00:00Z`).toLocaleString("en-GB", {
              month: "short",
              timeZone: "UTC",
            }),
            range: formatMonth(m.month),
            collected: m.collected,
            packageCost: m.packageCost,
            grossProfit: m.bookedProfit,
            expenses: operating(m),
            netProfit: netProfit(m),
          }))}
        />
      </Card>

      {/* Phones: one card per month; quiet months collapse to a line. */}
      <ul className="space-y-2 md:hidden">
        {months.map((m) =>
          active(m) ? (
            <li key={m.month} className="card p-4">
              <div className="mb-2 flex items-baseline justify-between gap-3">
                <span className="font-semibold">{formatMonth(m.month)}</span>
                <span
                  className={`text-sm font-bold tabular-nums ${netProfit(m) < 0 ? "text-red-600" : "text-emerald-700"}`}
                >
                  Net {money(netProfit(m))}
                </span>
              </div>
              <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
                <Cell label="Collected" value={money(m.collected)} />
                <Cell label="Package cost" value={money(m.packageCost)} />
                <Cell label="Gross profit" value={money(m.bookedProfit)} />
                <Cell label="Expenses" value={money(operating(m))} />
                <Cell
                  label="Collection"
                  value={formatPercent(m.collectionRate)}
                />
                <Cell label="Churn" value={formatPercent(m.churnRate)} />
              </dl>
            </li>
          ) : (
            <li
              key={m.month}
              className="flex justify-between px-4 py-1 text-sm text-slate-400"
            >
              <span>{formatMonth(m.month)}</span>
              <span>No activity</span>
            </li>
          ),
        )}
        <li className="card flex justify-between gap-3 bg-slate-50 p-4 text-sm font-semibold">
          <span>12 months</span>
          <span className="text-right tabular-nums">
            {money(year.collected)} collected ·{" "}
            <span
              className={year.net < 0 ? "text-red-600" : "text-emerald-700"}
            >
              {money(year.net)} net
            </span>
          </span>
        </li>
      </ul>

      <div className="card hidden overflow-x-auto md:block">
        <table className="table whitespace-nowrap">
          <thead>
            <tr>
              <th>Month</th>
              <th className="text-right">Collected</th>
              <th className="text-right">Package cost</th>
              <th className="text-right">Gross profit</th>
              <th className="text-right">Expenses</th>
              <th className="text-right">Net profit</th>
              <th className="text-right">Collection</th>
              <th className="text-right">Churn</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) =>
              active(m) ? (
                <tr key={m.month}>
                  <td className="font-medium">{formatMonth(m.month)}</td>
                  <td className="text-right tabular-nums">
                    {money(m.collected)}
                  </td>
                  <td className="text-right text-slate-500 tabular-nums">
                    {money(m.packageCost)}
                  </td>
                  <td className="text-right tabular-nums">
                    {money(m.bookedProfit)}
                  </td>
                  <td className="text-right text-slate-500 tabular-nums">
                    {money(operating(m))}
                  </td>
                  <td
                    className={`text-right font-semibold tabular-nums ${netProfit(m) < 0 ? "text-red-600" : "text-emerald-700"}`}
                  >
                    {money(netProfit(m))}
                  </td>
                  <td className="text-right tabular-nums">
                    {formatPercent(m.collectionRate)}
                  </td>
                  <td className="text-right tabular-nums">
                    {formatPercent(m.churnRate)}
                  </td>
                </tr>
              ) : (
                <tr key={m.month} className="text-slate-400">
                  <td>{formatMonth(m.month)}</td>
                  <td colSpan={7} className="text-right text-xs">
                    No activity
                  </td>
                </tr>
              ),
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-slate-200 bg-slate-50 font-semibold">
              <td className="px-3 py-2.5">12 months</td>
              <td className="px-3 text-right tabular-nums">
                {money(year.collected)}
              </td>
              <td className="px-3 text-right text-slate-500 tabular-nums">
                {money(year.cost)}
              </td>
              <td className="px-3 text-right tabular-nums">
                {money(year.profit)}
              </td>
              <td className="px-3 text-right text-slate-500 tabular-nums">
                {money(year.expenses)}
              </td>
              <td
                className={`px-3 text-right tabular-nums ${year.net < 0 ? "text-red-600" : "text-emerald-700"}`}
              >
                {money(year.net)}
              </td>
              <td colSpan={2} />
            </tr>
          </tfoot>
        </table>
      </div>

      <dl className="mt-5 grid gap-3 text-xs text-slate-500 sm:grid-cols-2">
        <div>
          <dt className="font-semibold text-slate-700">Gross profit</dt>
          <dd>
            What customers paid minus the package cost at the time of each
            payment. Reversals are subtracted.
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-700">
            Expenses and net profit
          </dt>
          <dd>
            Expenses here leave out parent-company bills, which package cost
            already counts. Net profit = gross profit − expenses, the same as on
            the dashboard.
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-700">Collection rate</dt>
          <dd>
            Bills paid ÷ bills issued in the month (cancelled bills not
            counted).
          </dd>
        </div>
        <div>
          <dt className="font-semibold text-slate-700">Churn</dt>
          <dd>
            Customers active on the 1st whose service ended in the month without
            renewing, plus cancellations, ÷ active on the 1st.
          </dd>
        </div>
      </dl>
    </>
  );
}

function Cell({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}
