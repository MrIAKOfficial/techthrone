import { displayWhatsapp, formatMoney } from "@/lib/format";
import type { Customer, Invoice } from "@/lib/schema";
import {
  findRow,
  settingsOf,
  type Snapshot,
  type SettingsMap,
} from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";
import { tokenMatches } from "./links";
import { parseAccounts } from "./accounts";
import { billLines } from "./charges";
import { isOldDues } from "@/lib/domain/derive";
import { PdfPage } from "./pdf";

export interface BillView {
  invoice: Invoice;
  customer: Pick<
    Customer,
    "customer_id" | "name" | "address" | "area" | "whatsapp"
  > | null;
  settings: SettingsMap;
  overdue: boolean;
}

/** Look up a bill for the public route. Null for unknown invoice or wrong token, indistinguishably. */
export function findBill(
  snapshot: Snapshot,
  invoiceNo: string,
  token: string | null,
  tz: string,
  now = new Date(),
): BillView | null {
  const inv = findRow(snapshot.invoices, "invoice_no", invoiceNo)?.data;
  // Compare against a dummy when the invoice is unknown, so timing does not reveal existence.
  const ok = tokenMatches(inv?.token ?? "0".repeat(64), token);
  if (!inv || !ok) return null;
  const c = findRow(snapshot.customers, "customer_id", inv.customer_id)?.data;
  return {
    invoice: inv,
    customer: c
      ? {
          customer_id: c.customer_id,
          name: c.name,
          address: c.address,
          area: c.area,
          whatsapp: c.whatsapp,
        }
      : null,
    settings: settingsOf(snapshot),
    overdue:
      inv.status === "unpaid" && !!inv.due_on && inv.due_on < todayIn(tz, now),
  };
}

export function statusLabel(v: BillView): string {
  if (v.invoice.status === "paid") return "PAID";
  if (v.invoice.status === "void") return "VOID";
  return v.overdue ? "OVERDUE" : "UNPAID";
}

type RGB = [number, number, number];
const INK: RGB = [15, 23, 42];
const MUTED: RGB = [100, 116, 139];
const FAINT: RGB = [148, 163, 184];
const RULE: RGB = [226, 232, 240];
const BRAND: RGB = [37, 99, 235];
const TINT: RGB = [248, 250, 252];

/** The brand mark (see components/Logo.tsx), drawn with PDF shapes. */
function drawLogo(p: PdfPage, x: number, y: number, size: number) {
  const u = size / 64;
  p.roundRect(x, y, size, size, 15 * u, [37, 88, 220]);
  const pt = (px: number, py: number): [number, number] => [
    x + px * u,
    y + py * u,
  ];
  const white: RGB = [255, 255, 255];
  p.polyline([pt(32, 18), pt(17, 44), pt(47, 44)], white, 3.2 * u, true);
  p.polyline([pt(32, 18), pt(32, 35)], white, 3.2 * u);
  p.polyline([pt(17, 44), pt(32, 35), pt(47, 44)], white, 3.2 * u);
  for (const [cx, cy, r] of [
    [32, 18, 5.2],
    [17, 44, 5.2],
    [47, 44, 5.2],
    [32, 35, 3.4],
  ] as const)
    p.circle(x + cx * u, y + cy * u, r * u, white);
}

const STATUS_STYLE: Record<string, { fill: RGB; ink: RGB }> = {
  PAID: { fill: [220, 252, 231], ink: [21, 128, 61] },
  UNPAID: { fill: [254, 243, 199], ink: [180, 83, 9] },
  OVERDUE: { fill: [254, 226, 226], ink: [185, 28, 28] },
  VOID: { fill: [241, 245, 249], ink: [71, 85, 105] },
};

