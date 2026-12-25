"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  activateOnCreditAction,
  addOldDuesAction,
  recordPaymentAction,
  sendBillAction,
  setCustomerStatusAction,
  type SendBillResult,
} from "@/app/actions";
import { FormError, Modal } from "@/components/Modal";
import { formToObject, useAction } from "@/components/hooks";
import {
  chargesTotal,
  MAX_CHARGES,
  parseCharges,
  type Charge,
} from "@/lib/billing/charges";
import { cycleLabel, nextPeriod } from "@/lib/domain/derive";
import type { DialogCustomer } from "@/lib/domain/views";
import { formatMoney } from "@/lib/format";
import { PAYMENT_METHODS } from "@/lib/schema";
import { addDays, dayOf, formatDate } from "@/lib/time";

export type { DialogCustomer };

type Line = { key: number; label: string; amount: string; sign: 1 | -1 };

const QUICK_ADD: { label: string; sign: 1 | -1 }[] = [
  { label: "Wire change", sign: 1 },
  { label: "Router repair", sign: 1 },
  { label: "Installation", sign: 1 },
  { label: "Previous dues", sign: 1 },
  { label: "Discount", sign: -1 },
];

let lineKey = 0;
const toLines = (json: string): Line[] =>
  parseCharges(json).map((c) => ({
    key: ++lineKey,
    label: c.label,
    amount: String(Math.abs(c.amount)),
    sign: c.amount < 0 ? -1 : 1,
  }));
const digits = (v: string) => v.replace(/\D/g, "").slice(0, 8);

/**
 * Review and edit the bill, then send. Extra charges (wire change, router
 * repair…) and discounts are lines on the bill. Opening WhatsApp is a separate
 * tap so popup blockers never eat it.
 */
