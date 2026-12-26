import Link from "next/link";
import { notFound } from "next/navigation";
import { can } from "@/lib/auth/permissions";
import { cycleLabel, isLive, packageStats } from "@/lib/domain/derive";
import { formatMoney, formatPercent } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { formatDate, todayIn } from "@/lib/time";
import { Badge } from "@/components/ui";
import { PackageEditor } from "../PackageEditor";

export const metadata = { title: "Package" };

export default async function PackagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requireActor("packages.read");
  const snapshot = await getSnapshot();
  const p = snapshot.packages.find(
    (r) => r.data.package_id === decodeURIComponent(id),
  )?.data;
  if (!p) notFound();
  const today = todayIn(businessTz());
  const write = can(actor.role, "packages.write");

  const customers = snapshot.customers
    .map((c) => c.data)
    .filter((c) => !c.archived_on);
  const s = packageStats(p, customers, today);
  const priceOf = (c: (typeof customers)[number]) =>
    (c.monthly_price ?? 0) > 0 ? c.monthly_price : p.sell_price;
  const live = customers
    .filter((c) => c.package_id === p.package_id && isLive(c, today))
    .sort((a, b) => priceOf(b) - priceOf(a) || a.name.localeCompare(b.name));
  const notLive = customers.filter(
    (c) => c.package_id === p.package_id && !isLive(c, today),
  ).length;

  // What really came in this month for this package (reversals are negative).
  const month = today.slice(0, 7);
  const paid = snapshot.payments
    .map((r) => r.data)
    .filter(
      (x) => x.package_id === p.package_id && x.paid_on.startsWith(month),
    );
  const collected = paid.reduce((t, x) => t + x.amount, 0);
  const booked = paid.reduce((t, x) => t + x.profit_at_payment, 0);
  const payCount = paid.filter((x) => x.amount > 0).length;

  const noBase = p.base_price <= 0;
  const money = (n: number, loss = n < 0) => (
    <span className={loss ? "text-red-600" : undefined}>{formatMoney(n)}</span>
  );

  return (
    <>
      <Link
        href="/packages"
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"
      >
        <span aria-hidden="true">←</span> Packages
      </Link>

      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {p.package_name}
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            {[
              p.parent_company || "No company",
              p.speed,
              cycleLabel(p),
              p.package_id,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {!p.is_active && <Badge tone="gray">retired</Badge>}
          {write && (
            <PackageEditor
              pkg={p}
              label="Edit package"
              className="btn-secondary"
            />
          )}
        </div>
      </header>

      {noBase && (
        <p className="mb-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          The base price (what you pay the company per customer) is not set, so
          the whole bill counts as profit. Use <strong>Edit package</strong> to
          set it.
        </p>
      )}

      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <dl className="grid grid-cols-2 divide-slate-200 md:grid-cols-4 md:divide-x">
          <Fig label="Active customers" value={String(s.activeCount)}>
            {notLive > 0 ? `${notLive} not active` : "All on this package"}
          </Fig>
          <Fig label="Billing / month" value={formatMoney(s.monthlyRevenue)}>
            At each customer&apos;s own price
          </Fig>
          <Fig label="You pay / month" value={formatMoney(s.monthlyCost)}>
            {s.activeCount} × {formatMoney(p.base_price)}
          </Fig>
          <Fig
            label="Profit / month"
            value={formatMoney(s.monthlyProfit)}
            tone={s.monthlyProfit < 0 ? "loss" : "gain"}
          >
            {s.monthlyRevenue > 0
              ? `${formatPercent(s.monthlyProfit / s.monthlyRevenue)} margin`
              : "—"}
          </Fig>
        </dl>
        <p className="border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          Received this month: {formatMoney(collected)} from {payCount} payment
          {payCount === 1 ? "" : "s"},{" "}
          <span className="font-semibold text-emerald-700">
            {formatMoney(booked)}
          </span>{" "}
          profit booked.
        </p>
      </section>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
        <section>
          <h2 className="section-title">Prices</h2>
          <div className="card divide-y divide-slate-100 text-sm">
            <Line label="Package price" value={formatMoney(p.sell_price)} />
            <Line
              label="You pay the company"
              value={formatMoney(p.base_price)}
            />
            <Line
              label="Profit at package price"
              value={money(p.sell_price - p.base_price)}
            />
            {s.activeCount > 0 && (
              <Line
                label="Average customer pays"
                value={formatMoney(s.avgPrice)}
              />
            )}
          </div>

          {s.tiers.length > 0 && (
            <>
              <h2 className="section-title mt-6">Who pays what</h2>
              <div className="card overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="px-3 py-2 text-left font-medium">Price</th>
                      <th className="px-3 py-2 text-right font-medium">
                        Customers
                      </th>
                      <th className="px-3 py-2 text-right font-medium">
                        Profit
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 tabular-nums">
                    {s.tiers.map((t) => (
                      <tr key={t.price}>
                        <td className="px-3 py-2">{formatMoney(t.price)}</td>
                        <td className="px-3 py-2 text-right">{t.count}</td>
                        <td className="px-3 py-2 text-right font-medium">
                          {money((t.price - p.base_price) * t.count)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot className="border-t border-slate-200 font-semibold tabular-nums">
                    <tr>
                      <td className="px-3 py-2">Total</td>
                      <td className="px-3 py-2 text-right">{s.activeCount}</td>
                      <td className="px-3 py-2 text-right text-emerald-700">
                        {money(s.monthlyProfit)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            </>
          )}
          {p.notes && <p className="mt-4 text-sm text-slate-600">{p.notes}</p>}
        </section>

        <section className="min-w-0">
          <h2 className="section-title">Active customers ({live.length})</h2>
          {live.length === 0 ? (
            <div className="card px-4 py-8 text-center text-sm text-slate-500">
              No active customers on this package.
            </div>
          ) : (
            <ul className="card divide-y divide-slate-100">
              {live.map((c) => {
                const price = priceOf(c);
                return (
                  <li key={c.customer_id}>
                    <Link
                      href={`/customers/${encodeURIComponent(c.customer_id)}`}
                      className="flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-sm font-medium text-slate-900">
                          {c.name}
                        </div>
                        <div className="text-xs text-slate-500">
                          {c.customer_id} · till {formatDate(c.expires_on)}
                          {price !== p.sell_price && " · own price"}
                        </div>
                      </div>
                      <div className="shrink-0 text-right text-sm tabular-nums">
                        <div className="font-semibold text-slate-900">
                          {formatMoney(price)}
                        </div>
                        <div className="text-xs">
                          {money(price - p.base_price)}{" "}
                          <span className="text-slate-500">profit</span>
                        </div>
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </>
  );
}

function Fig({
  label,
  value,
  tone,
  children,
}: {
  label: string;
  value: string;
  tone?: "gain" | "loss";
  children: React.ReactNode;
}) {
  return (
    <div className="border-slate-200 px-4 py-4 even:border-l md:even:border-l-0 [&:nth-child(-n+2)]:border-b md:[&:nth-child(-n+2)]:border-b-0">
      <dt className="text-xs font-medium text-slate-500">{label}</dt>
      <dd
        className={`mt-1 text-xl font-bold tracking-tight tabular-nums ${tone === "gain" ? "text-emerald-700" : tone === "loss" ? "text-red-600" : "text-slate-900"}`}
      >
        {value}
      </dd>
      <dd className="mt-0.5 text-xs text-slate-500">{children}</dd>
    </div>
  );
}

function Line({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-2.5">
      <span className="text-slate-600">{label}</span>
      <span className="font-semibold tabular-nums text-slate-900">{value}</span>
    </div>
  );
}
