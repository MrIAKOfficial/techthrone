import { notFound } from "next/navigation";
import {
  deleteCustomerAction,
  restoreCustomerAction,
  reversePaymentAction,
  voidInvoiceAction,
} from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { billLines } from "@/lib/billing/charges";
import { billUrl } from "@/lib/billing/links";
import { portalUrl } from "@/lib/billing/portal";
import { sessionEnv } from "@/lib/env";
import { hasHistory, isDue, serviceHistory } from "@/lib/domain/derive";
import { customerRows, dialogCustomer } from "@/lib/domain/views";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, Card } from "@/components/ui";
import Link from "next/link";
import { CustomerForm } from "../CustomerForm";
import { CustomerActions } from "./CustomerActions";

export default async function CustomerPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const actor = await requireActor("customers.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const origin = await appOrigin();
  const row = customerRows(snapshot, today, origin, settingsOf(snapshot), {
    archived: "include",
  }).find((r) => r.customer_id === decodeURIComponent(id));
  if (!row) notFound();

  const invoices = snapshot.invoices
    .filter((i) => i.data.customer_id === row.customer_id)
    .map((i) => i.data)
    .reverse();
  const payments = snapshot.payments
    .filter((p) => p.data.customer_id === row.customer_id)
    .map((p) => p.data)
    .reverse();
  const reversed = new Set(
    payments.map((p) => p.reverses_payment_id).filter(Boolean),
  );
  const canPayments = can(actor.role, "payments.read");
  const paidTotal = payments.reduce((sum, p) => sum + p.amount, 0);
  const lastPaid = payments.find(
    (p) => p.amount > 0 && !reversed.has(p.payment_id),
  );
  const days = row.days_left;
  const serviceTone =
    row.account_status !== "active"
      ? "text-slate-500"
      : days === null
        ? "text-slate-500"
        : days < 0
          ? "text-red-600"
          : days <= 3
            ? "text-amber-600"
            : "text-emerald-700";
  const statusTone =
    row.account_status === "active"
      ? "green"
      : row.account_status === "suspended"
        ? "amber"
        : "gray";
  const canVoid = can(actor.role, "invoices.void");
  const canReverse = can(actor.role, "payments.reverse");

  const canWrite = can(actor.role, "customers.write");
  const archived = !!row.archived_on;
  const openBill = invoices.find((i) => i.status === "unpaid");
  const keepHistory = hasHistory(row, invoices, payments);
  const history = serviceHistory(row, invoices, payments);

  return (
    <>
      <Link
        href="/customers"
        className="mb-3 inline-flex items-center gap-1 text-sm font-medium text-slate-500 hover:text-slate-800"
      >
        <span aria-hidden="true">←</span> Customers
      </Link>

      {archived && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <div>
            <div className="font-semibold">
              Archived on {formatDate(row.archived_on)}
            </div>
            <div className="text-xs">
              Hidden from lists, counts and reminders. Their service, bills and
              payments are kept below and in reports.
            </div>
            <div className="mt-1 text-xs font-medium">
              {history.from
                ? `Customer ${formatDate(history.from)} – ${formatDate(history.to)}`
                : "Never connected"}{" "}
              · {history.bills} bill{history.bills === 1 ? "" : "s"} ·{" "}
              {formatMoney(history.paid)} paid in total
            </div>
          </div>
          {canWrite && (
            <ReasonButton
              action={restoreCustomerAction}
              payload={{ customer_id: row.customer_id }}
              label="Restore"
              title={`Restore ${row.name}`}
              description="They come back to the Customers list as Cancelled. Change their status to Active when they reconnect."
              confirmLabel="Restore customer"
              tone="primary"
              className="btn-secondary btn-sm"
            />
          )}
        </div>
      )}

      <section className="card mb-4 p-4 sm:p-5">
        <div className="flex items-start gap-3 sm:gap-4">
          <div
            className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-brand-50 text-lg font-bold text-brand-700 sm:h-14 sm:w-14 sm:text-xl"
            aria-hidden="true"
          >
            {row.name.trim().charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-bold tracking-tight text-slate-900 sm:text-2xl">
                {row.name}
              </h1>
              <Badge tone={statusTone}>{row.account_status}</Badge>
              {row.dues_amount > 0 && (
                <Badge tone="red">owes {formatMoney(row.dues_amount)}</Badge>
              )}
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-sm text-slate-500">
              <span>{row.customer_id}</span>
              <a
                className="font-medium text-emerald-700 hover:underline"
                href={`https://wa.me/${row.whatsapp.replace(/\D/g, "")}`}
                target="_blank"
                rel="noopener noreferrer"
              >
                {displayWhatsapp(row.whatsapp)}
              </a>
              {row.area && <span>{row.area}</span>}
              <a
                href={portalUrl(
                  origin,
                  row.customer_id,
                  sessionEnv().SESSION_SECRET,
                )}
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-brand-600 hover:underline"
                title="The customer's own page: their bills, dues and payments. Safe to send them."
              >
                Customer&apos;s account page ↗
              </a>
            </div>
          </div>
        </div>
        {!archived && (
          <div className="mt-4 border-t border-slate-100 pt-4">
            <CustomerActions
              today={today}
              remindUrl={
                can(actor.role, "invoices.generate") ? row.remind_url : ""
              }
              perms={{
                bill: can(actor.role, "invoices.generate"),
                pay: can(actor.role, "payments.record"),
                write: can(actor.role, "customers.write"),
                credit: can(actor.role, "credit.grant"),
              }}
              customer={dialogCustomer(row)}
            />
          </div>
        )}
      </section>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Info label="Service">
          <span className={serviceTone}>{row.expiry_label}</span>
        </Info>
        <Info
          label="Expires"
          hint={
            row.activated_on
              ? `Activated ${formatDate(row.activated_on)}`
              : undefined
          }
        >
          {formatDate(row.expires_on)}
        </Info>
        <Info
          label="Package"
          hint={`${formatMoney(row.sell_price)} / ${row.billing_cycle === "monthly" ? "month" : `${row.duration_days} days`}${row.monthly_price > 0 ? ` · own price (package ${formatMoney(row.package_price)})` : ""}`}
        >
          {row.package_name}
        </Info>
        {canPayments ? (
          <Info
            label="Paid in total"
            hint={
              lastPaid
                ? `Last on ${formatDate(lastPaid.paid_on)}`
                : "No payments yet"
            }
          >
            {formatMoney(paidTotal)}
          </Info>
        ) : (
          <Info label="Open bill">
            {row.open_invoice_no
              ? formatMoney(row.open_invoice_amount)
              : "None"}
          </Info>
        )}
      </div>

      {row.dues_amount > 0 && (
        <div className="mb-4 rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          <div className="font-semibold">
            Owes {formatMoney(row.dues_amount)}
          </div>
          <ul className="mt-1 space-y-0.5 text-xs">
            {row.dues.map((d) => (
              <li key={d.invoice_no}>
                {d.invoice_no}
                {d.label !== row.package_name ? ` (${d.label})` : ""}:{" "}
                {formatMoney(d.amount)}
                {d.paid > 0 ? ` left of ${formatMoney(d.total)}` : ""} for{" "}
                {formatDate(d.period_from)} – {formatDate(d.period_to)},
                promised by{" "}
                <strong
                  className={d.due_on < today ? "text-red-700 underline" : ""}
                >
                  {formatDate(d.due_on)}
                </strong>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Card title={`Bills · ${invoices.length}`} flush>
            {invoices.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-slate-500">
                No bills yet.
              </p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {invoices.map((i) => {
                  const extras = billLines(i).filter(
                    (l) => l.kind === "charge",
                  );
                  return (
                    <li
                      key={i.invoice_no}
                      className={`flex items-start gap-3 px-4 py-3 sm:px-5 ${i.status === "void" ? "opacity-60" : ""}`}
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <a
                            className="font-semibold text-brand-600 hover:underline"
                            href={billUrl(origin, i)}
                            target="_blank"
                            rel="noopener noreferrer"
                          >
                            {i.invoice_no}
                          </a>
                          <InvoiceBadge i={i} />
                        </div>
                        <div className="text-xs text-slate-500">
                          {formatDate(i.period_from)} –{" "}
                          {formatDate(i.period_to)} · issued{" "}
                          {formatDate(i.issued_on)}
                        </div>
                        {extras.length > 0 && (
                          <div className="mt-0.5 text-xs text-slate-500">
                            Includes{" "}
                            {extras
                              .map(
                                (l) =>
                                  `${l.label} ${l.amount < 0 ? "−" : "+"}${formatMoney(Math.abs(l.amount))}`,
                              )
                              .join(", ")}
                          </div>
                        )}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1.5">
                        <div className="font-bold tabular-nums">
                          {formatMoney(i.amount, i.currency)}
                        </div>
                        {i.status === "unpaid" && (i.amount_paid || 0) > 0 && (
                          <div className="text-xs text-slate-500 tabular-nums">
                            paid {formatMoney(i.amount_paid)} · owes{" "}
                            {formatMoney(i.amount - i.amount_paid)}
                          </div>
                        )}
                        {i.status === "unpaid" && canVoid && (
                          <ReasonButton
                            action={voidInvoiceAction}
                            payload={{ invoice_no: i.invoice_no }}
                            label={isDue(i) ? "Write off" : "Void"}
                            title={
                              isDue(i)
                                ? `Write off ${i.invoice_no}`
                                : `Void ${i.invoice_no}`
                            }
                            description={
                              isDue(i)
                                ? "The debt is cancelled and will not be collected. The service dates stay as they are."
                                : "The bill link will show VOID. The customer can be billed again."
                            }
                          />
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Card>

          {canPayments && (
            <Card title={`Payments · ${payments.length}`} flush>
              {payments.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-slate-500">
                  No payments yet.
                </p>
              ) : (
                <ul className="divide-y divide-slate-100">
                  {payments.map((p) => {
                    const off = p.amount < 0 || reversed.has(p.payment_id);
                    return (
                      <li
                        key={p.payment_id}
                        className={`flex items-start gap-3 px-4 py-3 sm:px-5 ${off ? "text-slate-400" : ""}`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="font-semibold">
                            {formatDate(p.paid_on)}
                          </div>
                          <div className="text-xs text-slate-500">
                            <span className="capitalize">{p.method}</span> ·{" "}
                            {p.invoice_no} · {p.payment_id}
                            {p.reverses_payment_id &&
                              ` · reverses ${p.reverses_payment_id}`}
                          </div>
                          <div className="text-xs text-slate-500">
                            Service {formatDate(p.period_from)} –{" "}
                            {formatDate(p.period_to)}
                          </div>
                        </div>
                        <div className="flex shrink-0 flex-col items-end gap-1.5">
                          <div
                            className={`font-bold tabular-nums ${p.amount < 0 ? "text-red-600" : off ? "" : "text-emerald-700"}`}
                          >
                            {p.amount > 0 ? "+" : ""}
                            {formatMoney(p.amount)}
                          </div>
                          {p.amount > 0 &&
                            !p.reverses_payment_id &&
                            !reversed.has(p.payment_id) &&
                            canReverse && (
                              <ReasonButton
                                action={reversePaymentAction}
                                payload={{ payment_id: p.payment_id }}
                                label="Reverse"
                                title={`Reverse ${p.payment_id}`}
                                description="Adds a negative payment row, re-opens the bill and restores the previous expiry date. The original row is kept."
                              />
                            )}
                          {reversed.has(p.payment_id) && (
                            <Badge tone="gray">reversed</Badge>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          )}
        </div>

        <Card title="Contact & connection" className="min-w-0">
          <dl className="space-y-3 text-sm">
            <Detail label="WhatsApp">{displayWhatsapp(row.whatsapp)}</Detail>
            <Detail label="Email">{row.email || "—"}</Detail>
            <Detail label="Address">
              {[row.address, row.area].filter(Boolean).join(", ") || "—"}
            </Detail>
            <Detail label="Connection">
              {row.connection_type ? (
                <span className="capitalize">{row.connection_type}</span>
              ) : (
                "—"
              )}
            </Detail>
            <Detail label="Customer since">{formatDate(row.joined_on)}</Detail>
            {row.notes && <Detail label="Notes">{row.notes}</Detail>}
          </dl>
        </Card>
      </div>

      {canWrite && !archived && (
        <section className="mt-6">
          <h2 className="section-title">Edit details</h2>
          <CustomerForm
            customer={row}
            isOwner={actor.role === "owner"}
            packages={snapshot.packages.map(({ data: p }) => ({
              package_id: p.package_id,
              package_name: p.package_name,
              sell_price: p.sell_price,
              is_active: p.is_active,
            }))}
          />
        </section>
      )}

      {canWrite && !archived && (
        <section className="mt-6">
          <h2 className="section-title">Delete customer</h2>
          <div className="card flex flex-wrap items-center justify-between gap-3 border-red-200 p-4 sm:p-5">
            <div className="min-w-0 text-sm">
              <div className="font-semibold text-slate-900">
                Connection terminated?
              </div>
              <p className="mt-0.5 text-slate-600">
                {openBill
                  ? `Settle bill ${openBill.invoice_no} first: record the payment, or void or write it off above.`
                  : keepHistory
                    ? `${row.name} has service history, bills or payments, so they will be archived: hidden from lists, with their full history kept. They can be restored.`
                    : `${row.name} was never connected and has no bills or payments, so they will be removed for good.`}
              </p>
            </div>
            {!openBill && (
              <ReasonButton
                action={deleteCustomerAction}
                payload={{ customer_id: row.customer_id }}
                label="Delete customer"
                title={`Delete ${row.name}`}
                description={
                  keepHistory
                    ? "They will be archived and marked Cancelled. Their service dates, bills and payments are all kept, so profit and reports do not change. You can see them under Customers → archived, and restore them later."
                    : "This removes the customer completely. It cannot be undone."
                }
                confirmLabel={
                  keepHistory ? "Archive customer" : "Delete for good"
                }
                redirectTo="/customers"
                className="btn-danger"
              />
            )}
          </div>
        </section>
      )}
    </>
  );
}

function Info({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="card min-w-0 p-4">
      <div className="text-xs font-medium text-slate-500">{label}</div>
      <div className="mt-1 text-base leading-snug font-bold break-words tracking-tight text-slate-900 sm:text-lg">
        {children}
      </div>
      {hint && (
        <div className="mt-0.5 truncate text-xs text-slate-500">{hint}</div>
      )}
    </div>
  );
}

function Detail({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <dt className="text-xs text-slate-500">{label}</dt>
      <dd className="mt-0.5 break-words text-slate-900">{children}</dd>
    </div>
  );
}

function InvoiceBadge({
  i,
}: {
  i: { status: string; credit_activated_on: string };
}) {
  if (i.status === "unpaid" && i.credit_activated_on)
    return <Badge tone="red">owed · pay later</Badge>;
  return (
    <Badge
      tone={
        i.status === "paid" ? "green" : i.status === "void" ? "gray" : "amber"
      }
    >
      {i.status}
    </Badge>
  );
}