export function SendBillDialog({
  customer,
  today,
  onClose,
}: {
  customer: DialogCustomer;
  today: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { run, pending, error } = useAction(sendBillAction);
  const [result, setResult] = useState<SendBillResult | null>(null);
  const [copied, setCopied] = useState(false);

  const open = !!customer.open_invoice_no;
  const initialPkg = open
    ? customer.open_package_amount ||
      customer.open_invoice_amount -
        chargesTotal(parseCharges(customer.open_extra_charges))
    : customer.sell_price;
  const [pkgAmount, setPkgAmount] = useState(String(initialPkg));
  const [lines, setLines] = useState<Line[]>(() =>
    open ? toLines(customer.open_extra_charges) : [],
  );
  const [localError, setLocalError] = useState<string | null>(null);
  // Back-dating, for customers who were already running before being added.
  const [startOn, setStartOn] = useState("");
  const [billDate, setBillDate] = useState("");
  const yearAgo = addDays(today, -366);

  const period = startOn
    ? nextPeriod(startOn, startOn, customer, dayOf(startOn))
    : open
      ? { from: customer.open_period_from, to: customer.open_period_to }
      : nextPeriod(customer.expires_on, today, customer, customer.billing_day);
  const charges: Charge[] = lines
    .filter((l) => l.label.trim() || l.amount)
    .map((l) => ({
      label: l.label.trim(),
      amount: l.sign * Number(l.amount || 0),
    }));
  const total = Number(pkgAmount || 0) + chargesTotal(charges);

  const update = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = (label: string, sign: 1 | -1) =>
    setLines((ls) => [...ls, { key: ++lineKey, label, amount: "", sign }]);

  const submit = (replace: boolean) => {
    setLocalError(null);
    if (charges.some((c) => !c.label))
      return setLocalError("Give every extra charge a description.");
    if (charges.some((c) => c.amount === 0))
      return setLocalError(
        "Enter an amount for every extra charge, or remove it.",
      );
    if (total <= 0)
      return setLocalError("The bill total must be more than zero.");
    run(
      {
        customer_id: customer.customer_id,
        replace,
        charges,
        ...(startOn ? { period_from: startOn } : {}),
        ...(billDate ? { issued_on: billDate } : {}),
        // "Void & issue new" re-prices from the package unless the amount was changed here.
        ...(!replace || Number(pkgAmount) !== initialPkg
          ? { package_amount: Number(pkgAmount || 0) }
          : {}),
      },
      (r) => {
        setResult(r);
        router.refresh();
      },
    );
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={
        result ? `Bill ${result.invoiceNo}` : `Send bill — ${customer.name}`
      }
    >
      <FormError error={localError ?? error} />
      {!result ? (
        <div className="space-y-4">
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            {open ? (
              <>
                Open bill <strong>{customer.open_invoice_no}</strong> ·{" "}
                {formatDate(period.from)} – {formatDate(period.to)}
              </>
            ) : (
              <>
                New bill · {formatDate(period.from)} – {formatDate(period.to)}
                <span className="text-slate-400">
                  {" "}
                  · {cycleLabel(customer)}
                </span>
              </>
            )}
          </div>

          <div className="divide-y divide-slate-100 rounded-xl border border-slate-200">
            <div className="flex items-center gap-3 p-3">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-semibold">
                  {customer.package_name}
                </div>
                <div className="text-xs text-slate-500">Package</div>
              </div>
              <MoneyInput
                value={pkgAmount}
                onChange={(v) => setPkgAmount(digits(v))}
                label="Package amount"
              />
            </div>
            {lines.map((l) => (
              <div key={l.key} className="flex items-center gap-2 p-3">
                <button
                  type="button"
                  onClick={() => update(l.key, { sign: l.sign === 1 ? -1 : 1 })}
                  className={`h-10 w-9 shrink-0 rounded-lg text-lg font-bold ${l.sign === 1 ? "bg-slate-100 text-slate-700" : "bg-emerald-50 text-emerald-700"}`}
                  aria-label={
                    l.sign === 1
                      ? "Charge (tap to make it a discount)"
                      : "Discount (tap to make it a charge)"
                  }
                >
                  {l.sign === 1 ? "+" : "−"}
                </button>
                <input
                  className="input min-w-0 flex-1"
                  value={l.label}
                  maxLength={60}
                  placeholder="Description"
                  aria-label="Charge description"
                  onChange={(e) => update(l.key, { label: e.target.value })}
                />
                <MoneyInput
                  value={l.amount}
                  onChange={(v) => update(l.key, { amount: digits(v) })}
                  label={`${l.label || "Charge"} amount`}
                />
                <button
                  type="button"
                  onClick={() =>
                    setLines((ls) => ls.filter((x) => x.key !== l.key))
                  }
                  className="h-10 w-8 shrink-0 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-red-600"
                  aria-label="Remove"
                >
                  ✕
                </button>
              </div>
            ))}
            <div className="flex items-center justify-between gap-3 bg-slate-50 p-3">
              <span className="text-sm font-semibold text-slate-600">
                Total
              </span>
              <span
                className={`text-xl font-bold tabular-nums ${total > 0 ? "text-slate-900" : "text-red-600"}`}
              >
                {formatMoney(total)}
              </span>
            </div>
          </div>

          <details
            className="rounded-xl border border-slate-200 p-3"
            open={!!(startOn || billDate)}
          >
            <summary className="cursor-pointer text-sm font-medium text-slate-700">
              Bill for earlier dates
            </summary>
            <p className="mt-1.5 mb-3 text-xs text-slate-500">
              For a customer who was already running before you added them, or a
              month you forgot to bill. Paying the bill starts the term on these
              dates.
            </p>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="bill-start">
                  Service starts on
                </label>
                <input
                  id="bill-start"
                  type="date"
                  className="input"
                  min={yearAgo}
                  max={addDays(today, 60)}
                  value={startOn}
                  onChange={(e) => setStartOn(e.target.value)}
                />
              </div>
              <div>
                <label className="label" htmlFor="bill-date">
                  Bill date
                </label>
                <input
                  id="bill-date"
                  type="date"
                  className="input"
                  min={yearAgo}
                  max={today}
                  value={billDate}
                  placeholder={today}
                  onChange={(e) => setBillDate(e.target.value)}
                />
              </div>
            </div>
            {(startOn || billDate) && (
              <div className="mt-2 flex items-center justify-between gap-2 text-xs text-slate-600">
                <span>
                  {startOn
                    ? `Covers ${formatDate(period.from)} – ${formatDate(period.to)}`
                    : "Same period"}
                  {billDate ? ` · dated ${formatDate(billDate)}` : ""}
                </span>
                <button
                  type="button"
                  className="font-medium text-brand-600 hover:underline"
                  onClick={() => {
                    setStartOn("");
                    setBillDate("");
                  }}
                >
                  Clear
                </button>
              </div>
            )}
          </details>

          {lines.length < MAX_CHARGES && (
            <div>
              <div className="mb-1.5 text-xs font-medium text-slate-500">
                Add a charge or discount
              </div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_ADD.map((q) => (
                  <button
                    key={q.label}
                    type="button"
                    className="btn-secondary btn-sm"
                    onClick={() => add(q.label, q.sign)}
                  >
                    + {q.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="btn-secondary btn-sm"
                  onClick={() => add("", 1)}
                >
                  + Other
                </button>
              </div>
            </div>
          )}

          <div className="space-y-2 pt-1">
            <button
              className="btn-primary w-full py-3 text-base"
              disabled={pending}
              onClick={() => submit(false)}
            >
              {pending ? "Working…" : open ? "Save & send" : "Create bill"}
            </button>
            {open && (
              <button
                className="btn-secondary w-full"
                disabled={pending}
                onClick={() => submit(true)}
              >
                Void this bill &amp; issue a new one
              </button>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <p className="text-sm text-slate-600">
            {result.reused ? "Bill updated" : "Bill created"} —{" "}
            <strong>{formatMoney(result.amount)}</strong>. Tap below, then press
            send in WhatsApp.
          </p>
          <a
            href={result.waUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="btn-whatsapp w-full py-3 text-base"
          >
            Open WhatsApp
          </a>
          <SharePdfButton result={result} />
          <div className="flex gap-2">
            <a
              href={result.billUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-secondary flex-1"
            >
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

/**
 * Sends the PDF file itself: the phone's share menu hands it to WhatsApp (or
 * any app). WhatsApp links cannot carry files, so where sharing files is not
 * supported the PDF downloads instead, to attach by hand.
 */
function SharePdfButton({ result }: { result: SendBillResult }) {
  const [state, setState] = useState<"idle" | "working" | "done" | "error">(
    "idle",
  );
  const name = `${result.invoiceNo}.pdf`;
  const share = async () => {
    setState("working");
    try {
      const res = await fetch(result.pdfUrl);
      if (!res.ok) throw new Error(`PDF ${res.status}`);
      const file = new File([await res.blob()], name, {
        type: "application/pdf",
      });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], text: result.shareText });
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(file);
        a.download = name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
      }
      setState("done");
    } catch (err) {
      // Closing the share sheet is not an error.
      setState(
        err instanceof DOMException && err.name === "AbortError"
          ? "idle"
          : "error",
      );
    }
  };
  return (
    <div>
      <button
        type="button"
        className="btn-secondary w-full py-3 text-base"
        onClick={share}
        disabled={state === "working"}
      >
        {state === "working"
          ? "Preparing PDF…"
          : state === "done"
            ? "PDF shared ✓ — share again"
            : "Share PDF (send the file)"}
      </button>
      <p
        className={`mt-1 text-center text-xs ${state === "error" ? "text-red-600" : "text-slate-500"}`}
      >
        {state === "error"
          ? "Could not prepare the PDF. Try again, or use Preview bill → Download PDF."
          : "On a phone, choose WhatsApp and the customer. On a computer the PDF downloads to attach."}
      </p>
    </div>
  );
}

function MoneyInput({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (v: string) => void;
  label: string;
}) {
  return (
    <div className="relative w-28 shrink-0">
      <span className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-xs text-slate-400">
        Rs
      </span>
      <input
        className="input pl-8 text-right tabular-nums"
        inputMode="numeric"
        pattern="[0-9]*"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-label={label}
        placeholder="0"
      />
    </div>
  );
}

type PayTarget = {
  key: string;
  invoice_no: string;
  label: string;
  detail: string;
  amount: number;
  renews: boolean;
  period: { from: string; to: string };
};

export function PaymentDialog({
  customer,
  today,
  onClose,
}: {
  customer: DialogCustomer;
  today: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { run, pending, error } = useAction(recordPaymentAction);
  const [done, setDone] = useState<string | null>(null);

  // What the money can be for: each outstanding due (oldest first), then the renewal.
  const renewal = customer.open_invoice_no
    ? { from: customer.open_period_from, to: customer.open_period_to }
    : nextPeriod(customer.expires_on, today, customer, customer.billing_day);
  const targets: PayTarget[] = [
    ...customer.dues.map((d) => ({
      key: d.invoice_no,
      invoice_no: d.invoice_no,
      label: `${d.label && d.label !== customer.package_name ? d.label : "Dues"} ${d.invoice_no}`,
      detail: `${d.paid > 0 ? `Paid ${formatMoney(d.paid)} of ${formatMoney(d.total)} · ` : ""}${formatDate(d.period_from)} – ${formatDate(d.period_to)} · promised by ${formatDate(d.due_on)}`,
      amount: d.amount,
      renews: false,
      period: { from: d.period_from, to: d.period_to },
    })),
    {
      key: "renewal",
      invoice_no: customer.open_invoice_no,
      label: customer.open_invoice_no
        ? `Bill ${customer.open_invoice_no}`
        : "Next month",
      detail: `${customer.open_invoice_no ? "" : "A bill is created and paid together · "}activates ${formatDate(renewal.from)} → ${formatDate(renewal.to)}`,
      amount: customer.open_invoice_no
        ? customer.open_invoice_amount
        : customer.sell_price,
      renews: true,
      period: renewal,
    },
  ];
  const [targetKey, setTargetKey] = useState(targets[0]!.key);
  const target = targets.find((t) => t.key === targetKey) ?? targets[0]!;
  const [amount, setAmount] = useState(String(target.amount));

  return (
    <Modal open onClose={onClose} title={`Record payment — ${customer.name}`}>
      {done ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
            {done}
          </p>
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
            run(
              {
                ...v,
                customer_id: customer.customer_id,
                invoice_no: target.invoice_no,
              },
              (r) => {
                const left = r.invoice.amount - (r.invoice.amount_paid || 0);
                setDone(
                  (target.renews
                    ? `Saved ${r.payment.payment_id}. Service now runs until ${formatDate(r.customer.expires_on)}.`
                    : r.invoice.status === "paid"
                      ? `Saved ${r.payment.payment_id}. ${r.invoice.invoice_no} is cleared; service dates unchanged.`
                      : `Saved ${r.payment.payment_id}.`) +
                    (r.invoice.status !== "paid" && left > 0
                      ? ` ${formatMoney(left)} is still owed on ${r.invoice.invoice_no}.`
                      : ""),
                );
                router.refresh();
              },
            );
          }}
        >
          <FormError error={error} />
          {targets.length > 1 ? (
            <fieldset>
              <legend className="label">What is this payment for?</legend>
              <div className="space-y-2">
                {targets.map((t) => (
                  <label
                    key={t.key}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 ${t.key === target.key ? "border-brand-500 bg-brand-50" : "border-slate-200"}`}
                  >
                    <input
                      type="radio"
                      name="_target"
                      className="mt-1"
                      checked={t.key === target.key}
                      onChange={() => {
                        setTargetKey(t.key);
                        setAmount(String(t.amount));
                      }}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="flex justify-between gap-2 text-sm font-semibold">
                        <span>{t.label}</span>
                        <span className="tabular-nums">
                          {formatMoney(t.amount)}
                        </span>
                      </span>
                      <span className="block text-xs text-slate-500">
                        {t.detail}
                      </span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          ) : (
            <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
              {customer.open_invoice_no
                ? `Bill ${customer.open_invoice_no}`
                : "No open bill — one will be created and paid together"}
              .
              <br />
              Activates <strong>{formatDate(target.period.from)}</strong> →{" "}
              <strong>{formatDate(target.period.to)}</strong>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="amount">
                Amount (Rs)
              </label>
              <input
                id="amount"
                name="amount"
                className="input"
                inputMode="numeric"
                pattern="[0-9]*"
                value={amount}
                onChange={(e) => setAmount(e.target.value.replace(/\D/g, ""))}
                required
              />
            </div>
            {Number(amount) > 0 && Number(amount) < target.amount && (
              <p className="col-span-2 -mt-1 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900 sm:order-last">
                Part payment: {formatMoney(target.amount - Number(amount))}{" "}
                stays owed as dues.
                {target.renews &&
                  " The service still starts now (owner or manager only)."}
              </p>
            )}
            <div>
              <label className="label" htmlFor="method">
                Method
              </label>
              <select
                id="method"
                name="method"
                className="input"
                defaultValue="easypaisa"
              >
                {PAYMENT_METHODS.map((m) => (
                  <option key={m} value={m}>
                    {m === "jazzcash"
                      ? "JazzCash"
                      : m === "easypaisa"
                        ? "Easypaisa"
                        : m[0]!.toUpperCase() + m.slice(1)}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="label" htmlFor="paid_on">
              Paid on
            </label>
            <input
              id="paid_on"
              name="paid_on"
              type="date"
              className="input"
              defaultValue={today}
              max={today}
              required
            />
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

/**
 * "Activate now, pay later": the customer's next term starts today (or when
 * the current one ends) and the bill stays open as an outstanding due.
 */
export function CreditDialog({
  customer,
  today,
  onClose,
}: {
  customer: DialogCustomer;
  today: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { run, pending, error } = useAction(activateOnCreditAction);
  const [done, setDone] = useState<string | null>(null);
  const period = customer.open_invoice_no
    ? { from: customer.open_period_from, to: customer.open_period_to }
    : nextPeriod(customer.expires_on, today, customer, customer.billing_day);
  const amount = customer.open_invoice_no
    ? customer.open_invoice_amount
    : customer.sell_price;
  const owed = customer.dues.reduce((s, d) => s + d.amount, 0);

  return (
    <Modal
      open
      onClose={onClose}
      title={`Activate now, pay later — ${customer.name}`}
    >
      {done ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
            {done}
          </p>
          <button className="btn-primary w-full" onClick={onClose}>
            Done
          </button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              {
                ...formToObject(e.currentTarget),
                customer_id: customer.customer_id,
              },
              (r) => {
                setDone(
                  `Service active until ${formatDate(r.customer.expires_on)}. ${r.invoice.invoice_no} (${formatMoney(r.invoice.amount)}) is now outstanding, promised by ${formatDate(r.invoice.due_on)}.`,
                );
                router.refresh();
              },
            );
          }}
        >
          <FormError error={error} />
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            Starts service <strong>{formatDate(period.from)}</strong> →{" "}
            <strong>{formatDate(period.to)}</strong> now, without a payment.{" "}
            {customer.open_invoice_no
              ? `Bill ${customer.open_invoice_no}`
              : "A bill"}{" "}
            for <strong>{formatMoney(amount)}</strong> stays open as dues until
            it is paid.
            {!customer.open_invoice_no && (
              <span className="block text-xs text-slate-500">
                To add charges first, use Send bill, then come back here.
              </span>
            )}
          </div>
          {owed > 0 && (
            <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              Already owes <strong>{formatMoney(owed)}</strong> from{" "}
              {customer.dues.length} earlier month
              {customer.dues.length === 1 ? "" : "s"}.
            </p>
          )}
          <div>
            <label className="label" htmlFor="due_on">
              Promised payment date
            </label>
            <input
              id="due_on"
              name="due_on"
              type="date"
              className="input"
              min={today}
              defaultValue={addDays(today, 7)}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="creason">
              Reason
            </label>
            <input
              id="creason"
              name="reason"
              className="input"
              required
              minLength={3}
              maxLength={500}
              placeholder="e.g. liability — will pay after salary"
            />
          </div>
          <button className="btn-primary w-full py-3" disabled={pending}>
            {pending ? "Activating…" : "Activate service now"}
          </button>
        </form>
      )}
    </Modal>
  );
}

/**
 * Old dues: money a running customer already owed before being added. Saved
 * as a dues bill (payable in parts); their service dates do not change.
 */
export function OldDuesDialog({
  customer,
  today,
  onClose,
}: {
  customer: DialogCustomer;
  today: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { run, pending, error } = useAction(addOldDuesAction);
  const [done, setDone] = useState<string | null>(null);
  return (
    <Modal open onClose={onClose} title={`Add old dues — ${customer.name}`}>
      {done ? (
        <div className="space-y-4">
          <p className="rounded-lg bg-emerald-50 px-3 py-3 text-sm text-emerald-800">
            {done}
          </p>
          <button className="btn-primary w-full" onClick={onClose}>
            Done
          </button>
        </div>
      ) : (
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              {
                ...formToObject(e.currentTarget),
                customer_id: customer.customer_id,
              },
              (r) => {
                setDone(
                  `${r.invoice.invoice_no}: ${formatMoney(r.invoice.amount)} added as dues, promised by ${formatDate(r.invoice.due_on)}. It shows on their bill link and reminders, and can be paid in parts.`,
                );
                router.refresh();
              },
            );
          }}
        >
          <FormError error={error} />
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-slate-600">
            For money this customer already owed before you added them — unpaid
            months, a loan or other balance. Their service dates do not change.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="d-amount">
                Amount owed (Rs)
              </label>
              <input
                id="d-amount"
                name="amount"
                className="input tabular-nums"
                inputMode="numeric"
                pattern="[0-9]*"
                required
                autoFocus
              />
            </div>
            <div>
              <label className="label" htmlFor="d-months">
                Months of service
              </label>
              <select
                id="d-months"
                name="months"
                className="input"
                defaultValue="1"
              >
                {Array.from({ length: 13 }, (_, n) => (
                  <option key={n} value={n}>
                    {n === 0 ? "None (not service)" : n}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="-mt-2 text-xs text-slate-500">
            Months of service books your package cost against it, so profit
            stays right. Choose None for a loan, fine or equipment.
          </p>
          <div>
            <label className="label" htmlFor="d-label">
              Shown on the bill as
            </label>
            <input
              id="d-label"
              name="label"
              className="input"
              maxLength={60}
              placeholder="Previous dues"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label" htmlFor="d-since">
                Owed since
              </label>
              <input
                id="d-since"
                name="owed_since"
                type="date"
                className="input"
                max={today}
                defaultValue={today}
              />
            </div>
            <div>
              <label className="label" htmlFor="d-due">
                Promised by
              </label>
              <input
                id="d-due"
                name="due_on"
                type="date"
                className="input"
                min={today}
                defaultValue={addDays(today, 7)}
              />
            </div>
          </div>
          <div>
            <label className="label" htmlFor="d-notes">
              Note (optional)
            </label>
            <input
              id="d-notes"
              name="notes"
              className="input"
              maxLength={500}
              placeholder="e.g. from the old register"
            />
          </div>
          <button className="btn-primary w-full py-3" disabled={pending}>
            {pending ? "Saving…" : "Add dues"}
          </button>
        </form>
      )}
    </Modal>
  );
}

export function StatusDialog({
  customer,
  onClose,
}: {
  customer: DialogCustomer;
  onClose: () => void;
}) {
  const router = useRouter();
  const { run, pending, error } = useAction(setCustomerStatusAction);
  const options =
    customer.account_status === "active"
      ? (["suspended", "cancelled"] as const)
      : (["active", "suspended", "cancelled"] as const).filter(
          (s) => s !== customer.account_status,
        );
  return (
    <Modal open onClose={onClose} title={`Account status — ${customer.name}`}>
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            {
              ...formToObject(e.currentTarget),
              customer_id: customer.customer_id,
            },
            () => {
              router.refresh();
              onClose();
            },
          );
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
                {s === "active"
                  ? "Active (reactivate)"
                  : s[0]!.toUpperCase() + s.slice(1)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="reason">
            Reason
          </label>
          <input
            id="reason"
            name="reason"
            className="input"
            required
            minLength={3}
            maxLength={500}
            placeholder="e.g. non-payment, moved away"
          />
        </div>
        <button className="btn-danger w-full" disabled={pending}>
          {pending ? "Saving…" : "Save status"}
        </button>
      </form>
    </Modal>
  );
}
