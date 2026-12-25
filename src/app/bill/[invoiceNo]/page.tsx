import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { parseAccounts, type PayAccount } from "@/lib/billing/accounts";
import { findBill, statusLabel } from "@/lib/billing/bill";
import { billLines } from "@/lib/billing/charges";
import { waLink } from "@/lib/billing/links";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { businessTz, getKv } from "@/lib/server/deps";
import { rateLimit } from "@/lib/server/ratelimit";
import { getSnapshot } from "@/lib/server/read";
import { hashIp } from "@/lib/server/request";
import { formatDate } from "@/lib/time";
import { CopyButton } from "./CopyButton";

export const dynamic = "force-dynamic";
// The token is in the URL: never leak it via Referer, never index.
export const metadata: Metadata = { title: "Your bill", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function BillPage({ params, searchParams }: { params: Promise<{ invoiceNo: string }>; searchParams: Promise<{ k?: string }> }) {
  const [{ invoiceNo }, { k }] = await Promise.all([params, searchParams]);
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!(await rateLimit(getKv(), `bill:${hashIp(ip)}`, 60, 60_000))) {
    return <Shell title="Please wait a moment">Too many requests. Try again in a minute.</Shell>;
  }

  const bill = findBill(await getSnapshot(), decodeURIComponent(invoiceNo), k ?? null, businessTz());
  if (!bill) notFound();
  const { invoice: inv, customer: c, settings: s } = bill;
  const status = statusLabel(bill);
  const tone = status === "PAID" ? "bg-emerald-600" : status === "VOID" ? "bg-slate-500" : "bg-red-600";
  const pdfHref = `/bill/${encodeURIComponent(inv.invoice_no)}/pdf?k=${encodeURIComponent(k!)}`;

  const lines = billLines(inv);
  const accounts = parseAccounts(s.payment_accounts);
  const cur = inv.currency || s.currency;
  const proofUrl = s.support_whatsapp
    ? waLink(String(s.support_whatsapp), `Assalam-o-Alaikum, I have paid bill ${inv.invoice_no} (${formatMoney(inv.amount, cur)}) for ${c?.name ?? inv.customer_id}. Payment screenshot attached.`)
    : "";

  return (
    <main className="mx-auto max-w-lg px-3 py-4 sm:px-4 sm:py-8">
      <div className="card overflow-hidden">
        <div className="bg-gradient-to-br from-slate-900 to-brand-700 px-5 py-5 text-white">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xl font-extrabold tracking-tight sm:text-2xl">{s.brand_name}</div>
              <div className="text-sm text-slate-200">{s.brand_tagline || "Internet service bill"}</div>
            </div>
            <div className="shrink-0 text-right">
              <div className="font-bold">{inv.invoice_no}</div>
              <div className="text-xs text-slate-300">Issued {formatDate(inv.issued_on)}</div>
            </div>
          </div>
        </div>

        <div className="space-y-5 px-4 py-5 sm:px-5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Billed to</div>
              <div className="truncate font-semibold">{c?.name ?? inv.customer_id}</div>
              <div className="text-xs text-slate-500">{inv.customer_id}</div>
            </div>
            <span className={`shrink-0 rounded-lg px-3 py-1.5 text-sm font-bold text-white ${tone}`}>{status}</span>
          </div>

          {inv.status === "unpaid" && inv.credit_activated_on && (
            <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Your service for this period was activated on {formatDate(inv.credit_activated_on)} before payment. Please pay by <strong>{formatDate(inv.due_on)}</strong>.
            </p>
          )}

          <div className="overflow-hidden rounded-xl border border-slate-200">
            <div className="bg-slate-50 px-4 py-2 text-xs text-slate-600">
              Service period <strong className="text-slate-800">{formatDate(inv.period_from)} – {formatDate(inv.period_to)}</strong>
            </div>
            <ul className="divide-y divide-slate-100">
              {lines.map((l, i) => (
                <li key={i} className="flex justify-between gap-3 px-4 py-2.5 text-sm">
                  <span className={l.kind === "package" ? "font-medium" : "text-slate-700"}>{l.label}</span>
                  <span className={`shrink-0 tabular-nums ${l.amount < 0 ? "text-emerald-700" : ""}`}>
                    {l.amount < 0 ? "− " : ""}
                    {formatMoney(Math.abs(l.amount), cur)}
                  </span>
                </li>
              ))}
            </ul>
            <div className="flex items-end justify-between gap-3 border-t border-slate-200 px-4 py-3">
              <span className="text-sm text-slate-500">
                {inv.status === "paid" ? `Paid on ${formatDate(inv.paid_on)}` : inv.status === "unpaid" ? <>Due by <strong className={bill.overdue ? "text-red-600" : "text-slate-800"}>{formatDate(inv.due_on)}</strong></> : "This bill was cancelled"}
              </span>
              <span className="text-2xl font-bold tabular-nums">{formatMoney(inv.amount, cur)}</span>
            </div>
          </div>

          {inv.status === "unpaid" && (accounts.length > 0 || s.payment_methods) && (
            <section aria-labelledby="pay-online">
              <h2 id="pay-online" className="text-base font-bold">
                Pay online
              </h2>
              <p className="mb-3 text-sm text-slate-500">
                Send <strong className="text-slate-800">{formatMoney(inv.amount, cur)}</strong> to any account below. Use <strong className="whitespace-nowrap text-slate-800">{inv.invoice_no}</strong> as the reference.
              </p>
              <ul className="space-y-2.5">
                {accounts.map((a, i) => (
                  <li key={i} className={`rounded-xl border-l-4 bg-white p-3 ring-1 ring-slate-200 ${ACCENT[a.brand]}`}>
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="text-sm font-bold">{a.name}</div>
                        {a.holder && <div className="truncate text-xs text-slate-500">{a.holder}</div>}
                        <div className="mt-0.5 font-mono text-lg font-semibold tracking-wide break-all tabular-nums">{a.number}</div>
                      </div>
                      <CopyButton value={a.number} label={`${a.name} account number`} />
                    </div>
                  </li>
                ))}
              </ul>
              {s.payment_methods && <p className="mt-3 text-sm whitespace-pre-line text-slate-600">{s.payment_methods}</p>}
              {proofUrl && (
                <a href={proofUrl} className="btn-whatsapp mt-3 w-full py-3" rel="noopener noreferrer">
                  Send payment screenshot on WhatsApp
                </a>
              )}
            </section>
          )}

          <a href={pdfHref} className="btn-secondary w-full py-3">
            Download PDF
          </a>
          {(s.support_whatsapp || s.support_email) && (
            <p className="text-center text-sm text-slate-500">
              Questions?{" "}
              {s.support_whatsapp && (
                <a className="text-brand-600 underline" href={`https://wa.me/${s.support_whatsapp}`} rel="noopener noreferrer">
                  WhatsApp {displayWhatsapp(String(s.support_whatsapp))}
                </a>
              )}
              {s.support_whatsapp && s.support_email && " · "}
              {s.support_email && (
                <a className="text-brand-600 underline" href={`mailto:${s.support_email}`}>
                  {s.support_email}
                </a>
              )}
            </p>
          )}
          {s.bill_note && <p className="text-center text-xs text-slate-400">{s.bill_note}</p>}
        </div>
      </div>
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

function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center px-4">
      <div className="card max-w-sm p-6 text-center">
        <h1 className="text-lg font-bold">{title}</h1>
        <p className="mt-2 text-sm text-slate-600">{children}</p>
      </div>
    </main>
  );
}
