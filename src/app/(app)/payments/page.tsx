import Link from "next/link";
import { ViewSwitch } from "@/components/ViewMode";
import { reversePaymentAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import {
  earliestDate,
  METHOD_LABELS,
  resolveFilters,
} from "@/lib/domain/analytics";
import { formatMoney } from "@/lib/format";
import { PAYMENT_METHODS, type Payment } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { addDays, addMonths, formatDate, todayIn } from "@/lib/time";
import { BarList } from "@/components/charts";
import { ListFilters } from "@/components/ListFilters";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, Card, Empty, PageHeader, Stat } from "@/components/ui";

export const metadata = { title: "Payments" };

const MAX_ROWS = 300;
const METHOD_DOT: Record<string, string> = {
  easypaisa: "bg-emerald-500",
  jazzcash: "bg-red-500",
  bank: "bg-blue-600",
  cash: "bg-amber-500",
  other: "bg-slate-400",
};

type SP = Partial<
  Record<
    | "range"
    | "from"
    | "to"
    | "q"
    | "method"
    | "pkg"
    | "area"
    | "staff"
    | "type"
    | "month",
    string
  >
>;

export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<SP>;
}) {
  const actor = await requireActor("payments.read");
  const sp = await searchParams;
  const snapshot = await getSnapshot();
  const settings = settingsOf(snapshot);
  const today = todayIn(businessTz());
  const money = (n: number) => formatMoney(n, settings.currency);

  const all = snapshot.payments.map((p) => p.data);
  // Old links used ?month=YYYY-MM: treat them as a custom range for that month.
  const legacyMonth =
    sp.month && /^\d{4}-\d{2}$/.test(sp.month) && !sp.range ? sp.month : "";
  const f = resolveFilters(
    legacyMonth
      ? {
          range: "custom",
          from: `${legacyMonth}-01`,
          to: addDays(addMonths(`${legacyMonth}-01`, 1), -1),
        }
      : sp,
    today,
    earliestDate({ payments: all, expenses: [] }),
  );
  const customers = new Map(
    snapshot.customers.map((c) => [c.data.customer_id, c.data]),
  );
  const packages = new Map(
    snapshot.packages.map((p) => [p.data.package_id, p.data.package_name]),
  );
  const staff = new Map(
    snapshot.staff.map((s) => [s.data.staff_id, s.data.name || s.data.email]),
  );
  const reversed = new Set(
    all.map((p) => p.reverses_payment_id).filter(Boolean),
  );

  const method = (PAYMENT_METHODS as readonly string[]).includes(
    sp.method ?? "",
  )
    ? sp.method!
    : "";
  const pkg = sp.pkg && packages.has(sp.pkg) ? sp.pkg : "";
  const area = sp.area ?? "";
  const staffId = sp.staff && staff.has(sp.staff) ? sp.staff : "";
  const type = sp.type === "payments" || sp.type === "reversals" ? sp.type : "";
  const q = (sp.q ?? "").trim().toLowerCase();

  const matches = (p: Payment) => {
    if (!p.paid_on || p.paid_on < f.from || p.paid_on > f.to) return false;
    if (method && p.method !== method) return false;
    if (pkg && p.package_id !== pkg) return false;
    if (area && customers.get(p.customer_id)?.area !== area) return false;
    if (staffId && p.recorded_by !== staffId) return false;
    if (type === "payments" && p.amount < 0) return false;
    if (type === "reversals" && p.amount >= 0) return false;
    if (q) {
      const c = customers.get(p.customer_id);
      const hay =
        `${c?.name ?? ""} ${p.customer_id} ${p.invoice_no} ${p.payment_id} ${c?.whatsapp ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };
  const rows = all
    .filter(matches)
    .sort(
      (a, b) =>
        b.paid_on.localeCompare(a.paid_on) ||
        b.payment_id.localeCompare(a.payment_id),
    );
  const shown = rows.slice(0, MAX_ROWS);

  const collected = rows.reduce((s, p) => s + p.amount, 0);
  const profit = rows.reduce((s, p) => s + p.profit_at_payment, 0);
  const positive = rows.filter((p) => p.amount > 0);
  const reversals = rows.filter((p) => p.amount < 0).length;
  const payers = new Set(positive.map((p) => p.customer_id)).size;
  const group = (key: (p: Payment) => string, label: (k: string) => string) => {
    const m = new Map<string, { amount: number; count: number }>();
    for (const p of rows) {
      const k = key(p);
      const g = m.get(k) ?? { amount: 0, count: 0 };
      g.amount += p.amount;
      g.count += p.amount > 0 ? 1 : 0;
      m.set(k, g);
    }
    return [...m.entries()]
      .filter(([, g]) => g.amount !== 0)
      .sort((a, b) => b[1].amount - a[1].amount)
      .map(([k, g]) => ({
        key: k,
        label: label(k),
        amount: g.amount,
        sub: `${g.count} payment${g.count === 1 ? "" : "s"}`,
      }));
  };
  const byMethod = group(
    (p) => p.method,
    (k) => METHOD_LABELS[k] ?? k,
  );
  const byPackage = group(
    (p) => p.package_id,
    (k) => packages.get(k) ?? k,
  );

  // Group the list by day, newest first.
  const days: { date: string; items: Payment[]; total: number }[] = [];
  for (const p of shown) {
    const last = days[days.length - 1];
    if (last && last.date === p.paid_on) {
      last.items.push(p);
      last.total += p.amount;
    } else days.push({ date: p.paid_on, items: [p], total: p.amount });
  }
  const dayLabel = (d: string) =>
    d === today
      ? "Today"
      : d === addDays(today, -1)
        ? "Yesterday"
        : formatDate(d);
  const canReverse = can(actor.role, "payments.reverse");
  const areas = [
    ...new Set(snapshot.customers.map((c) => c.data.area).filter(Boolean)),
  ].sort();

  return (
    <>
      <PageHeader
        title="Payments"
        subtitle={`${f.from === f.to ? formatDate(f.from) : `${formatDate(f.from)} – ${formatDate(f.to)}`} · every payment is kept; mistakes are reversed, never deleted`}
      />

      <ListFilters
        range={{ preset: f.preset, from: f.from, to: f.to }}
        search={{
          placeholder: "Search customer, phone, invoice or payment ID",
          value: sp.q ?? "",
        }}
        selects={[
          {
            param: "method",
            label: "Method",
            all: "All methods",
            value: method,
            options: PAYMENT_METHODS.map((m) => [m, METHOD_LABELS[m] ?? m]),
          },
          {
            param: "pkg",
            label: "Package",
            all: "All packages",
            value: pkg,
            options: [...packages.entries()],
          },
          {
            param: "area",
            label: "Area",
            all: "All areas",
            value: area,
            options: areas.map((a) => [a, a]),
          },
          {
            param: "staff",
            label: "Recorded by",
            all: "Anyone",
            value: staffId,
            options: [...staff.entries()],
          },
          {
            param: "type",
            label: "Type",
            all: "All types",
            value: type,
            options: [
              ["payments", "Payments only"],
              ["reversals", "Reversals only"],
            ],
          },
        ]}
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          emphasis
          label="Collected"
          value={money(collected)}
          hint={
            reversals
              ? `after ${reversals} reversal${reversals === 1 ? "" : "s"}`
              : "Net of reversals"
          }
        />
        <Stat
          label="Profit booked"
          value={money(profit)}
          tone={profit < 0 ? "red" : "green"}
          hint="Before expenses"
        />
        <Stat
          label="Payments"
          value={positive.length}
          hint={
            positive.length
              ? `Average ${money(Math.round(positive.reduce((s, p) => s + p.amount, 0) / positive.length))}`
              : undefined
          }
        />
        <Stat label="Customers paid" value={payers} />
      </div>

      {rows.length === 0 ? (
        <Empty>
          No payments match these filters.
          <div className="mt-1 text-xs">
            Try a wider date range or clear the filters.
          </div>
        </Empty>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <ViewSwitch
              page="payments"
              label={
                rows.length > MAX_ROWS
                  ? `Latest ${MAX_ROWS} of ${rows.length} · narrow the dates to see older ones`
                  : `${rows.length} payment${rows.length === 1 ? "" : "s"}`
              }
              list={
                <section className="card overflow-clip" aria-label="Payments">
                  {days.map((d) => (
                    <div key={d.date}>
                      <div className="sticky top-[57px] z-10 flex items-baseline justify-between gap-3 border-y border-slate-100 bg-slate-50/95 px-4 py-2 backdrop-blur first:border-t-0 lg:top-0">
                        <span className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                          {dayLabel(d.date)}
                        </span>
                        <span className="text-xs font-semibold text-slate-600 tabular-nums">
                          {d.items.length} · {money(d.total)}
                        </span>
                      </div>
                      <ul className="divide-y divide-slate-100">
                        {d.items.map((p) => {
                          const c = customers.get(p.customer_id);
                          const isReversal = p.amount < 0;
                          const wasReversed = reversed.has(p.payment_id);
                          return (
                            <li
                              key={p.payment_id}
                              className={`flex items-start gap-3 px-4 py-3 ${isReversal || wasReversed ? "bg-slate-50/60" : ""}`}
                            >
                              <span
                                className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm font-bold ${isReversal ? "bg-red-50 text-red-600" : "bg-brand-50 text-brand-700"}`}
                                aria-hidden="true"
                              >
                                {isReversal
                                  ? "↺"
                                  : (c?.name ?? "?")
                                      .trim()
                                      .charAt(0)
                                      .toUpperCase()}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-3">
                                  <Link
                                    className={`min-w-0 truncate font-semibold hover:underline ${wasReversed ? "text-slate-400 line-through" : ""}`}
                                    href={`/customers/${encodeURIComponent(p.customer_id)}`}
                                  >
                                    {c?.name ?? p.customer_id}
                                  </Link>
                                  <span
                                    className={`shrink-0 font-bold whitespace-nowrap tabular-nums ${isReversal ? "text-red-600" : wasReversed ? "text-slate-400 line-through" : "text-slate-900"}`}
                                  >
                                    {isReversal
                                      ? money(p.amount)
                                      : `+${money(p.amount)}`}
                                  </span>
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                                  <span className="inline-flex items-center gap-1 font-medium text-slate-700">
                                    <span
                                      className={`h-2 w-2 rounded-full ${METHOD_DOT[p.method] ?? "bg-slate-400"}`}
                                      aria-hidden="true"
                                    />
                                    {METHOD_LABELS[p.method] ?? p.method}
                                  </span>
                                  <span>{p.invoice_no}</span>
                                  <span className="hidden sm:inline">
                                    {p.payment_id}
                                  </span>
                                  <span>
                                    by{" "}
                                    {staff.get(p.recorded_by) ?? p.recorded_by}
                                  </span>
                                  {!isReversal && (
                                    <span className="text-emerald-700">
                                      profit {money(p.profit_at_payment)}
                                    </span>
                                  )}
                                </div>
                                {(p.reverses_payment_id ||
                                  wasReversed ||
                                  (canReverse && !isReversal)) && (
                                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                                    {p.reverses_payment_id && (
                                      <span>
                                        Reverses {p.reverses_payment_id}
                                        {p.notes && `: ${p.notes}`}
                                      </span>
                                    )}
                                    {wasReversed && (
                                      <Badge tone="gray">Reversed</Badge>
                                    )}
                                    {canReverse &&
                                      !isReversal &&
                                      !p.reverses_payment_id &&
                                      !wasReversed && (
                                        <ReasonButton
                                          action={reversePaymentAction}
                                          payload={{ payment_id: p.payment_id }}
                                          label="Reverse"
                                          title={`Reverse ${p.payment_id}`}
                                          description="Adds a negative row, re-opens the bill and restores the customer's previous expiry. Nothing is deleted."
                                        />
                                      )}
                                  </div>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </section>
              }
              cards={
                <div className="space-y-5">
                  {days.map((d) => (
                    <section key={d.date}>
                      <div className="mb-2 flex items-baseline justify-between gap-3 px-1">
                        <h3 className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                          {dayLabel(d.date)}
                        </h3>
                        <span className="text-xs font-semibold text-slate-600 tabular-nums">
                          {d.items.length} · {money(d.total)}
                        </span>
                      </div>
                      <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,15rem),1fr))]">
                        {d.items.map((p) => {
                          const c = customers.get(p.customer_id);
                          const isReversal = p.amount < 0;
                          const wasReversed = reversed.has(p.payment_id);
                          return (
                            <li
                              key={p.payment_id}
                              className={`relative flex min-w-0 flex-col rounded-xl border bg-white p-4 transition hover:border-brand-300 hover:shadow-md ${isReversal ? "border-red-200" : "border-slate-200"}`}
                            >
                              <div className="flex items-start justify-between gap-3">
                                <Link
                                  href={`/customers/${encodeURIComponent(p.customer_id)}`}
                                  className={`min-w-0 truncate font-semibold after:absolute after:inset-0 after:rounded-xl after:content-[''] ${wasReversed ? "text-slate-400 line-through" : "text-slate-900"}`}
                                >
                                  {c?.name ?? p.customer_id}
                                </Link>
                                <span
                                  className={`shrink-0 font-bold whitespace-nowrap tabular-nums ${isReversal ? "text-red-600" : wasReversed ? "text-slate-400 line-through" : "text-slate-900"}`}
                                >
                                  {isReversal
                                    ? money(p.amount)
                                    : `+${money(p.amount)}`}
                                </span>
                              </div>
                              <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-500">
                                <span
                                  className={`h-2 w-2 rounded-full ${METHOD_DOT[p.method] ?? "bg-slate-400"}`}
                                  aria-hidden="true"
                                />
                                {METHOD_LABELS[p.method] ?? p.method} ·{" "}
                                {p.invoice_no}
                              </div>
                              <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs">
                                {isReversal ? (
                                  <Badge tone="red">Reversal</Badge>
                                ) : wasReversed ? (
                                  <Badge tone="gray">Reversed</Badge>
                                ) : (
                                  <span className="text-emerald-700">
                                    profit {money(p.profit_at_payment)}
                                  </span>
                                )}
                                {canReverse &&
                                  !isReversal &&
                                  !p.reverses_payment_id &&
                                  !wasReversed && (
                                    <span className="relative z-10">
                                      <ReasonButton
                                        action={reversePaymentAction}
                                        payload={{ payment_id: p.payment_id }}
                                        label="Reverse"
                                        title={`Reverse ${p.payment_id}`}
                                        description="Adds a negative row, re-opens the bill and restores the customer's previous expiry. Nothing is deleted."
                                      />
                                    </span>
                                  )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ))}
                </div>
              }
            />
          </div>

          <div className="grid gap-4">
            <Card title="By method">
              <BarList
                currency={settings.currency}
                empty="—"
                items={byMethod}
              />
            </Card>
            <Card title="By package">
              <BarList
                currency={settings.currency}
                empty="—"
                items={byPackage}
              />
            </Card>
          </div>
        </div>
      )}
    </>
  );
}
