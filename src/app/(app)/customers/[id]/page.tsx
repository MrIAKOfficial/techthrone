import { notFound } from "next/navigation";
import { reversePaymentAction, voidInvoiceAction } from "@/app/actions";
import { can } from "@/lib/auth/permissions";
import { billUrl } from "@/lib/billing/links";
import { customerRows } from "@/lib/domain/views";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { requireActor } from "@/lib/server/actor";
import { businessTz } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";
import { ReasonButton } from "@/components/ReasonButton";
import { Badge, PageHeader } from "@/components/ui";
import { CustomerForm } from "../CustomerForm";
import { CustomerActions } from "./CustomerActions";

export default async function CustomerPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const actor = await requireActor("customers.read");
  const snapshot = await getSnapshot();
  const today = todayIn(businessTz());
  const origin = await appOrigin();
  const row = customerRows(snapshot, today, origin, settingsOf(snapshot)).find((r) => r.customer_id === decodeURIComponent(id));
  if (!row) notFound();

  const pkg = snapshot.packages.find((p) => p.data.package_id === row.package_id)?.data;
  const invoices = snapshot.invoices.filter((i) => i.data.customer_id === row.customer_id).map((i) => i.data).reverse();
  const payments = snapshot.payments.filter((p) => p.data.customer_id === row.customer_id).map((p) => p.data).reverse();
  const reversed = new Set(payments.map((p) => p.reverses_payment_id).filter(Boolean));
  const open = invoices.find((i) => i.status === "unpaid");
  const canPayments = can(actor.role, "payments.read");

  return (
    <>
      <PageHeader
        title={row.name}
        subtitle={
          <>
            {row.customer_id} · {displayWhatsapp(row.whatsapp)} · {row.package_name}
          </>
        }
        actions={
          <CustomerActions
            today={today}
            remindUrl={can(actor.role, "invoices.generate") ? row.remind_url : ""}
            perms={{ bill: can(actor.role, "invoices.generate"), pay: can(actor.role, "payments.record"), write: can(actor.role, "customers.write") }}
            customer={{
              customer_id: row.customer_id,
              name: row.name,
              whatsapp: row.whatsapp,
              account_status: row.account_status,
              expires_on: row.expires_on,
              package_name: row.package_name,
              sell_price: row.sell_price,
              duration_days: pkg?.duration_days ?? 30,
              open_invoice_no: row.open_invoice_no,
              open_invoice_amount: row.open_invoice_amount,
              open_period_from: open?.period_from,
              open_period_to: open?.period_to,
            }}
          />
        }
      />

      <div className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Info label="Status">
          <Badge tone={row.account_status === "active" ? "green" : "gray"}>{row.account_status}</Badge>
        </Info>
        <Info label="Service">{row.expiry_label}</Info>
        <Info label="Activated">{formatDate(row.activated_on)}</Info>
        <Info label="Expires">{formatDate(row.expires_on)}</Info>
      </div>

      <section className="mb-8">
        <h2 className="mb-3 text-lg font-bold">Bills</h2>
        {invoices.length === 0 ? (
          <p className="text-sm text-slate-500">No bills yet.</p>
        ) : (
          <div className="card overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Bill</th>
                  <th>Period</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {invoices.map((i) => (
                  <tr key={i.invoice_no}>
                    <td>
                      <a className="font-medium text-brand-600 hover:underline" href={billUrl(origin, i)} target="_blank" rel="noopener noreferrer">
                        {i.invoice_no}
                      </a>
                      <div className="text-xs text-slate-500">Issued {formatDate(i.issued_on)}</div>
                    </td>
                    <td className="text-slate-600">
                      {formatDate(i.period_from)} – {formatDate(i.period_to)}
                    </td>
                    <td className="tabular-nums">{formatMoney(i.amount, i.currency)}</td>
                    <td>
                      <Badge tone={i.status === "paid" ? "green" : i.status === "void" ? "gray" : "amber"}>{i.status}</Badge>
                    </td>
                    <td className="text-right">
                      {i.status === "unpaid" && can(actor.role, "invoices.void") && (
                        <ReasonButton action={voidInvoiceAction} payload={{ invoice_no: i.invoice_no }} label="Void" title={`Void ${i.invoice_no}`} description="The bill link will show VOID. The customer can be billed again." />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {canPayments && (
        <section className="mb-8">
          <h2 className="mb-3 text-lg font-bold">Payments</h2>
          {payments.length === 0 ? (
            <p className="text-sm text-slate-500">No payments yet.</p>
          ) : (
            <div className="card overflow-x-auto">
              <table className="table">
                <thead>
                  <tr>
                    <th>Payment</th>
                    <th>Amount</th>
                    <th>Period</th>
                    <th>Method</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {payments.map((p) => (
                    <tr key={p.payment_id} className={p.amount < 0 || reversed.has(p.payment_id) ? "text-slate-400" : ""}>
                      <td>
                        <div className="font-medium">{p.payment_id}</div>
                        <div className="text-xs">
                          {formatDate(p.paid_on)} · {p.invoice_no}
                          {p.reverses_payment_id && ` · reverses ${p.reverses_payment_id}`}
                        </div>
                      </td>
                      <td className="tabular-nums">{formatMoney(p.amount)}</td>
                      <td>
                        {formatDate(p.period_from)} – {formatDate(p.period_to)}
                      </td>
                      <td className="capitalize">{p.method}</td>
                      <td className="text-right">
                        {p.amount > 0 && !p.reverses_payment_id && !reversed.has(p.payment_id) && can(actor.role, "payments.reverse") && (
                          <ReasonButton
                            action={reversePaymentAction}
                            payload={{ payment_id: p.payment_id }}
                            label="Reverse"
                            title={`Reverse ${p.payment_id}`}
                            description="Adds a negative payment row, re-opens the bill and restores the previous expiry date. The original row is kept."
                          />
                        )}
                        {reversed.has(p.payment_id) && <Badge tone="gray">reversed</Badge>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {can(actor.role, "customers.write") && (
        <section>
          <h2 className="mb-3 text-lg font-bold">Details</h2>
          <CustomerForm
            customer={row}
            isOwner={actor.role === "owner"}
            packages={snapshot.packages.map(({ data: p }) => ({ package_id: p.package_id, package_name: p.package_name, sell_price: p.sell_price, is_active: p.is_active }))}
          />
        </section>
      )}
    </>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="card p-3">
      <div className="text-xs font-medium tracking-wide text-slate-500 uppercase">{label}</div>
      <div className="mt-1 text-sm font-semibold">{children}</div>
    </div>
  );
}
