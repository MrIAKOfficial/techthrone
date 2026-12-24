import { can } from "@/lib/auth/permissions";
import { packageStats } from "@/lib/domain/derive";
import { formatMoney, formatPercent } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { todayIn } from "@/lib/time";
import { Badge, Empty, PageHeader } from "@/components/ui";
import { PackageEditor } from "./PackageEditor";

export const metadata = { title: "Packages" };

export default async function PackagesPage() {
  const actor = await requireActor("packages.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const customers = snapshot.customers.map((c) => c.data);
  const rows = snapshot.packages.map(({ data: p }) => ({ p, s: packageStats(p, customers, today) }));
  const write = can(actor.role, "packages.write");
  const totals = rows.reduce((t, r) => ({ active: t.active + r.s.activeCount, profit: t.profit + r.s.monthlyProfit }), { active: 0, profit: 0 });

  return (
    <>
      <PageHeader
        title="Packages"
        subtitle={`${totals.active} active customers · ${formatMoney(totals.profit)} monthly profit`}
        actions={write && <PackageEditor label="+ New package" className="btn-primary" />}
      />
      {rows.length === 0 ? (
        <Empty>No packages yet. Add the packages you resell, with what you pay and what you charge.</Empty>
      ) : (
        <>
          <ul className="space-y-3 md:hidden">
            {rows.map(({ p, s }) => (
              <li key={p.package_id} className="card p-4">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold">{p.package_name}</div>
                    <div className="text-xs text-slate-500">
                      {p.package_id} · {p.speed || "—"} · {p.duration_days} days · {p.parent_company || "—"}
                    </div>
                  </div>
                  {!p.is_active && <Badge tone="gray">retired</Badge>}
                </div>
                <dl className="mb-3 grid grid-cols-3 gap-2 text-sm">
                  <div>
                    <dt className="text-xs text-slate-500">Base</dt>
                    <dd className="tabular-nums">{formatMoney(p.base_price)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Sell</dt>
                    <dd className="tabular-nums">{formatMoney(p.sell_price)}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Profit</dt>
                    <dd className="tabular-nums">
                      {formatMoney(s.profit)} <span className="text-xs text-slate-500">{formatPercent(s.margin)}</span>
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-slate-500">Active</dt>
                    <dd className="tabular-nums">{s.activeCount}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-xs text-slate-500">Monthly profit</dt>
                    <dd className="font-semibold text-emerald-700 tabular-nums">{formatMoney(s.monthlyProfit)}</dd>
                  </div>
                </dl>
                {write && <PackageEditor pkg={p} label="Edit" className="btn-secondary btn-sm" />}
              </li>
            ))}
          </ul>
          <div className="card hidden overflow-x-auto md:block">
            <table className="table">
              <thead>
                <tr>
                  <th>Package</th>
                  <th className="text-right">Base</th>
                  <th className="text-right">Sell</th>
                  <th className="text-right">Profit</th>
                  <th className="text-right">Margin</th>
                  <th className="text-right">Active</th>
                  <th className="text-right">Monthly profit</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {rows.map(({ p, s }) => (
                  <tr key={p.package_id}>
                    <td>
                      <div className="font-medium">
                        {p.package_name} {!p.is_active && <Badge tone="gray">retired</Badge>}
                      </div>
                      <div className="text-xs text-slate-500">
                        {p.package_id} · {p.speed || "—"} · {p.duration_days} days · {p.parent_company || "—"}
                      </div>
                    </td>
                    <td className="text-right tabular-nums">{formatMoney(p.base_price)}</td>
                    <td className="text-right tabular-nums">{formatMoney(p.sell_price)}</td>
                    <td className={`text-right tabular-nums ${s.profit < 0 ? "text-red-600" : ""}`}>{formatMoney(s.profit)}</td>
                    <td className="text-right tabular-nums">{formatPercent(s.margin)}</td>
                    <td className="text-right tabular-nums">{s.activeCount}</td>
                    <td className="text-right font-semibold text-emerald-700 tabular-nums">{formatMoney(s.monthlyProfit)}</td>
                    <td className="text-right">{write && <PackageEditor pkg={p} label="Edit" className="btn-secondary btn-sm" />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}
