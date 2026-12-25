/** An account customers can pay into, from the payment_accounts setting. */
export interface PayAccount {
  name: string;
  holder: string;
  number: string;
  /** Known wallets and banks get their colours on the bill. */
  brand: "easypaisa" | "jazzcash" | "alfalah" | "meezan" | "hbl" | "ubl" | "mcb" | "other";
}

const BRANDS: [PayAccount["brand"], RegExp][] = [
  ["easypaisa", /easy\s*paisa/i],
  ["jazzcash", /jazz\s*cash/i],
  ["alfalah", /alfalah/i],
  ["meezan", /meezan/i],
  ["hbl", /\bhbl\b|habib bank/i],
  ["ubl", /\bubl\b|united bank/i],
  ["mcb", /\bmcb\b|muslim commercial/i],
];

export const MAX_ACCOUNTS = 8;

/** One account per line: "Name | Account holder | Account number". Blank and malformed lines are skipped. */
export function parseAccounts(setting: string | number | undefined): PayAccount[] {
  return String(setting ?? "")
    .split(/\r?\n/)
    .map((line) => line.split("|").map((p) => p.trim()))
    .filter((p) => p.length >= 3 && p[0] && p[2])
    .slice(0, MAX_ACCOUNTS)
    .map(([name, holder, number]) => ({
      name: name!.slice(0, 40),
      holder: holder!.slice(0, 60),
      number: number!.slice(0, 40),
      brand: BRANDS.find(([, re]) => re.test(name!))?.[0] ?? "other",
    }));
}

export function serialiseAccounts(accounts: Pick<PayAccount, "name" | "holder" | "number">[]): string {
  const clean = (s: string) => s.replace(/[|\r\n]/g, " ").trim();
  return accounts
    .map((a) => [clean(a.name), clean(a.holder), clean(a.number)])
    .filter(([n, , num]) => n && num)
    .map((p) => p.join(" | "))
    .join("\n");
}

/** Plain-text lines for WhatsApp and the PDF. */
export function accountLines(accounts: PayAccount[]): string[] {
  return accounts.map((a) => `${a.name}: ${a.number}${a.holder ? ` (${a.holder})` : ""}`);
}
