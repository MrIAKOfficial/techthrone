import Link from "next/link";
import { can } from "@/lib/auth/permissions";
import { dashboardStats, needsAttention } from "@/lib/domain/derive";
import { formatMoney } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { formatDate, formatMonth, monthOf, todayIn } from "@/lib/time";
import { Badge, Notice, PageHeader, Stat } from "@/components/ui";

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const actor = await requireActor("customers.read");
  const { denied } = await searchParams;
  const snapshot = await getSnapshot();
  const settings = settingsOf(snapshot);
  const today = todayIn(businessTz());
  const data = {
    customers: snapshot.customers.map((r) => r.data),
    packages: snapshot.packages.map((r) => r.data),
    payments: snapshot.payments.map((r) => r.data),
    invoices: snapshot.invoices.map((r) => r.data),
  };
  const s = dashboardStats(data, today);
  const attention = needsAttention(data.customers, data.invoices, today);
  const money = (n: number) => formatMoney(n, settings.currency);
  const showMoney = can(actor.role, "reports.read");

  return (
    <>
      <PageHeader title="Dashboard" subtitle={`Today is ${formatDate(today)} (${businessTz()})`} />

      {denied && <Notice tone="red">You do not have access to that page.</Notice>}
      {snapshot.missingTabs.length > 0 && (
        <Notice tone="red">
          The workbook is missing tabs: {snapshot.missingTabs.join(", ")}. Run <code>npm run setup:workbook</code>.
        </Notice>
      )}
      {snapshot.issues.length > 0 && (
        <Notice>
          <strong>{snapshot.issues.length} data issue{snapshot.issues.length === 1 ? "" : "s"} in the sheet</strong> (usually a cell edited by hand):
          <ul className="mt-1 list-disc pl-5">
            {snapshot.issues.slice(0, 5).map((i, n) => (
              <li key={n}>
                {i.table} row {i.row}, {i.column}: {i.message}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Active customers" value={s.activeCustomers} href="/customers?chip=active" tone="green" />
        <Stat label="Expiring this week" value={s.expiringThisWeek} href="/customers?chip=w1" tone={s.expiringThisWeek ? "amber" : undefined} />
        <Stat label="Expired" value={s.expired} href="/customers?chip=expired" tone={s.expired ? "red" : undefined} />
        <Stat label="Unpaid bills" value={s.unpaidBills} href="/customers?chip=unpaid" tone={s.unpaidBills ? "amber" : undefined} />
      </div>

      {showMoney && (
        <>
          <h2 className="mt-7 mb-3 text-sm font-semibold tracking-wide text-slate-500 uppercase">Monthly run-rate (active customers)</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat label="Recurring revenue" value={money(s.mrr)} hint="Normalised to 30 days" />
            <Stat label="Cost to parent companies" value={money(s.monthlyCost)} />
            <Stat label="Profit" value={money(s.monthlyProfit)} tone="green" />
          </div>
          <h2 className="mt-7 mb-3 text-sm font-semibold tracking-wide text-slate-500 uppercase">{formatMonth(monthOf(today))}</h2>
          <div className="grid grid-cols-2 gap-3">
            <Stat label="Collected" value={money(s.collectedThisMonth)} href={`/payments?month=${monthOf(today)}`} />
            <Stat label="Profit booked" value={money(s.profitBookedThisMonth)} tone="green" />
          </div>
        </>
      )}

      <h2 className="mt-7 mb-3 text-sm font-semibold tracking-wide text-slate-500 uppercase">Needs attention</h2>
      {attention.length === 0 ? (
        <div className="card px-4 py-6 text-center text-sm text-slate-500">Nothing urgent. 🎉</div>
      ) : (
        <ul className="card divide-y divide-slate-100">
          {attention.slice(0, 25).map((a) => (
            <li key={a.customerId}>
              <Link href={`/customers/${encodeURIComponent(a.customerId)}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50">
                <div className="min-w-0">
                  <div className="truncate font-medium">{a.name}</div>
                  <div className="text-xs text-slate-500">{a.customerId}</div>
                </div>
                <Badge tone={a.severity === "high" ? "red" : "amber"}>{a.reason}</Badge>
              </Link>
            </li>
          ))}
          {attention.length > 25 && <li className="px-4 py-2 text-center text-xs text-slate-500">and {attention.length - 25} more</li>}
        </ul>
      )}
    </>
  );
}
