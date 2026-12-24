import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { findBill, statusLabel } from "@/lib/billing/bill";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { businessTz, getKv } from "@/lib/server/deps";
import { rateLimit } from "@/lib/server/ratelimit";
import { getSnapshot } from "@/lib/server/read";
import { hashIp } from "@/lib/server/request";
import { formatDate } from "@/lib/time";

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

  return (
    <main className="mx-auto max-w-lg px-4 py-6">
      <div className="card overflow-hidden">
        <div className="bg-slate-900 px-5 py-5 text-white">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="text-xl font-bold">{s.brand_name}</div>
              <div className="text-sm text-slate-300">Internet service bill</div>
            </div>
            <div className="text-right">
              <div className="font-bold">{inv.invoice_no}</div>
              <div className="text-xs text-slate-300">Issued {formatDate(inv.issued_on)}</div>
            </div>
          </div>
        </div>
        <div className="space-y-5 px-5 py-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">Billed to</div>
              <div className="font-semibold">{c?.name ?? inv.customer_id}</div>
              <div className="text-xs text-slate-500">{inv.customer_id}</div>
            </div>
            <span className={`rounded-lg px-3 py-1.5 text-sm font-bold text-white ${tone}`}>{status}</span>
          </div>
          <div className="rounded-lg bg-slate-50 p-4">
            <div className="flex justify-between gap-3">
              <span className="font-medium">{inv.package_name}</span>
              <span className="font-semibold tabular-nums">{formatMoney(inv.amount, inv.currency)}</span>
            </div>
            <div className="mt-1 text-sm text-slate-600">
              Service {formatDate(inv.period_from)} – {formatDate(inv.period_to)}
            </div>
          </div>
          <div className="flex items-end justify-between">
            <span className="text-sm text-slate-500">{inv.status === "paid" ? `Paid on ${formatDate(inv.paid_on)}` : inv.status === "unpaid" ? `Due by ${formatDate(inv.due_on)}` : "This bill was cancelled"}</span>
            <span className="text-2xl font-bold tabular-nums">{formatMoney(inv.amount, inv.currency)}</span>
          </div>
          {inv.status === "unpaid" && s.payment_methods && (
            <div className="text-sm">
              <div className="text-xs font-semibold tracking-wide text-slate-500 uppercase">How to pay</div>
              <p className="mt-1 whitespace-pre-line">{s.payment_methods}</p>
              <p className="mt-1 text-slate-500">Please quote {inv.invoice_no} as the reference.</p>
            </div>
          )}
          <a href={pdfHref} className="btn-primary w-full py-3">
            Download PDF
          </a>
          {(s.support_whatsapp || s.support_email) && (
            <p className="text-center text-sm text-slate-500">
              Questions?{" "}
              {s.support_whatsapp && (
                <a className="text-brand-600 underline" href={`https://wa.me/${s.support_whatsapp}`} rel="noopener noreferrer">
                  WhatsApp {displayWhatsapp(s.support_whatsapp)}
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
