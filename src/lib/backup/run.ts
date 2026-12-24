import type { SheetsClient } from "@/lib/sheets/client";
import { a1Sheet } from "@/lib/sheets/client";
import { timestampIn } from "@/lib/time";
import { encryptBackup } from "./crypto";

export interface WorkbookDump {
  version: 1;
  spreadsheetId: string;
  takenAt: string;
  tabs: { title: string; values: unknown[][] }[];
}

/** Every tab, raw values (including _bak_ tabs). */
export async function dumpWorkbook(client: SheetsClient, tz: string, now = new Date()): Promise<WorkbookDump> {
  const meta = await client.getMetadata();
  const values = await client.batchGetValues(meta.map((m) => a1Sheet(m.title)));
  return {
    version: 1,
    spreadsheetId: client.spreadsheetId,
    takenAt: timestampIn(tz, now),
    tabs: meta.map((m, i) => ({ title: m.title, values: values[i] ?? [] })),
  };
}

export interface BackupSink {
  put(pathname: string, body: Buffer): Promise<{ url: string }>;
}

export async function runBackup(client: SheetsClient, sink: BackupSink, key: Buffer, tz: string, now = new Date()) {
  const dump = await dumpWorkbook(client, tz, now);
  const file = encryptBackup(dump, key);
  const stamp = dump.takenAt.slice(0, 19).replace(/[-:]/g, "");
  const { url } = await sink.put(`backups/techthrone-${stamp}.ttb`, file);
  return { url, bytes: file.length, tabs: dump.tabs.length, rows: dump.tabs.reduce((s, t) => s + Math.max(0, t.values.length - 1), 0) };
}
