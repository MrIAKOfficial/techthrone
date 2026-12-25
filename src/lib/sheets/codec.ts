import { columnsOf, type Column, type TableDef } from "@/lib/schema";
import { isIsoDate, serialToIsoDate } from "@/lib/time";
import type { CellData, CellValue } from "./client";

export interface DataIssue {
  table: string;
  row: number; // 1-based sheet row
  column: string;
  message: string;
}

function decodeCell(col: Column<unknown>, raw: CellValue | undefined, issue: (msg: string) => void): unknown {
  const empty = raw === undefined || raw === null || raw === "";
  switch (col.kind) {
    case "text":
    case "timestamp":
      return empty ? "" : String(raw).trim();
    case "date": {
      if (empty) return "";
      if (typeof raw === "number") {
        const repaired = serialToIsoDate(raw);
        issue(`stored as a Sheets date serial (${raw}); read as ${repaired}. Re-save as text YYYY-MM-DD.`);
        return repaired;
      }
      const s = String(raw).trim();
      if (!isIsoDate(s)) {
        issue(`"${s}" is not a YYYY-MM-DD date`);
        return "";
      }
      return s;
    }
    case "int": {
      if (empty) return 0;
      const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[,\s]/g, ""));
      if (!Number.isFinite(n)) {
        issue(`"${String(raw)}" is not a number`);
        return 0;
      }
      if (!Number.isInteger(n)) {
        issue(`${n} is not a whole number of rupees; rounded`);
        return Math.round(n);
      }
      return n;
    }
    case "bool": {
      if (typeof raw === "boolean") return raw;
      if (empty) return false;
      const s = String(raw).trim().toLowerCase();
      if (["true", "yes", "1", "y"].includes(s)) return true;
      if (["false", "no", "0", "n"].includes(s)) return false;
      issue(`"${String(raw)}" is not TRUE/FALSE`);
      return false;
    }
    case "enum": {
      const s = empty ? "" : String(raw).trim().toLowerCase();
      if (col.values!.includes(s)) return s;
      if (!empty) issue(`"${String(raw)}" is not one of ${col.values!.join(", ")}`);
      return col.fallback;
    }
  }
}

/** Decode a tab's values (header row included) into typed rows. */
export function decodeTable<T>(def: TableDef, values: CellValue[][]): { rows: { rowNumber: number; data: T }[]; issues: DataIssue[] } {
  const cols = columnsOf(def);
  const rows: { rowNumber: number; data: T }[] = [];
  const issues: DataIssue[] = [];
  for (let i = 1; i < values.length; i++) {
    const raw = values[i] ?? [];
    // An unticked checkbox reads as FALSE; a row of nothing else is blank.
    if (raw.every((v) => v === "" || v === null || v === undefined || v === false)) continue;
    const rowNumber = i + 1;
    const data: Record<string, unknown> = {};
    cols.forEach((name, c) => {
      data[name] = decodeCell(def.columns[name]!, raw[c], (message) =>
        issues.push({ table: def.name, row: rowNumber, column: name, message }),
      );
    });
    rows.push({ rowNumber, data: data as T });
  }
  return { rows, issues };
}

function encodeCell(col: Column<unknown>, value: unknown): CellData {
  if (value === undefined || value === null || value === "") return {};
  switch (col.kind) {
    case "int": {
      const n = Number(value);
      if (!Number.isSafeInteger(n)) throw new Error(`Refusing to write non-integer ${String(value)} to an integer column`);
      return { userEnteredValue: { numberValue: n } };
    }
    case "bool":
      return { userEnteredValue: { boolValue: Boolean(value) } };
    case "date":
      if (!isIsoDate(value)) throw new Error(`Refusing to write ${JSON.stringify(value)} to a date column`);
      return { userEnteredValue: { stringValue: value } };
    default:
      // stringValue: Sheets stores it verbatim — no date parsing, no formula evaluation.
      return { userEnteredValue: { stringValue: String(value) } };
  }
}

export function encodeRow(def: TableDef, data: Record<string, unknown>): CellData[] {
  return columnsOf(def).map((name) => encodeCell(def.columns[name]!, data[name]));
}

export function headerRow(def: TableDef): CellData[] {
  return columnsOf(def).map((name) => ({ userEnteredValue: { stringValue: name } }));
}
