/**
 * Dates are plain YYYY-MM-DD text. All "today" logic runs in the business time
 * zone, never UTC. Date arithmetic is done on UTC midnights of the date-only
 * value, which is exact because no time zone is involved at that point.
 */

export type IsoDate = string; // YYYY-MM-DD

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== "string") return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const [, y, mo, d] = m;
  const dt = new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
  return dt.getUTCFullYear() === Number(y) && dt.getUTCMonth() === Number(mo) - 1 && dt.getUTCDate() === Number(d);
}

function toUtcMs(date: IsoDate): number {
  if (!isIsoDate(date)) throw new Error(`Not a YYYY-MM-DD date: ${JSON.stringify(date)}`);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d);
}

function fromUtcMs(ms: number): IsoDate {
  return new Date(ms).toISOString().slice(0, 10);
}

/** Calendar date of `now` in time zone `tz`. */
export function todayIn(tz: string, now: Date = new Date()): IsoDate {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

export function addDays(date: IsoDate, days: number): IsoDate {
  return fromUtcMs(toUtcMs(date) + Math.trunc(days) * MS_PER_DAY);
}

/** Day of the month, 1–31. */
export function dayOf(date: IsoDate): number {
  return Number(date.slice(8, 10));
}

export function daysInMonth(year: number, month1: number): number {
  return new Date(Date.UTC(year, month1, 0)).getUTCDate();
}

/** True when `date` is the last day of its month. */
export function isMonthEnd(date: IsoDate): boolean {
  const [y, m] = date.split("-").map(Number) as [number, number];
  return dayOf(date) === daysInMonth(y, m);
}

/**
 * `months` calendar months after `date`, landing on `anchorDay` (default: the
 * date's own day), clamped to the month's length: Jan 31 + 1 → Feb 28/29.
 */
export function addMonths(date: IsoDate, months: number, anchorDay: number = dayOf(date)): IsoDate {
  toUtcMs(date); // validates
  const [y, m] = date.split("-").map(Number) as [number, number];
  const idx = y * 12 + (m - 1) + Math.trunc(months);
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  const day = Math.min(Math.max(1, Math.trunc(anchorDay)), daysInMonth(ny, nm));
  return fromUtcMs(Date.UTC(ny, nm - 1, day));
}

/** b − a in whole days. */
export function daysBetween(a: IsoDate, b: IsoDate): number {
  return Math.round((toUtcMs(b) - toUtcMs(a)) / MS_PER_DAY);
}

export function monthOf(date: IsoDate): string {
  return date.slice(0, 7);
}

export function monthBounds(month: string): { first: IsoDate; last: IsoDate } {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error(`Not a YYYY-MM month: ${month}`);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const first = fromUtcMs(Date.UTC(y, m - 1, 1));
  const last = fromUtcMs(Date.UTC(y, m, 0));
  return { first, last };
}

export function previousMonths(month: string, count: number): string[] {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const out: string[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    out.push(d.toISOString().slice(0, 7));
  }
  return out;
}

/** "+05:00" for Asia/Karachi. */
function offsetFor(tz: string, at: Date): string {
  const part = new Intl.DateTimeFormat("en-US", { timeZone: tz, timeZoneName: "longOffset" })
    .formatToParts(at)
    .find((p) => p.type === "timeZoneName")?.value;
  if (!part || part === "GMT") return "+00:00";
  const m = /GMT([+-])(\d{1,2})(?::?(\d{2}))?/.exec(part);
  if (!m) return "+00:00";
  return `${m[1]}${m[2]!.padStart(2, "0")}:${m[3] ?? "00"}`;
}

/** ISO-8601 timestamp expressed in the business offset, e.g. 2026-12-24T18:05:00+05:00 */
export function timestampIn(tz: string, now: Date = new Date()): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${offsetFor(tz, now)}`;
}

/**
 * Google Sheets date serial (days since 1899-12-30) → YYYY-MM-DD.
 * Only used to repair cells a human typed as dates.
 */
export function serialToIsoDate(serial: number): IsoDate {
  return fromUtcMs(Date.UTC(1899, 11, 30) + Math.floor(serial) * MS_PER_DAY);
}

export function formatDate(date: IsoDate | ""): string {
  if (!date || !isIsoDate(date)) return "—";
  const d = new Date(toUtcMs(date));
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

export function formatMonth(month: string): string {
  const { first } = monthBounds(month);
  return new Date(toUtcMs(first)).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}
