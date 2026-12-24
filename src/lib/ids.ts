import { randomBytes, randomUUID } from "node:crypto";
import type { TableDef } from "@/lib/schema";

/**
 * Next sequential ID for a table: max numeric suffix among existing IDs with
 * the same prefix, plus one. Only safe inside the ledger lock against a fresh
 * read — which is the only place it is called from.
 */
export function nextId(def: Pick<TableDef, "idPrefix" | "idPad">, existing: Iterable<string>, prefixOverride?: string): string {
  const prefix = prefixOverride ?? def.idPrefix ?? "";
  const pad = def.idPad ?? 4;
  let max = 0;
  for (const id of existing) {
    if (!id.startsWith(prefix)) continue;
    const n = Number.parseInt(id.slice(prefix.length), 10);
    if (Number.isSafeInteger(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(pad, "0")}`;
}

export function newToken(): string {
  return randomBytes(32).toString("hex");
}

export function newRequestId(): string {
  return randomUUID();
}

export const REQUEST_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,99}$/;
