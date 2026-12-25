import { displayWhatsapp, formatMoney } from "@/lib/format";
import type { Customer, Invoice } from "@/lib/schema";
import { findRow, settingsOf, type Snapshot, type SettingsMap } from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";
import { tokenMatches } from "./links";
import { parseAccounts } from "./accounts";
import { billLines } from "./charges";
import { PdfPage } from "./pdf";

export interface BillView {
  invoice: Invoice;
  customer: Pick<Customer, "customer_id" | "name" | "address" | "area" | "whatsapp"> | null;
  settings: SettingsMap;
  overdue: boolean;
}

/** Look up a bill for the public route. Null for unknown invoice or wrong token, indistinguishably. */
export function findBill(snapshot: Snapshot, invoiceNo: string, token: string | null, tz: string, now = new Date()): BillView | null {
  const inv = findRow(snapshot.invoices, "invoice_no", invoiceNo)?.data;
  // Compare against a dummy when the invoice is unknown, so timing does not reveal existence.
  const ok = tokenMatches(inv?.token ?? "0".repeat(64), token);
  if (!inv || !ok) return null;
  const c = findRow(snapshot.customers, "customer_id", inv.customer_id)?.data;
  return {
    invoice: inv,
    customer: c ? { customer_id: c.customer_id, name: c.name, address: c.address, area: c.area, whatsapp: c.whatsapp } : null,
    settings: settingsOf(snapshot),
    overdue: inv.status === "unpaid" && !!inv.due_on && inv.due_on < todayIn(tz, now),
  };
}

export function statusLabel(v: BillView): string {
  if (v.invoice.status === "paid") return "PAID";
  if (v.invoice.status === "void") return "VOID";
  return v.overdue ? "OVERDUE" : "UNPAID";
}

export function renderBillPdf(v: BillView): Uint8Array {
  const { invoice: inv, customer: c, settings: s } = v;
  const cur = inv.currency || s.currency;
  const p = new PdfPage();
  const L = 50;
  const R = p.width - 50;
  const status = statusLabel(v);
  const statusColor: [number, number, number] = status === "PAID" ? [22, 163, 74] : status === "VOID" ? [107, 114, 128] : [220, 38, 38];

  p.rect(0, 0, p.width, 96, [15, 23, 42]);
  p.text(L, 52, s.brand_name, { size: 22, bold: true, color: [255, 255, 255] });
  p.text(L, 72, s.brand_tagline || "Internet service bill", { size: 10, color: [203, 213, 225] });
  p.text(R, 52, inv.invoice_no, { size: 16, bold: true, color: [255, 255, 255], align: "right" });
  p.text(R, 72, `Issued ${formatDate(inv.issued_on)}`, { size: 10, color: [203, 213, 225], align: "right" });

  p.rect(R - 110, 118, 110, 30, statusColor);
  p.text(R - 55, 138, status, { size: 14, bold: true, color: [255, 255, 255], align: "center" });

  let y = 132;
  p.text(L, y, "BILLED TO", { size: 8, bold: true, color: [107, 114, 128] });
  y += 18;
  p.text(L, y, c?.name ?? inv.customer_id, { size: 13, bold: true });
  y += 16;
  p.text(L, y, `Customer ID ${inv.customer_id}`, { size: 10, color: [75, 85, 99] });
  if (c?.address || c?.area) {
    y += 14;
    p.text(L, y, [c.address, c.area].filter(Boolean).join(", "), { size: 10, color: [75, 85, 99] });
  }
  if (c?.whatsapp) {
    y += 14;
    p.text(L, y, displayWhatsapp(c.whatsapp), { size: 10, color: [75, 85, 99] });
  }

  if (inv.status === "unpaid" && inv.credit_activated_on) {
    p.text(L, 222, `Service activated on ${formatDate(inv.credit_activated_on)} before payment - please pay by ${formatDate(inv.due_on)}.`, { size: 10, bold: true, color: [180, 83, 9] });
  }
  y = 236;
  p.text(L, y, `Service period ${formatDate(inv.period_from)} - ${formatDate(inv.period_to)}`, { size: 10, color: [75, 85, 99] });
  y += 10;
  p.rect(L, y, R - L, 26, [241, 245, 249]);
  p.text(L + 12, y + 17, "Description", { size: 9, bold: true, color: [71, 85, 105] });
  p.text(R - 12, y + 17, "Amount", { size: 9, bold: true, color: [71, 85, 105], align: "right" });
  y += 26;
  for (const line of billLines(inv)) {
    y += 22;
    const neg = line.amount < 0;
    p.text(L + 12, y, line.label, { size: line.kind === "package" ? 12 : 11, bold: line.kind === "package" });
    p.text(R - 12, y, `${neg ? "- " : ""}${formatMoney(Math.abs(line.amount), cur)}`, { size: 11, bold: line.kind === "package", color: neg ? [21, 128, 61] : [15, 23, 42], align: "right" });
  }
  y += 14;
  p.line(L, y, R, y);
  y += 26;
  p.text(R - 150, y, "Total", { size: 12, bold: true, align: "right" });
  p.text(R - 12, y, formatMoney(inv.amount, cur), { size: 16, bold: true, align: "right" });
  y += 22;
  if (inv.status === "paid") {
    p.text(R - 12, y, `Paid on ${formatDate(inv.paid_on)} - thank you`, { size: 10, color: [22, 163, 74], align: "right" });
  } else if (inv.status === "unpaid") {
    p.text(R - 12, y, `Due by ${formatDate(inv.due_on)}`, { size: 10, bold: true, color: statusColor, align: "right" });
  }

  y += 36;
  const accounts = parseAccounts(s.payment_accounts);
  if (inv.status === "unpaid" && (accounts.length || s.payment_methods)) {
    p.text(L, y, "PAY ONLINE", { size: 8, bold: true, color: [107, 114, 128] });
    y += 16;
    p.text(L, y, `Send ${formatMoney(inv.amount, cur)} to any account below. Reference: ${inv.invoice_no}`, { size: 10, color: [75, 85, 99] });
    for (const a of accounts) {
      y += 20;
      p.text(L, y, a.name, { size: 11, bold: true });
      p.text(L + 130, y, a.number, { size: 11, bold: true });
      if (a.holder) p.text(R, y, a.holder, { size: 10, color: [75, 85, 99], align: "right" });
    }
    if (s.payment_methods) {
      for (const text of String(s.payment_methods).split(/\r?\n/).filter(Boolean).slice(0, 3)) {
        y += 16;
        p.text(L, y, text, { size: 10, color: [75, 85, 99] });
      }
    }
    y += 30;
  }
  if (s.support_whatsapp || s.support_email) {
    p.text(L, y, "SUPPORT", { size: 8, bold: true, color: [107, 114, 128] });
    y += 16;
    p.text(L, y, [s.support_whatsapp && `WhatsApp ${displayWhatsapp(s.support_whatsapp)}`, s.support_email].filter(Boolean).join("   "), { size: 10 });
  }

  p.line(L, 770, R, 770);
  if (s.bill_note) p.text(p.width / 2, 790, s.bill_note, { size: 9, color: [107, 114, 128], align: "center" });
  p.text(p.width / 2, 805, "This bill always shows its current status when opened from the link.", { size: 8, color: [156, 163, 175], align: "center" });
  return p.toBytes(`${s.brand_name} ${inv.invoice_no}`);
}
