import { randomInt } from "node:crypto";
import { nextId as computeNextId } from "@/lib/ids";
import { TABLES, type TableName, type TableRow } from "@/lib/schema";
import type { CellData, SheetsRequest } from "@/lib/sheets/client";
import { encodeRow } from "@/lib/sheets/codec";
import { sheetIdOf, type Row, type Snapshot } from "@/lib/snapshot";
import { timestampIn } from "@/lib/time";
import type { Actor } from "@/lib/auth/permissions";

const MAX_CELL = 45_000; // Google's hard limit is 50,000 characters per cell.

function json(value: unknown): string {
  if (value === undefined || value === null) return "";
  const s = JSON.stringify(value);
  return s.length > MAX_CELL ? `${s.slice(0, MAX_CELL)}â€¦(truncated)` : s;
}

export interface AuditInput {
  action: string;
  targetType: string;
  targetId: string;
  before?: unknown;
  after?: unknown;
  reason?: string;
}

interface Update {
  table: TableName;
  rowNumber: number;
  data: Record<string, unknown>;
}

/**
 * Collects every change an operation wants to make. Nothing touches the sheet
 * until the pipeline turns this into one batchUpdate.
 */
export class Transaction {
  private readonly inserts = new Map<TableName, Record<string, unknown>[]>();
  private readonly updates = new Map<string, Update>();
  private readonly removals: { table: TableName; rowNumber: number }[] = [];
  private readonly newSheets: { title: string; rows: CellData[][] }[] = [];
  private auditCount = 0;

  constructor(
    readonly snapshot: Snapshot,
    readonly ctx: { actor: Actor; requestId: string; tz: string; now: Date; ipHash: string },
  ) {}

  /** Next ID for a table, counting rows already queued in this transaction. */
  nextId(table: TableName, prefixOverride?: string): string {
    const def = TABLES[table];
    const existing = [
      ...(this.snapshot[table] as Row<Record<string, unknown>>[]).map((r) => String(r.data[def.key] ?? "")),
      ...(this.inserts.get(table) ?? []).map((r) => String(r[def.key] ?? "")),
    ];
    return computeNextId(def, existing, prefixOverride);
  }

  insert<N extends TableName>(table: N, data: Omit<TableRow<N>, "request_id"> & { request_id?: string }): TableRow<N> {
    // Settings has no request_id column; encodeRow ignores keys outside the schema.
    const row = { ...data, request_id: this.ctx.requestId } as Record<string, unknown>;
    const list = this.inserts.get(table) ?? [];
    list.push(row);
    this.inserts.set(table, list);
    return row as TableRow<N>;
  }

  /** Rewrites the whole row. Refused on append-only tables. */
  update<N extends TableName>(table: N, row: Row<TableRow<N>>, next: TableRow<N>): TableRow<N> {
    if (TABLES[table].appendOnly) throw new Error(`${TABLES[table].name} is append-only; write a new row instead`);
    const data = { ...next, request_id: this.ctx.requestId } as Record<string, unknown>;
    this.updates.set(`${table}:${row.rowNumber}`, { table, rowNumber: row.rowNumber, data });
    return data as TableRow<N>;
  }

  /** Deletes a row (import rollback only). Refused on append-only tables. */
  remove<N extends TableName>(table: N, row: Row<TableRow<N>>): void {
    if (TABLES[table].appendOnly) throw new Error(`${TABLES[table].name} is append-only; rows are never deleted`);
    this.updates.delete(`${table}:${row.rowNumber}`);
    this.removals.push({ table, rowNumber: row.rowNumber });
  }

  /** Creates a new tab (e.g. an import backup) in the same atomic write. */
  addSheet(title: string, rows: CellData[][]): void {
    if (this.snapshot.sheets.some((s) => s.title === title) || this.newSheets.some((s) => s.title === title)) {
      throw new Error(`A tab named ${title} already exists`);
    }
    this.newSheets.push({ title, rows });
  }

  audit(entry: AuditInput): void {
    const { actor, requestId, tz, now, ipHash } = this.ctx;
    this.insert("audit", {
      audit_id: this.nextId("audit"),
      timestamp: timestampIn(tz, now),
      actor_id: actor.staffId,
      actor_role: actor.role,
      action: entry.action,
      target_type: entry.targetType,
      target_id: entry.targetId,
      before_json: json(entry.before),
      after_json: json(entry.after),
      reason: entry.reason ?? "",
      ip_hash: ipHash,
      request_id: requestId,
    });
    this.auditCount++;
  }

  get hasChanges(): boolean {
    const nonAudit = [...this.inserts.entries()].some(([t, rows]) => t !== "audit" && rows.length > 0);
    return nonAudit || this.updates.size > 0 || this.removals.length > 0 || this.newSheets.length > 0;
  }

  get hasAudit(): boolean {
    return this.auditCount > 0;
  }

  get isEmpty(): boolean {
    return !this.hasChanges && !this.hasAudit;
  }

  /** Summary for logs and tests. */
  get counts() {
    return {
      inserts: Object.fromEntries([...this.inserts].map(([t, r]) => [t, r.length])),
      updates: this.updates.size,
      removals: this.removals.length,
      sheets: this.newSheets.length,
    };
  }

  /**
   * Order: new tabs, row updates (by current row numbers), appends, then row
   * deletions bottom-up so earlier deletes never shift a later target.
   */
  toRequests(): SheetsRequest[] {
    const requests: SheetsRequest[] = [];
    const usedIds = new Set(this.snapshot.sheets.map((s) => s.sheetId));

    for (const sheet of this.newSheets) {
      let sheetId: number;
      do sheetId = randomInt(1, 2 ** 31 - 1);
      while (usedIds.has(sheetId));
      usedIds.add(sheetId);
      requests.push({
        addSheet: {
          properties: {
            sheetId,
            title: sheet.title,
            gridProperties: { rowCount: Math.max(sheet.rows.length + 10, 100), columnCount: 26, frozenRowCount: 1 },
          },
        },
      });
      if (sheet.rows.length) {
        requests.push({
          updateCells: {
            start: { sheetId, rowIndex: 0, columnIndex: 0 },
            rows: sheet.rows.map((values) => ({ values })),
            fields: "userEnteredValue",
          },
        });
      }
    }

    for (const u of this.updates.values()) {
      const def = TABLES[u.table];
      requests.push({
        updateCells: {
          start: { sheetId: sheetIdOf(this.snapshot, def.name), rowIndex: u.rowNumber - 1, columnIndex: 0 },
          rows: [{ values: encodeRow(def, u.data) }],
          fields: "userEnteredValue",
        },
      });
    }

    // Audit rows last among appends: they describe everything before them.
    const tables = [...this.inserts.keys()].sort((a, b) => (a === "audit" ? 1 : 0) - (b === "audit" ? 1 : 0));
    for (const table of tables) {
      const rows = this.inserts.get(table)!;
      if (!rows.length) continue;
      const def = TABLES[table];
      requests.push({
        appendCells: {
          sheetId: sheetIdOf(this.snapshot, def.name),
          rows: rows.map((r) => ({ values: encodeRow(def, r) })),
          fields: "userEnteredValue",
        },
      });
    }

    const removals = [...this.removals].sort((a, b) => b.rowNumber - a.rowNumber);
    for (const r of removals) {
      requests.push({
        deleteDimension: {
          range: {
            sheetId: sheetIdOf(this.snapshot, TABLES[r.table].name),
            dimension: "ROWS",
            startIndex: r.rowNumber - 1,
            endIndex: r.rowNumber,
          },
        },
      });
    }
    return requests;
  }
}
