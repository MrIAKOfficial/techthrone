import { JWT } from "google-auth-library";

/**
 * Hand-rolled Google Sheets REST client. Deliberately not the `googleapis`
 * SDK (see brief §15). Only the handful of endpoints this app needs.
 */

export type CellValue = string | number | boolean;

export interface CellData {
  userEnteredValue?: { stringValue: string } | { numberValue: number } | { boolValue: boolean };
}

export interface RowData {
  values: CellData[];
}

export interface GridRange {
  sheetId: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
}

/** The subset of batchUpdate requests this app issues. */
export type SheetsRequest =
  | { appendCells: { sheetId: number; rows: RowData[]; fields: "userEnteredValue" } }
  | {
      updateCells: {
        start: { sheetId: number; rowIndex: number; columnIndex: number };
        rows: RowData[];
        fields: "userEnteredValue";
      };
    }
  | { deleteDimension: { range: { sheetId: number; dimension: "ROWS"; startIndex: number; endIndex: number } } }
  | {
      addSheet: {
        properties: {
          sheetId?: number;
          title: string;
          gridProperties?: { rowCount?: number; columnCount?: number; frozenRowCount?: number };
        };
      };
    }
  | {
      updateSheetProperties: {
        properties: { sheetId: number; gridProperties: { frozenRowCount: number } };
        fields: "gridProperties.frozenRowCount";
      };
    }
  | {
      setDataValidation: {
        range: GridRange;
        /** Omitted: clears any validation on the range. */
        rule?: {
          condition: { type: "ONE_OF_LIST"; values: { userEnteredValue: string }[] };
          strict: boolean;
          showCustomUi: boolean;
        };
      };
    }
  | {
      repeatCell: {
        range: GridRange;
        cell: { userEnteredFormat: { numberFormat?: { type: "TEXT" | "NUMBER"; pattern?: string }; textFormat?: { bold: boolean } } };
        fields: string;
      };
    };

export interface SheetMeta {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
}

export interface SheetsClient {
  readonly spreadsheetId: string;
  getMetadata(): Promise<SheetMeta[]>;
  /** Values for each range, read with UNFORMATTED_VALUE. Missing ranges → []. */
  batchGetValues(ranges: string[]): Promise<CellValue[][][]>;
  /** Atomic: Google applies all requests or none. */
  batchUpdate(requests: SheetsRequest[]): Promise<void>;
}

export class SheetsApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly body: string,
  ) {
    super(message);
    this.name = "SheetsApiError";
  }
}

const BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const SCOPE = "https://www.googleapis.com/auth/spreadsheets";

export interface RestClientOptions {
  spreadsheetId: string;
  serviceAccountEmail: string;
  privateKey: string;
  maxAttempts?: number;
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Quote a tab title for A1 notation. */
export function a1Sheet(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

export class RestSheetsClient implements SheetsClient {
  readonly spreadsheetId: string;
  private readonly jwt: JWT;
  private readonly maxAttempts: number;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(opts: RestClientOptions) {
    this.spreadsheetId = opts.spreadsheetId;
    this.jwt = new JWT({ email: opts.serviceAccountEmail, key: opts.privateKey, scopes: [SCOPE] });
    this.maxAttempts = opts.maxAttempts ?? 5;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.sleep = opts.sleep ?? defaultSleep;
  }

  private async token(): Promise<string> {
    const { token } = await this.jwt.getAccessToken();
    if (!token) throw new SheetsApiError("Could not obtain a Google access token", 401, "");
    return token;
  }

  /**
   * Reads retry 429, 5xx and network errors with exponential backoff + jitter.
   *
   * Writes retry only 429 (rejected before anything is applied). A 5xx or a
   * network error on batchUpdate is ambiguous — Google may have applied it —
   * so it is surfaced as-is and the pipeline settles it by re-reading the
   * workbook under the lock and looking for the request_id.
   */
  private async request<T>(method: "GET" | "POST", url: string, body?: unknown, opts: { write?: boolean } = {}): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      let sent = false;
      try {
        const token = await this.token();
        sent = true;
        const res = await this.fetchImpl(url, {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body ? { "Content-Type": "application/json" } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          cache: "no-store",
        });
        if (res.ok) return (await res.json()) as T;
        const text = await res.text();
        const retryable = res.status === 429 || (!opts.write && res.status >= 500);
        lastError = new SheetsApiError(describeError(res.status, text), res.status, text);
        if (!retryable) throw lastError;
      } catch (err) {
        if (err instanceof SheetsApiError) {
          if (!(err.status === 429 || (!opts.write && err.status >= 500))) throw err;
        } else if (opts.write && sent) {
          // Network failure after the request may have reached Google: ambiguous.
          throw new SheetsApiError(`Google Sheets write outcome unknown: ${err instanceof Error ? err.message : String(err)}`, 0, "");
        }
        lastError = err;
      }
      if (attempt < this.maxAttempts) {
        const backoff = Math.min(8000, 250 * 2 ** (attempt - 1));
        await this.sleep(backoff + Math.floor(Math.random() * 250));
      }
    }
    throw lastError instanceof Error ? lastError : new Error(String(lastError));
  }

  async getMetadata(): Promise<SheetMeta[]> {
    const url = `${BASE}/${encodeURIComponent(this.spreadsheetId)}?fields=${encodeURIComponent(
      "sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))",
    )}`;
    const data = await this.request<{
      sheets?: { properties: { sheetId: number; title: string; gridProperties?: { rowCount?: number; columnCount?: number } } }[];
    }>("GET", url);
    return (data.sheets ?? []).map((s) => ({
      sheetId: s.properties.sheetId,
      title: s.properties.title,
      rowCount: s.properties.gridProperties?.rowCount ?? 0,
      columnCount: s.properties.gridProperties?.columnCount ?? 0,
    }));
  }

  async batchGetValues(ranges: string[]): Promise<CellValue[][][]> {
    if (ranges.length === 0) return [];
    const params = new URLSearchParams({ valueRenderOption: "UNFORMATTED_VALUE", majorDimension: "ROWS" });
    for (const r of ranges) params.append("ranges", r);
    const url = `${BASE}/${encodeURIComponent(this.spreadsheetId)}/values:batchGet?${params}`;
    const data = await this.request<{ valueRanges?: { values?: CellValue[][] }[] }>("GET", url);
    return ranges.map((_, i) => data.valueRanges?.[i]?.values ?? []);
  }

  async batchUpdate(requests: SheetsRequest[]): Promise<void> {
    if (requests.length === 0) return;
    const url = `${BASE}/${encodeURIComponent(this.spreadsheetId)}:batchUpdate`;
    await this.request("POST", url, { requests, includeSpreadsheetInResponse: false }, { write: true });
  }
}

/** True when a failed batchUpdate definitely applied nothing (4xx). */
export function isDefiniteRejection(err: unknown): boolean {
  return err instanceof SheetsApiError && err.status >= 400 && err.status < 500;
}

function describeError(status: number, body: string): string {
  let message = body.slice(0, 300);
  try {
    message = (JSON.parse(body) as { error?: { message?: string } }).error?.message ?? message;
  } catch {
    /* not JSON */
  }
  if (status === 403 || status === 404) {
    return `Google Sheets ${status}: ${message}. Is the workbook shared with the service account as Editor, and is SPREADSHEET_ID right?`;
  }
  return `Google Sheets ${status}: ${message}`;
}
