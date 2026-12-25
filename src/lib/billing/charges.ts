import { z } from "zod";
import type { Invoice } from "@/lib/schema";

/** One extra line on a bill: wire change, router repair, a discount (negative). */
export interface Charge {
  label: string;
  amount: number;
}

export const MAX_CHARGES = 10;

export const chargeSchema = z.object({
  label: z.string().trim().min(1, "Each charge needs a description").max(60, "Keep descriptions under 60 characters"),
  amount: z.coerce
    .number()
    .int("Whole rupees only")
    .min(-1_000_000)
    .max(1_000_000)
    .refine((n) => n !== 0, "A charge cannot be zero"),
});

export const chargesSchema = z.array(chargeSchema).max(MAX_CHARGES, `At most ${MAX_CHARGES} extra charges`);

/** Lenient read of the stored JSON: anything malformed is dropped, never thrown. */
export function parseCharges(json: string): Charge[] {
  if (!json) return [];
  try {
    const parsed = chargesSchema.safeParse(JSON.parse(json));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export const chargesTotal = (charges: Charge[]) => charges.reduce((s, c) => s + c.amount, 0);

export interface BillLine {
  label: string;
  amount: number;
  kind: "package" | "charge";
}

/**
 * The lines of a bill. Older bills have no package_amount: the whole amount
 * is the package line.
 */
export function billLines(inv: Pick<Invoice, "package_name" | "amount" | "package_amount" | "extra_charges">): BillLine[] {
  const extras = parseCharges(inv.extra_charges);
  const pkgAmount = inv.package_amount || inv.amount - chargesTotal(extras);
  return [{ label: inv.package_name, amount: pkgAmount, kind: "package" }, ...extras.map((c) => ({ ...c, kind: "charge" as const }))];
}

export const serialiseCharges = (charges: Charge[]) => (charges.length ? JSON.stringify(charges.map(({ label, amount }) => ({ label, amount }))) : "");
