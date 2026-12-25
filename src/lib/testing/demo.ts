import { SYSTEM_ACTOR } from "@/lib/auth/permissions";
import { recordExpense, updateSettings } from "@/lib/domain/admin";
import { generateInvoice, recordPayment } from "@/lib/domain/billing";
import { createCustomer } from "@/lib/domain/customers";
import { createPackage } from "@/lib/domain/packages";
import type { KvStore } from "@/lib/kv/store";
import { executeWrite, type Operation } from "@/lib/pipeline/execute";
import type { CellValue, SheetMeta, SheetsClient, SheetsRequest } from "@/lib/sheets/client";
import { setupWorkbook } from "@/lib/sheets/setup";
import { addDays, todayIn } from "@/lib/time";
import { FakeSheetsClient } from "./fake-sheets";

/**
 * Local preview only (TECHTHRONE_DEMO=1, never in production): an in-memory
 * workbook seeded through the real pipeline, so every screen can be exercised
 * without Google credentials. Data is lost when the dev server restarts.
 */
export class DemoSheetsClient implements SheetsClient {
  readonly spreadsheetId: string;
  private readonly ready: Promise<void>;

  constructor(
    private readonly inner: FakeSheetsClient,
    kv: KvStore,
    tz: string,
    ownerEmail: string,
  ) {
    this.spreadsheetId = inner.spreadsheetId;
    this.ready = seed(inner, kv, tz, ownerEmail);
  }

  async getMetadata(): Promise<SheetMeta[]> {
    await this.ready;
    return this.inner.getMetadata();
  }
  async batchGetValues(ranges: string[]): Promise<CellValue[][][]> {
    await this.ready;
    return this.inner.batchGetValues(ranges);
  }
  async batchUpdate(requests: SheetsRequest[]): Promise<void> {
    await this.ready;
    return this.inner.batchUpdate(requests);
  }
}

async function seed(sheets: FakeSheetsClient, kv: KvStore, tz: string, ownerEmail: string) {
  await setupWorkbook(sheets, { tz, ownerEmail, ownerName: "Demo Owner" });
  let n = 0;
  const run = <I, R>(operation: Operation<I, R>, input: unknown) =>
    executeWrite({ sheets, kv, tz, log: { warn: () => {}, error: console.error, info: () => {} } }, { operation, input, actor: SYSTEM_ACTOR, requestId: `demo-seed-${String(++n).padStart(4, "0")}` }).then((r) => r.result);

  const today = todayIn(tz);
  await run(updateSettings, {
    values: {
      payment_accounts: "Easypaisa | Demo Owner | 03001234567\nJazzCash | Demo Owner | 03011234567\nMeezan Bank | Demo Owner | 00300110100000",
      support_whatsapp: "923001234567",
    },
  });
  const fiber = (await run(createPackage, { package_name: "Fiber 20 Mbps", speed: "20 Mbps", base_price: 1800, sell_price: 2500, duration_days: 30, billing_cycle: "monthly", parent_company: "Nayatel" })).package;
  const wifi = (await run(createPackage, { package_name: "Wireless 8 Mbps", speed: "8 Mbps", base_price: 1000, sell_price: 1500, duration_days: 30, billing_cycle: "monthly", parent_company: "PTCL" })).package;
  await run(createPackage, { package_name: "Fiber 50 Mbps", speed: "50 Mbps", base_price: 3200, sell_price: 4200, duration_days: 30, billing_cycle: "monthly", parent_company: "Nayatel" });

  const people: [string, string, string, number | null][] = [
    ["Ali Khan", "03001234567", fiber.package_id, 20],
    ["Bilal Ahmed", "03011234567", wifi.package_id, 1],
    ["Sana Tariq", "03021234567", fiber.package_id, 3],
    ["Usman Raza", "03031234567", wifi.package_id, 6],
    ["Hina Malik", "03041234567", fiber.package_id, -4],
    ["Zain Abbas", "03051234567", wifi.package_id, 0],
    ["Ayesha Noor", "03061234567", fiber.package_id, 14],
    ["Faisal Iqbal", "03071234567", wifi.package_id, null],
  ];
  for (const [name, wa, pkg, left] of people) {
    const { customer } = await run(createCustomer, {
      name,
      whatsapp: wa,
      package_id: pkg,
      area: ["Gulberg", "DHA", "Johar Town", "Model Town"][name.length % 4],
      ...(left === null ? {} : { activated_on: addDays(today, left - 30), expires_on: addDays(today, left) }),
    });
    if (left !== null && left > 10) await run(recordPayment, { customer_id: customer.customer_id, method: "easypaisa" });
    if (left !== null && left <= 3) await run(generateInvoice, { customer_id: customer.customer_id });
  }
  await run(recordExpense, { date: today, category: "parent_company", parent_company: "Nayatel", amount: 9000 });
}