/** accountUrl: where the customer can look up all their bills and payments (printed in the footer). */
export function renderBillPdf(v: BillView, accountUrl = ""): Uint8Array {
  const { invoice: inv, customer: c, settings: s } = v;
  const cur = inv.currency || s.currency;
  const p = new PdfPage();
  const L = 48;
  const R = p.width - 48;
  const status = statusLabel(v);
  const st = STATUS_STYLE[status] ?? STATUS_STYLE.UNPAID!;

  // Header: accent strip, logo + brand, INVOICE + number.
  p.rect(0, 0, p.width, 6, BRAND);
  drawLogo(p, L, 34, 44);
  p.text(L + 56, 52, s.brand_name, { size: 18, bold: true, color: INK });
  p.text(L + 56, 69, s.brand_tagline || "Internet service provider", {
    size: 9,
    color: MUTED,
  });
  p.text(R, 48, "INVOICE", {
    size: 22,
    bold: true,
    color: INK,
    align: "right",
  });
  p.text(R, 66, inv.invoice_no, {
    size: 10,
    bold: true,
    color: MUTED,
    align: "right",
  });
  p.line(L, 98, R, 98, RULE);

  // Paid in parts: show what is still owed.
  const paidSoFar = inv.status === "unpaid" ? inv.amount_paid || 0 : 0;
  const balance = inv.amount - paidSoFar;

  // Amount panel.
  let y = 114;
  p.roundRect(L, y, R - L, 70, 8, TINT, RULE);
  const amountLabel =
    inv.status === "paid"
      ? "AMOUNT PAID"
      : inv.status === "void"
        ? "CANCELLED"
        : paidSoFar > 0
          ? `BALANCE DUE (OF ${formatMoney(inv.amount, cur).toUpperCase()})`
          : "AMOUNT DUE";
  p.text(L + 18, y + 24, amountLabel, { size: 8, bold: true, color: MUTED });
  p.text(L + 18, y + 52, formatMoney(balance, cur), {
    size: 24,
    bold: true,
    color: INK,
  });
  const sub =
    inv.status === "paid"
      ? `Paid on ${formatDate(inv.paid_on)}`
      : inv.status === "unpaid"
        ? `Due by ${formatDate(inv.due_on)}`
        : "This bill was cancelled";
  p.text(R - 18, y + 52, sub, {
    size: 10,
    bold: inv.status === "unpaid",
    color: status === "OVERDUE" ? st.ink : MUTED,
    align: "right",
  });
  p.roundRect(R - 18 - 86, y + 14, 86, 22, 11, st.fill);
  p.text(R - 18 - 43, y + 29, status, {
    size: 10,
    bold: true,
    color: st.ink,
    align: "center",
  });
  y += 70;

  if (inv.status === "unpaid" && inv.credit_activated_on) {
    y += 14;
    p.roundRect(L, y, R - L, 26, 6, [255, 251, 235], [253, 230, 138]);
    p.text(
      L + 12,
      y + 17,
      isOldDues(inv)
        ? `This is an earlier balance on your account. Please pay by ${formatDate(inv.due_on)}.`
        : `Service activated on ${formatDate(inv.credit_activated_on)} before payment. Please pay by ${formatDate(inv.due_on)}.`,
      { size: 9.5, bold: true, color: [146, 64, 14] },
    );
    y += 26;
  }

  // Billed to | Bill details.
  y += 30;
  const mid = L + (R - L) / 2 + 10;
  p.text(L, y, "BILLED TO", { size: 8, bold: true, color: FAINT });
  p.text(mid, y, "BILL DETAILS", { size: 8, bold: true, color: FAINT });
  let ly = y + 18;
  p.text(L, ly, c?.name ?? inv.customer_id, {
    size: 12,
    bold: true,
    color: INK,
  });
  ly += 15;
  p.text(L, ly, `Customer ID: ${inv.customer_id}`, { size: 9.5, color: MUTED });
  if (c?.address || c?.area) {
    ly += 13;
    p.text(L, ly, [c.address, c.area].filter(Boolean).join(", ").slice(0, 52), {
      size: 9.5,
      color: MUTED,
    });
  }
  if (c?.whatsapp) {
    ly += 13;
    p.text(L, ly, displayWhatsapp(c.whatsapp), { size: 9.5, color: MUTED });
  }
  const details: [string, string][] = [
    ["Invoice no.", inv.invoice_no],
    ["Issue date", formatDate(inv.issued_on)],
    ["Due date", formatDate(inv.due_on)],
    [
      "Service period",
      `${formatDate(inv.period_from)} - ${formatDate(inv.period_to)}`,
    ],
  ];
  let ry = y + 18;
  for (const [k, val] of details) {
    p.text(mid, ry, k, { size: 9.5, color: MUTED });
    p.text(R, ry, val, { size: 9.5, bold: true, color: INK, align: "right" });
    ry += 15;
  }
  y = Math.max(ly, ry) + 22;

  // Line items.
  p.rect(L, y, R - L, 24, TINT);
  p.line(L, y, R, y, RULE);
  p.line(L, y + 24, R, y + 24, RULE);
  p.text(L + 12, y + 16, "DESCRIPTION", { size: 8, bold: true, color: MUTED });
  p.text(R - 12, y + 16, "AMOUNT", {
    size: 8,
    bold: true,
    color: MUTED,
    align: "right",
  });
  y += 24;
  const lines = billLines(inv);
  for (const line of lines) {
    const neg = line.amount < 0;
    p.text(L + 12, y + 21, line.label, {
      size: 10.5,
      bold: line.kind === "package",
      color: INK,
    });
    if (line.kind === "package")
      p.text(
        L + 12,
        y + 34,
        `${isOldDues(inv) ? "Earlier balance" : "Monthly internet service"}, ${formatDate(inv.period_from)} - ${formatDate(inv.period_to)}`,
        { size: 8.5, color: FAINT },
      );
    p.text(
      R - 12,
      y + 21,
      `${neg ? "- " : ""}${formatMoney(Math.abs(line.amount), cur)}`,
      { size: 10.5, color: neg ? [21, 128, 61] : INK, align: "right" },
    );
    y += line.kind === "package" ? 44 : 32;
    p.line(L, y, R, y, RULE);
  }
  y += 22;
  if (lines.length > 1) {
    const subtotal = lines
      .filter((l) => l.amount > 0)
      .reduce((n, l) => n + l.amount, 0);
    p.text(R - 140, y, "Subtotal", { size: 10, color: MUTED, align: "right" });
    p.text(R - 12, y, formatMoney(subtotal, cur), {
      size: 10,
      color: INK,
      align: "right",
    });
    const discount = lines
      .filter((l) => l.amount < 0)
      .reduce((n, l) => n + l.amount, 0);
    if (discount) {
      y += 16;
      p.text(R - 140, y, "Discount", {
        size: 10,
        color: MUTED,
        align: "right",
      });
      p.text(R - 12, y, `- ${formatMoney(Math.abs(discount), cur)}`, {
        size: 10,
        color: [21, 128, 61],
        align: "right",
      });
    }
    y += 12;
  }
  p.roundRect(R - 230, y, 230, 34, 6, INK);
  p.text(
    R - 218,
    y + 22,
    inv.status === "paid"
      ? "Total paid"
      : paidSoFar > 0
        ? "Bill total"
        : "Total due",
    {
      size: 10,
      bold: true,
      color: [226, 232, 240],
    },
  );
  p.text(R - 12, y + 23, formatMoney(inv.amount, cur), {
    size: 14,
    bold: true,
    color: [255, 255, 255],
    align: "right",
  });
  y += 34;
  if (paidSoFar > 0) {
    y += 16;
    p.text(R - 218, y, "Paid so far", { size: 10, color: [21, 128, 61] });
    p.text(R - 12, y, `- ${formatMoney(paidSoFar, cur)}`, {
      size: 10,
      color: [21, 128, 61],
      align: "right",
    });
    y += 18;
    p.text(R - 218, y, "Balance due", { size: 11, bold: true, color: INK });
    p.text(R - 12, y, formatMoney(balance, cur), {
      size: 12,
      bold: true,
      color: INK,
      align: "right",
    });
  }

  // Payment accounts.
  const accounts = parseAccounts(s.payment_accounts);
  if (inv.status === "unpaid" && (accounts.length || s.payment_methods)) {
    y += 32;
    p.text(L, y, "HOW TO PAY", { size: 8, bold: true, color: FAINT });
    y += 15;
    p.text(
      L,
      y,
      `Send ${formatMoney(balance, cur)} to any account below and use ${inv.invoice_no} as the reference.`,
      { size: 9.5, color: MUTED },
    );
    y += 10;
    const colW = (R - L - 12) / 2;
    accounts.slice(0, 6).forEach((a, i) => {
      const x = L + (i % 2) * (colW + 12);
      const top = y + Math.floor(i / 2) * 58;
      p.roundRect(x, top, colW, 50, 6, [255, 255, 255], RULE);
      p.rect(x, top + 8, 3, 34, BRAND);
      p.text(x + 14, top + 17, a.name, { size: 9.5, bold: true, color: INK });
      if (a.holder)
        p.text(x + colW - 10, top + 17, a.holder.slice(0, 24), {
          size: 8,
          color: MUTED,
          align: "right",
        });
      p.text(x + 14, top + 37, a.number, { size: 13, bold: true, color: INK });
    });
    y += Math.ceil(Math.min(accounts.length, 6) / 2) * 58;
    if (s.payment_methods) {
      for (const text of String(s.payment_methods)
        .split(/\r?\n/)
        .filter(Boolean)
        .slice(0, 3)) {
        y += 14;
        p.text(L, y, text, { size: 9.5, color: MUTED });
      }
    }
  }

  // Paid stamp.
  if (inv.status === "paid")
    p.text(
      R - 12,
      y + 48,
      `Received with thanks on ${formatDate(inv.paid_on)}`,
      { size: 10, bold: true, color: [21, 128, 61], align: "right" },
    );

  // Footer.
  p.line(L, 752, R, 752, RULE);
  p.text(L, 772, `Thank you for choosing ${s.brand_name}.`, {
    size: 10,
    bold: true,
    color: INK,
  });
  const contact = [
    s.support_whatsapp &&
      `WhatsApp ${displayWhatsapp(String(s.support_whatsapp))}`,
    s.support_email,
  ]
    .filter(Boolean)
    .join("   |   ");
  if (contact)
    p.text(R, 772, contact, { size: 9, color: MUTED, align: "right" });
  if (s.bill_note)
    p.text(L, 790, String(s.bill_note).slice(0, 110), {
      size: 8.5,
      color: MUTED,
    });
  p.text(
    L,
    806,
    accountUrl
      ? `Check all your bills and payment status at ${accountUrl.replace(/^https?:\/\//, "")} with your customer ID ${inv.customer_id}.`
      : "This bill shows its live status when opened from the link you received.",
    { size: 7.5, color: accountUrl ? MUTED : FAINT },
  );
  return p.toBytes(`${s.brand_name} ${inv.invoice_no}`);
}
