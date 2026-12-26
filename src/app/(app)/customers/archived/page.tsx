import Link from "next/link";
import { restoreCustomerAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { serviceHistory } from "@/lib/domain/derive";
import { formatMoney } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { getSnapshot } from "@/lib/server/read";
import { formatDate } from "@/lib/time";
import { ReasonButton } from "@/components/ReasonButton";
import { Empty, PageHeader } from "@/components/ui";

export const metadata = { title: "Archived customers" };

export default async function ArchivedCustomersPage() {
  const actor = await requireActor("customers.read");
  const snapshot = await getSnapshot();
  const write = can(actor.role, "customers.write");
  const invoices = snapshot.invoices.map((i) => i.data);
  const payments = snapshot.payments.map((p) => p.data);
  const pkgs = new Map(
    snapshot.packages.map((p) => [p.data.package_id, p.data.package_name]),
  );
  const rows = snapshot.customers
    .map((c) => c.data)
    .filter((c) => c.archived_on)
    .sort((a, b) => b.archived_on.localeCompare(a.archived_on));

  return (
    <>
      <Link
        href="/customers"
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"
      >
        <span aria-hidden="true">←</span> Customers
      </Link>
      <PageHeader
        title="Archived customers"
        subtitle="Terminated customers with bills or payments. Hidden from lists and counts; their history stays in payments and reports."
      />
      {rows.length === 0 ? (
        <Empty>No archived customers.</Empty>
      ) : (
        <ul className="card divide-y divide-slate-100">
          {rows.map((c) => (
            <li
              key={c.customer_id}
              className="flex flex-wrap items-center gap-3 px-4 py-3.5"
            >
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-100 text-sm font-bold text-slate-500"
                aria-hidden="true"
              >
                {c.name.trim().charAt(0).toUpperCase()}
              </div>
              <div className="min-w-0 flex-1">
                <Link
                  href={`/customers/${encodeURIComponent(c.customer_id)}`}
                  className="font-semibold text-slate-900 hover:underline"
                >
                  {c.name}
                </Link>
                <div className="text-xs text-slate-500">
                  {c.customer_id} · {pkgs.get(c.package_id) ?? c.package_id}
                  {c.area ? ` · ${c.area}` : ""}
                </div>
                <div className="text-xs text-slate-500">
                  {(() => {
                    const h = serviceHistory(c, invoices, payments);
                    return `Archived ${formatDate(c.archived_on)} · ${
                      h.from
                        ? `service ${formatDate(h.from)} – ${formatDate(h.to)}`
                        : "never connected"
                    } · ${h.bills} bill${h.bills === 1 ? "" : "s"} · ${formatMoney(h.paid)} paid`;
                  })()}
                </div>
              </div>
              {write && (
                <ReasonButton
                  action={restoreCustomerAction}
                  payload={{ customer_id: c.customer_id }}
                  label="Restore"
                  title={`Restore ${c.name}`}
                  description="They come back to the Customers list as Cancelled. Change their status to Active when they reconnect."
                  confirmLabel="Restore customer"
                  tone="primary"
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
