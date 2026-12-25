import { can } from "@/lib/auth/permissions";
import { cycleLabel, packageStats } from "@/lib/domain/derive";
import { formatMoney, formatPercent } from "@/lib/format";
import type { Package } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { todayIn } from "@/lib/time";
import { BarList } from "@/components/charts";
import { Badge, Card, Empty, PageHeader, Stat } from "@/components/ui";
import { PackageEditor } from "./PackageEditor";

export const metadata = { title: "Packages" };

type Stats = ReturnType<typeof packageStats>;

export default async function PackagesPage() {
  const actor = await requireActor("packages.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const customers = snapshot.customers.map((c) => c.data);
  const rows = snapshot.packages.map(({ data: p }) => ({
    p,
    s: packageStats(p, customers, today),
  }));
  const write = can(actor.role, "packages.write");
  const offered = rows
    .filter((r) => r.p.is_active)
    .sort(
      (a, b) =>
        b.s.activeCount - a.s.activeCount || a.p.sell_price - b.p.sell_price,
    );
  const retired = rows.filter((r) => !r.p.is_active);
  const t = rows.reduce(
    (acc, { s }) => ({
      active: acc.active + s.activeCount,
      revenue: acc.revenue + s.monthlyRevenue,
      cost: acc.cost + s.monthlyCost,
      profit: acc.profit + s.monthlyProfit,
    }),
    { active: 0, revenue: 0, cost: 0, profit: 0 },
  );

  return (
    <>
      <PageHeader
        title="Packages"
        subtitle="What you buy from the parent company and what you charge your customers"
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
          <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat
              label="Active customers"
              value={t.active}
              hint={`${offered.length} package${offered.length === 1 ? "" : "s"} on offer`}
            />
            <Stat
              label="Monthly billing"
              value={formatMoney(t.revenue)}
              hint="If every active customer pays"
            />
            <Stat
              label="Monthly package cost"
              value={formatMoney(t.cost)}
              hint="Paid to parent companies"
            />
            <Stat
              label="Monthly profit"
              value={formatMoney(t.profit)}
              tone={t.profit < 0 ? "red" : "green"}
              hint={
                t.revenue > 0
                  ? `${formatPercent(t.profit / t.revenue)} margin`
                  : undefined
              }
              emphasis
            />
          </div>

          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
            <div className="min-w-0 lg:col-span-2">
              <h2 className="section-title">On offer</h2>
              {offered.length === 0 ? (
                <Empty>
                  Every package is retired. Edit one and tick “Offered to new
                  customers”.
                </Empty>
              ) : (
                <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {offered.map(({ p, s }) => (
                    <PackageCard
                      key={p.package_id}
                      p={p}
                      s={s}
                      write={write}
                      share={t.active ? s.activeCount / t.active : 0}
                    />
                  ))}
                </ul>
              )}
              {retired.length > 0 && (
                <>
                  <h2 className="section-title mt-6">
                    Retired · not offered to new customers
                  </h2>
                  <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {retired.map(({ p, s }) => (
                      <PackageCard
                        key={p.package_id}
                        p={p}
                        s={s}
                        write={write}
                        share={t.active ? s.activeCount / t.active : 0}
                      />
                    ))}
                  </ul>
                </>
              )}
            </div>
            <div className="min-w-0 space-y-4">
              <Card title="Monthly profit by package">
                <BarList
                  currency={settingsOf(snapshot).currency}
                  empty="No active customers yet."
                  items={rows
                    .filter((r) => r.s.monthlyProfit > 0)
                    .sort((a, b) => b.s.monthlyProfit - a.s.monthlyProfit)
                    .map((r) => ({
                      key: r.p.package_id,
                      label: r.p.package_name,
                      amount: r.s.monthlyProfit,
                      sub: `${r.s.activeCount} active`,
                    }))}
                />
              </Card>
              <Card title="How this is worked out">
                <ul className="space-y-2 text-xs text-slate-600">
                  <li>
                    <strong className="text-slate-800">Profit</strong> = sell
                    price − base price, per customer per month.
                  </li>
                  <li>
                    <strong className="text-slate-800">Active</strong> =
                    customers on the package whose service has not expired.
                  </li>
                  <li>
                    <strong className="text-slate-800">Monthly</strong> figures
                    assume every active customer renews. Real collections are on
                    Payments.
                  </li>
                </ul>
              </Card>
            </div>
          </div>
        </>
      )}
    </>
  );
}

function PackageCard({
  p,
  s,
  write,
  share,
}: {
  p: Package;
  s: Stats;
  write: boolean;
  share: number;
}) {
  const margin = s.margin ?? 0;
  return (
    <li
      className={`card flex flex-col p-4 ${p.is_active ? "" : "bg-slate-50/60"}`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold text-slate-900">
              {p.package_name}
            </h3>
            {!p.is_active && <Badge tone="gray">retired</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap gap-1.5 text-xs">
            {p.speed && (
              <span className="rounded-md bg-brand-50 px-1.5 py-0.5 font-medium text-brand-700">
                {p.speed}
              </span>
            )}
            <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">
              {cycleLabel(p)}
            </span>
            {p.parent_company && (
              <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-600">
                {p.parent_company}
              </span>
            )}
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-xl font-bold tracking-tight tabular-nums">
            {formatMoney(p.sell_price)}
          </div>
          <div className="text-xs text-slate-500">customer pays</div>
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-3 gap-2 rounded-xl bg-slate-50 p-3 text-sm">
        <div>
          <dt className="text-xs text-slate-500">You pay</dt>
          <dd className="font-medium tabular-nums">
            {formatMoney(p.base_price)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Profit</dt>
          <dd
            className={`font-medium tabular-nums ${s.profit < 0 ? "text-red-600" : "text-emerald-700"}`}
          >
            {formatMoney(s.profit)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-slate-500">Margin</dt>
          <dd className="font-medium tabular-nums">
            {formatPercent(s.margin)}
          </dd>
        </div>
      </dl>
      <div
        className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100"
        aria-hidden="true"
      >
        <div
          className={`h-full rounded-full ${margin < 0 ? "bg-loss" : "bg-series-1"}`}
          style={{ width: `${Math.min(100, Math.abs(margin) * 100)}%` }}
        />
      </div>

      <div className="mt-4 flex items-end justify-between gap-3 border-t border-slate-100 pt-3">
        <div className="text-sm">
          <div>
            <span className="font-semibold tabular-nums">{s.activeCount}</span>{" "}
            <span className="text-slate-500">
              active
              {share > 0 ? ` · ${Math.round(share * 100)}% of customers` : ""}
            </span>
          </div>
          <div className="text-xs text-slate-500">
            <span className="font-semibold text-emerald-700 tabular-nums">
              {formatMoney(s.monthlyProfit)}
            </span>{" "}
            profit a month
          </div>
        </div>
        {write && (
          <PackageEditor
            pkg={p}
            label="Edit"
            className="btn-secondary btn-sm"
          />
        )}
      </div>
      {p.notes && <p className="mt-2 text-xs text-slate-500">{p.notes}</p>}
      <div className="mt-1 text-[11px] text-slate-400">{p.package_id}</div>
    </li>
  );
}
