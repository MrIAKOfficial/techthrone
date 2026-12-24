import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { parseCsv, toCsv } from "@/lib/csv";
import { createPackage } from "@/lib/domain/packages";
import { createCustomer, updateCustomer } from "@/lib/domain/customers";
import { generateInvoice, recordPayment, reversePayment } from "@/lib/domain/billing";
import { recordExpense } from "@/lib/domain/admin";
import { commitImport, planImport, rollbackImport } from "@/lib/domain/imports";
import { monthReport } from "@/lib/domain/reports";
import { decryptBackup, encryptBackup } from "@/lib/backup/crypto";
import { runBackup } from "@/lib/backup/run";
import { findBill, renderBillPdf, statusLabel } from "@/lib/billing/bill";
import { billUrl, tokenMatches, waLink } from "@/lib/billing/links";
import { settingsOf } from "@/lib/snapshot";
import { createWorld, type World } from "@/lib/testing/world";

const TODAY = "2026-03-10";

async function base(w: World) {
  const { package: p1 } = await w.value(createPackage, { package_name: "Fiber 20", base_price: 1800, sell_price: 2500, duration_days: 30 });
  const { package: p2 } = await w.value(createPackage, { package_name: "Wireless 8", base_price: 1000, sell_price: 1500, duration_days: 30 });
  const { customer } = await w.value(createCustomer, { name: "Ali", whatsapp: "03001234567", package_id: p1.package_id });
  return { p1, p2, ali: customer };
}

describe("csv", () => {
  it("parses quotes, commas, CRLF and BOM", () => {
    expect(parseCsv('\ufeffa,b\r\n"x, y","he said ""hi"""\r\n\r\n1,\n')).toEqual([["a", "b"], ["x, y", 'he said "hi"'], ["1", ""]]);
  });
  it("guards against formula injection but keeps negative numbers", () => {
    expect(toCsv(["a"], [["=HYPERLINK(1)"], [-2500], ["@x"]])).toBe("a\r\n'=HYPERLINK(1)\r\n-2500\r\n'@x\r\n");
  });
});

