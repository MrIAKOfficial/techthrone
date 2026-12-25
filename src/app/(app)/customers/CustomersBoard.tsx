"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";
import { Badge, type Tone } from "@/components/ui";
import { CHIPS, CHIP_LABELS, chipCounts, inChip, type Chip } from "@/lib/domain/derive";
import { displayWhatsapp, formatMoney } from "@/lib/format";
import { formatDate } from "@/lib/time";
import { PaymentDialog, SendBillDialog, StatusDialog, type DialogCustomer } from "./dialogs";

export interface BoardRow extends DialogCustomer {
  area: string;
  address: string;
  bill_status: string;
  days_left: number | null;
  expiry_label: string;
  remind_url: string;
}

export interface BoardPerms {
  write: boolean;
  bill: boolean;
  pay: boolean;
}

function expiryTone(r: BoardRow): Tone {
  if (r.account_status !== "active") return "gray";
  if (r.days_left === null || r.days_left < 0) return "red";
  if (r.days_left <= 3) return "amber";
  if (r.days_left <= 7) return "blue";
  return "green";
}

export function CustomersBoard({ rows, today, perms }: { rows: BoardRow[]; today: string; perms: BoardPerms }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const chip = (CHIPS as readonly string[]).includes(params.get("chip") ?? "") ? (params.get("chip") as Chip) : "all";
  const [q, setQ] = useState(params.get("q") ?? "");
  const [dialog, setDialog] = useState<{ kind: "bill" | "pay" | "status"; row: BoardRow } | null>(null);

  const counts = useMemo(() => chipCounts(rows), [rows]);
  const visible = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, "");
    return rows
      .filter((r) => inChip(chip, r))
      .filter(
        (r) =>
          !needle ||
          r.name.toLowerCase().includes(needle) ||
          r.customer_id.toLowerCase().includes(needle) ||
          r.area.toLowerCase().includes(needle) ||
          r.address.toLowerCase().includes(needle) ||
          (digits.length >= 3 && (r.whatsapp.includes(digits) || r.whatsapp.includes(digits.replace(/^0/, "92")))),
      )
      .sort((a, b) => (a.days_left ?? -9999) - (b.days_left ?? -9999) || a.name.localeCompare(b.name));
  }, [rows, chip, q]);

  const setChip = (c: Chip) => {
    const next = new URLSearchParams(params);
    if (c === "all") next.delete("chip");
    else next.set("chip", c);
    router.replace(`${pathname}?${next}`, { scroll: false });
  };

  const canBill = (r: BoardRow) => perms.bill && r.account_status !== "cancelled";
  const canPay = (r: BoardRow) => perms.pay && r.account_status !== "cancelled";
  const detailHref = (r: BoardRow) => `/customers/${encodeURIComponent(r.customer_id)}`;

  /** Desktop table: one compact row of buttons. */
  const actions = (r: BoardRow) => (
    <div className="flex flex-wrap gap-1.5">
      {canBill(r) && (
        <button className="btn-primary btn-sm" onClick={() => setDialog({ kind: "bill", row: r })}>
          Send bill
        </button>
      )}
      {r.remind_url && (
        <a className="btn-whatsapp btn-sm" href={r.remind_url} target="_blank" rel="noopener noreferrer">
          Remind
        </a>
      )}
      {canPay(r) && (
        <button className="btn-secondary btn-sm" onClick={() => setDialog({ kind: "pay", row: r })}>
          Record payment
        </button>
      )}
      <Link className="btn-secondary btn-sm" href={detailHref(r)}>
        {perms.write ? "Edit" : "View"}
      </Link>
      {perms.write && (
        <button className="btn-secondary btn-sm" onClick={() => setDialog({ kind: "status", row: r })}>
          {r.account_status === "active" ? "Suspend" : "Status"}
        </button>
      )}
    </div>
  );

  /** Phone card: the two main jobs as big buttons, the rest in an even row. */
  const cardActions = (r: BoardRow) => (
    <div className="space-y-2">
      {(canBill(r) || canPay(r)) && (
        <div className="grid grid-cols-2 gap-2">
          {canBill(r) && (
            <button className="btn-primary" onClick={() => setDialog({ kind: "bill", row: r })}>
              Send bill
            </button>
          )}
          {canPay(r) && (
            <button className="btn-secondary" onClick={() => setDialog({ kind: "pay", row: r })}>
              Got payment
            </button>
          )}
        </div>
      )}
      <div className="grid grid-cols-3 gap-2">
        {r.remind_url ? (
          <a className="btn-whatsapp btn-sm" href={r.remind_url} target="_blank" rel="noopener noreferrer">
            Remind
          </a>
        ) : (
          <span />
        )}
        <Link className="btn-secondary btn-sm" href={detailHref(r)}>
          {perms.write ? "Details" : "View"}
        </Link>
        {perms.write ? (
          <button className="btn-secondary btn-sm" onClick={() => setDialog({ kind: "status", row: r })}>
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
      <div className="-mx-4 mb-3 overflow-x-auto px-4 [mask-image:linear-gradient(to_right,black_85%,transparent)] sm:mx-0 sm:px-0 sm:[mask-image:none]">
        <div className="flex gap-2 pr-8 pb-1 whitespace-nowrap sm:flex-wrap sm:pr-0" role="tablist" aria-label="Filter by expiry">
          {CHIPS.map((c) => (
            <button
              key={c}
              role="tab"
              aria-selected={chip === c}
              onClick={() => setChip(c)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm font-medium transition ${
                chip === c ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 bg-white text-slate-700 hover:border-slate-400"
              }`}
            >
              {CHIP_LABELS[c]}
              <span className={`rounded-full px-1.5 text-xs tabular-nums ${chip === c ? "bg-white/20" : "bg-slate-100 text-slate-600"}`}>{counts[c]}</span>
            </button>
          ))}
        </div>
      </div>

      <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search name, ID, area or phone" className="input mb-4" aria-label="Search customers" />

      {visible.length === 0 ? (
        <div className="card px-4 py-10 text-center text-sm text-slate-500">No customers match.</div>
      ) : (
        <>
          {/* Cards below md */}
          <ul className="space-y-3 md:hidden">
            {visible.map((r) => (
              <li key={r.customer_id} className="card p-4">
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
                  {r.open_invoice_no && (
                    <div className="mt-1">
                      <Badge tone="amber">
                        Unpaid {r.open_invoice_no} · {formatMoney(r.open_invoice_amount)}
                      </Badge>
                    </div>
                  )}
                </div>
                {cardActions(r)}
              </li>
            ))}
          </ul>

          {/* Table from md up */}
          <div className="card hidden overflow-x-auto md:block">
            <table className="table">
              <thead>
                <tr>
                  <th>Customer</th>
                  <th>Package</th>
                  <th>Expiry</th>
                  <th>Bill</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((r) => (
                  <tr key={r.customer_id} className="hover:bg-slate-50/60">
                    <td>
                      <div className="font-medium">{r.name}</div>
                      <div className="text-xs text-slate-500">
                        {r.customer_id} · {displayWhatsapp(r.whatsapp)}
                        {r.area && ` · ${r.area}`}
                      </div>
                    </td>
                    <td className="text-slate-600">{r.package_name}</td>
                    <td>
                      <Badge tone={expiryTone(r)}>{r.expiry_label}</Badge>
                      {r.expires_on && <div className="mt-0.5 text-xs text-slate-500">{formatDate(r.expires_on)}</div>}
                    </td>
                    <td>
                      {r.open_invoice_no ? (
                        <Badge tone="amber">
                          {r.open_invoice_no} · {formatMoney(r.open_invoice_amount)}
                        </Badge>
                      ) : (
                        <span className="text-xs text-slate-400">Paid</span>
                      )}
                    </td>
                    <td>{actions(r)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-center text-xs text-slate-500">
            Showing {visible.length} of {rows.length}
          </p>
        </>
      )}

      {dialog?.kind === "bill" && <SendBillDialog customer={dialog.row} today={today} onClose={() => setDialog(null)} />}
      {dialog?.kind === "pay" && <PaymentDialog customer={dialog.row} today={today} onClose={() => setDialog(null)} />}
      {dialog?.kind === "status" && <StatusDialog customer={dialog.row} onClose={() => setDialog(null)} />}
    </>
  );
}
