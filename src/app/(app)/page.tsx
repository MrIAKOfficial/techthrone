import Link from "next/link";
import { can } from "@/lib/auth/permissions";
import {
  analytics,
  earliestDate,
  METHOD_LABELS,
  resolveFilters,
  type RawFilters,
} from "@/lib/domain/analytics";
import { dashboardStats, needsAttention } from "@/lib/domain/derive";
import { formatMoney } from "@/lib/format";
import { EXPENSE_CATEGORIES, PAYMENT_METHODS } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { current, settingsOf } from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";
import { BarList, TrendChart } from "@/components/charts";
import { Card, change, Notice, PageHeader, Stat } from "@/components/ui";
import { ListFilters } from "@/components/ListFilters";
import { ReminderSetup } from "./ReminderSetup";

export default async function Dashboard({
  searchParams,
}: {
  searchParams: Promise<RawFilters & { denied?: string }>;
}) {
  const actor = await requireActor("customers.read");
  const params = await searchParams;
  const snapshot = await getSnapshot();
  const settings = settingsOf(snapshot);
  const today = todayIn(businessTz());
  const data = {
    customers: snapshot.customers.map((r) => r.data),
    packages: snapshot.packages.map((r) => r.data),
    payments: snapshot.payments.map((r) => r.data),
    invoices: snapshot.invoices.map((r) => r.data),
    expenses: snapshot.expenses.map((r) => r.data),
  };
  // Archived customers stay in `data` (their past payments still count); lists and counts use `live`.
  const live = { ...data, customers: current(snapshot.customers).map((r) => r.data) };
  const s = dashboardStats(live, today);
  const attention = needsAttention(live.customers, data.invoices, today);
  const currency = settings.currency;
  const money = (n: number) => formatMoney(n, currency);
  const showMoney = can(actor.role, "reports.read");

  const f = resolveFilters(params, today, earliestDate(data));
  const a = showMoney ? analytics(data, f) : null;
  const prev = a?.previousTotals ?? undefined;

  return (
    <>
      <PageHeader
        title="Dashboard"
        subtitle={`${formatDate(today)} · ${settings.brand_name}`}
      />

      {params.denied && (
        <Notice tone="red">You do not have access to that page.</Notice>
      )}
      {snapshot.missingTabs.length > 0 && (
        <Notice tone="red">
          The workbook is missing tabs: {snapshot.missingTabs.join(", ")}. Run{" "}
          <code>npm run setup:workbook</code>.
        </Notice>
      )}
      {snapshot.issues.length > 0 && (
        <Notice>
          <strong>
            {snapshot.issues.length} data issue
            {snapshot.issues.length === 1 ? "" : "s"} in the sheet
          </strong>{" "}
          (usually a cell edited by hand):
          <ul className="mt-1 list-disc pl-5">
            {snapshot.issues.slice(0, 5).map((i, n) => (
              <li key={n}>
                {i.table} row {i.row}, {i.column}: {i.message}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      <ReminderSetup
        publicKey={process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ""}
        times="9 AM, 2 PM and 8 PM"
      />

      {/* Operations at a glance: always "now", unaffected by the filters. */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="Active customers"
          value={s.activeCustomers}
          href="/customers?chip=active"
          hint={`${live.customers.length} total`}
        />
        <Stat
          label="Expiring this week"
          value={s.expiringThisWeek}
          href="/customers?chip=w1"
          tone={s.expiringThisWeek ? "amber" : undefined}
        />
        <Stat
          label="Expired"
          value={s.expired}
          href="/customers?chip=expired"
          tone={s.expired ? "red" : undefined}
        />
        <Stat
          label="Unpaid bills"
          value={s.unpaidBills}
          href="/customers?chip=unpaid"
          tone={s.unpaidBills ? "amber" : undefined}
        />
      </div>
      {s.duesAmount > 0 && (
        <Link
          href="/customers?chip=dues"
          className="card mt-3 flex items-center justify-between gap-3 border-red-200 bg-red-50 p-4 transition hover:border-red-400"
        >
          <div className="min-w-0">
            <div className="text-xs font-semibold text-red-700">
              Outstanding dues (pay later)
            </div>
            <div className="text-sm text-red-800">
              {s.duesCustomers} customer{s.duesCustomers === 1 ? "" : "s"} using
              service before paying
            </div>
          </div>
          <div className="shrink-0 text-xl font-bold whitespace-nowrap text-red-700 tabular-nums sm:text-2xl">
            {money(s.duesAmount)}
          </div>
        </Link>
      )}

      {/* Needs attention: the first thing to act on. */}
      <section className="mt-6">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="flex items-center gap-2 text-lg font-bold tracking-tight">
            Needs attention
            {attention.length > 0 && (
              <span className="rounded-md bg-red-50 px-1.5 text-sm font-semibold text-red-700 tabular-nums">
                {attention.length}
              </span>
            )}
          </h2>
          {attention.length > 0 && (
            <Link
              href="/customers?view=attention"
              className="text-sm font-semibold text-brand-600 hover:underline"
            >
              View all
            </Link>
          )}
        </div>
        {attention.length === 0 ? (
          <div className="card flex items-center gap-3 px-4 py-4 text-sm text-slate-600">
            <span
              className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-50 text-emerald-600"
              aria-hidden="true"
            >
              ✓
            </span>
            Nothing urgent. Every customer is billed and up to date.
          </div>
        ) : (
          <ul className="card divide-y divide-slate-100 overflow-hidden">
            {attention.slice(0, 6).map((x) => (
              <li key={x.customerId}>
                <Link
                  href={`/customers/${encodeURIComponent(x.customerId)}`}
                  className={`flex items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50 ${x.severity === "high" ? "shadow-[inset_3px_0_0_#ef4444]" : "shadow-[inset_3px_0_0_#f59e0b]"}`}
                >
                  <div className="min-w-0">
                    <div className="truncate font-medium">{x.name}</div>
                    <div className="text-xs text-slate-500">{x.customerId}</div>
                  </div>
                  <span
                    className={`max-w-[60%] rounded-lg px-2 py-1 text-right text-xs font-semibold ${x.severity === "high" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}
                  >
                    {x.reason}
                  </span>
                </Link>
              </li>
            ))}
            {attention.length > 6 && (
              <li>
                <Link
                  href="/customers?view=attention"
                  className="block px-4 py-2.5 text-center text-sm font-semibold text-brand-600 hover:bg-slate-50"
                >
                  See {attention.length - 6} more
                </Link>
              </li>
            )}
          </ul>
        )}
      </section>

      {a && (
        <>
          <div className="mt-8 mb-3 flex flex-wrap items-baseline justify-between gap-x-3">
            <h2 className="text-lg font-bold tracking-tight">
              Profit &amp; expenses
            </h2>
            <span className="text-sm text-slate-500">{a.rangeLabel}</span>
          </div>
          <ListFilters
            range={{ preset: f.preset, from: f.from, to: f.to }}
            selects={[
              {
                param: "pkg",
                label: "Package",
                all: "All packages",
                value: f.package_id,
                options: data.packages.map((p) => [
                  p.package_id,
                  p.package_name,
                ]),
              },
              {
                param: "area",
                label: "Area",
                all: "All areas",
                value: f.area,
                options: [
                  ...new Set(data.customers.map((c) => c.area).filter(Boolean)),
                ]
                  .sort()
                  .map((x) => [x, x]),
              },
              {
                param: "method",
                label: "Payment method",
                all: "All methods",
                value: f.method,
                options: PAYMENT_METHODS.map((m) => [m, METHOD_LABELS[m] ?? m]),
              },
              {
                param: "cat",
                label: "Expense type",
                all: "All expenses",
                value: f.category,
                options: EXPENSE_CATEGORIES.map((c) => [
                  c,
                  c.replace("_", " ").replace(/^./, (x) => x.toUpperCase()),
                ]),
              },
            ]}
            toggles={[
              {
                param: "parent",
                label: "Count parent-company bills as expenses",
                checked: f.includeParent,
              },
            ]}
          />

          {a.expensesFiltered === "none" && (
            <Notice tone="blue">
              Expenses are not tied to an area, so they are left out while an
              area is selected. Net profit here is profit before expenses.
            </Notice>
          )}

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="col-span-2 lg:col-span-1">
              <Stat
                emphasis
                label="Net profit"
                value={money(a.totals.netProfit)}
                tone={a.totals.netProfit < 0 ? "red" : "green"}
                hint={
                  a.margin !== null
                    ? `${Math.round(a.margin * 100)}% of collections`
                    : "Gross profit − expenses"
                }
                delta={{
                  change: change(a.totals.netProfit, prev?.netProfit),
                  good: "up",
                }}
              />
            </div>
            <Stat
              label="Collected"
              value={money(a.totals.collected)}
              hint={`${a.totals.payments} payment${a.totals.payments === 1 ? "" : "s"} · ${a.customersPaid} customer${a.customersPaid === 1 ? "" : "s"}`}
              href={`/payments?${new URLSearchParams(Object.entries({ range: f.preset, from: f.preset === "custom" ? f.from : "", to: f.preset === "custom" ? f.to : "", pkg: f.package_id, area: f.area, method: f.method }).filter(([, v]) => v)).toString()}`}
              delta={{
                change: change(a.totals.collected, prev?.collected),
                good: "up",
              }}
            />
            <Stat
              label="Gross profit"
              value={money(a.totals.grossProfit)}
              hint={`After ${money(a.totals.packageCost)} package cost`}
              delta={{
                change: change(a.totals.grossProfit, prev?.grossProfit),
                good: "up",
              }}
            />
            <div className="col-span-2 lg:col-span-1">
              <Stat
                label="Expenses"
                value={money(a.totals.expenses)}
                tone={a.totals.expenses ? "amber" : undefined}
                href="/expenses"
                hint={
                  !f.includeParent && a.totals.parentCompanyExpenses
                    ? `+ ${money(a.totals.parentCompanyExpenses)} parent bills (in package cost)`
                    : "Deducted from profit"
                }
                delta={{
                  change: change(a.totals.expenses, prev?.expenses),
                  good: "down",
                }}
              />
            </div>
          </div>

          {/* The profit equation, spelled out. */}
          <div className="card mt-3 overflow-x-auto px-4 py-3 text-sm">
            <div className="flex min-w-max items-center gap-2 text-slate-600 tabular-nums">
              <span>
                Collected{" "}
                <strong className="text-slate-900">
                  {money(a.totals.collected)}
                </strong>
              </span>
              <span className="text-slate-400">−</span>
              <span>
                Package cost{" "}
                <strong className="text-slate-900">
                  {money(a.totals.packageCost)}
                </strong>
              </span>
              <span className="text-slate-400">−</span>
              <span>
                Expenses{" "}
                <strong className="text-slate-900">
                  {money(a.totals.expenses)}
                </strong>
              </span>
              <span className="text-slate-400">=</span>
              <span>
                Net{" "}
                <strong
                  className={
                    a.totals.netProfit < 0 ? "text-red-700" : "text-emerald-700"
                  }
                >
                  {money(a.totals.netProfit)}
                </strong>
              </span>
            </div>
          </div>

          <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Bills issued"
              value={a.billsIssued}
              hint={`${a.billsPaid} paid`}
            />
            <Stat
              label="Collection rate"
              value={
                a.collectionRate === null
                  ? "—"
                  : `${Math.round(a.collectionRate * 100)}%`
              }
              hint="Bills in range that are paid"
            />
            <Stat
              label="New customers"
              value={a.newCustomers}
              href="/customers"
            />
            <Stat
              label="Owed (pay later)"
              value={money(a.dues.amount)}
              tone={a.dues.amount ? "red" : undefined}
              hint={`${a.dues.customers} customer${a.dues.customers === 1 ? "" : "s"}, as of today`}
            />
          </div>

          <Card className="mt-3" title={`Trend by ${a.granularity}`}>
            <TrendChart
              currency={currency}
              granularity={a.granularity}
              points={a.buckets.map((b) => ({
                key: b.key,
                label: b.label,
                range:
                  b.from === b.to
                    ? formatDate(b.from)
                    : `${formatDate(b.from)} – ${formatDate(b.to)}`,
                collected: b.collected,
                packageCost: b.packageCost,
                grossProfit: b.grossProfit,
                expenses: b.expenses,
                netProfit: b.netProfit,
              }))}
            />
          </Card>

          <div className="mt-3 grid gap-3 lg:grid-cols-2">
            <Card title="Collected by package">
              <BarList
                currency={currency}
                empty="No payments in this range."
                items={a.byPackage.map((x) => ({
                  key: x.key,
                  label: x.label,
                  amount: x.amount,
                  sub: `${x.count} payment${x.count === 1 ? "" : "s"} · profit ${money(x.profit ?? 0)}`,
                }))}
              />
            </Card>
            <Card
              title="Expenses by type"
              action={
                <Link
                  href="/expenses"
                  className="text-xs font-semibold text-brand-600 hover:underline"
                >
                  Add expense
                </Link>
              }
            >
              <BarList
                color="series-2"
                currency={currency}
                empty="No expenses in this range."
                items={a.byCategory.map((x) => ({
                  key: x.key,
                  label: x.label,
                  amount: x.amount,
                  sub: `${x.count} entr${x.count === 1 ? "y" : "ies"}${x.key === "parent_company" && !f.includeParent ? " · not deducted (already in package cost)" : ""}`,
                }))}
              />
            </Card>
            <Card title="Collected by area">
              <BarList
                currency={currency}
                empty="No payments in this range."
                items={a.byArea.map((x) => ({
                  key: x.key,
                  label: x.label,
                  amount: x.amount,
                  sub: `profit ${money(x.profit ?? 0)}`,
                }))}
              />
            </Card>
            <Card title="Collected by method">
              <BarList
                currency={currency}
                empty="No payments in this range."
                items={a.byMethod.map((x) => ({
                  key: x.key,
                  label: x.label,
                  amount: x.amount,
                  sub: `${x.count} payment${x.count === 1 ? "" : "s"}`,
                }))}
              />
            </Card>
          </div>

          <Card
            className="mt-3"
            title="Latest money in and out"
            action={
              <Link
                href="/reports"
                className="text-xs font-semibold text-brand-600 hover:underline"
              >
                Monthly reports
              </Link>
            }
          >
            {a.recent.length === 0 ? (
              <p className="py-4 text-center text-sm text-slate-400">
                Nothing in this range.
              </p>
            ) : (
              <ul className="-mx-4 divide-y divide-slate-100 sm:-mx-5">
                {a.recent.map((r) => (
                  <li key={r.id}>
                    <Link
                      href={r.href ?? "#"}
                      className="flex items-center gap-3 px-4 py-2.5 hover:bg-slate-50 sm:px-5"
                    >
                      <span
                        className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-bold ${r.kind === "payment" ? "bg-emerald-50 text-emerald-700" : "bg-orange-50 text-orange-700"}`}
                        aria-hidden="true"
                      >
                        {r.kind === "payment" ? "↓" : "↑"}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-sm font-medium capitalize">
                          {r.label}
                        </div>
                        <div className="truncate text-xs text-slate-500">
                          {formatDate(r.date)} · {r.detail}
                        </div>
                      </div>
                      <span
                        className={`shrink-0 text-sm font-semibold whitespace-nowrap tabular-nums ${r.amount < 0 ? "text-slate-900" : "text-emerald-700"}`}
                      >
                        {r.amount < 0 ? money(r.amount) : `+${money(r.amount)}`}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <h2 className="mt-8 mb-3 text-lg font-bold tracking-tight">
            Monthly run-rate
          </h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Stat
              label="Recurring revenue"
              value={money(s.mrr)}
              hint="Active customers, per month"
            />
            <Stat
              label="Cost to parent companies"
              value={money(s.monthlyCost)}
              hint="Per month"
            />
            <Stat
              label="Profit before expenses"
              value={money(s.monthlyProfit)}
              tone="green"
              hint="Per month"
            />
          </div>
        </>
      )}
    </>
  );
}