describe("import", () => {
  it("previews create / update / unchanged / reject with reasons", async () => {
    const w = await createWorld();
    await base(w);
    const csv = [
      "customer_id,name,whatsapp,package,expires_on,area",
      ",Bilal,0311-1111111,wireless 8,2026-04-01,Gulberg", // new, package by name
      ",Ali Updated,+92 300 1234567,,,DHA", // matches Ali by WhatsApp
      "C-0001,Ali Updated,,,,DHA", // duplicate of the row above
      ",Bad Date,03222222222,PKG-001,01/04/2026,", // bad date
      ",No Pkg,03333333333,Gold,,", // unknown package
      ",Bad Phone,12345,PKG-001,,", // unusable number
    ].join("\n");
    const snap = await w.snapshot();
    const plan = planImport(csv, snap, TODAY);
    expect(plan.counts).toEqual({ create: 1, update: 1, unchanged: 0, reject: 4 });
    const reasons = plan.rows.filter((r) => r.action === "reject").map((r) => r.reason);
    expect(reasons).toEqual([
      expect.stringMatching(/more than once/),
      expect.stringMatching(/YYYY-MM-DD/),
      expect.stringMatching(/Gold.*does not exist/),
      expect.stringMatching(/not usable/),
    ]);
    expect(plan.rows[0]!.data).toMatchObject({ package_id: "PKG-002", whatsapp: "923111111111" });
  });

  it("commits atomically with a backup tab, re-import updates instead of duplicating, and rolls back by request id", async () => {
    const w = await createWorld();
    await base(w);
    const csv = "name,whatsapp,package,area\nBilal,03111111111,Wireless 8,Gulberg\nAli,03001234567,Fiber 20,DHA\n";
    const commits = w.sheets.commits.length;
    const res = await w.run(commitImport, { csv, expected: { create: 1, update: 1 } }, "manager", "import-req-000001");
    expect(w.sheets.commits.length - commits).toBe(1); // one atomic batchUpdate
    expect(res.result).toMatchObject({ created: 1, updated: 1 });
    expect(w.sheets.sheet(res.result.backupTab)).toBeTruthy();
    expect(w.sheets.values(res.result.backupTab)).toHaveLength(2); // header + Ali as he was

    let snap = await w.snapshot();
    expect(snap.customers.map((c) => [c.data.customer_id, c.data.area])).toEqual([["C-0001", "DHA"], ["C-0002", "Gulberg"]]);

    // Re-import the same file: nothing new.
    const again = planImport(csv, snap, TODAY);
    expect(again.counts).toMatchObject({ create: 0, update: 0, unchanged: 2 });

    // Roll back.
    const rb = await w.value(rollbackImport, { import_request_id: "import-req-000001", reason: "wrong file" }, "manager");
    expect(rb).toMatchObject({ restored: 1, removed: 1, skipped: [] });
    snap = await w.snapshot();
    expect(snap.customers.map((c) => [c.data.customer_id, c.data.area])).toEqual([["C-0001", ""]]);
    await expect(w.run(rollbackImport, { import_request_id: "import-req-000001", reason: "again" })).rejects.toMatchObject({ code: "conflict" });
  });

  it("rollback skips rows changed since the import or that have bills", async () => {
    const w = await createWorld();
    const { ali } = await base(w);
    const csv = "name,whatsapp,package,area\nBilal,03111111111,Wireless 8,Gulberg\nAli,03001234567,Fiber 20,DHA\n";
    await w.run(commitImport, { csv, expected: { create: 1, update: 1 } }, "owner", "import-req-000002");
    await w.value(generateInvoice, { customer_id: "C-0002" }); // Bilal now has a bill
    const snap = await w.snapshot();
    const current = snap.customers.find((c) => c.data.customer_id === ali.customer_id)!.data;
    await w.value(updateCustomer, { ...current, notes: "edited after import", expires_on: "" });
    const rb = await w.value(rollbackImport, { import_request_id: "import-req-000002", reason: "test" });
    expect(rb.restored + rb.removed).toBe(0);
    expect(rb.skipped.map((s) => s.reason).sort()).toEqual(["changed since the import", "changed since the import"]);
  });

  it("refuses to commit when data moved since the preview", async () => {
    const w = await createWorld();
    await base(w);
    await expect(w.run(commitImport, { csv: "name,whatsapp,package\nX,03111111111,Fiber 20\n", expected: { create: 2, update: 0 } })).rejects.toMatchObject({ code: "conflict" });
  });

  it("requires the import permission", async () => {
    const w = await createWorld();
    await base(w);
    await expect(w.run(commitImport, { csv: "name,whatsapp,package\nX,03111111111,Fiber 20\n", expected: { create: 1, update: 0 } }, "collector")).rejects.toMatchObject({ code: "forbidden" });
  });
});

describe("reports", () => {
  it("monthly P&L nets reversals and computes collection rate", async () => {
    const w = await createWorld();
    const { p2, ali } = await base(w);
    const { customer: bilal } = await w.value(createCustomer, { name: "Bilal", whatsapp: "03111111111", package_id: p2.package_id });
    await w.value(recordPayment, { customer_id: ali.customer_id, method: "cash" });
    const { payment } = await w.value(recordPayment, { customer_id: bilal.customer_id, method: "cash" });
    await w.value(reversePayment, { payment_id: payment.payment_id, reason: "bounced" });
    await w.value(recordExpense, { date: TODAY, category: "parent_company", amount: 3000 });
    const snap = await w.snapshot();
    const r = monthReport("2026-03", { payments: snap.payments.map((p) => p.data), expenses: snap.expenses.map((e) => e.data), invoices: snap.invoices.map((i) => i.data), customers: snap.customers.map((c) => c.data) }, TODAY);
    expect(r).toMatchObject({ collected: 2500, bookedProfit: 700, packageCost: 1800, expenses: 3000, parentCompanyExpenses: 3000, cashNet: -500, invoicesIssued: 2, invoicesPaid: 1, paymentsCount: 2 });
    expect(r.collectionRate).toBe(0.5);
  });
});

