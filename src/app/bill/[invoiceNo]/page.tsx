import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { parseAccounts, type PayAccount } from "@/lib/billing/accounts";
import { findBill, statusLabel } from "@/lib/billing/bill";
import { isOldDues } from "@/lib/domain/derive";
import { billLines } from "@/lib/billing/charges";
import { waLink } from "@/lib/billing/links";
import { portalUrl } from "@/lib/billing/portal";
import { sessionEnv } from "@/lib/env";
import { appOrigin } from "@/lib/server/origin";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { businessTz, getKv } from "@/lib/server/deps";
import { rateLimit } from "@/lib/server/ratelimit";
import { getSnapshot } from "@/lib/server/read";
import { hashIp } from "@/lib/server/request";
import { formatDate } from "@/lib/time";
import { LogoMark } from "@/components/Logo";
import { CopyButton } from "./CopyButton";
import { PrintButton } from "./PrintButton";

export const dynamic = "force-dynamic";
// The token is in the URL: never leak it via Referer, never index.
export const metadata: Metadata = {
  title: "Your bill",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function BillPage({
  params,
  searchParams,
}: {
  params: Promise<{ invoiceNo: string }>;
  searchParams: Promise<{ k?: string }>;
}) {
  const [{ invoiceNo }, { k }] = await Promise.all([params, searchParams]);
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!(await rateLimit(getKv(), `bill:${hashIp(ip)}`, 60, 60_000))) {
    return (
      <Shell title="Please wait a moment">
        Too many requests. Try again in a minute.
      </Shell>
    );
  }

  const bill = findBill(
    await getSnapshot(),
    decodeURIComponent(invoiceNo),
    k ?? null,
    businessTz(),
  );
  if (!bill) notFound();
  const { invoice: inv, customer: c, settings: s } = bill;
  const status = statusLabel(bill);
  const pdfHref = `/bill/${encodeURIComponent(inv.invoice_no)}/pdf?k=${encodeURIComponent(k!)}`;

  const accountHref = portalUrl(
    await appOrigin(),
    inv.customer_id,
    sessionEnv().SESSION_SECRET,
  );
  const lines = billLines(inv);
  const accounts = parseAccounts(s.payment_accounts);
  const cur = inv.currency || s.currency;
  const proofUrl = s.support_whatsapp
    ? waLink(
        String(s.support_whatsapp),
        `Assalam-o-Alaikum, I have paid bill ${inv.invoice_no} (${formatMoney(inv.amount - (inv.status === "paid" ? 0 : inv.amount_paid || 0), cur)}) for ${c?.name ?? inv.customer_id}. Payment screenshot attached.`,
      )
    : "";

  const paid = inv.status === "paid";
  // Paid in parts: what has come in, and what is still owed.
  const paidSoFar = paid ? 0 : inv.amount_paid || 0;
  const balance = inv.amount - paidSoFar;
  const voided = inv.status === "void";
  const STATUS = {
    PAID: "bg-emerald-50 text-emerald-700 ring-emerald-200",
    UNPAID: "bg-amber-50 text-amber-800 ring-amber-200",
    OVERDUE: "bg-red-50 text-red-700 ring-red-200",
    VOID: "bg-slate-100 text-slate-600 ring-slate-200",
  } as Record<string, string>;
  const subtotal = lines
    .filter((l) => l.amount > 0)
    .reduce((n, l) => n + l.amount, 0);
  const discount = lines
    .filter((l) => l.amount < 0)
    .reduce((n, l) => n + l.amount, 0);

  return (
    <main className="min-h-dvh bg-slate-100 px-3 py-4 sm:px-6 sm:py-10 print:bg-white print:p-0">
      <article className="relative mx-auto max-w-2xl overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(16,24,40,0.06),0_12px_32px_-12px_rgba(16,24,40,0.18)] ring-1 ring-slate-200/70 print:max-w-none print:shadow-none print:ring-0">
        <div className="h-1.5 bg-gradient-to-r from-[#3b82f6] to-[#1d3fa8]" />

        {/* Header */}
        <header className="flex items-start justify-between gap-4 px-5 pt-6 pb-5 sm:px-8 sm:pt-8">
          <div className="flex min-w-0 items-center gap-3">
            <LogoMark size={46} />
            <div className="min-w-0">
              <div className="truncate text-lg font-bold tracking-tight text-slate-900 sm:text-xl">
                {s.brand_name}
              </div>
              <div className="text-xs leading-snug text-slate-500">
                {s.brand_tagline || "Internet service provider"}
              </div>
            </div>
          </div>
          <div className="shrink-0 text-right">
            <div className="text-xl font-extrabold tracking-[0.08em] text-slate-900 sm:text-2xl">
              INVOICE
            </div>
            <div className="text-sm font-semibold whitespace-nowrap text-slate-500">
              {inv.invoice_no}
            </div>
          </div>
        </header>

        {/* Amount */}
        <section className="mx-5 rounded-xl border border-slate-200 bg-slate-50 px-4 py-4 sm:mx-8 sm:px-5">
          <div className="flex items-center justify-between gap-3">
            <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
              {paid ? "Amount paid" : voided ? "Cancelled" : "Amount due"}
            </div>
            <span
              className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold ring-1 ${STATUS[status] ?? STATUS.UNPAID}`}
            >
              <span
                className="h-1.5 w-1.5 rounded-full bg-current"
                aria-hidden="true"
              />
              {status}
            </span>
          </div>
          <div className="mt-1 flex flex-wrap items-end justify-between gap-x-4 gap-y-1">
            <div
              className={`text-3xl font-extrabold tracking-tight tabular-nums sm:text-4xl ${voided ? "text-slate-400 line-through" : "text-slate-900"}`}
            >
              {formatMoney(paidSoFar > 0 ? balance : inv.amount, cur)}
              {paidSoFar > 0 && (
                <span className="ml-2 align-middle text-sm font-medium text-slate-500">
                  left of {formatMoney(inv.amount, cur)}
                </span>
              )}
            </div>
            <div className="text-sm text-slate-600">
              {paid ? (
                <>
                  Paid on{" "}
                  <strong className="text-slate-900">
                    {formatDate(inv.paid_on)}
                  </strong>
                </>
              ) : voided ? (
                "This bill was cancelled"
              ) : (
                <>
                  Due by{" "}
                  <strong
                    className={bill.overdue ? "text-red-600" : "text-slate-900"}
                  >
                    {formatDate(inv.due_on)}
                  </strong>
                </>
              )}
            </div>
          </div>
        </section>

        {inv.status === "unpaid" && inv.credit_activated_on && (
          <p className="mx-5 mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 sm:mx-8">
            {isOldDues(inv) ? (
              <>This is an earlier balance on your account. Please pay by </>
            ) : (
              <>
                Your service for this period was activated on{" "}
                {formatDate(inv.credit_activated_on)} before payment. Please pay
                by{" "}
              </>
            )}
            <strong>{formatDate(inv.due_on)}</strong>.
          </p>
        )}

        {/* Billed to / details */}
        <section className="grid gap-6 px-5 py-6 sm:grid-cols-2 sm:px-8">
          <div className="min-w-0">
            <h2 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Billed to
            </h2>
            <div className="font-semibold text-slate-900">
              {c?.name ?? inv.customer_id}
            </div>
            <div className="text-sm text-slate-500">
              Customer ID: {inv.customer_id}
            </div>
            {(c?.address || c?.area) && (
              <div className="text-sm text-slate-500">
                {[c?.address, c?.area].filter(Boolean).join(", ")}
              </div>
            )}
            {c?.whatsapp && (
              <div className="text-sm text-slate-500">
                {displayWhatsapp(c.whatsapp)}
              </div>
            )}
          </div>
          <div>
            <h2 className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
              Bill details
            </h2>
            <dl className="space-y-1 text-sm">
              {[
                ["Invoice no.", inv.invoice_no],
                ["Issue date", formatDate(inv.issued_on)],
                ["Due date", formatDate(inv.due_on)],
                [
                  "Service period",
                  `${formatDate(inv.period_from)} – ${formatDate(inv.period_to)}`,
                ],
              ].map(([k, val]) => (
                <div key={k} className="flex justify-between gap-3">
                  <dt className="shrink-0 text-slate-500">{k}</dt>
                  <dd className="text-right font-medium text-slate-900">
                    {val}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        {/* Line items */}
        <section className="relative px-5 sm:px-8">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-y border-slate-200 bg-slate-50 text-[11px] tracking-wider text-slate-500 uppercase">
                <th className="px-3 py-2 text-left font-semibold">
                  Description
                </th>
                <th className="px-3 py-2 text-right font-semibold">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {lines.map((l, i) => (
                <tr key={i}>
                  <td className="px-3 py-3 align-top">
                    <div
                      className={
                        l.kind === "package"
                          ? "font-semibold text-slate-900"
                          : "text-slate-700"
                      }
                    >
                      {l.label}
                    </div>
                    {l.kind === "package" && (
                      <div className="text-xs text-slate-400">
                        {isOldDues(inv)
                          ? "Earlier balance"
                          : "Monthly internet service"}{" "}
                        · {formatDate(inv.period_from)} –{" "}
                        {formatDate(inv.period_to)}
                      </div>
                    )}
                  </td>
                  <td
                    className={`px-3 py-3 text-right align-top whitespace-nowrap tabular-nums ${l.amount < 0 ? "text-emerald-700" : "text-slate-900"}`}
                  >
                    {l.amount < 0 ? "− " : ""}
                    {formatMoney(Math.abs(l.amount), cur)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 ml-auto w-full max-w-xs space-y-1.5 border-t border-slate-200 pt-3 text-sm">
            {lines.length > 1 && (
              <>
                <div className="flex justify-between px-3 text-slate-600">
                  <span>Subtotal</span>
                  <span className="tabular-nums">
                    {formatMoney(subtotal, cur)}
                  </span>
                </div>
                {discount < 0 && (
                  <div className="flex justify-between px-3 text-emerald-700">
                    <span>Discount</span>
                    <span className="tabular-nums">
                      − {formatMoney(Math.abs(discount), cur)}
                    </span>
                  </div>
                )}
              </>
            )}
            <div className="flex items-center justify-between rounded-lg bg-slate-900 px-3 py-2.5 text-white">
              <span className="font-semibold">
                {paid
                  ? "Total paid"
                  : paidSoFar > 0
                    ? "Bill total"
                    : "Total due"}
              </span>
              <span className="text-lg font-bold tabular-nums">
                {formatMoney(inv.amount, cur)}
              </span>
            </div>
            {paidSoFar > 0 && (
              <>
                <div className="flex justify-between px-3 text-sm text-emerald-700">
                  <span>Paid so far</span>
                  <span className="tabular-nums">
                    − {formatMoney(paidSoFar, cur)}
                  </span>
                </div>
                <div className="flex items-center justify-between rounded-lg border-2 border-slate-900 px-3 py-2">
                  <span className="font-semibold">Balance due</span>
                  <span className="text-lg font-bold tabular-nums">
                    {formatMoney(balance, cur)}
                  </span>
                </div>
              </>
            )}
          </div>
          {paid && (
            <div
              className="pointer-events-none absolute bottom-0 left-12 hidden rotate-[-10deg] sm:block rounded-lg border-[3px] border-emerald-600/50 px-4 py-0.5 text-2xl font-black tracking-widest text-emerald-600/50"
              aria-hidden="true"
            >
              PAID
            </div>
          )}
        </section>

        {/* How to pay */}
        {inv.status === "unpaid" &&
          (accounts.length > 0 || s.payment_methods) && (
            <section aria-labelledby="pay-online" className="mt-8 px-5 sm:px-8">
              <h2
                id="pay-online"
                className="text-base font-bold text-slate-900"
              >
                How to pay
              </h2>
              <p className="mb-3 text-sm text-slate-500">
                Send{" "}
                <strong className="text-slate-800">
                  {formatMoney(balance, cur)}
                </strong>{" "}
                to any account below. Use{" "}
                <strong className="whitespace-nowrap text-slate-800">
                  {inv.invoice_no}
                </strong>{" "}
                as the reference.
              </p>
              <ul className="grid gap-2.5 sm:grid-cols-2">
                {accounts.map((a, i) => (
                  <li
                    key={i}
                    className={`rounded-xl border-l-4 bg-white p-3 ring-1 ring-slate-200 ${ACCENT[a.brand]}`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-slate-900">
                          {a.name}
                        </div>
                        {a.holder && (
                          <div className="truncate text-xs text-slate-500">
                            {a.holder}
                          </div>
                        )}
                        <div className="mt-0.5 font-mono text-[17px] font-semibold tracking-wide break-all text-slate-900 tabular-nums">
                          {a.number}
                        </div>
                      </div>
                      <span className="print:hidden">
                        <CopyButton
                          value={a.number}
                          label={`${a.name} account number`}
                        />
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
              {s.payment_methods && (
                <p className="mt-3 text-sm whitespace-pre-line text-slate-600">
                  {s.payment_methods}
                </p>
              )}
              {proofUrl && (
                <a
                  href={proofUrl}
                  className="btn-whatsapp mt-3 w-full py-3 print:hidden"
                  rel="noopener noreferrer"
                >
                  Send payment screenshot on WhatsApp
                </a>
              )}
            </section>
          )}

        <div className="mt-6 grid grid-cols-2 gap-2.5 px-5 sm:px-8 print:hidden">
          <a href={pdfHref} className="btn-secondary w-full py-3">
            Download PDF
          </a>
          <PrintButton />
        </div>

        <div className="mx-5 mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50/60 px-4 py-3 sm:mx-8 print:hidden">
          <div className="min-w-0 text-sm">
            <div className="font-semibold text-slate-900">
              Paid already? Check your account
            </div>
            <div className="text-xs text-slate-600">
              All your bills, what you owe and every payment we received.
            </div>
          </div>
          <a href={accountHref} className="btn-primary btn-sm shrink-0">
            My bills &amp; payments
          </a>
        </div>

        {/* Footer */}
        <footer className="mt-8 border-t border-slate-200 bg-slate-50 px-5 py-5 text-center sm:px-8">
          <p className="font-semibold text-slate-900">
            Thank you for choosing {s.brand_name}.
          </p>
          {(s.support_whatsapp || s.support_email) && (
            <p className="mt-1 text-sm text-slate-500">
              Questions?{" "}
              {s.support_whatsapp && (
                <a
                  className="font-medium text-brand-600 hover:underline"
                  href={`https://wa.me/${s.support_whatsapp}`}
                  rel="noopener noreferrer"
                >
                  WhatsApp {displayWhatsapp(String(s.support_whatsapp))}
                </a>
              )}
              {s.support_whatsapp && s.support_email && " · "}
              {s.support_email && (
                <a
                  className="font-medium text-brand-600 hover:underline"
                  href={`mailto:${s.support_email}`}
                >
                  {s.support_email}
                </a>
              )}
            </p>
          )}
          {s.bill_note && (
            <p className="mt-2 text-xs text-slate-400">{s.bill_note}</p>
          )}
        </footer>
      </article>
      <p className="mx-auto mt-4 max-w-2xl text-center text-xs text-slate-400 print:hidden">
        This bill always shows its latest status. Please don&apos;t share this
        link.
      </p>
    </main>
  );
}

const ACCENT: Record<PayAccount["brand"], string> = {
  easypaisa: "border-emerald-500",
  jazzcash: "border-red-500",
  alfalah: "border-rose-600",
  meezan: "border-purple-700",
  hbl: "border-teal-600",
  ubl: "border-blue-600",
  mcb: "border-green-700",
  other: "border-slate-400",
};

function Shell({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card max-w-sm p-6 text-center">
        <h1 className="text-lg font-bold">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{children}</p>
      </div>
    </main>
  );
}
