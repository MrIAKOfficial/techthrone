import {
  SETTING_DEFAULTS,
  TABLES,
  TABLE_NAMES,
  type TableName,
  type TableRow,
} from "@/lib/schema";
import { a1Sheet, type SheetMeta, type SheetsClient } from "@/lib/sheets/client";
import { decodeTable, type DataIssue } from "@/lib/sheets/codec";

export interface Row<T> {
  rowNumber: number;
  data: T;
}

export type Tables = { [N in TableName]: Row<TableRow<N>>[] };

/** A plain-JSON view of the workbook at one moment. */
export interface Snapshot extends Tables {
  readAt: string;
  sheets: SheetMeta[];
  missingTabs: string[];
  issues: DataIssue[];
  /** False when Audit_Log was skipped (read path only). */
  includesAudit: boolean;
}

export interface LoadOptions {
  includeAudit?: boolean;
}

/** Rows not archived: archived customers and staff are kept for records but hidden from lists and counts. */
export function current<T extends { archived_on: string }>(rows: Row<T>[]): Row<T>[] {
  return rows.filter((r) => !r.data.archived_on);
}

export async function loadSnapshot(client: SheetsClient, opts: LoadOptions = {}): Promise<Snapshot> {
  const includeAudit = opts.includeAudit ?? true;
  const sheets = await client.getMetadata();
  const titles = new Set(sheets.map((s) => s.title));
  const wanted = TABLE_NAMES.filter((n) => includeAudit || n !== "audit");
  const present = wanted.filter((n) => titles.has(TABLES[n].name));
  const missingTabs = TABLE_NAMES.filter((n) => !titles.has(TABLES[n].name)).map((n) => TABLES[n].name);

  const values = await client.batchGetValues(present.map((n) => a1Sheet(TABLES[n].name)));

  const snapshot: Snapshot = {
    readAt: new Date().toISOString(),
    sheets,
    missingTabs,
    issues: [],
    includesAudit: includeAudit,
    customers: [],
    packages: [],
    invoices: [],
    payments: [],
    expenses: [],
    staff: [],
    settings: [],
    audit: [],
  };
  present.forEach((name, i) => {
    const { rows, issues } = decodeTable(TABLES[name], values[i] ?? []);
    (snapshot as unknown as Record<TableName, unknown>)[name] = rows;
    snapshot.issues.push(...issues);
  });
  return snapshot;
}

export function sheetIdOf(snapshot: Pick<Snapshot, "sheets">, title: string): number {
  const meta = snapshot.sheets.find((s) => s.title === title);
  if (!meta) throw new Error(`Tab "${title}" is missing. Run npm run setup:workbook.`);
  return meta.sheetId;
}

export interface SettingsMap {
  brand_name: string;
  brand_tagline: string;
  payment_accounts: string;
  currency: string;
  invoice_prefix: string;
  invoice_due_days: number;
  support_whatsapp: string;
  support_email: string;
  payment_methods: string;
  bill_note: string;
  app_url: string;
  [key: string]: string | number;
}

export function settingsOf(snapshot: Pick<Snapshot, "settings">): SettingsMap {
  const map: Record<string, string> = {};
  for (const [k, v] of Object.entries(SETTING_DEFAULTS)) map[k] = v.value;
  for (const { data } of snapshot.settings) if (data.key) map[data.key] = data.value;
  const due = Number.parseInt(map.invoice_due_days ?? "", 10);
  return {
    ...map,
    brand_name: map.brand_name || "TechThrone",
    currency: map.currency || "PKR",
    invoice_prefix: (map.invoice_prefix || "INV").replace(/[^A-Za-z0-9]/g, "") || "INV",
    invoice_due_days: Number.isFinite(due) && due >= 0 ? due : 3,
    app_url: (map.app_url ?? "").replace(/\/+$/, ""),
  } as SettingsMap;
}

/** Index helpers. */
export function byKey<T>(rows: Row<T>[], key: keyof T): Map<string, Row<T>> {
  const map = new Map<string, Row<T>>();
  for (const r of rows) map.set(String(r.data[key]), r);
  return map;
}

export function findRow<T>(rows: Row<T>[], key: keyof T, value: string): Row<T> | undefined {
  return rows.find((r) => String(r.data[key]) === value);
}

/** Every tab the pipeline writes to carries request_id; used for replay detection. */
export function requestIdExists(snapshot: Snapshot, requestId: string): boolean {
  for (const name of TABLE_NAMES) {
    const rows = snapshot[name] as Row<Record<string, unknown>>[];
    if (rows.some((r) => r.data.request_id === requestId)) return true;
  }
  return false;
}