describe("backup", () => {
  it("encrypts the whole workbook and decrypts it back", async () => {
    const w = await createWorld();
    await base(w);
    const key = randomBytes(32);
    let stored: Buffer | null = null;
    const res = await runBackup(w.sheets, { put: async (_p, body) => ((stored = body), { url: "blob://x" }) }, key, "Asia/Karachi");
    expect(res.tabs).toBe(8);
    expect(stored!.subarray(0, 4).toString()).toBe("TTB1");
    expect(stored!.includes(Buffer.from("Fiber 20"))).toBe(false);
    const dump = decryptBackup<{ tabs: { title: string; values: unknown[][] }[] }>(stored!, key);
    expect(dump.tabs.find((t) => t.title === "Packages")!.values).toHaveLength(3);
    expect(() => decryptBackup(stored!, randomBytes(32))).toThrow();
  });

  it("detects tampering", () => {
    const key = randomBytes(32);
    const file = encryptBackup({ a: 1 }, key);
    file[file.length - 1] = file[file.length - 1]! ^ 1;
    expect(() => decryptBackup(file, key)).toThrow();
  });
});

describe("public bill", () => {
  it("is guarded by a constant-time token check and reflects current status", async () => {
    const w = await createWorld();
    const { ali } = await base(w);
    const { invoice } = await w.value(generateInvoice, { customer_id: ali.customer_id });
    let snap = await w.snapshot();
    expect(findBill(snap, invoice.invoice_no, "wrong", "Asia/Karachi")).toBeNull();
    expect(findBill(snap, invoice.invoice_no, null, "Asia/Karachi")).toBeNull();
    expect(findBill(snap, "INV-99999", invoice.token, "Asia/Karachi")).toBeNull();
    const bill = findBill(snap, invoice.invoice_no, invoice.token, "Asia/Karachi", w.now())!;
    expect(statusLabel(bill)).toBe("UNPAID");

    await w.value(recordPayment, { customer_id: ali.customer_id, method: "cash" });
    snap = await w.snapshot();
    const paid = findBill(snap, invoice.invoice_no, invoice.token, "Asia/Karachi", w.now())!;
    expect(statusLabel(paid)).toBe("PAID");
    const pdf = Buffer.from(renderBillPdf(paid)).toString("latin1");
    expect(pdf.startsWith("%PDF-1.4")).toBe(true);
    expect(pdf).toContain("(PAID)");
    expect(pdf.trimEnd().endsWith("%%EOF")).toBe(true);
    // xref offset must point at the xref table.
    const startxref = Number(/startxref\n(\d+)/.exec(pdf)![1]);
    expect(pdf.slice(startxref, startxref + 4)).toBe("xref");
  });

  it("builds wa.me links with the bill URL in the text", async () => {
    const w = await createWorld();
    const snap = await w.snapshot();
    const s = settingsOf(snap);
    const url = billUrl("https://bill.example.com/", { invoice_no: "INV-00001", token: "ab" });
    expect(url).toBe("https://bill.example.com/bill/INV-00001?k=ab");
    const link = waLink("923001234567", `Bill: ${url}`);
    expect(link).toBe(`https://wa.me/923001234567?text=${encodeURIComponent(`Bill: ${url}`)}`);
    expect(s.brand_name).toBe("TechThrone");
    expect(tokenMatches("abc", "abc")).toBe(true);
    expect(tokenMatches("abc", "abd")).toBe(false);
    expect(tokenMatches("", "")).toBe(false);
  });
});
