import { reverseExpenseAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { REVERSAL_NOTE } from "@/lib/domain/admin";
import { formatMoney } from "@/lib/format";
import { EXPENSE_CATEGORIES } from "@/lib/schema";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { formatDate, formatMonth, monthOf, todayIn } from "@/lib/time";
import { MonthFilter, resolveMonth } from "@/components/MonthFilter";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, Empty, PageHeader, Stat } from "@/components/ui";
import { ExpenseForm } from "./ExpenseForm";

export const metadata = { title: "Expenses" };

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ month?: string }> }) {
  const actor = await requireActor("expenses.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const month = resolveMonth((await searchParams).month, monthOf(today));
  const all = snapshot.expenses.map((e) => e.data);
  const reversedIds = new Set(all.map((e) => REVERSAL_NOTE.exec(e.notes)?.[1]).filter(Boolean));
  const rows = all.filter((e) => monthOf(e.date || "0000-00") === month).reverse();
  const total = rows.reduce((s, e) => s + e.amount, 0);
  const byCat = EXPENSE_CATEGORIES.map((c) => ({ c, sum: rows.filter((e) => e.category === c).reduce((s, e) => s + e.amount, 0) })).filter((x) => x.sum !== 0);
  const write = can(actor.role, "expenses.write");

  return (
    <>
      <PageHeader title="Expenses" subtitle={`${formatMonth(month)} · what went out`} />
      {write && <ExpenseForm today={today} packages={snapshot.packages.map((p) => ({ package_id: p.data.package_id, package_name: p.data.package_name }))} />}
      <MonthFilter month={month} />
      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Stat label="Total out" value={formatMoney(total)} tone={total > 0 ? "red" : undefined} />
        <Stat label="Entries" value={rows.length} />
      </div>
      {byCat.length > 0 && (
        <p className="mb-4 flex flex-wrap gap-2">
          {byCat.map(({ c, sum }) => (
            <Badge key={c}>
              {c.replace("_", " ")}: {formatMoney(sum)}
            </Badge>
          ))}
        </p>
      )}
      {rows.length === 0 ? (
        <Empty>No expenses in {formatMonth(month)}.</Empty>
      ) : (
        <>
        <ul className="space-y-2 md:hidden">
          {rows.map((e) => (
            <li key={e.expense_id} className={`card p-3 ${e.amount < 0 || reversedIds.has(e.expense_id) ? "opacity-60" : ""}`}>
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-semibold capitalize">{e.category.replace("_", " ")}</div>
                  <div className="truncate text-xs text-slate-500">
                    {formatDate(e.date)}
                    {e.parent_company && ` · ${e.parent_company}`}
                    {e.invoice_ref && ` · ref ${e.invoice_ref}`}
                  </div>
                  {e.notes && <div className="mt-1 text-sm text-slate-600">{e.notes}</div>}
                </div>
                <div className="shrink-0 text-right font-bold tabular-nums">{formatMoney(e.amount)}</div>
              </div>
              <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-500">
                <span>{e.expense_id}</span>
                {write && e.amount > 0 && !reversedIds.has(e.expense_id) && (
                  <ReasonButton action={reverseExpenseAction} payload={{ expense_id: e.expense_id }} label="Reverse" title={`Reverse ${e.expense_id}`} description="Adds a negative row. The original is kept." />
                )}
                {reversedIds.has(e.expense_id) && <Badge tone="gray">reversed</Badge>}
              </div>
            </li>
          ))}
        </ul>
        <div className="card hidden overflow-x-auto md:block">
          <table className="table">
            <thead>
              <tr>
                <th>Expense</th>
                <th>Category</th>
                <th className="text-right">Amount</th>
                <th className="hidden md:table-cell">Notes</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.expense_id} className={e.amount < 0 || reversedIds.has(e.expense_id) ? "text-slate-400" : ""}>
                  <td>
                    <div className="font-medium">{e.expense_id}</div>
                    <div className="text-xs">
                      {formatDate(e.date)}
                      {e.parent_company && ` · ${e.parent_company}`}
                      {e.invoice_ref && ` · ref ${e.invoice_ref}`}
                    </div>
                  </td>
                  <td className="capitalize">{e.category.replace("_", " ")}</td>
                  <td className="text-right font-medium tabular-nums">{formatMoney(e.amount)}</td>
                  <td className="hidden max-w-xs truncate text-xs md:table-cell">{e.notes}</td>
                  <td className="text-right">
                    {write && e.amount > 0 && !reversedIds.has(e.expense_id) && (
                      <ReasonButton action={reverseExpenseAction} payload={{ expense_id: e.expense_id }} label="Reverse" title={`Reverse ${e.expense_id}`} description="Adds a negative row. The original is kept." />
                    )}
                    {reversedIds.has(e.expense_id) && <Badge tone="gray">reversed</Badge>}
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
