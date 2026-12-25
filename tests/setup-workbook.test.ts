import { describe, expect, it } from "vitest";
import { FakeSheetsClient } from "@/lib/testing/fake-sheets";
import { setupWorkbook } from "@/lib/sheets/setup";
import { TABLES, columnsOf } from "@/lib/schema";
import { loadSnapshot } from "@/lib/snapshot";

describe("setup-workbook", () => {
  it("creates every tab with headers, seeds settings and the owner", async () => {
    const client = new FakeSheetsClient();
    const report = await setupWorkbook(client, { tz: "Asia/Karachi", ownerEmail: "Owner@Example.com" });
    expect(report.createdTabs).toHaveLength(Object.keys(TABLES).length);
    for (const def of Object.values(TABLES)) {
      expect(client.values(def.name)[0]).toEqual(columnsOf(def));
    }
    const snap = await loadSnapshot(client);
    expect(snap.missingTabs).toEqual([]);
    expect(snap.settings.map((s) => s.data.key)).toContain("invoice_prefix");
    expect(snap.staff[0]!.data).toMatchObject({ email: "owner@example.com", role: "owner", status: "active" });
    expect(snap.audit.length).toBeGreaterThan(0);
  });

  it("adds no checkbox validation (it would fill ~1000 rows with FALSE)", async () => {
    const client = new FakeSheetsClient();
    await setupWorkbook(client, { tz: "Asia/Karachi", ownerEmail: "owner@example.com" });
    const all = Object.values(TABLES).flatMap((d) => client.sheet(d.name)!.validations) as { rule?: { condition: { type: string } } }[];
    expect(all.some((v) => v.rule?.condition.type === "BOOLEAN")).toBe(false);
    // The bool column gets a rule-less request, which clears an older checkbox.
    expect(client.sheet("Packages")!.validations.some((v) => !(v as { rule?: unknown }).rule)).toBe(true);
  });

  it("is safe to re-run and never touches data rows", async () => {
    const client = new FakeSheetsClient();
    await setupWorkbook(client, { tz: "Asia/Karachi", ownerEmail: "o@example.com" });
    client.setCell("Customers", 1, 0, "C-0001");
    client.setCell("Customers", 1, 1, "Existing");
    client.setCell("Settings", 1, 1, "Custom Brand");
    const before = JSON.stringify(client.values("Customers"));
    const report = await setupWorkbook(client, { tz: "Asia/Karachi", ownerEmail: "o@example.com" });
    expect(report.createdTabs).toEqual([]);
    expect(report.headersWritten).toEqual([]);
    expect(report.seededSettings).toEqual([]);
    expect(report.ownerAdded).toBeNull();
    expect(JSON.stringify(client.values("Customers"))).toBe(before);
    expect(client.values("Settings")[1]![1]).toBe("Custom Brand");
  });

  it("reports a reordered header instead of rewriting it", async () => {
    const client = new FakeSheetsClient();
    client.addSheet("Packages", [["package_name", "package_id"]]);
    const report = await setupWorkbook(client, { tz: "Asia/Karachi" });
    expect(report.headerProblems[0]).toMatch(/Packages/);
    expect(client.values("Packages")[0]).toEqual(["package_name", "package_id"]);
  });
});
