/** Money is an integer number of rupees everywhere. */

export function isMoney(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value);
}

export function formatMoney(amount: number, currency = "PKR"): string {
  const sign = amount < 0 ? "−" : "";
  return `${sign}${currency} ${Math.abs(amount).toLocaleString("en-PK")}`;
}

export function formatPercent(ratio: number | null): string {
  if (ratio === null || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(1)}%`;
}

/**
 * Pakistani WhatsApp numbers → digits with country code.
 * 03001234567 → 923001234567; +92 300 1234567 → 923001234567; 3001234567 → 923001234567.
 * Returns null when the result is not a usable number.
 */
export function normaliseWhatsapp(input: string): string | null {
  let digits = String(input ?? "").replace(/[^\d+]/g, "");
  if (digits.startsWith("+")) digits = digits.slice(1);
  digits = digits.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0") && digits.length === 11) digits = `92${digits.slice(1)}`;
  else if (digits.length === 10 && digits.startsWith("3")) digits = `92${digits}`;
  if (digits.startsWith("92")) {
    return /^923\d{9}$/.test(digits) ? digits : null;
  }
  // Other countries: E.164 allows 8–15 digits.
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

export function displayWhatsapp(digits: string): string {
  if (/^92\d{10}$/.test(digits)) return `+92 ${digits.slice(2, 5)} ${digits.slice(5)}`;
  return digits ? `+${digits}` : "";
}
