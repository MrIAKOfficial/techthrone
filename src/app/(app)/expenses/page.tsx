import { ViewSwitch } from "@/components/ViewMode";
import { reverseExpenseAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { REVERSAL_NOTE } from "@/lib/domain/admin";
import { earliestDate, resolveFilters } from "@/lib/domain/analytics";
import { formatMoney } from "@/lib/format";
import { EXPENSE_CATEGORIES, type Expense } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { addDays, addMonths, formatDate, todayIn } from "@/lib/time";
import { BarList } from "@/components/charts";
import { ListFilters } from "@/components/ListFilters";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, Card, Empty, PageHeader, Stat } from "@/components/ui";
import { AddExpenseButton } from "./ExpenseForm";

export const metadata = { title: "Expenses" };

const catLabel = (c: string) =>
  c.replace("_", " ").replace(/^./, (x) => x.toUpperCase());
const CAT_ICON: Record<string, string> = {
  parent_company: "🏢",
  hardware: "🛠",
  fuel: "⛽",
  salary: "👤",
  rent: "🏠",
  utilities: "💡",
  other: "•",
};

type SP = Partial<
  Record<"range" | "from" | "to" | "q" | "cat" | "pkg" | "month", string>
>;

export default async function ExpensesPage({
  searchParams,
}: {
  searchParams: Promise<SP>;
}) {
  const actor = await requireActor("expenses.read");
  const sp = await searchParams;
  const snapshot = await getSnapshot();
  const settings = settingsOf(snapshot);
  const today = todayIn(businessTz());
  const money = (n: number) => formatMoney(n, settings.currency);
  const all = snapshot.expenses.map((e) => e.data);
  const legacy =
    sp.month && /^\d{4}-\d{2}$/.test(sp.month) && !sp.range ? sp.month : "";
  const f = resolveFilters(
    legacy
      ? {
          range: "custom",
          from: `${legacy}-01`,
          to: addDays(addMonths(`${legacy}-01`, 1), -1),
        }
      : sp,
    today,
    earliestDate({ payments: [], expenses: all }),
  );
  const packages = new Map(
    snapshot.packages.map((p) => [p.data.package_id, p.data.package_name]),
  );
  const reversedIds = new Set(
    all.map((e) => REVERSAL_NOTE.exec(e.notes)?.[1]).filter(Boolean),
  );
  const cat = (EXPENSE_CATEGORIES as readonly string[]).includes(sp.cat ?? "")
    ? sp.cat!
    : "";
  const pkg = sp.pkg && packages.has(sp.pkg) ? sp.pkg : "";
  const q = (sp.q ?? "").trim().toLowerCase();

  const rows = all
    .filter((e) => e.date && e.date >= f.from && e.date <= f.to)
    .filter(
      (e) =>
        (!cat || e.category === cat) && (!pkg || e.related_package_id === pkg),
    )
    .filter(
      (e) =>
        !q ||
        `${e.notes} ${e.parent_company} ${e.invoice_ref} ${e.expense_id}`
          .toLowerCase()
          .includes(q),
    )
    .sort(
      (a, b) =>
        b.date.localeCompare(a.date) ||
        b.expense_id.localeCompare(a.expense_id),
    );

  const total = rows.reduce((s, e) => s + e.amount, 0);
  const parent = rows
    .filter((e) => e.category === "parent_company")
    .reduce((s, e) => s + e.amount, 0);
  const operating = total - parent;
  const byCat = EXPENSE_CATEGORIES.map((c) => {
    const items = rows.filter((e) => e.category === c);
    return {
      key: c,
      label: catLabel(c),
      amount: items.reduce((s, e) => s + e.amount, 0),
      sub: `${items.length} entr${items.length === 1 ? "y" : "ies"}`,
    };
  })
    .filter((x) => x.amount !== 0)
    .sort((a, b) => b.amount - a.amount);

  const days: { date: string; items: Expense[]; total: number }[] = [];
  for (const e of rows) {
    const last = days[days.length - 1];
    if (last && last.date === e.date) {
      last.items.push(e);
      last.total += e.amount;
    } else days.push({ date: e.date, items: [e], total: e.amount });
  }
  const dayLabel = (d: string) =>
    d === today
      ? "Today"
      : d === addDays(today, -1)
        ? "Yesterday"
        : formatDate(d);
  const write = can(actor.role, "expenses.write");

  return (
    <>
      <PageHeader
        title="Expenses"
        subtitle={`${f.from === f.to ? formatDate(f.from) : `${formatDate(f.from)} – ${formatDate(f.to)}`} · what went out`}
        actions={
          write && (
            <AddExpenseButton
              today={today}
              packages={[...packages.entries()].map(
                ([package_id, package_name]) => ({ package_id, package_name }),
              )}
            />
          )
        }
      />

      <ListFilters
        range={{ preset: f.preset, from: f.from, to: f.to }}
        search={{
          placeholder: "Search notes, company or reference",
          value: sp.q ?? "",
        }}
        selects={[
          {
            param: "cat",
            label: "Type",
            all: "All types",
            value: cat,
            options: EXPENSE_CATEGORIES.map((c) => [c, catLabel(c)]),
          },
          {
            param: "pkg",
            label: "Package",
            all: "All packages",
            value: pkg,
            options: [...packages.entries()],
          },
        ]}
      />

      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          emphasis
          label="Operating expenses"
          value={money(operating)}
          tone={operating > 0 ? "amber" : undefined}
          hint="Deducted from profit"
        />
        <Stat
          label="Parent-company bills"
          value={money(parent)}
          hint="Already in package cost"
        />
        <Stat label="Total out" value={money(total)} />
        <Stat label="Entries" value={rows.length} />
      </div>

      {rows.length === 0 ? (
        <Empty>
          No expenses match these filters.
          {write && (
            <div className="mt-1 text-xs">
              Use “+ Add expense” to record one.
            </div>
          )}
        </Empty>
      ) : (
        <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
          <div className="min-w-0 lg:col-span-2">
            <ViewSwitch
              page="expenses"
              label={`${rows.length} entr${rows.length === 1 ? "y" : "ies"}`}
              list={
                <section className="card overflow-clip" aria-label="Expenses">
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
                        {d.items.map((e) => {
                          const isReversal = e.amount < 0;
                          const wasReversed = reversedIds.has(e.expense_id);
                          return (
                            <li
                              key={e.expense_id}
                              className={`flex items-start gap-3 px-4 py-3 ${isReversal || wasReversed ? "bg-slate-50/60" : ""}`}
                            >
                              <span
                                className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-orange-50 text-base"
                                aria-hidden="true"
                              >
                                {isReversal
                                  ? "↺"
                                  : (CAT_ICON[e.category] ?? "•")}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="flex items-start justify-between gap-3">
                                  <span
                                    className={`min-w-0 truncate font-semibold ${wasReversed ? "text-slate-400 line-through" : ""}`}
                                  >
                                    {catLabel(e.category)}
                                    {e.parent_company && (
                                      <span className="font-normal text-slate-500">
                                        {" "}
                                        · {e.parent_company}
                                      </span>
                                    )}
                                  </span>
                                  <span
                                    className={`shrink-0 font-bold whitespace-nowrap tabular-nums ${isReversal ? "text-emerald-700" : wasReversed ? "text-slate-400 line-through" : "text-slate-900"}`}
                                  >
                                    {isReversal
                                      ? `+${money(-e.amount)}`
                                      : `−${money(e.amount)}`}
                                  </span>
                                </div>
                                {e.notes && (
                                  <div className="mt-0.5 text-sm text-slate-600">
                                    {e.notes}
                                  </div>
                                )}
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
                                  <span>{e.expense_id}</span>
                                  {e.related_package_id && (
                                    <span>
                                      {packages.get(e.related_package_id) ??
                                        e.related_package_id}
                                    </span>
                                  )}
                                  {e.invoice_ref && (
                                    <span>ref {e.invoice_ref}</span>
                                  )}
                                  {wasReversed && (
                                    <Badge tone="gray">Reversed</Badge>
                                  )}
                                  {write && !isReversal && !wasReversed && (
                                    <ReasonButton
                                      action={reverseExpenseAction}
                                      payload={{ expense_id: e.expense_id }}
                                      label="Reverse"
                                      title={`Reverse ${e.expense_id}`}
                                      description="Adds a negative row. The original is kept."
                                    />
                                  )}
                                </div>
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
                        {d.items.map((e) => {
                          const isReversal = e.amount < 0;
                          const wasReversed = reversedIds.has(e.expense_id);
                          return (
                            <li
                              key={e.expense_id}
                              className="flex min-w-0 flex-col rounded-xl border border-slate-200 bg-white p-4"
                            >
                              <div className="flex items-start justify-between gap-3">
                                <span
                                  className={`min-w-0 truncate font-semibold ${wasReversed ? "text-slate-400 line-through" : "text-slate-900"}`}
                                >
                                  <span aria-hidden="true">
                                    {isReversal
                                      ? "↺"
                                      : (CAT_ICON[e.category] ?? "•")}
                                  </span>{" "}
                                  {catLabel(e.category)}
                                </span>
                                <span
                                  className={`shrink-0 font-bold whitespace-nowrap tabular-nums ${isReversal ? "text-emerald-700" : wasReversed ? "text-slate-400 line-through" : "text-slate-900"}`}
                                >
                                  {isReversal
                                    ? `+${money(-e.amount)}`
                                    : `−${money(e.amount)}`}
                                </span>
                              </div>
                              {(e.notes || e.parent_company) && (
                                <p className="mt-1 line-clamp-2 text-xs text-slate-500">
                                  {[e.parent_company, e.notes]
                                    .filter(Boolean)
                                    .join(" · ")}
                                </p>
                              )}
                              <div className="mt-auto flex items-center justify-between gap-2 pt-3 text-xs text-slate-400">
                                <span>{e.expense_id}</span>
                                {wasReversed ? (
                                  <Badge tone="gray">Reversed</Badge>
                                ) : (
                                  write &&
                                  !isReversal && (
                                    <ReasonButton
                                      action={reverseExpenseAction}
                                      payload={{ expense_id: e.expense_id }}
                                      label="Reverse"
                                      title={`Reverse ${e.expense_id}`}
                                      description="Adds a negative row. The original is kept."
                                    />
                                  )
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
          <Card title="By type">
            <BarList
              color="series-2"
              currency={settings.currency}
              empty="—"
              items={byCat}
            />
          </Card>
        </div>
      )}
    </>
  );
}
