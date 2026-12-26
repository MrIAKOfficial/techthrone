import { Suspense } from "react";
import Link from "next/link";
import { ViewSwitch } from "@/components/ViewMode";
import { resolveFilters } from "@/lib/domain/analytics";
import { balanceOf, isDue, isOldDues } from "@/lib/domain/derive";
import { billUrl } from "@/lib/billing/links";
import { formatMoney } from "@/lib/format";
import type { Invoice } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";
import { ListFilters } from "@/components/ListFilters";
import { Badge, Empty, PageHeader, Stat } from "@/components/ui";

export const metadata = { title: "Bills" };

const MAX_ROWS = 300;

type SP = Partial<
  Record<"range" | "from" | "to" | "q" | "status" | "pkg" | "area", string>
>;

const STATUSES: [string, string][] = [
  ["unpaid", "Unpaid (not started)"],
  ["overdue", "Overdue"],
  ["dues", "Dues (service given)"],
  ["partly", "Partly paid"],
  ["paid", "Paid"],
  ["void", "Voided / written off"],
];

function statusOf(i: Invoice, today: string) {
  if (i.status === "paid")
    return { key: "paid", label: "paid", tone: "green" as const };
  if (i.status === "void")
    return { key: "void", label: "void", tone: "gray" as const };
  const overdue = !!i.due_on && i.due_on < today;
  if (isDue(i))
    return {
      key: "dues",
      label: isOldDues(i) ? "old dues" : "dues",
      tone: "red" as const,
      overdue,
    };
  return {
    key: "unpaid",
    label: overdue ? "overdue" : "unpaid",
    tone: overdue ? ("red" as const) : ("amber" as const),
    overdue,
  };
}

