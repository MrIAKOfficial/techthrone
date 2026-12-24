"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { recordPaymentAction, sendBillAction, setCustomerStatusAction, type SendBillResult } from "@/app/actions";
import { FormError, Modal } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import { nextPeriod } from "@/lib/domain/derive";
import { formatMoney } from "@/lib/format";
import { PAYMENT_METHODS } from "@/lib/schema";
import { formatDate } from "@/lib/time";

export interface DialogCustomer {
  customer_id: string;
  name: string;
  whatsapp: string;
  account_status: string;
  expires_on: string;
  package_name: string;
  sell_price: number;
  duration_days: number;
  open_invoice_no: string;
  open_invoice_amount: number;
  open_period_from?: string;
  open_period_to?: string;
}

/** Generates (or reuses) the bill, then offers a WhatsApp button. Opening WhatsApp is a separate tap so popup blockers never eat it. */
export function SendBillDialog({ customer, today, onClose }: { customer: DialogCustomer; today: string; onClose: () => void }) {
  const router = useRouter();
  const { run, pending, error } = useAction(sendBillAction);
  const [result, setResult] = useState<SendBillResult | null>(null);
  const [copied, setCopied] = useState(false);

  const generate = (replace: boolean) => run({ customer_id: customer.customer_id, replace }, (r) => {
    setResult(r);
    router.refresh();
  });

  return (
    <Modal open onClose={onClose} title={`Send bill — ${customer.name}`}>
      <FormError error={error} />
      {!result ? (
        <div className="space-y-4">
          {customer.open_invoice_no ? (
            <p className="text-sm text-slate-600">
              Open bill <strong>{customer.open_invoice_no}</strong> for {formatMoney(customer.open_invoice_amount)}. Re-send it, or void it and issue a fresh one for the
              current price and period.
            </p>
          ) : (
            <p className="text-sm text-slate-600">
              Creates a bill for <strong>{customer.package_name}</strong> ({formatMoney(customer.sell_price)}) covering{" "}
              {(() => {
                const p = nextPeriod(customer.expires_on, today, customer.duration_days);
                return `${formatDate(p.from)} – ${formatDate(p.to)}`;
              })()}
              .
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={pending} onClick={() => generate(false)}>
              {pending ? "Working…" : customer.open_invoice_no ? "Re-send open bill" : "Create bill"}
            </button>
            {customer.open_invoice_no && (
              <button className="btn-secondary" disabled={pending} onClick={() => generate(true)}>
                Void &amp; issue new
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            Bill <strong>{result.invoiceNo}</strong> {result.reused ? "(existing)" : "created"} — {formatMoney(result.amount)}. Tap below, then press send in WhatsApp.
          </p>
          <a href={result.waUrl} target="_blank" rel="noopener noreferrer" className="btn-whatsapp w-full py-3 text-base">
            Open WhatsApp
          </a>
          <div className="flex gap-2">
            <a href={result.billUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary flex-1">
              Preview bill
            </a>
            <button
              className="btn-secondary flex-1"
              onClick={async () => {
                await navigator.clipboard.writeText(result.billUrl);
                setCopied(true);
              }}
            >
              {copied ? "Copied ✓" : "Copy link"}
            </button>
          </div>
        </div>
      )}
    </Modal>
  );
}

export function PaymentDialog({ customer, today, onClose }: { customer: DialogCustomer; today: string; onClose: () => void }) {
  const router = useRouter();
  const { run, pending, error } = useAction(recordPaymentAction);
  const [done, setDone] = useState<string | null>(null);
  const period = customer.open_invoice_no
    ? { from: customer.open_period_from ?? "", to: customer.open_period_to ?? "" }
    : nextPeriod(customer.expires_on, today, customer.duration_days);
  const amount = customer.open_invoice_no ? customer.open_invoice_amount : customer.sell_price;

  return (
    <Modal open onClose={onClose} title={`Record payment — ${customer.name}`}>
      {done ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">{done}</p>
          <button className="btn-primary w-full" onClick={onClose}>
            Done
          </button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            const v = formToObject(e.currentTarget);
            run({ ...v, customer_id: customer.customer_id, invoice_no: customer.open_invoice_no }, (r) => {
              setDone(`Saved ${r.payment.payment_id}. Service now runs until ${formatDate(r.customer.expires_on)}.`);
              router.refresh();
            });
          }}
        >
          <FormError error={error} />
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {customer.open_invoice_no ? `Bill ${customer.open_invoice_no}` : "No open bill — one will be created and paid together"}.
            <br />
            Activates <strong>{formatDate(period.from)}</strong> → <strong>{formatDate(period.to)}</strong>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="amount">
                Amount (Rs)
              </label>
              <input id="amount" name="amount" className="input" inputMode="numeric" pattern="[0-9]*" defaultValue={amount} required />
            </div>
            <div>
              <label className="label" htmlFor="method">
                Method
              </label>
              <select id="method" name="method" className="input" defaultValue="easypaisa">
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m === "jazzcash" ? "JazzCash" : m === "easypaisa" ? "Easypaisa" : m[0]!.toUpperCase() + m.slice(1)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="paid_on">
              Paid on
            </label>
            <input id="paid_on" name="paid_on" type="date" className="input" defaultValue={today} max={today} required />
          </div>
          <div>
            <label className="label" htmlFor="notes">
              Notes / transaction ID
            </label>
            <input id="notes" name="notes" className="input" maxLength={500} />
          </div>
          <button className="btn-primary w-full py-3" disabled={pending}>
            {pending ? "Saving…" : "Record payment"}
          </button>
        </form>
      )}
    </Modal>
  );
}

export function StatusDialog({ customer, onClose }: { customer: DialogCustomer; onClose: () => void }) {
  const router = useRouter();
  const { run, pending, error } = useAction(setCustomerStatusAction);
  const options = customer.account_status === "active" ? (["suspended", "cancelled"] as const) : (["active", "suspended", "cancelled"] as const).filter((s) => s !== customer.account_status);
  return (
    <Modal open onClose={onClose} title={`Account status — ${customer.name}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run({ ...formToObject(e.currentTarget), customer_id: customer.customer_id }, () => {
            router.refresh();
            onClose();
          });
        }}
      >
        <FormError error={error} />
        <p className="text-sm text-slate-600">
          Currently <strong>{customer.account_status}</strong>.
        </p>
        <div>
          <label className="label" htmlFor="account_status">
            Change to
          </label>
          <select id="account_status" name="account_status" className="input">
            {options.map((s) => (
              <option key={s} value={s}>
                {s === "active" ? "Active (reactivate)" : s[0]!.toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="reason">
            Reason
          </label>
          <input id="reason" name="reason" className="input" required minLength={3} maxLength={500} placeholder="e.g. non-payment, moved away" />
        </div>
        <button className="btn-danger w-full" disabled={pending}>
          {pending ? "Saving…" : "Save status"}
        </button>
      </form>
    </Modal>
  );
}
