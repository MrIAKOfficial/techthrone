import Link from "next/link";
import { Fragment } from "react";
import { ViewSwitch } from "@/components/ViewMode";
import { can } from "@/lib/auth/permissions";
import { cycleLabel, packageStats } from "@/lib/domain/derive";
import { formatMoney, formatPercent } from "@/lib/format";
import type { Package } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { todayIn } from "@/lib/time";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { PackageEditor } from "./PackageEditor";

export const metadata = { title: "Packages" };

type Stats = ReturnType<typeof packageStats>;
type Booked = { count: number; amount: number; profit: number };
type Row = { p: Package; s: Stats; booked: Booked };
interface Totals {
  packages: number;
  active: number;
  revenue: number;
  cost: number;
  profit: number;
}

const NO_COMPANY = "Other / no company";

const sum = (rows: Row[]): Totals =>
  rows.reduce(
    (t, { s }) => ({
      packages: t.packages + 1,
      active: t.active + s.activeCount,
      revenue: t.revenue + s.monthlyRevenue,
      cost: t.cost + s.monthlyCost,
      profit: t.profit + s.monthlyProfit,
    }),
    { packages: 0, active: 0, revenue: 0, cost: 0, profit: 0 },
  );

export default async function PackagesPage() {
  const actor = await requireActor("packages.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const customers = snapshot.customers
    .map((c) => c.data)
    .filter((c) => !c.archived_on);
  const write = can(actor.role, "packages.write");
  // Real money in this month, per package, as recorded on each payment
  // (reversals are negative, so they cancel out).
  const month = today.slice(0, 7);
  const booked = new Map<string, Booked>();
  for (const { data: pay } of snapshot.payments) {
    if (!pay.paid_on.startsWith(month)) continue;
    const b = booked.get(pay.package_id) ?? { count: 0, amount: 0, profit: 0 };
    booked.set(pay.package_id, {
      count: b.count + (pay.amount > 0 ? 1 : pay.amount < 0 ? -1 : 0),
      amount: b.amount + pay.amount,
      profit: b.profit + pay.profit_at_payment,
    });
  }
  const bookedTotal = [...booked.values()].reduce(
    (t, b) => ({ amount: t.amount + b.amount, profit: t.profit + b.profit }),
    { amount: 0, profit: 0 },
  );
  const rows: Row[] = snapshot.packages.map(({ data: p }) => ({
    p,
    s: packageStats(p, customers, today),
    booked: booked.get(p.package_id) ?? { count: 0, amount: 0, profit: 0 },
  }));

  // Group by parent company; biggest company (by active customers) first.
  const byCompany = new Map<string, Row[]>();
  for (const r of rows) {
    const name = r.p.parent_company.trim() || NO_COMPANY;
    byCompany.set(name, [...(byCompany.get(name) ?? []), r]);
  }
  const companies = [...byCompany.entries()]
    .map(([name, list]) => ({
      name,
      rows: list.sort(
        (a, b) =>
          Number(b.p.is_active) - Number(a.p.is_active) ||
          a.p.sell_price - b.p.sell_price,
      ),
      t: sum(list),
    }))
    .sort(
      (a, b) =>
        Number(a.name === NO_COMPANY) - Number(b.name === NO_COMPANY) ||
        b.t.active - a.t.active ||
        a.name.localeCompare(b.name),
    );
  const total = sum(rows);
  const offered = rows.filter((r) => r.p.is_active).length;

  return (
    <>
      <PageHeader
        title="Packages"
        subtitle={`${offered} on offer from ${companies.length} compan${companies.length === 1 ? "y" : "ies"} · what you pay the company and what you charge`}
        actions={
          write && (
            <PackageEditor label="+ New package" className="btn-primary" />
          )
        }
      />

      {rows.length === 0 ? (
        <Empty>
          No packages yet. Add the packages you resell, with what you pay and
          what you charge.
        </Empty>
      ) : (
        <>
          <ViewSwitch
            page="packages"
            label={`${rows.length} package${rows.length === 1 ? "" : "s"} · tap one for details`}
            cards={
              <div className="space-y-6">
                {companies.map((co) => (
                  <section
                    key={co.name}
                    aria-labelledby={`co-${co.name}`}
                    className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"
                  >
                    <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50/80 px-4 py-3 sm:px-5">
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-900 text-sm font-bold text-white"
                          aria-hidden="true"
                        >
                          {co.name === NO_COMPANY
                            ? "–"
                            : co.name.trim().charAt(0).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <h2
                            id={`co-${co.name}`}
                            className="truncate text-base font-bold text-slate-900"
                          >
                            {co.name}
                          </h2>
                          <p className="text-xs text-slate-500">
                            {co.t.packages} package
                            {co.t.packages === 1 ? "" : "s"} · {co.t.active}{" "}
                            active customer
                            {co.t.active === 1 ? "" : "s"}
                          </p>
                        </div>
                      </div>
                      <dl className="flex gap-5 text-right text-xs">
                        <div>
                          <dt className="text-slate-500">Billing / month</dt>
                          <dd className="text-sm font-semibold text-slate-900 tabular-nums">
                            {formatMoney(co.t.revenue)}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Profit / month</dt>
                          <dd
                            className={`text-sm font-semibold tabular-nums ${co.t.profit < 0 ? "text-red-600" : "text-emerald-700"}`}
                          >
                            {formatMoney(co.t.profit)}
                          </dd>
                        </div>
                      </dl>
                    </header>
                    {/* auto-fill keeps every card a sensible width at any screen size */}
                    <ul className="grid gap-3 p-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))] sm:p-4">
                      {co.rows.map(({ p, s }) => (
                        <PackageCard key={p.package_id} p={p} s={s} />
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            }
            list={
              <div className="card overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Package</th>
                      <th className="text-right">Active</th>
                      <th className="hidden text-right sm:table-cell">
                        Billing / month
                      </th>
                      <th className="hidden text-right sm:table-cell">
                        You pay / month
                      </th>
                      <th className="text-right">Profit / month</th>
                    </tr>
                  </thead>
                  <tbody>
                    {companies.map((co) => (
                      <Fragment key={co.name}>
                        <tr>
                          <td
                            colSpan={5}
                            className="bg-slate-50 py-2 text-xs font-semibold tracking-wider text-slate-500 uppercase"
                          >
                            {co.name}
                          </td>
                        </tr>
                        {co.rows.map(({ p, s }) => (
                          <tr
                            key={p.package_id}
                            className={`relative hover:bg-slate-50 ${p.is_active ? "" : "text-slate-400"}`}
                          >
                            <td>
                              <Link
                                href={`/packages/${encodeURIComponent(p.package_id)}`}
                                className="font-medium text-slate-900 after:absolute after:inset-0 after:content-['']"
                              >
                                {p.package_name}
                              </Link>
                              <div className="text-xs text-slate-500">
                                {[p.speed, cycleLabel(p)]
                                  .filter(Boolean)
                                  .join(" · ")}
                                {!p.is_active && " · retired"}
                                {p.base_price <= 0 && (
                                  <span className="text-amber-700">
                                    {" "}
                                    · base price not set
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="text-right tabular-nums">
                              {s.activeCount}
                            </td>
                            <td className="hidden text-right tabular-nums sm:table-cell">
                              {formatMoney(s.monthlyRevenue)}
                            </td>
                            <td className="hidden text-right tabular-nums sm:table-cell">
                              {formatMoney(s.monthlyCost)}
                            </td>
                            <td
                              className={`text-right font-semibold tabular-nums ${s.monthlyProfit < 0 ? "text-red-600" : "text-emerald-700"}`}
                            >
                              {formatMoney(s.monthlyProfit)}
                            </td>
                          </tr>
                        ))}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            }
          />

          <section aria-labelledby="summary" className="mt-8">
            <h2 id="summary" className="section-title">
              Monthly summary
            </h2>
            <div className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <dl className="grid grid-cols-2 divide-slate-200 border-b border-slate-200 md:grid-cols-4 md:divide-x">
                <Figure
                  label="Active customers"
                  value={String(total.active)}
                  hint={`${offered} package${offered === 1 ? "" : "s"} on offer`}
                />
                <Figure
                  label="Monthly billing"
                  value={formatMoney(total.revenue)}
                  hint="If every active customer pays"
                />
                <Figure
                  label="Package cost"
                  value={formatMoney(total.cost)}
                  hint="Paid to the companies"
                />
                <Figure
                  label="Monthly profit"
                  value={formatMoney(total.profit)}
                  hint={
                    total.revenue > 0
                      ? `${formatPercent(total.profit / total.revenue)} margin`
                      : "—"
                  }
                  tone={total.profit < 0 ? "loss" : "gain"}
                />
              </dl>
              <p className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
                Figures above use each customer&apos;s own price. Actually
                received this month:{" "}
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatMoney(bookedTotal.amount)}
                </span>{" "}
                collected,{" "}
                <span className="font-semibold text-emerald-700 tabular-nums">
                  {formatMoney(bookedTotal.profit)}
                </span>{" "}
                profit booked (from recorded payments).
              </p>
              {/* Phones: one block per company instead of a wide table. */}
              <ul className="divide-y divide-slate-100 md:hidden">
                {[
                  ...companies.map((co) => ({ name: co.name, t: co.t })),
                  { name: "Total", t: total },
                ].map(({ name, t }) => (
                  <li
                    key={name}
                    className={`px-4 py-3 ${name === "Total" ? "bg-slate-50" : ""}`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-semibold text-slate-900">
                        {name}
                      </span>
                      <span className="text-xs text-slate-500">
                        {t.active} active
                        {t.revenue > 0
                          ? ` · ${formatPercent(t.profit / t.revenue)} margin`
                          : ""}
                      </span>
                    </div>
                    <dl className="mt-1.5 grid grid-cols-3 gap-2 text-xs">
                      <div>
                        <dt className="text-slate-500">Billing</dt>
                        <dd className="font-semibold text-slate-900 tabular-nums">
                          {formatMoney(t.revenue)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Cost</dt>
                        <dd className="font-semibold text-slate-700 tabular-nums">
                          {formatMoney(t.cost)}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-500">Profit</dt>
                        <dd
                          className={`font-semibold tabular-nums ${t.profit < 0 ? "text-red-600" : "text-emerald-700"}`}
                        >
                          {formatMoney(t.profit)}
                        </dd>
                      </div>
                    </dl>
                  </li>
                ))}
              </ul>
              <div className="hidden md:block">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="bg-slate-50 text-xs text-slate-500">
                      <th className="px-4 py-2.5 text-left font-semibold">
                        Company
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Active
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Billing
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Package cost
                      </th>
                      <th className="px-3 py-2.5 text-right font-semibold">
                        Profit
                      </th>
                      <th className="px-4 py-2.5 text-right font-semibold">
                        Margin
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {companies.map((co) => (
                      <tr key={co.name}>
                        <td className="px-4 py-2.5 font-medium text-slate-900">
                          {co.name}
                          <span className="ml-1.5 text-xs font-normal text-slate-400">
                            {co.t.packages} pkg
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {co.t.active}
                        </td>
                        <td className="px-3 py-2.5 text-right tabular-nums">
                          {formatMoney(co.t.revenue)}
                        </td>
                        <td className="px-3 py-2.5 text-right text-slate-600 tabular-nums">
                          {formatMoney(co.t.cost)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right font-semibold tabular-nums ${co.t.profit < 0 ? "text-red-600" : "text-emerald-700"}`}
                        >
                          {formatMoney(co.t.profit)}
                        </td>
                        <td className="px-4 py-2.5 text-right text-slate-600 tabular-nums">
                          {co.t.revenue > 0
                            ? formatPercent(co.t.profit / co.t.revenue)
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="border-t-2 border-slate-200 bg-slate-50 font-semibold">
                      <td className="px-4 py-2.5 text-slate-900">Total</td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {total.active}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatMoney(total.revenue)}
                      </td>
                      <td className="px-3 py-2.5 text-right tabular-nums">
                        {formatMoney(total.cost)}
                      </td>
                      <td
                        className={`px-3 py-2.5 text-right tabular-nums ${total.profit < 0 ? "text-red-600" : "text-emerald-700"}`}
                      >
                        {formatMoney(total.profit)}
                      </td>
                      <td className="px-4 py-2.5 text-right tabular-nums">
                        {total.revenue > 0
                          ? formatPercent(total.profit / total.revenue)
                          : "—"}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Monthly figures count customers whose service has not expired and
              assume each renews at their price (their own price where set).
              Package cost is what you pay the company per customer. Real
              collections are on Payments.
            </p>
          </section>
        </>
      )}
    </>
  );
}

function Figure({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: "gain" | "loss";
}) {
  return (
    <div className="border-slate-200 px-4 py-4 even:border-l md:even:border-l-0 [&:nth-child(-n+2)]:border-b md:[&:nth-child(-n+2)]:border-b-0">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd
        className={`mt-1 text-xl font-bold tracking-tight tabular-nums ${tone === "gain" ? "text-emerald-700" : tone === "loss" ? "text-red-600" : "text-slate-900"}`}
      >
        {value}
      </dd>
      <dd className="mt-0.5 text-xs text-slate-500">{hint}</dd>
    </div>
  );
}

function PackageCard({ p, s }: { p: Package; s: Stats }) {
  const noBase = p.base_price <= 0;
  return (
    <li className="min-w-0">
      <Link
        href={`/packages/${encodeURIComponent(p.package_id)}`}
        className={`group flex h-full flex-col rounded-xl border p-4 transition hover:border-brand-300 hover:shadow-md focus-visible:outline-2 focus-visible:outline-brand-600 ${p.is_active ? "border-slate-200 bg-white" : "border-dashed border-slate-300 bg-slate-50"}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-semibold text-slate-900">
              {p.package_name}
            </h3>
            <p className="mt-0.5 text-xs text-slate-500">
              {[p.speed, cycleLabel(p)].filter(Boolean).join(" · ")}
            </p>
          </div>
          {!p.is_active ? (
            <Badge tone="gray">retired</Badge>
          ) : (
            noBase && <Badge tone="amber">base price not set</Badge>
          )}
        </div>

        <div className="mt-4">
          <div className="text-xs text-slate-500">Profit / month</div>
          <div
            className={`text-2xl font-bold tracking-tight tabular-nums ${s.monthlyProfit < 0 ? "text-red-600" : "text-emerald-700"}`}
          >
            {formatMoney(s.monthlyProfit)}
          </div>
        </div>

        <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-slate-100 pt-3 text-xs">
          <div>
            <dt className="text-slate-500">Active</dt>
            <dd className="font-semibold text-slate-900 tabular-nums">
              {s.activeCount}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">Billing</dt>
            <dd className="font-semibold whitespace-nowrap text-slate-900 tabular-nums">
              {formatMoney(s.monthlyRevenue)}
            </dd>
          </div>
          <div>
            <dt className="text-slate-500">You pay</dt>
            <dd className="font-semibold whitespace-nowrap text-slate-900 tabular-nums">
              {formatMoney(s.monthlyCost)}
            </dd>
          </div>
        </dl>

        <div className="mt-auto flex items-center justify-between pt-3 text-xs">
          <span className="text-slate-400">{p.package_id}</span>
          <span className="font-medium text-brand-700 group-hover:underline">
            Details →
          </span>
        </div>
      </Link>
    </li>
  );
}
