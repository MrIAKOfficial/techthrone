"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Badge, type Tone } from "@/components/ui";
import { inChip } from "@/lib/domain/derive";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/time";
import {
  CreditDialog,
  PaymentDialog,
  SendBillDialog,
  StatusDialog,
  type DialogCustomer,
} from "./dialogs";

export interface BoardRow extends DialogCustomer {
  area: string;
  address: string;
  bill_status: string;
  days_left: number | null;
  expiry_label: string;
  dues_amount: number;
  remind_url: string;
  attention: {
    reason: string;
    severity: "high" | "medium";
    rank: number;
  } | null;
}

export interface BoardPerms {
  write: boolean;
  bill: boolean;
  pay: boolean;
  credit: boolean;
}

const VIEWS = [
  "all",
  "attention",
  "expiring",
  "expired",
  "unpaid",
  "dues",
  "active",
  "inactive",
] as const;
type View = (typeof VIEWS)[number];
const VIEW_LABELS: Record<View, string> = {
  all: "All",
  attention: "Needs attention",
  expiring: "Expiring soon",
  expired: "Expired",
  unpaid: "Unpaid",
  dues: "Owes dues",
  active: "Active",
  inactive: "Suspended",
};
const SORTS = ["attention", "expiry", "name"] as const;
type Sort = (typeof SORTS)[number];

function expiryTone(r: BoardRow): Tone {
  if (r.account_status !== "active") return "gray";
  if (r.days_left === null || r.days_left < 0) return "red";
  if (r.days_left <= 3) return "amber";
  if (r.days_left <= 7) return "blue";
  return "green";
}

