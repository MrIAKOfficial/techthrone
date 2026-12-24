import { z } from "zod";
import { normaliseWhatsapp } from "@/lib/format";
import { isIsoDate } from "@/lib/time";

export const text = (max = 200) => z.string().trim().max(max);
export const requiredText = (label: string, max = 200) => z.string().trim().min(1, `${label} is required`).max(max);
export const optionalText = (max = 500) => z.string().trim().max(max).optional().default("");
export const money = z.coerce.number().int("Must be a whole number of rupees").min(0).max(10_000_000);
export const positiveMoney = z.coerce.number().int("Must be a whole number of rupees").min(1, "Must be more than zero").max(10_000_000);
export const isoDate = z.string().trim().refine(isIsoDate, "Use YYYY-MM-DD");
export const optionalDate = z
  .string()
  .trim()
  .optional()
  .default("")
  .refine((v) => v === "" || isIsoDate(v), "Use YYYY-MM-DD");
export const id = z.string().trim().min(1).max(40);
export const reason = z.string().trim().min(3, "Give a reason (at least 3 characters)").max(500);

export const whatsapp = z
  .string()
  .trim()
  .transform((v, ctx) => {
    const n = normaliseWhatsapp(v);
    if (!n) {
      ctx.addIssue({ code: "custom", message: "WhatsApp number is not usable (e.g. 03001234567)" });
      return z.NEVER;
    }
    return n;
  });

export const email = z
  .string()
  .trim()
  .toLowerCase()
  .optional()
  .default("")
  .refine((v) => v === "" || z.email().safeParse(v).success, "Not a valid email");

/** HTML checkboxes and CSV cells → boolean. */
export const boolish = z.preprocess((v) => {
  if (typeof v === "boolean") return v;
  const s = String(v ?? "").trim().toLowerCase();
  return ["true", "on", "yes", "1", "y"].includes(s);
}, z.boolean());
