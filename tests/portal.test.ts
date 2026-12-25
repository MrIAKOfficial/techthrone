import { describe, expect, it } from "vitest";
import {
  findPortalCustomer,
  portalToken,
  portalTokenOk,
  portalUrl,
} from "@/lib/billing/portal";
import { billMessage } from "@/lib/billing/links";

const SECRET = "x".repeat(40);
const cust = (customer_id: string, whatsapp: string) => ({
  row: 2,
  data: { customer_id, whatsapp },
});
const inv = (invoice_no: string, customer_id: string) => ({
  row: 2,
  data: { invoice_no, customer_id },
});
const snap = {
  customers: [cust("C-0012", "923001234567"), cust("C-0013", "923009999999")],
  invoices: [inv("INV-00045", "C-0012"), inv("INV-00046", "C-0013")],
} as never;

describe("customer account portal", () => {
  it("signed links are per customer and checked in constant time", () => {
    const t = portalToken("C-0012", SECRET);
    expect(t).toHaveLength(32);
    expect(portalTokenOk("C-0012", t, SECRET)).toBe(true);
    expect(portalTokenOk("C-0013", t, SECRET)).toBe(false);
    expect(portalTokenOk("C-0012", "", SECRET)).toBe(false);
    expect(portalUrl("https://x.app/", "C-0012", SECRET)).toBe(
      `https://x.app/account/C-0012?k=${t}`,
    );
  });

  it("finds a customer by ID or bill number only with their WhatsApp number", () => {
    for (const ref of ["C-0012", "c-0012", "12", "INV-00045", "inv-45", "45"]) {
      expect(findPortalCustomer(snap, ref, "0300 1234567")?.customer_id).toBe(
        "C-0012",
      );
    }
    expect(findPortalCustomer(snap, "C-0012", "03009999999")).toBeNull(); // someone else's phone
    expect(findPortalCustomer(snap, "INV-00046", "03001234567")).toBeNull(); // someone else's bill
    expect(findPortalCustomer(snap, "C-0012", "")).toBeNull();
    expect(findPortalCustomer(snap, "", "03001234567")).toBeNull();
  });

  it("the WhatsApp bill message carries the account link", () => {
    const s = {
      brand_name: "MS Internet",
      currency: "PKR",
      payment_accounts: "",
      payment_methods: "",
      support_whatsapp: "",
    } as never;
    const i = {
      invoice_no: "INV-00045",
      package_name: "Basic",
      amount: 1000,
      package_amount: 1000,
      extra_charges: "",
      currency: "PKR",
      period_from: "2026-03-01",
      period_to: "2026-04-01",
      due_on: "2026-03-05",
    } as never;
    const m = billMessage(
      s,
      { name: "Ali" },
      i,
      "https://x.app/bill/INV-00045?k=1",
      "https://x.app/account/C-0012?k=2",
    );
    expect(m).toContain(
      "All your bills and payments:\nhttps://x.app/account/C-0012?k=2",
    );
  });
});
