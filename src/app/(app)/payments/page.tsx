import Link from "next/link";
import { reversePaymentAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { formatMoney } from "@/lib/format";
import { PAYMENT_METHODS } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { formatDate, formatMonth, monthOf, todayIn } from "@/lib/time";
import { MonthFilter, resolveMonth } from "@/components/MonthFilter";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, Empty, PageHeader, Stat } from "@/components/ui";

export const metadata = { title: "Payments" };

export default async function PaymentsPage({ searchParams }: { searchParams: Promise<{ month?: string; method?: string }> }) {
  const actor = await requireActor("payments.read");
  const sp = await searchParams;
  const snapshot = await getSnapshot();
  const month = resolveMonth(sp.month, monthOf(todayIn(businessTz())));
  const method = (PAYMENT_METHODS as readonly string[]).includes(sp.method ?? "") ? sp.method : "";
  const names = new Map(snapshot.customers.map((c) => [c.data.customer_id, c.data.name]));
  const staff = new Map(snapshot.staff.map((s) => [s.data.staff_id, s.data.name || s.data.email]));
  const all = snapshot.payments.map((p) => p.data);
  const reversed = new Set(all.map((p) => p.reverses_payment_id).filter(Boolean));
  const rows = all.filter((p) => monthOf(p.paid_on || "0000-00") === month && (!method || p.method === method)).reverse();

  const total = rows.reduce((s, p) => s + p.amount, 0);
  const profit = rows.reduce((s, p) => s + p.profit_at_payment, 0);
  const byMethod = PAYMENT_METHODS.map((m) => ({ m, sum: rows.filter((p) => p.method === m).reduce((s, p) => s + p.amount, 0) })).filter((x) => x.sum !== 0);
  const canReverse = can(actor.role, "payments.reverse");

  return (
    <>
      <PageHeader title="Payments" subtitle={`${formatMonth(month)} · append-only ledger`} />
      <MonthFilter
        month={month}
        extra={
          <div>
            <label className="label" htmlFor="method">
              Method
            </label>
            <select id="method" name="method" defaultValue={method} className="input w-40">
              <option value="">All</option>
              {PAYMENT_METHODS.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        }
      />
      <div className="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat label="Collected" value={formatMoney(total)} />
        <Stat label="Profit booked" value={formatMoney(profit)} tone="green" />
        <Stat label="Payments" value={rows.filter((p) => p.amount > 0).length} />
        <Stat label="Reversals" value={rows.filter((p) => p.amount < 0).length} />
      </div>
      {byMethod.length > 0 && (
        <p className="mb-4 flex flex-wrap gap-2 text-sm">
          {byMethod.map(({ m, sum }) => (
            <Badge key={m} tone="slate">
              {m}: {formatMoney(sum)}
            </Badge>
          ))}
        </p>
      )}

      {rows.length === 0 ? (
        <Empty>No payments in {formatMonth(month)}.</Empty>
      ) : (
        <>
        <ul className="space-y-2 md:hidden">
          {rows.map((p) => {
            const faded = p.amount < 0 || reversed.has(p.payment_id);
            return (
              <li key={p.payment_id} className={`card p-3 ${faded ? "opacity-60" : ""}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link className="block truncate font-semibold hover:underline" href={`/customers/${encodeURIComponent(p.customer_id)}`}>
                      {names.get(p.customer_id) ?? p.customer_id}
                    </Link>
                    <div className="text-xs text-slate-500">
                      {formatDate(p.paid_on)} · <span className="capitalize">{p.method}</span> · {p.invoice_no}
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <div className={`font-bold tabular-nums ${p.amount < 0 ? "text-red-600" : ""}`}>{formatMoney(p.amount)}</div>
                    <div className="text-xs text-emerald-700 tabular-nums">profit {formatMoney(p.profit_at_payment)}</div>
                  </div>
                </div>
                <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                  <span className="min-w-0 truncate">
                    {p.payment_id} · by {staff.get(p.recorded_by) ?? p.recorded_by}
                    {p.reverses_payment_id && ` · reverses ${p.reverses_payment_id}`}
                  </span>
                  {canReverse && p.amount > 0 && !p.reverses_payment_id && !reversed.has(p.payment_id) && (
                    <ReasonButton
                      action={reversePaymentAction}
                      payload={{ payment_id: p.payment_id }}
                      label="Reverse"
                      title={`Reverse ${p.payment_id}`}
                      description="Adds a negative row, re-opens the bill and restores the customer's previous expiry. Nothing is deleted."
                    />
                  )}
                  {reversed.has(p.payment_id) && <Badge tone="gray">reversed</Badge>}
                </div>
              </li>
            );
          })}
        </ul>
        <div className="card hidden overflow-x-auto md:block">
          <table className="table">
            <thead>
              <tr>
                <th>Payment</th>
                <th>Customer</th>
                <th className="text-right">Amount</th>
                <th className="hidden text-right sm:table-cell">Profit</th>
                <th className="hidden md:table-cell">Period</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.payment_id} className={p.amount < 0 || reversed.has(p.payment_id) ? "text-slate-400" : ""}>
                  <td>
                    <div className="font-medium">{p.payment_id}</div>
                    <div className="text-xs">
                      {formatDate(p.paid_on)} · {p.method} · by {staff.get(p.recorded_by) ?? p.recorded_by}
                    </div>
                    {p.reverses_payment_id && <div className="text-xs">reverses {p.reverses_payment_id}: {p.notes}</div>}
                  </td>
                  <td>
                    <Link className="hover:underline" href={`/customers/${encodeURIComponent(p.customer_id)}`}>
                      {names.get(p.customer_id) ?? p.customer_id}
                    </Link>
                    <div className="text-xs text-slate-500">{p.invoice_no}</div>
                  </td>
                  <td className="text-right font-medium tabular-nums">{formatMoney(p.amount)}</td>
                  <td className="hidden text-right tabular-nums sm:table-cell">{formatMoney(p.profit_at_payment)}</td>
                  <td className="hidden text-xs md:table-cell">
                    {formatDate(p.period_from)} – {formatDate(p.period_to)}
                  </td>
                  <td className="text-right">
                    {canReverse && p.amount > 0 && !p.reverses_payment_id && !reversed.has(p.payment_id) && (
                      <ReasonButton
                        action={reversePaymentAction}
                        payload={{ payment_id: p.payment_id }}
                        label="Reverse"
                        title={`Reverse ${p.payment_id}`}
                        description="Adds a negative row, re-opens the bill and restores the customer's previous expiry. Nothing is deleted."
                      />
                    )}
                    {reversed.has(p.payment_id) && <Badge tone="gray">reversed</Badge>}
                  </td>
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
