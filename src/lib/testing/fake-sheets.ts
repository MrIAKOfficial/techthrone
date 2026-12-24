import type { CellData, CellValue, SheetMeta, SheetsClient, SheetsRequest } from "@/lib/sheets/client";

interface FakeSheet {
  sheetId: number;
  title: string;
  rows: CellValue[][];
  frozenRowCount: number;
  validations: unknown[];
}

function cellToValue(cell: CellData): CellValue {
  const v = cell.userEnteredValue;
  if (!v) return "";
  if ("stringValue" in v) return v.stringValue;
  if ("numberValue" in v) return v.numberValue;
  return v.boolValue;
}

function trimRow(row: CellValue[]): CellValue[] {
  const out = [...row];
  while (out.length && out[out.length - 1] === "") out.pop();
  return out;
}

/**
 * In-memory Google Sheets. batchUpdate is atomic: requests apply to a copy,
 * which replaces the state only if every request succeeds — the same
 * all-or-nothing contract the real API gives.
 */
export class FakeSheetsClient implements SheetsClient {
  readonly spreadsheetId = "fake-spreadsheet-id-0000000000";
  private sheets: FakeSheet[] = [];
  private nextSheetId = 1000;
  /** Every successful batchUpdate, for assertions. */
  readonly commits: SheetsRequest[][] = [];
  readCount = 0;
  /** Simulated latency per call, to exercise lock contention. */
  latencyMs = 0;
  /** Throw on the next batchUpdate (once). */
  failNextUpdate: Error | null = null;

  private async delay() {
    if (this.latencyMs > 0) await new Promise((r) => setTimeout(r, this.latencyMs));
  }

  addSheet(title: string, rows: CellValue[][] = []): number {
    const sheetId = this.nextSheetId++;
    this.sheets.push({ sheetId, title, rows: rows.map((r) => [...r]), frozenRowCount: 0, validations: [] });
    return sheetId;
  }

  sheet(title: string): FakeSheet | undefined {
    return this.sheets.find((s) => s.title === title);
  }

  /** Raw values of a tab, header included. */
  values(title: string): CellValue[][] {
    return (this.sheet(title)?.rows ?? []).map((r) => trimRow(r));
  }

  setCell(title: string, rowIndex: number, colIndex: number, value: CellValue) {
    const sheet = this.sheet(title);
    if (!sheet) throw new Error(`no sheet ${title}`);
    while (sheet.rows.length <= rowIndex) sheet.rows.push([]);
    const row = sheet.rows[rowIndex]!;
    while (row.length <= colIndex) row.push("");
    row[colIndex] = value;
  }

  async getMetadata(): Promise<SheetMeta[]> {
    await this.delay();
    return this.sheets.map((s) => ({
      sheetId: s.sheetId,
      title: s.title,
      rowCount: Math.max(1000, s.rows.length),
      columnCount: 26,
    }));
  }

  async batchGetValues(ranges: string[]): Promise<CellValue[][][]> {
    await this.delay();
    this.readCount++;
    return ranges.map((range) => {
      const title = range.replace(/^'(.*)'$/, "$1").replace(/''/g, "'");
      const sheet = this.sheet(title);
      if (!sheet) throw new Error(`Unable to parse range: ${range}`);
      return sheet.rows.map((r) => trimRow(r));
    });
  }

  async batchUpdate(requests: SheetsRequest[]): Promise<void> {
    await this.delay();
    if (this.failNextUpdate) {
      const err = this.failNextUpdate;
      this.failNextUpdate = null;
      throw err;
    }
    const draft: FakeSheet[] = structuredClone(this.sheets);
    let nextSheetId = this.nextSheetId;
    const find = (id: number) => {
      const s = draft.find((x) => x.sheetId === id);
      if (!s) throw new Error(`No grid with id: ${id}`);
      return s;
    };
    for (const req of requests) {
      if ("appendCells" in req) {
        const s = find(req.appendCells.sheetId);
        let last = s.rows.length;
        while (last > 0 && trimRow(s.rows[last - 1]!).length === 0) last--;
        s.rows.splice(last, s.rows.length - last, ...req.appendCells.rows.map((r) => r.values.map(cellToValue)));
      } else if ("updateCells" in req) {
        const { start, rows } = req.updateCells;
        const s = find(start.sheetId);
        rows.forEach((r, i) => {
          const idx = start.rowIndex + i;
          while (s.rows.length <= idx) s.rows.push([]);
          const target = s.rows[idx]!;
          r.values.forEach((cell, c) => {
            const ci = start.columnIndex + c;
            while (target.length <= ci) target.push("");
            target[ci] = cellToValue(cell);
          });
        });
      } else if ("deleteDimension" in req) {
        const { sheetId, startIndex, endIndex } = req.deleteDimension.range;
        find(sheetId).rows.splice(startIndex, endIndex - startIndex);
      } else if ("addSheet" in req) {
        const { title, sheetId } = req.addSheet.properties;
        if (draft.some((s) => s.title === title)) throw new Error(`A sheet with the name "${title}" already exists`);
        const id = sheetId ?? nextSheetId++;
        if (draft.some((s) => s.sheetId === id)) throw new Error(`sheetId ${id} already exists`);
        nextSheetId = Math.max(nextSheetId, id + 1);
        draft.push({ sheetId: id, title, rows: [], frozenRowCount: req.addSheet.properties.gridProperties?.frozenRowCount ?? 0, validations: [] });
      } else if ("updateSheetProperties" in req) {
        find(req.updateSheetProperties.properties.sheetId).frozenRowCount =
          req.updateSheetProperties.properties.gridProperties.frozenRowCount;
      } else if ("setDataValidation" in req) {
        find(req.setDataValidation.range.sheetId).validations.push(req.setDataValidation);
      } else if ("repeatCell" in req) {
        find(req.repeatCell.range.sheetId);
      } else {
        throw new Error(`FakeSheetsClient: unsupported request ${JSON.stringify(req)}`);
      }
    }
    this.sheets = draft;
    this.nextSheetId = nextSheetId;
    this.commits.push(requests);
  }
}