export function CustomersBoard({
  rows,
  today,
  perms,
}: {
  rows: BoardRow[];
  today: string;
  perms: BoardPerms;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  // URL state: ?view=…&within=…&sort=…&q=… (old ?chip= links still work).
  const legacy = params.get("chip") ?? "";
  const LEGACY_WITHIN: Record<string, number> = { d1: 1, d2: 2, d3: 3, w1: 7 };
  const view: View = (VIEWS as readonly string[]).includes(
    params.get("view") ?? "",
  )
    ? (params.get("view") as View)
    : legacy in LEGACY_WITHIN
      ? "expiring"
      : (VIEWS as readonly string[]).includes(legacy)
        ? (legacy as View)
        : "all";
  const within = Number(params.get("within")) || LEGACY_WITHIN[legacy] || 7;
  const sort: Sort = (SORTS as readonly string[]).includes(
    params.get("sort") ?? "",
  )
    ? (params.get("sort") as Sort)
    : "attention";
  const [q, setQ] = useState(params.get("q") ?? "");
  const [dialog, setDialog] = useState<{
    kind: "bill" | "pay" | "status" | "credit";
    row: BoardRow;
  } | null>(null);

  const inView = (v: View, r: BoardRow) => {
    switch (v) {
      case "all":
        return true;
      case "attention":
        return !!r.attention;
      case "expiring":
        return (
          r.account_status === "active" &&
          r.days_left !== null &&
          r.days_left >= 0 &&
          r.days_left <= within
        );
      default:
        return inChip(v, r);
    }
  };
  const counts = useMemo(
    () =>
      Object.fromEntries(
        VIEWS.map((v) => [v, rows.filter((r) => inView(v, r)).length]),
      ) as Record<View, number>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [rows, within],
  );
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    const byExpiry = (a: BoardRow, b: BoardRow) =>
      (a.days_left ?? -9999) - (b.days_left ?? -9999);
    return rows
      .filter((r) => inView(view, r))
      .filter(
        (r) =>
          !needle ||
          r.name.toLowerCase().includes(needle) ||
          r.customer_id.toLowerCase().includes(needle) ||
          r.area.toLowerCase().includes(needle) ||
          r.address.toLowerCase().includes(needle) ||
          (digits.length >= 3 &&
            (r.whatsapp.includes(digits) ||
              r.whatsapp.includes(digits.replace(/^0/, "92")))),
      )
      .sort((a, b) => {
        if (sort === "name") return a.name.localeCompare(b.name);
        if (sort === "expiry")
          return byExpiry(a, b) || a.name.localeCompare(b.name);
        // Needs attention first (most urgent first), then everyone else by expiry.
        const ra = a.attention ? a.attention.rank : 99;
        const rb = b.attention ? b.attention.rank : 99;
        return ra - rb || byExpiry(a, b) || a.name.localeCompare(b.name);
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, view, within, sort, q]);

  const setParams = (changes: Record<string, string>) => {
    const next = new URLSearchParams(params);
    next.delete("chip");
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    const qs = next.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  };
  const firstOther =
    sort === "attention" && view === "all"
      ? visible.findIndex((r) => !r.attention)
      : -1;

  // Close any open "More" menu when tapping elsewhere or pressing Escape.
  useEffect(() => {
    const close = (e: Event) => {
      document.querySelectorAll("details[open]").forEach((d) => {
        if (
          e.type === "keydown"
            ? (e as KeyboardEvent).key === "Escape"
            : !d.contains(e.target as Node)
        )
          d.removeAttribute("open");
      });
    };
    document.addEventListener("click", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("click", close);
      document.removeEventListener("keydown", close);
    };
  }, []);

  const canBill = (r: BoardRow) =>
    perms.bill && r.account_status !== "cancelled";
  const canPay = (r: BoardRow) => perms.pay && r.account_status !== "cancelled";
  const canCredit = (r: BoardRow) =>
    perms.credit && r.account_status !== "cancelled";
  const detailHref = (r: BoardRow) =>
    `/customers/${encodeURIComponent(r.customer_id)}`;

  /** Desktop table: the three daily jobs as buttons, the rest in a "More" menu. */
  const actions = (r: BoardRow) => (
    <div className="flex items-center gap-1.5">
      {canBill(r) && (
        <button
          className="btn-primary btn-sm whitespace-nowrap"
          onClick={() => setDialog({ kind: "bill", row: r })}
        >
          Send bill
        </button>
      )}
      {canPay(r) && (
        <button
          className="btn-secondary btn-sm whitespace-nowrap"
          onClick={() => setDialog({ kind: "pay", row: r })}
        >
          Got payment
        </button>
      )}
      {r.remind_url && (
        <a
          className="btn-whatsapp btn-sm whitespace-nowrap"
          href={r.remind_url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Remind
        </a>
      )}
      <details className="relative [&[open]>summary]:bg-slate-100">
        <summary
          className="btn-secondary btn-sm cursor-pointer list-none whitespace-nowrap [&::-webkit-details-marker]:hidden"
          aria-label={`More actions for ${r.name}`}
        >
          More ▾
        </summary>
        <div className="absolute right-0 z-20 mt-1 w-48 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg">
          <Link
            className="block px-3 py-2 hover:bg-slate-50"
            href={detailHref(r)}
          >
            {perms.write ? "Open / edit" : "View details"}
          </Link>
          {canCredit(r) && (
            <button
              className="block w-full px-3 py-2 text-left hover:bg-slate-50"
              onClick={(e) => {
                (
                  e.currentTarget.closest("details") as HTMLDetailsElement
                ).open = false;
                setDialog({ kind: "credit", row: r });
              }}
            >
              Activate, pay later
            </button>
          )}
          {perms.write && (
            <button
              className="block w-full px-3 py-2 text-left hover:bg-slate-50"
              onClick={(e) => {
                (
                  e.currentTarget.closest("details") as HTMLDetailsElement
                ).open = false;
                setDialog({ kind: "status", row: r });
              }}
            >
              {r.account_status === "active" ? "Suspend" : "Change status"}
            </button>
          )}
        </div>
      </details>
    </div>
  );

  /** Phone card: the two main jobs as big buttons, the rest in an even row. */
  const cardActions = (r: BoardRow) => (
    <div className="space-y-2">
      {(canBill(r) || canPay(r)) && (
        <div className="grid grid-cols-2 gap-2">
          {canBill(r) && (
            <button
              className="btn-primary"
              onClick={() => setDialog({ kind: "bill", row: r })}
            >
              Send bill
            </button>
          )}
          {canPay(r) && (
            <button
              className="btn-secondary"
              onClick={() => setDialog({ kind: "pay", row: r })}
            >
              Got payment
            </button>
          )}
        </div>
      )}
      <div
        className={`grid gap-2 ${canCredit(r) ? "grid-cols-4" : "grid-cols-3"}`}
      >
        {r.remind_url ? (
          <a
            className="btn-whatsapp btn-sm"
            href={r.remind_url}
            target="_blank"
            rel="noopener noreferrer"
          >
            Remind
          </a>
        ) : (
          <span />
        )}
        {canCredit(r) && (
          <button
            className="btn-secondary btn-sm"
            onClick={() => setDialog({ kind: "credit", row: r })}
          >
            Pay later
          </button>
        )}
        <Link className="btn-secondary btn-sm" href={detailHref(r)}>
          {perms.write ? "Details" : "View"}
        </Link>
        {perms.write ? (
          <button
            className="btn-secondary btn-sm"
            onClick={() => setDialog({ kind: "status", row: r })}
          >
            {r.account_status === "active" ? "Suspend" : "Status"}
          </button>
        ) : (
          <span />
        )}
      </div>
    </div>
  );

  return (
    <>
      <div className="card mb-4 p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <label className="relative block flex-1">
            <span className="sr-only">Search customers</span>
            <svg
              viewBox="0 0 24 24"
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
            >
              <circle cx="11" cy="11" r="7" />
              <path d="m20 20-3.5-3.5" strokeLinecap="round" />
            </svg>
            <input
              type="search"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Search name, ID, area or phone"
              className="input pl-9"
            />
          </label>
          <div className="flex gap-2">
            {view === "expiring" && (
              <select
                className="input w-auto py-2 text-sm"
                value={within}
                onChange={(e) =>
                  setParams({
                    within: e.target.value === "7" ? "" : e.target.value,
                  })
                }
                aria-label="Expiring within"
              >
                <option value="1">Within 1 day</option>
                <option value="2">Within 2 days</option>
                <option value="3">Within 3 days</option>
                <option value="7">Within 7 days</option>
              </select>
            )}
            <select
              className="input w-auto flex-1 py-2 text-sm sm:flex-none"
              value={sort}
              onChange={(e) =>
                setParams({
                  sort: e.target.value === "attention" ? "" : e.target.value,
                })
              }
              aria-label="Sort by"
            >
              <option value="attention">Sort: Needs attention first</option>
              <option value="expiry">Sort: Expiry date</option>
              <option value="name">Sort: Name A–Z</option>
            </select>
          </div>
        </div>
        <div className="-mx-3 mt-3 overflow-x-auto px-3 [scrollbar-width:none] sm:-mx-4 sm:px-4">
          <div
            className="flex gap-1.5 whitespace-nowrap lg:flex-wrap"
            role="tablist"
            aria-label="Filter customers"
          >
            {VIEWS.map((v) => {
              const on = view === v;
              const urgent =
                (v === "attention" || v === "expired" || v === "dues") &&
                counts[v] > 0;
              return (
                <button
                  key={v}
                  role="tab"
                  aria-selected={on}
                  onClick={() =>
                    setParams({
                      view: v === "all" ? "" : v,
                      within:
                        v === "expiring" ? (params.get("within") ?? "") : "",
                    })
                  }
                  className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                    on
                      ? "bg-slate-900 text-white shadow-sm"
                      : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  {v === "attention" && (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${on ? "bg-white" : "bg-red-500"}`}
                      aria-hidden="true"
                    />
                  )}
                  {VIEW_LABELS[v]}
                  <span
                    className={`min-w-5 rounded-md px-1.5 text-center text-xs font-semibold tabular-nums ${
                      on
                        ? "bg-white/20 text-white"
                        : urgent
                          ? "bg-red-50 text-red-700"
                          : "bg-slate-100 text-slate-500"
                    }`}
                  >
                    {counts[v]}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {visible.length === 0 ? (
        <div className="card px-4 py-10 text-center text-sm text-slate-500">
          No customers match.
        </div>
      ) : (
        <>
          {/* Cards below md */}
          <ul className="space-y-3 md:hidden">
            {visible.map((r, i) => (
              <Fragment key={r.customer_id}>
                {i === firstOther && firstOther > 0 && (
                  <li className="px-1 pt-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                    Everyone else
                  </li>
                )}
                <li
                  className={`card overflow-hidden p-4 ${r.attention ? (r.attention.severity === "high" ? "border-l-4 border-l-red-500" : "border-l-4 border-l-amber-400") : ""}`}
                >
                  {r.attention && r.attention.reason !== r.expiry_label && (
                    <div
                      className={`-mx-4 -mt-4 mb-3 px-4 py-2 text-xs font-semibold ${r.attention.severity === "high" ? "bg-red-50 text-red-700" : "bg-amber-50 text-amber-800"}`}
                    >
                      ⚠ {r.attention.reason}
                    </div>
                  )}
                  <div className="mb-1 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="truncate font-semibold">{r.name}</div>
                      <div className="text-xs text-slate-500">
                        {r.customer_id} · {r.area || "—"}
                      </div>
                    </div>
                    <Badge tone={expiryTone(r)}>{r.expiry_label}</Badge>
                  </div>
                  <div className="mb-3 text-sm text-slate-600">
                    {r.package_name} · {displayWhatsapp(r.whatsapp)}
                    {r.expires_on && <> · until {formatDate(r.expires_on)}</>}
                    {(r.open_invoice_no || r.dues_amount > 0) && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {r.dues_amount > 0 && (
                          <Badge tone="red">
                            Owes {formatMoney(r.dues_amount)}
                          </Badge>
                        )}
                        {r.open_invoice_no && (
                          <Badge tone="amber">
                            Unpaid {r.open_invoice_no} ·{" "}
                            {formatMoney(r.open_invoice_amount)}
                          </Badge>
                        )}
                      </div>
                    )}
                  </div>
                  {cardActions(r)}
                </li>
              </Fragment>
            ))}
          </ul>

          {/* Table from md up */}
          <div className="card hidden overflow-x-auto md:block">
            <table className="table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th className="hidden xl:table-cell">Package</th>
                  <th>Expiry</th>
                  <th>Bill</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r, i) => (
                  <Fragment key={r.customer_id}>
                    {i === firstOther && firstOther > 0 && (
                      <tr>
                        <td
                          colSpan={5}
                          className="bg-slate-50 py-2 text-xs font-semibold tracking-wider text-slate-400 uppercase"
                        >
                          Everyone else
                        </td>
                      </tr>
                    )}
                    <tr
                      className={`hover:bg-slate-50/60 ${r.attention ? (r.attention.severity === "high" ? "bg-red-50/40 shadow-[inset_3px_0_0_#ef4444]" : "bg-amber-50/40 shadow-[inset_3px_0_0_#f59e0b]") : ""}`}
                    >
                      <td>
                        <div className="font-medium">{r.name}</div>
                        {r.attention &&
                          r.attention.reason !== r.expiry_label && (
                            <div
                              className={`text-xs font-semibold ${r.attention.severity === "high" ? "text-red-700" : "text-amber-700"}`}
                            >
                              ⚠ {r.attention.reason}
                            </div>
                          )}
                        <div className="text-xs text-slate-500">
                          {r.customer_id} · {displayWhatsapp(r.whatsapp)}
                          {r.area && ` · ${r.area}`}
                          <span className="xl:hidden"> · {r.package_name}</span>
                        </div>
                      </td>
                      <td className="hidden text-slate-600 xl:table-cell">
                        {r.package_name}
                      </td>
                      <td>
                        <Badge tone={expiryTone(r)}>{r.expiry_label}</Badge>
                        {r.expires_on && (
                          <div className="mt-0.5 text-xs text-slate-500">
                            {formatDate(r.expires_on)}
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="flex flex-col items-start gap-1">
                          {r.dues_amount > 0 && (
                            <Badge tone="red">
                              Owes {formatMoney(r.dues_amount)}
                            </Badge>
                          )}
                          {r.open_invoice_no ? (
                            <Badge tone="amber">
                              {r.open_invoice_no} ·{" "}
                              {formatMoney(r.open_invoice_amount)}
                            </Badge>
                          ) : (
                            !r.dues_amount && (
                              <span className="text-xs text-slate-400">
                                Paid
                              </span>
                            )
                          )}
                        </div>
                      </td>
                      <td>{actions(r)}</td>
                    </tr>
                  </Fragment>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-center text-xs text-slate-500">
            Showing {visible.length} of {rows.length}
          </p>
        </>
      )}

      {dialog?.kind === "bill" && (
        <SendBillDialog
          customer={dialog.row}
          today={today}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "pay" && (
        <PaymentDialog
          customer={dialog.row}
          today={today}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "status" && (
        <StatusDialog customer={dialog.row} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "credit" && (
        <CreditDialog
          customer={dialog.row}
          today={today}
          onClose={() => setDialog(null)}
        />
      )}
    </>
  );
}
