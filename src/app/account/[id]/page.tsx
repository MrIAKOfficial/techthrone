import type { Metadata } from "next";
import Link from "next/link";
import { headers } from "next/headers";
import { billUrl } from "@/lib/billing/links";
import { portalTokenOk } from "@/lib/billing/portal";
import { balanceOf, daysLeft, isDue, isOldDues } from "@/lib/domain/derive";
import { METHOD_LABELS } from "@/lib/domain/analytics";
import { sessionEnv } from "@/lib/env";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { businessTz, getKv } from "@/lib/server/deps";
import { appOrigin } from "@/lib/server/origin";
import { rateLimit } from "@/lib/server/ratelimit";
import { getSnapshot } from "@/lib/server/read";
import { hashIp } from "@/lib/server/request";
import { findRow, settingsOf } from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";
import { LogoMark } from "@/components/Logo";

export const dynamic = "force-dynamic";
// The token is in the URL: never leak it via Referer, never index.
export const metadata: Metadata = {
  title: "My account",
  referrer: "no-referrer",
  robots: { index: false, follow: false },
};

export default async function AccountPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ k?: string }>;
}) {
  const [{ id: rawId }, { k }] = await Promise.all([params, searchParams]);
  const id = decodeURIComponent(rawId);
  const h = await headers();
  const ip = h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  if (!(await rateLimit(getKv(), `bill:${hashIp(ip)}`, 60, 60_000))) {
    return (
      <Shell title="Please wait a moment">
        Too many requests. Try again in a minute.
      </Shell>
    );
  }

  const snapshot = await getSnapshot();
  const c = findRow(snapshot.customers, "customer_id", id)?.data;
  if (!c || !portalTokenOk(id, k, sessionEnv().SESSION_SECRET)) {
    return (
      <Shell title="Link not valid">
        This link is incomplete or no longer valid.{" "}
        <Link href="/account" className="font-medium text-brand-600 underline">
          Look up your bills
        </Link>{" "}
        with your customer ID and WhatsApp number.
      </Shell>
    );
  }

  const s = settingsOf(snapshot);
  const cur = s.currency;
  const money = (n: number) => formatMoney(n, cur);
  const today = todayIn(businessTz());
  const origin = await appOrigin();
  const pkg = findRow(snapshot.packages, "package_id", c.package_id)?.data;
  const bills = snapshot.invoices
    .map((i) => i.data)
    .filter((i) => i.customer_id === c.customer_id && i.status !== "void")
    .sort(
      (a, b) =>
        b.issued_on.localeCompare(a.issued_on) ||
        b.invoice_no.localeCompare(a.invoice_no),
    );
  const unpaid = bills.filter((i) => i.status === "unpaid");
  const owed = unpaid.reduce((n, i) => n + balanceOf(i), 0);
  const reversed = new Set(
    snapshot.payments.map((p) => p.data.reverses_payment_id).filter(Boolean),
  );
  const payments = snapshot.payments
    .map((p) => p.data)
    .filter((p) => p.customer_id === c.customer_id && p.amount > 0)
    .sort(
      (a, b) =>
        b.paid_on.localeCompare(a.paid_on) ||
        b.payment_id.localeCompare(a.payment_id),
    );
  const d = daysLeft(c.expires_on, today);
  const service =
    c.account_status === "suspended"
      ? { text: "Suspended", tone: "text-amber-700" }
      : c.account_status === "cancelled"
        ? { text: "Disconnected", tone: "text-slate-500" }
        : !c.expires_on
          ? { text: "Not started yet", tone: "text-slate-600" }
          : d !== null && d < 0
            ? {
                text: `Expired on ${formatDate(c.expires_on)}`,
                tone: "text-red-600",
              }
            : {
                text: `Active until ${formatDate(c.expires_on)}`,
                tone: "text-emerald-700",
              };
  const support = s.support_whatsapp ? String(s.support_whatsapp) : "";

  return (
    <main className="min-h-dvh bg-slate-50 px-3 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto max-w-2xl">
        <header className="mb-5 flex items-center justify-between gap-3 px-1">
          <div className="flex min-w-0 items-center gap-3">
            <LogoMark size={42} />
            <div className="min-w-0">
              <div className="truncate text-lg font-bold text-slate-900">
                {s.brand_name}
              </div>
              <div className="text-xs text-slate-500">
                {s.brand_tagline || "Internet service provider"}
              </div>
            </div>
          </div>
          <span className="shrink-0 rounded-full bg-white px-3 py-1 text-xs font-semibold text-slate-600 ring-1 ring-slate-200">
            My account
          </span>
        </header>

        <section className="card p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h1 className="text-xl font-bold text-slate-900">{c.name}</h1>
              <div className="text-sm text-slate-500">
                {c.customer_id} · {displayWhatsapp(c.whatsapp)}
                {c.area ? ` · ${c.area}` : ""}
              </div>
            </div>
            <div className="sm:text-right">
              <div className="text-xs font-semibold tracking-wider text-slate-500 uppercase">
                {owed > 0 ? "You owe" : "Balance"}
              </div>
              <div
                className={`text-2xl font-extrabold tabular-nums ${owed > 0 ? "text-red-600" : "text-emerald-700"}`}
              >
                {owed > 0 ? money(owed) : "Nothing due"}
              </div>
            </div>
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4 text-sm">
            <div>
              <dt className="text-xs text-slate-500">Service</dt>
              <dd className={`font-semibold ${service.tone}`}>
                {service.text}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Package</dt>
              <dd className="font-semibold text-slate-900">
                {pkg?.package_name ?? c.package_id}
                <span className="block text-xs font-normal text-slate-500">
                  {money(
                    c.monthly_price > 0
                      ? c.monthly_price
                      : (pkg?.sell_price ?? 0),
                  )}{" "}
                  / month
                </span>
              </dd>
            </div>
          </dl>
        </section>

        {unpaid.length > 0 && (
          <section className="mt-4">
            <h2 className="mb-2 px-1 text-sm font-bold text-slate-900">
              To pay
            </h2>
            <ul className="space-y-2">
              {unpaid.map((i) => {
                const bal = balanceOf(i);
                const late = !!i.due_on && i.due_on < today;
                return (
                  <li
                    key={i.invoice_no}
                    className="card flex items-center gap-3 p-4"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-semibold text-slate-900">
                        {i.invoice_no}
                        <span className="ml-2 text-xs font-normal text-slate-500">
                          {isOldDues(i)
                            ? i.package_name
                            : `${formatDate(i.period_from)} – ${formatDate(i.period_to)}`}
                        </span>
                      </div>
                      <div
                        className={`text-xs ${late ? "font-semibold text-red-600" : "text-slate-500"}`}
                      >
                        {late ? "Overdue · was due" : "Due by"}{" "}
                        {formatDate(i.due_on)}
                        {(i.amount_paid || 0) > 0 &&
                          ` · paid ${money(i.amount_paid)} of ${money(i.amount)}`}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-bold tabular-nums">{money(bal)}</div>
                      <a
                        href={billUrl(origin, i)}
                        className="text-sm font-semibold text-brand-600 hover:underline"
                      >
                        Pay / view
                      </a>
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}

        <section className="mt-6">
          <h2 className="mb-2 px-1 text-sm font-bold text-slate-900">
            All bills
          </h2>
          {bills.length === 0 ? (
            <p className="card p-5 text-center text-sm text-slate-500">
              No bills yet.
            </p>
          ) : (
            <ul className="card divide-y divide-slate-100">
              {bills.map((i) => {
                const paid = i.status === "paid";
                return (
                  <li
                    key={i.invoice_no}
                    className="flex items-center gap-3 px-4 py-3"
                  >
                    <div className="min-w-0 flex-1">
                      <a
                        href={billUrl(origin, i)}
                        className="font-semibold text-brand-600 hover:underline"
                      >
                        {i.invoice_no}
                      </a>
                      <div className="text-xs text-slate-500">
                        {isOldDues(i) ? `${i.package_name} · ` : ""}
                        {formatDate(i.period_from)} – {formatDate(i.period_to)}
                      </div>
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="font-semibold tabular-nums">
                        {money(i.amount)}
                      </div>
                      <span
                        className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${paid ? "bg-emerald-50 text-emerald-700" : isDue(i) || (i.due_on && i.due_on < today) ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}
                      >
                        {paid ? `PAID ${formatDate(i.paid_on)}` : "UNPAID"}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="mt-6">
          <h2 className="mb-2 px-1 text-sm font-bold text-slate-900">
            Payments received
          </h2>
          {payments.length === 0 ? (
            <p className="card p-5 text-center text-sm text-slate-500">
              No payments yet.
            </p>
          ) : (
            <ul className="card divide-y divide-slate-100">
              {payments.map((p) => {
                const undone = reversed.has(p.payment_id);
                return (
                  <li
                    key={p.payment_id}
                    className={`flex items-center gap-3 px-4 py-3 ${undone ? "opacity-60" : ""}`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="font-medium text-slate-900">
                        {formatDate(p.paid_on)}
                      </div>
                      <div className="text-xs text-slate-500">
                        {METHOD_LABELS[p.method] ?? p.method} · for{" "}
                        {p.invoice_no}
                        {undone ? " · cancelled" : ""}
                      </div>
                    </div>
                    <div
                      className={`shrink-0 font-bold tabular-nums ${undone ? "text-slate-400 line-through" : "text-emerald-700"}`}
                    >
                      {money(p.amount)}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <footer className="mt-8 text-center text-sm text-slate-500">
          {support && (
            <p>
              Paid but it doesn&apos;t show yet?{" "}
              <a
                className="font-semibold text-brand-600 hover:underline"
                href={`https://wa.me/${support}`}
                rel="noopener noreferrer"
              >
                WhatsApp us on {displayWhatsapp(support)}
              </a>{" "}
              with your payment screenshot.
            </p>
          )}
          <p className="mt-3 text-xs text-slate-400">
            This page always shows the latest status. Please don&apos;t share
            this link.
          </p>
        </footer>
      </div>
    </main>
  );
}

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