export default async function InvoicesPage({
  searchParams,
}: {
  searchParams: Promise<SP>;
}) {
  await requireActor("customers.read");
  const sp = await searchParams;
  const snapshot = await getSnapshot();
  const settings = settingsOf(snapshot);
  const today = todayIn(businessTz());
  const origin = await appOrigin();
  const money = (n: number) => formatMoney(n, settings.currency);

  const all = snapshot.invoices.map((i) => i.data);
  const earliest =
    all
      .map((i) => i.issued_on)
      .filter(Boolean)
      .sort()[0] ?? "";
  const f = resolveFilters(
    { ...sp, range: sp.range ?? "all" },
    today,
    earliest,
  );
  const customers = new Map(
    snapshot.customers.map((c) => [c.data.customer_id, c.data]),
  );
  const packages = new Map(
    snapshot.packages.map((p) => [p.data.package_id, p.data.package_name]),
  );
  const status = STATUSES.some(([k]) => k === sp.status) ? sp.status! : "";
  const pkg = sp.pkg && packages.has(sp.pkg) ? sp.pkg : "";
  const area = sp.area ?? "";
  const q = (sp.q ?? "").trim().toLowerCase();
  const qDigits = q.replace(/\D/g, "");

  const matches = (i: Invoice) => {
    if (!i.issued_on || i.issued_on < f.from || i.issued_on > f.to)
      return false;
    if (pkg && i.package_id !== pkg) return false;
    const c = customers.get(i.customer_id);
    if (area && c?.area !== area) return false;
    if (status) {
      const s = statusOf(i, today);
      if (
        status === "overdue"
          ? !s.overdue || i.status !== "unpaid"
          : status === "partly"
            ? !(i.status === "unpaid" && (i.amount_paid || 0) > 0)
            : s.key !== status
      )
        return false;
    }
    if (q) {
      const hay =
        `${i.invoice_no} ${c?.name ?? ""} ${i.customer_id} ${i.package_name} ${c?.area ?? ""}`.toLowerCase();
      // "7" or "00007" finds INV-00007; a phone number finds the customer.
      const numHit =
        qDigits.length > 0 &&
        (i.invoice_no.replace(/\D/g, "").replace(/^0+/, "") ===
          qDigits.replace(/^0+/, "") ||
          (qDigits.length >= 6 &&
            (c?.whatsapp ?? "").includes(qDigits.replace(/^0/, ""))));
      if (!hay.includes(q) && !numHit) return false;
    }
    return true;
  };
  const rows = all
    .filter(matches)
    .sort(
      (a, b) =>
        b.issued_on.localeCompare(a.issued_on) ||
        b.invoice_no.localeCompare(a.invoice_no),
    );
  const shown = rows.slice(0, MAX_ROWS);
  const live = rows.filter((i) => i.status !== "void");
  const billed = live.reduce((s, i) => s + i.amount, 0);
  const owed = live
    .filter((i) => i.status === "unpaid")
    .reduce((s, i) => s + balanceOf(i), 0);
  const unpaidCount = live.filter((i) => i.status === "unpaid").length;
  const paidCount = live.filter((i) => i.status === "paid").length;
  const areas = [
    ...new Set(snapshot.customers.map((c) => c.data.area).filter(Boolean)),
  ].sort();

  return (
    <>
      <PageHeader
        title="Bills"
        subtitle={`Every bill ever issued · ${f.from === f.to ? formatDate(f.from) : `${formatDate(f.from)} – ${formatDate(f.to)}`}`}
      />

      <Suspense>
        <ListFilters
          range={{
            preset: f.preset,
            from: f.from,
            to: f.to,
            defaultPreset: "all",
          }}
          search={{
            placeholder:
              "Search bill no. (e.g. 7 or INV-00007), customer, phone",
            value: sp.q ?? "",
          }}
          selects={[
            {
              param: "status",
              label: "Status",
              all: "All statuses",
              value: status,
              options: STATUSES,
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
          ]}
        />
      </Suspense>

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat emphasis label="Bills found" value={rows.length} />
        <Stat label="Billed" value={money(billed)} hint="Excluding voided" />
        <Stat
          label="Still owed"
          value={money(owed)}
          tone={owed > 0 ? "red" : undefined}
          hint={`${unpaidCount} unpaid bill${unpaidCount === 1 ? "" : "s"}`}
        />
        <Stat label="Paid bills" value={paidCount} tone="green" />
      </div>

      {rows.length === 0 ? (
        <Empty>
          No bills match.
          <div className="mt-1 text-xs">
            Check the bill number, or clear the filters.
          </div>
        </Empty>
      ) : (
        <ViewSwitch
          page="bills"
          label={
            rows.length > MAX_ROWS
              ? `Latest ${MAX_ROWS} of ${rows.length} · search or narrow the dates for older bills`
              : `${rows.length} bill${rows.length === 1 ? "" : "s"}`
          }
          list={
            <section className="card overflow-clip" aria-label="Bills">
              <div className="hidden grid-cols-[8rem_1fr_11rem_7rem_7rem] gap-3 border-b border-slate-100 bg-slate-50 px-4 py-2 text-xs font-semibold text-slate-500 md:grid">
                <span>Bill</span>
                <span>Customer</span>
                <span>Period</span>
                <span className="text-right">Amount</span>
                <span className="text-right">Owed</span>
              </div>
              <ul className="divide-y divide-slate-100">
                {shown.map((i) => {
                  const c = customers.get(i.customer_id);
                  const s = statusOf(i, today);
                  const bal = i.status === "unpaid" ? balanceOf(i) : 0;
                  return (
                    <li
                      key={i.invoice_no}
                      className={`grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 px-4 py-3 md:grid-cols-[8rem_1fr_11rem_7rem_7rem] md:items-center ${i.status === "void" ? "opacity-60" : ""}`}
                    >
                      <div className="flex flex-wrap items-center gap-1.5 md:block">
                        <a
                          href={billUrl(origin, i)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="font-semibold text-brand-600 hover:underline"
                        >
                          {i.invoice_no}
                        </a>
                        <span className="md:mt-0.5 md:block">
                          <Badge tone={s.tone}>
                            {s.label}
                            {s.key === "dues" && s.overdue ? " · overdue" : ""}
                          </Badge>
                        </span>
                      </div>
                      <div className="row-start-2 min-w-0 md:row-start-auto">
                        <Link
                          href={`/customers/${encodeURIComponent(i.customer_id)}`}
                          className="font-medium text-slate-900 hover:underline"
                        >
                          {c?.name ?? i.customer_id}
                        </Link>
                        <div className="truncate text-xs text-slate-500">
                          {i.customer_id} · {i.package_name}
                          {c?.area ? ` · ${c.area}` : ""}
                        </div>
                      </div>
                      <div className="col-span-2 row-start-3 text-xs text-slate-500 md:col-span-1 md:row-start-auto">
                        {formatDate(i.period_from)} – {formatDate(i.period_to)}
                        <span className="block">
                          issued {formatDate(i.issued_on)}
                          {i.status === "paid" && i.paid_on
                            ? ` · paid ${formatDate(i.paid_on)}`
                            : i.status === "unpaid"
                              ? ` · due ${formatDate(i.due_on)}`
                              : ""}
                        </span>
                      </div>
                      <div className="col-start-2 row-start-1 text-right font-bold whitespace-nowrap tabular-nums md:col-start-auto md:row-start-auto">
                        {money(i.amount)}
                      </div>
                      <div className="col-start-2 row-start-2 text-right text-sm whitespace-nowrap tabular-nums md:col-start-auto md:row-start-auto">
                        {bal > 0 ? (
                          <span className="font-semibold text-red-600">
                            {money(bal)}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>
          }
          cards={
            <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,16rem),1fr))]">
              {shown.map((i) => {
                const c = customers.get(i.customer_id);
                const s = statusOf(i, today);
                const bal = i.status === "unpaid" ? balanceOf(i) : 0;
                return (
                  <li
                    key={i.invoice_no}
                    className={`relative flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-4 transition hover:border-brand-300 hover:shadow-md ${i.status === "void" ? "opacity-60" : ""}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <a
                          href={billUrl(origin, i)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="block truncate font-semibold text-slate-900 after:absolute after:inset-0 after:rounded-xl after:content-['']"
                        >
                          {c?.name ?? i.customer_id}
                        </a>
                        <div className="truncate text-xs text-slate-500">
                          {i.invoice_no} · {i.package_name}
                        </div>
                      </div>
                      <Badge tone={s.tone}>
                        {s.label}
                        {s.key === "dues" && s.overdue ? " · overdue" : ""}
                      </Badge>
                    </div>
                    <div className="mt-auto flex items-end justify-between gap-3 pt-3">
                      <div className="text-xs text-slate-500">
                        <div
                          className={`text-base font-bold tabular-nums ${bal > 0 ? "text-red-600" : "text-slate-900"}`}
                        >
                          {money(bal > 0 ? bal : i.amount)}
                        </div>
                        {bal > 0
                          ? bal < i.amount
                            ? `left of ${money(i.amount)}`
                            : `due ${formatDate(i.due_on)}`
                          : i.status === "paid" && i.paid_on
                            ? `paid ${formatDate(i.paid_on)}`
                            : `issued ${formatDate(i.issued_on)}`}
                      </div>
                      <div className="text-right text-[11px] text-slate-400">
                        {formatDate(i.period_from)} –
                        <br />
                        {formatDate(i.period_to)}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          }
        />
      )}
    </>
  );
}
