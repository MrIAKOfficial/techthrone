import { describe, expect, it } from "vitest";
import { _internal } from "@/lib/env";
import { addDays, daysBetween, isIsoDate, monthBounds, serialToIsoDate, timestampIn, todayIn } from "@/lib/time";
import { normaliseWhatsapp } from "@/lib/format";
import { nextId } from "@/lib/ids";
import { Customers, Packages, columnLetter } from "@/lib/schema";
import { decodeTable, encodeRow } from "@/lib/sheets/codec";

describe("env", () => {
  it("normalises a mangled private key", () => {
    const raw = '"-----BEGIN PRIVATE KEY-----\\nABC\\n-----END PRIVATE KEY-----\\n"';
    expect(_internal.normalisePrivateKey(raw)).toBe("-----BEGIN PRIVATE KEY-----\nABC\n-----END PRIVATE KEY-----\n");
  });
});

describe("dates", () => {
  it("computes today in Asia/Karachi, not UTC", () => {
    // 20:30 UTC on Jan 31 is 01:30 on Feb 1 in Karachi.
    const now = new Date("2026-01-31T20:30:00Z");
    expect(todayIn("UTC", now)).toBe("2026-01-31");
    expect(todayIn("Asia/Karachi", now)).toBe("2026-02-01");
  });

  it("does date arithmetic on plain dates", () => {
    expect(addDays("2026-02-25", 30)).toBe("2026-03-27");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
    expect(daysBetween("2026-01-01", "2026-01-31")).toBe(30);
    expect(daysBetween("2026-01-31", "2026-01-01")).toBe(-30);
    expect(monthBounds("2026-02")).toEqual({ first: "2026-02-01", last: "2026-02-28" });
  });

  it("validates YYYY-MM-DD strictly", () => {
    expect(isIsoDate("2026-02-29")).toBe(false);
    expect(isIsoDate("2026-2-1")).toBe(false);
    expect(isIsoDate("2028-02-29")).toBe(true);
  });

  it("writes timestamps with the business offset", () => {
    expect(timestampIn("Asia/Karachi", new Date("2026-12-24T13:05:09Z"))).toBe("2026-12-24T18:05:09+05:00");
  });

  it("repairs Sheets date serials", () => {
    expect(serialToIsoDate(46022)).toBe("2025-12-31");
  });
});

describe("whatsapp", () => {
  it.each([
    ["03001234567", "923001234567"],
    ["+92 300 1234567", "923001234567"],
    ["0092-300-1234567", "923001234567"],
    ["3001234567", "923001234567"],
    ["923001234567", "923001234567"],
  ])("%s → %s", (input, out) => expect(normaliseWhatsapp(input)).toBe(out));

  it("rejects unusable numbers", () => {
    expect(normaliseWhatsapp("12345")).toBeNull();
    expect(normaliseWhatsapp("0300123")).toBeNull();
    expect(normaliseWhatsapp("")).toBeNull();
  });
});

describe("ids", () => {
  it("increments past the max suffix, never row number", () => {
    expect(nextId(Customers, ["C-0001", "C-0009", "C-0003"])).toBe("C-0010");
    expect(nextId(Customers, [])).toBe("C-0001");
    expect(nextId({ idPad: 5 }, ["INV-00041"], "INV-")).toBe("INV-00042");
  });
  it("letters columns", () => {
    expect(columnLetter(0)).toBe("A");
    expect(columnLetter(25)).toBe("Z");
    expect(columnLetter(26)).toBe("AA");
  });
});

describe("codec", () => {
  it("round-trips a row and writes text as stringValue", () => {
    const row = { package_id: "PKG-001", package_name: "10 Mbps", speed: "10", base_price: 1500, sell_price: 2000, duration_days: 30, is_active: true, parent_company: "Nayatel", notes: "", request_id: "r1" };
    const cells = encodeRow(Packages, row);
    expect(cells[0]).toEqual({ userEnteredValue: { stringValue: "PKG-001" } });
    expect(cells[3]).toEqual({ userEnteredValue: { numberValue: 1500 } });
    expect(cells[6]).toEqual({ userEnteredValue: { boolValue: true } });
    expect(cells[8]).toEqual({});
  });

  it("refuses floats in money columns", () => {
    expect(() => encodeRow(Packages, { base_price: 10.5 })).toThrow(/non-integer/);
  });

  it("decodes leniently and reports issues", () => {
    const values = [
      ["customer_id"],
      ["C-0001", "Ali", "923001234567", "", "", "", "PKG-001", "", "", 46022, "PAID", "", "weird"],
      [],
    ];
    const { rows, issues } = decodeTable<Record<string, unknown>>(Customers, values);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.rowNumber).toBe(2);
    expect(rows[0]!.data.expires_on).toBe("2025-12-31");
    expect(rows[0]!.data.bill_status).toBe("paid");
    expect(rows[0]!.data.account_status).toBe("active");
    expect(issues.map((i) => i.column).sort()).toEqual(["account_status", "expires_on"]);
  });

  it("treats a row holding only an unticked checkbox (FALSE) as blank", () => {
    const header = Object.keys(Packages.columns);
    const falseOnly = header.map((c) => (c === "is_active" ? false : ""));
    const real = header.map((c) => (c === "package_id" ? "PKG-001" : c === "package_name" ? "Basic" : c === "is_active" ? false : ""));
    const { rows } = decodeTable<Record<string, unknown>>(Packages, [header, falseOnly, falseOnly, real]);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.rowNumber).toBe(4);
    expect(rows[0]!.data.is_active).toBe(false);
  });
});
