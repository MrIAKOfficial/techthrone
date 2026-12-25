import { randomInt } from "node:crypto";
import { AuditLog, SETTING_DEFAULTS, Settings, Staff, TABLES, TABLE_NAMES, columnsOf, type TableDef } from "@/lib/schema";
import { timestampIn, todayIn } from "@/lib/time";
import { a1Sheet, type CellValue, type SheetsClient, type SheetsRequest } from "./client";
import { encodeRow } from "./codec";
import { nextId } from "@/lib/ids";

export interface SetupOptions {
  tz: string;
  ownerEmail?: string;
  ownerName?: string;
  now?: Date;
  dryRun?: boolean;
}

export interface SetupReport {
  createdTabs: string[];
  headersWritten: string[];
  headerProblems: string[];
  seededSettings: string[];
  ownerAdded: string | null;
  requests: number;
}

/**
 * Creates missing tabs, writes headers, applies dropdown validation and text
 * formatting, seeds Settings and optionally the first owner. Safe to re-run:
 * it never rewrites or deletes an existing data row. All changes go in one
 * atomic batchUpdate.
 */
export async function setupWorkbook(client: SheetsClient, opts: SetupOptions): Promise<SetupReport> {
  const now = opts.now ?? new Date();
  const meta = await client.getMetadata();
  const byTitle = new Map(meta.map((m) => [m.title, m]));
  const usedIds = new Set(meta.map((m) => m.sheetId));

  const existing = TABLE_NAMES.filter((n) => byTitle.has(TABLES[n].name));
  const values = await client.batchGetValues(existing.map((n) => a1Sheet(TABLES[n].name)));
  const valuesOf = new Map<string, CellValue[][]>(existing.map((n, i) => [TABLES[n].name, values[i] ?? []]));

  const report: SetupReport = { createdTabs: [], headersWritten: [], headerProblems: [], seededSettings: [], ownerAdded: null, requests: 0 };
  const requests: SheetsRequest[] = [];
  const sheetIdFor = new Map<string, number>();

  for (const name of TABLE_NAMES) {
    const def: TableDef = TABLES[name];
    const cols = columnsOf(def);
    let sheetId = byTitle.get(def.name)?.sheetId;
    if (sheetId === undefined) {
      do sheetId = randomInt(1, 2 ** 31 - 1);
      while (usedIds.has(sheetId));
      usedIds.add(sheetId);
      requests.push({
        addSheet: {
          properties: { sheetId, title: def.name, gridProperties: { frozenRowCount: 1, columnCount: Math.max(26, cols.length) } },
        },
      });
      report.createdTabs.push(def.name);
    } else {
      requests.push({
        updateSheetProperties: {
          properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
          fields: "gridProperties.frozenRowCount",
        },
      });
    }
    sheetIdFor.set(def.name, sheetId);

    // Header row: write if empty; extend if the schema gained trailing columns; never reorder.
    const header = (valuesOf.get(def.name)?.[0] ?? []).map((v) => String(v ?? "").trim());
    const firstDiff = cols.findIndex((c, i) => header[i] !== undefined && header[i] !== "" && header[i] !== c);
    if (firstDiff !== -1) {
      report.headerProblems.push(
        `${def.name}: column ${firstDiff + 1} is "${header[firstDiff]}", expected "${cols[firstDiff]}". Fix the header by hand; data is addressed by position.`,
      );
    } else if (header.filter(Boolean).length < cols.length) {
      requests.push({
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          rows: [{ values: cols.map((c) => ({ userEnteredValue: { stringValue: c } })) }],
          fields: "userEnteredValue",
        },
      });
      requests.push({
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: { userEnteredFormat: { textFormat: { bold: true } } },
          fields: "userEnteredFormat.textFormat.bold",
        },
      });
      report.headersWritten.push(def.name);
    }

    // Per-column formatting and validation, rows 2..end. Format-only: values are untouched.
    cols.forEach((c, i) => {
      const column = def.columns[c]!;
      const range = { sheetId: sheetId!, startRowIndex: 1, startColumnIndex: i, endColumnIndex: i + 1 };
      if (column.kind === "enum") {
        requests.push({
          setDataValidation: {
            range,
            rule: {
              condition: { type: "ONE_OF_LIST", values: column.values!.map((v) => ({ userEnteredValue: v })) },
              strict: true,
              showCustomUi: true,
            },
          },
        });
      } else if (column.kind === "bool") {
        // No checkboxes: Sheets fills every empty checkbox cell with FALSE, so a
        // whole column of them makes ~1000 blank rows count as data and pushes
        // appended rows below them. Clear any that an older setup added.
        requests.push({ setDataValidation: { range } });
      }
      if (column.kind === "int") {
        requests.push({
          repeatCell: { range, cell: { userEnteredFormat: { numberFormat: { type: "NUMBER", pattern: "0" } } }, fields: "userEnteredFormat.numberFormat" },
        });
      } else if (column.kind !== "bool") {
        // Plain text so a human typing 2026-01-31 or 03001234567 is not converted.
        requests.push({
          repeatCell: { range, cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } }, fields: "userEnteredFormat.numberFormat" },
        });
      }
    });
  }

  const requestId = `setup-${now.getTime()}`;
  const ts = timestampIn(opts.tz, now);
  const today = todayIn(opts.tz, now);
  const auditRows: Record<string, unknown>[] = [];
  const existingAuditIds = (valuesOf.get(AuditLog.name) ?? []).slice(1).map((r) => String(r[0] ?? ""));
  const audit = (action: string, targetType: string, targetId: string, after: unknown) => {
    const id = nextId(AuditLog, [...existingAuditIds, ...auditRows.map((r) => String(r.audit_id))]);
    auditRows.push({
      audit_id: id,
      timestamp: ts,
      actor_id: "system",
      actor_role: "system",
      action,
      target_type: targetType,
      target_id: targetId,
      before_json: "",
      after_json: JSON.stringify(after),
      reason: "setup-workbook",
      ip_hash: "",
      request_id: requestId,
    });
  };

  // Seed Settings keys that are missing.
  const settingKeys = new Set((valuesOf.get(Settings.name) ?? []).slice(1).map((r) => String(r[0] ?? "").trim()));
  const newSettings = Object.entries(SETTING_DEFAULTS).filter(([k]) => !settingKeys.has(k));
  if (newSettings.length) {
    requests.push({
      appendCells: {
        sheetId: sheetIdFor.get(Settings.name)!,
        rows: newSettings.map(([key, { value, description }]) => ({ values: encodeRow(Settings, { key, value, description }) })),
        fields: "userEnteredValue",
      },
    });
    for (const [key, { value }] of newSettings) audit("settings.seed", "setting", key, { key, value });
    report.seededSettings = newSettings.map(([k]) => k);
  }

  // First owner.
  if (opts.ownerEmail) {
    const email = opts.ownerEmail.trim().toLowerCase();
    const staffRows = (valuesOf.get(Staff.name) ?? []).slice(1);
    const emailCol = columnsOf(Staff).indexOf("email");
    const already = staffRows.some((r) => String(r[emailCol] ?? "").trim().toLowerCase() === email);
    if (!already) {
      const staffId = nextId(Staff, staffRows.map((r) => String(r[0] ?? "")));
      const row = { staff_id: staffId, email, name: opts.ownerName ?? "Owner", role: "owner", status: "active", added_on: today, notes: "", request_id: requestId };
      requests.push({ appendCells: { sheetId: sheetIdFor.get(Staff.name)!, rows: [{ values: encodeRow(Staff, row) }], fields: "userEnteredValue" } });
      audit("staff.bootstrap", "staff", staffId, row);
      report.ownerAdded = email;
    }
  }

  if (auditRows.length) {
    requests.push({
      appendCells: {
        sheetId: sheetIdFor.get(AuditLog.name)!,
        rows: auditRows.map((r) => ({ values: encodeRow(AuditLog, r) })),
        fields: "userEnteredValue",
      },
    });
  }

  report.requests = requests.length;
  if (!opts.dryRun) await client.batchUpdate(requests);
  return report;
}
