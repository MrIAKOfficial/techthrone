import type { NextRequest } from "next/server";
import { findBill, renderBillPdf } from "@/lib/billing/bill";
import { businessTz, getKv } from "@/lib/server/deps";
import { rateLimit } from "@/lib/server/ratelimit";
import { getSnapshot } from "@/lib/server/read";
import { appOrigin } from "@/lib/server/origin";
import { hashIp } from "@/lib/server/request";

export const dynamic = "force-dynamic";

const SECURITY_HEADERS = { "Cache-Control": "no-store", "X-Robots-Tag": "noindex", "Referrer-Policy": "no-referrer" };

function page(status: number, title: string, body: string) {
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title>
<style>body{font-family:system-ui,sans-serif;background:#f8fafc;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;padding:1rem}
div{background:#fff;border:1px solid #e2e8f0;border-radius:12px;padding:1.5rem;max-width:24rem;text-align:center}h1{font-size:1.1rem;margin:0 0 .5rem}p{color:#475569;font-size:.9rem;margin:0}</style></head>
<body><div><h1>${title}</h1><p>${body}</p></div></body></html>`;
  return new Response(html, { status, headers: { ...SECURITY_HEADERS, "Content-Type": "text/html; charset=utf-8" } });
}

/** The PDF is generated on every request from the current row — never stored. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ invoiceNo: string }> }) {
  try {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
    if (!(await rateLimit(getKv(), `bill:${hashIp(ip)}`, 60, 60_000))) return page(429, "Please wait a moment", "Too many requests. Try again in a minute.");
    const { invoiceNo } = await ctx.params;
    const bill = findBill(await getSnapshot(), decodeURIComponent(invoiceNo), req.nextUrl.searchParams.get("k"), businessTz());
    if (!bill) return page(404, "Bill not found", "This link is incomplete or no longer valid. Please use the latest link sent to you on WhatsApp.");
    const pdf = renderBillPdf(bill, `${await appOrigin()}/account`);
    return new Response(pdf as BodyInit, {
      headers: {
        ...SECURITY_HEADERS,
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="${bill.invoice.invoice_no}.pdf"`,
      },
    });
  } catch (err) {
    console.error("[bill] pdf failed", err);
    return page(503, "We could not load your bill", "Please try again in a few minutes.");
  }
}
