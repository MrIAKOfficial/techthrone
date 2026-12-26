"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Fragment, useEffect, useMemo, useState } from "react";
import { Badge, type Tone } from "@/components/ui";
import { useViewMode, ViewToggle } from "@/components/ViewMode";
import { inChip } from "@/lib/domain/derive";
import { formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/time";
import { PaymentDialog, SendBillDialog, type DialogCustomer } from "./dialogs";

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
  const area = params.get("area") ?? "";
  const [mode, setMode] = useViewMode("customers");
  const areas = useMemo(
    () =>
      [...new Set(rows.map((r) => r.area.trim()).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b),
      ),
    [rows],
  );
  const noArea = rows.some((r) => !r.area.trim());
  const areaRows = useMemo(
    () =>
      !area
        ? rows
        : rows.filter((r) =>
            area === "-"
              ? !r.area.trim()
              : r.area.trim().toLowerCase() === area.toLowerCase(),
          ),
    [rows, area],
  );
  const [dialog, setDialog] = useState<{
    kind: "bill" | "pay";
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
        VIEWS.map((v) => [v, areaRows.filter((r) => inView(v, r)).length]),
      ) as Record<View, number>,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [areaRows, within],
  );
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    const byExpiry = (a: BoardRow, b: BoardRow) =>
      (a.days_left ?? -9999) - (b.days_left ?? -9999);
    return areaRows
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
  }, [areaRows, view, within, sort, q]);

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
  const detailHref = (r: BoardRow) =>
    `/customers/${encodeURIComponent(r.customer_id)}`;

  /** The one job that matters right now for this customer, if any. */
  const quick = (r: BoardRow) =>
    r.open_invoice_no || r.dues_amount > 0
      ? canPay(r)
        ? ({ kind: "pay", label: "Got payment" } as const)
        : null
      : canBill(r)
        ? ({ kind: "bill", label: "Send bill" } as const)
        : null;

  const card = (r: BoardRow) => {
    const q = quick(r);
    const owed =
      (r.open_invoice_no ? r.open_invoice_amount : 0) + r.dues_amount;
    return (
      <li
        className={`relative flex min-w-0 flex-col rounded-xl border bg-white p-4 transition hover:border-brand-300 hover:shadow-md ${r.attention ? (r.attention.severity === "high" ? "border-red-200 shadow-[inset_3px_0_0_#ef4444]" : "border-amber-200 shadow-[inset_3px_0_0_#f59e0b]") : "border-slate-200"}`}
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              href={detailHref(r)}
              className="block truncate font-semibold text-slate-900 after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-brand-600"
            >
              {r.name}
            </Link>
            <div className="truncate text-xs text-slate-500">
              {r.customer_id} · {r.package_name}
            </div>
          </div>
          <Badge tone={expiryTone(r)}>{r.expiry_label}</Badge>
        </div>

        {r.attention && r.attention.reason !== r.expiry_label && (
          <p
            className={`mt-2 line-clamp-2 text-xs font-medium ${r.attention.severity === "high" ? "text-red-700" : "text-amber-700"}`}
          >
            {r.attention.reason}
          </p>
        )}

        <div className="mt-auto flex items-end justify-between gap-3 pt-3">
          <div className="min-w-0 text-xs text-slate-500">
            {owed > 0 ? (
              <>
                <div className="text-base font-bold text-red-600 tabular-nums">
                  {formatMoney(owed)}
                </div>
                to collect
              </>
            ) : (
              <>
                <div className="text-base font-bold text-slate-900 tabular-nums">
                  {formatMoney(r.sell_price)}
                </div>
                {r.expires_on
                  ? `till ${formatDate(r.expires_on)}`
                  : "per month"}
              </>
            )}
          </div>
          {q && (
            <button
              className={`relative z-10 btn-sm shrink-0 ${q.kind === "pay" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setDialog({ kind: q.kind, row: r })}
            >
              {q.label}
            </button>
          )}
        </div>
      </li>
    );
  };

  const listRow = (r: BoardRow) => {
    const q = quick(r);
    const owed =
      (r.open_invoice_no ? r.open_invoice_amount : 0) + r.dues_amount;
    return (
      <li
        className={`relative flex items-center gap-3 px-4 py-3 hover:bg-slate-50 ${r.attention ? (r.attention.severity === "high" ? "shadow-[inset_3px_0_0_#ef4444]" : "shadow-[inset_3px_0_0_#f59e0b]") : ""}`}
      >
        <div className="min-w-0 flex-1">
          <Link
            href={detailHref(r)}
            className="block truncate font-medium text-slate-900 after:absolute after:inset-0 after:content-['']"
          >
            {r.name}
          </Link>
          <div className="truncate text-xs text-slate-500">
            {[r.customer_id, r.package_name, r.area]
              .filter(Boolean)
              .join(" · ")}
            {r.attention && r.attention.reason !== r.expiry_label && (
              <span
                className={
                  r.attention.severity === "high"
                    ? " text-red-700"
                    : " text-amber-700"
                }
              >
                {" "}
                · {r.attention.reason}
              </span>
            )}
          </div>
        </div>
        <span className="hidden sm:block">
          <Badge tone={expiryTone(r)}>{r.expiry_label}</Badge>
        </span>
        <div className="shrink-0 text-right text-sm font-semibold whitespace-nowrap tabular-nums sm:w-24">
          {owed > 0 ? (
            <span className="text-red-600">{formatMoney(owed)}</span>
          ) : (
            <span className="text-slate-700">{formatMoney(r.sell_price)}</span>
          )}
          <div className="text-[11px] font-normal text-slate-500 sm:hidden">
            {r.expiry_label}
          </div>
        </div>
        <div className="hidden w-28 shrink-0 justify-end md:flex">
          {q && (
            <button
              className={`relative z-10 btn-sm ${q.kind === "pay" ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setDialog({ kind: q.kind, row: r })}
            >
              {q.label}
            </button>
          )}
        </div>
      </li>
    );
  };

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
            {(areas.length > 0 || area) && (
              <select
                className={`input w-auto min-w-0 flex-1 py-2 text-sm sm:flex-none ${area ? "border-brand-400 bg-brand-50 font-medium text-brand-800" : ""}`}
                value={area}
                onChange={(e) => setParams({ area: e.target.value })}
                aria-label="Area"
              >
                <option value="">All areas</option>
                {areas.map((a) => (
                  <option key={a} value={a}>
                    {a} ({rows.filter((r) => r.area.trim() === a).length})
                  </option>
                ))}
                {noArea && <option value="-">No area set</option>}
                {area && area !== "-" && !areas.includes(area) && (
                  <option value={area}>{area}</option>
                )}
              </select>
            )}
            <select
              className="input w-auto min-w-0 flex-1 py-2 text-sm sm:flex-none"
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

      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-xs text-slate-500">
          Showing {visible.length} of {rows.length}
          {area && (
            <>
              {" "}
              in {area === "-" ? "no area" : area} ·{" "}
              <button
                className="font-medium text-brand-700 hover:underline"
                onClick={() => setParams({ area: "" })}
              >
                all areas
              </button>
            </>
          )}
        </p>
        <ViewToggle mode={mode} onChange={setMode} />
      </div>
      {visible.length === 0 ? (
        <div className="card px-4 py-10 text-center text-sm text-slate-500">
          No customers match.
        </div>
      ) : (
        <>
          {mode === "cards" ? (
            <ul className="grid gap-3 [grid-template-columns:repeat(auto-fill,minmax(min(100%,17rem),1fr))]">
              {visible.map((r, i) => (
                <Fragment key={r.customer_id}>
                  {i === firstOther && firstOther > 0 && (
                    <li className="col-span-full px-1 pt-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                      Everyone else
                    </li>
                  )}
                  {card(r)}
                </Fragment>
              ))}
            </ul>
          ) : (
            <ul className="card divide-y divide-slate-100 overflow-clip">
              {visible.map((r, i) => (
                <Fragment key={r.customer_id}>
                  {i === firstOther && firstOther > 0 && (
                    <li className="bg-slate-50 px-4 py-2 text-xs font-semibold tracking-wider text-slate-400 uppercase">
                      Everyone else
                    </li>
                  )}
                  {listRow(r)}
                </Fragment>
              ))}
            </ul>
          )}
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
    </>
  );
}
