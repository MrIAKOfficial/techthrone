import { z } from "zod";
import { parseCsv } from "@/lib/csv";
import { normaliseWhatsapp } from "@/lib/format";
import type { Operation } from "@/lib/pipeline/execute";
import { conflict, invalid, notFound } from "@/lib/pipeline/errors";
import { ACCOUNT_STATUSES, CONNECTION_TYPES, Customers, columnsOf, type Customer } from "@/lib/schema";
import { encodeRow, headerRow } from "@/lib/sheets/codec";
import type { Row, Snapshot } from "@/lib/snapshot";
import { isIsoDate, timestampIn, todayIn } from "@/lib/time";
import { insertOldDues } from "./billing";

/**
 * Two-phase customer import (brief §10). previewImport is pure and writes
 * nothing; commitImport re-validates the same CSV against the fresh snapshot
 * under the lock, backs up the Customers tab and upserts in one atomic write.
 */

export const MAX_IMPORT_ROWS = 2000;
/** Server actions accept 1 MB request bodies by default. */
export const MAX_IMPORT_BYTES = 900_000;

export type ImportAction = "create" | "update" | "unchanged" | "reject";

export interface ImportRowResult {
  line: number;
  action: ImportAction;
  customer_id: string;
  name: string;
  reason?: string;
  changes?: string[];
  data?: Customer;
  /** Old dues to add as a dues bill (previous_dues column). */
  dues?: { amount: number; months: number; since: string };
}

export interface ImportPlan {
  rows: ImportRowResult[];
  counts: Record<ImportAction, number>;
  columns: string[];
  /** Old dues the import will add: number of customers and total amount. */
  dues: { count: number; amount: number };
}

const EDITABLE = ["name", "whatsapp", "email", "address", "area", "package_id", "connection_type", "activated_on", "expires_on", "account_status", "joined_on", "notes"] as const;
const DATE_FIELDS = new Set(["activated_on", "expires_on", "joined_on"]);
const ALIASES: Record<string, string> = { opening_balance: "previous_dues", dues: "previous_dues", balance: "previous_dues", arrears: "previous_dues", monthly_bill: "monthly_price", custom_price: "monthly_price", price: "monthly_price", package: "package_id", package_name: "package_id", phone: "whatsapp", mobile: "whatsapp", status: "account_status" };

export function planImport(csv: string, snapshot: Pick<Snapshot, "customers" | "packages"> & Partial<Pick<Snapshot, "invoices">>, today: string): ImportPlan {
  const table = parseCsv(csv);
  if (table.length < 2) throw invalid("The file has no data rows. The first row must be the column headers.");
  if (table.length - 1 > MAX_IMPORT_ROWS) throw invalid(`At most ${MAX_IMPORT_ROWS} rows per import.`);

  const header = table[0]!.map((h) => {
    const k = h.trim().toLowerCase().replace(/[\s-]+/g, "_");
    return ALIASES[k] ?? k;
  });
  if (!header.includes("whatsapp") && !header.includes("customer_id")) {
    throw invalid("The file needs a customer_id or whatsapp column so rows can be matched.");
  }

  const pkgById = new Map(snapshot.packages.map((p) => [p.data.package_id.toLowerCase(), p.data]));
  const pkgByName = new Map(snapshot.packages.map((p) => [p.data.package_name.toLowerCase(), p.data]));
  const byId = new Map(snapshot.customers.map((c) => [c.data.customer_id, c.data]));
  const byWa = new Map(snapshot.customers.map((c) => [c.data.whatsapp, c.data]));

  const seenIds = new Set<string>();
  const seenWa = new Set<string>();
  const results: ImportRowResult[] = [];

  for (let r = 1; r < table.length; r++) {
    const line = r + 1;
    const raw: Record<string, string> = {};
    header.forEach((h, i) => (raw[h] = (table[r]![i] ?? "").trim()));
    const reject = (reason: string) => results.push({ line, action: "reject", customer_id: raw.customer_id ?? "", name: raw.name ?? "", reason });

    // WhatsApp
    let wa = "";
    if (raw.whatsapp) {
      const n = normaliseWhatsapp(raw.whatsapp);
      if (!n) {
        reject(`WhatsApp "${raw.whatsapp}" is not usable`);
        continue;
      }
      wa = n;
    }

    // Match on customer_id, then WhatsApp.
    const givenId = raw.customer_id ?? "";
    if (givenId && !/^[A-Za-z0-9_-]{1,32}$/.test(givenId)) {
      reject(`customer_id "${givenId}" has invalid characters`);
      continue;
    }
    const existing = (givenId && byId.get(givenId)) || (wa && byWa.get(wa)) || undefined;
    if (existing?.archived_on) {
      reject(`${existing.customer_id} (${existing.name}) is archived. Restore them first, then import again`);
      continue;
    }
    const id = existing?.customer_id ?? givenId;
    if (id && seenIds.has(id)) {
      reject(`${id} appears more than once in the file`);
      continue;
    }
    if (wa && seenWa.has(wa)) {
      reject(`WhatsApp ${wa} appears more than once in the file`);
      continue;
    }
    if (wa) {
      const owner = byWa.get(wa);
      if (owner && existing && owner.customer_id !== existing.customer_id) {
        reject(`WhatsApp ${wa} already belongs to ${owner.customer_id}`);
        continue;
      }
    }

    // Package by id or name.
    let packageId = "";
    if (raw.package_id) {
      const pkg = pkgById.get(raw.package_id.toLowerCase()) ?? pkgByName.get(raw.package_id.toLowerCase());
      if (!pkg) {
        reject(`Package "${raw.package_id}" does not exist`);
        continue;
      }
      packageId = pkg.package_id;
    }

    // Dates and enums.
    const bad = [...DATE_FIELDS].find((f) => raw[f] && !isIsoDate(raw[f]));
    if (bad) {
      reject(`${bad} "${raw[bad]}" is not YYYY-MM-DD`);
      continue;
    }
    if (raw.account_status && !(ACCOUNT_STATUSES as readonly string[]).includes(raw.account_status.toLowerCase())) {
      reject(`account_status "${raw.account_status}" must be ${ACCOUNT_STATUSES.join(" / ")}`);
      continue;
    }
    if (raw.connection_type && !(CONNECTION_TYPES as readonly string[]).includes(raw.connection_type.toLowerCase())) {
      reject(`connection_type "${raw.connection_type}" must be ${CONNECTION_TYPES.join(" / ")}`);
      continue;
    }
    if (raw.email && !z.email().safeParse(raw.email).success) {
      reject(`email "${raw.email}" is not valid`);
      continue;
    }
    // Their own monthly bill: whole rupees; blank keeps the current value, 0 = package price.
    const priceRaw = (raw.monthly_price ?? "").replace(/[,\s]|rs\.?|pkr/gi, "");
    if (priceRaw && !/^\d{1,8}$/.test(priceRaw)) {
      reject(`monthly_price "${raw.monthly_price}" must be a whole number of rupees`);
      continue;
    }
    const price = priceRaw ? Number(priceRaw) : undefined;

    // Old dues: an amount already owed, with how many months of service it covers and since when.
    const duesRaw = (raw.previous_dues ?? "").replace(/[,\s]|rs\.?|pkr/gi, "");
    if (duesRaw && !/^\d{1,8}$/.test(duesRaw)) {
      reject(`previous_dues "${raw.previous_dues}" must be a whole number of rupees`);
      continue;
    }
    const monthsRaw = raw.dues_months ?? "";
    if (monthsRaw && !(/^\d{1,2}$/.test(monthsRaw) && Number(monthsRaw) <= 36)) {
      reject(`dues_months "${monthsRaw}" must be 0 to 36`);
      continue;
    }
    const sinceRaw = raw.dues_since ?? "";
    if (sinceRaw && (!isIsoDate(sinceRaw) || sinceRaw > today)) {
      reject(`dues_since "${sinceRaw}" must be a past date as YYYY-MM-DD`);
      continue;
    }
    const duesAmount = duesRaw ? Number(duesRaw) : 0;
    const dues = duesAmount > 0 ? { amount: duesAmount, months: monthsRaw ? Number(monthsRaw) : 1, since: sinceRaw || today } : undefined;

    const incoming: Partial<Record<(typeof EDITABLE)[number], string>> = {};
    for (const f of EDITABLE) {
      if (!(f in raw) || raw[f] === "") continue; // blank keeps the existing value
      incoming[f] = f === "whatsapp" ? wa : f === "package_id" ? packageId : f === "account_status" || f === "connection_type" || f === "email" ? raw[f]!.toLowerCase() : raw[f]!;
    }

    if (existing) {
      // Importing the same file again must not add the same dues twice.
      const already =
        !!dues && (snapshot.invoices ?? []).some((i) => i.data.customer_id === existing.customer_id && !!i.data.cost && i.data.amount === dues.amount && i.data.period_from === dues.since && i.data.status !== "void");
      const addDues = dues && !already ? dues : undefined;
      const merged = { ...existing, ...incoming, ...(price !== undefined ? { monthly_price: price } : {}), ...(addDues ? { bill_status: "unpaid" as const } : {}) } as Customer;
      const next: Customer =
        incoming.expires_on && incoming.expires_on !== existing.expires_on ? { ...merged, billing_day: Number(incoming.expires_on.slice(8, 10)) } : merged;
      const changes: string[] = EDITABLE.filter((f) => next[f] !== existing[f]);
      if (next.monthly_price !== existing.monthly_price) changes.push("monthly_price");
      if (addDues) changes.push("previous_dues");
      if (next.activated_on && next.expires_on && next.expires_on < next.activated_on) {
        reject("expires_on is before activated_on");
        continue;
      }
      seenIds.add(existing.customer_id);
      seenWa.add(next.whatsapp);
      results.push({
        line,
        action: changes.length ? "update" : "unchanged",
        customer_id: existing.customer_id,
        name: next.name,
        changes: changes.map((f) =>
          f === "previous_dues" ? `adds dues ${addDues!.amount.toLocaleString("en-US")} (${addDues!.months} mo since ${addDues!.since})` : `${f}: ${existing[f as keyof Customer] || "—"} → ${next[f as keyof Customer] || "—"}`,
        ),
        data: next,
        dues: addDues,
      });
    } else {
      if (!incoming.name) {
        reject("name is required for a new customer");
        continue;
      }
      if (!wa) {
        reject("whatsapp is required for a new customer");
        continue;
      }
      if (!packageId) {
        reject("package is required for a new customer");
        continue;
      }
      const data: Customer = {
        customer_id: id, // empty → assigned at commit
        name: incoming.name,
        whatsapp: wa,
        email: incoming.email ?? "",
        address: incoming.address ?? "",
        area: incoming.area ?? "",
        package_id: packageId,
        connection_type: incoming.connection_type ?? "",
        activated_on: incoming.activated_on ?? "",
        expires_on: incoming.expires_on ?? "",
        bill_status: dues ? "unpaid" : "paid",
        last_invoice_no: "",
        account_status: (incoming.account_status as Customer["account_status"]) ?? "active",
        joined_on: incoming.joined_on ?? today,
        notes: incoming.notes ?? "",
        request_id: "",
        billing_day: incoming.expires_on ? Number(incoming.expires_on.slice(8, 10)) : 0,
        archived_on: "",
        monthly_price: price ?? 0,
      };
      if (data.activated_on && data.expires_on && data.expires_on < data.activated_on) {
        reject("expires_on is before activated_on");
        continue;
      }
      if (id) seenIds.add(id);
      seenWa.add(wa);
      results.push({ line, action: "create", customer_id: id || "(new)", name: data.name, data, dues });
    }
  }

  const counts = { create: 0, update: 0, unchanged: 0, reject: 0 } as Record<ImportAction, number>;
  for (const r of results) counts[r.action]++;
  const withDues = results.filter((r) => r.dues);
  return { rows: results, counts, columns: header, dues: { count: withDues.length, amount: withDues.reduce((s, r) => s + r.dues!.amount, 0) } };
}

function backupTitle(tz: string, now: Date): string {
  return `_bak_Customers_${timestampIn(tz, now).slice(0, 19).replace(/[-:]/g, "")}`;
}

const commitInput = z.object({
  csv: z.string().min(1).max(MAX_IMPORT_BYTES),
  /** Counts the operator saw in the preview. Refused if the data moved since. */
  expected: z.object({ create: z.number().int(), update: z.number().int() }),
  filename: z.string().max(200).optional().default(""),
});

export interface CommitResult {
  created: number;
  updated: number;
  rejected: number;
  backupTab: string;
  requestId: string;
}

export const commitImport: Operation<z.infer<typeof commitInput>, CommitResult> = {
  name: "import.commit",
  permission: "import",
  input: commitInput,
  plan({ input, snapshot, tx, now, tz, requestId }) {
    const plan = planImport(input.csv, snapshot, todayIn(tz, now));
    if (plan.counts.create !== input.expected.create || plan.counts.update !== input.expected.update) {
      throw conflict(`Customers changed since the preview (now ${plan.counts.create} new, ${plan.counts.update} updated). Preview again.`);
    }
    if (plan.counts.create + plan.counts.update === 0) throw invalid("Nothing to import.");

    // Snapshot the Customers tab into a backup tab, in the same atomic write.
    const backupTab = backupTitle(tz, now);
    tx.addSheet(backupTab, [headerRow(Customers), ...snapshot.customers.map((c) => encodeRow(Customers, c.data))]);

    const today = todayIn(tz, now);
    const addDues = (c: Customer, d: NonNullable<ImportRowResult["dues"]>, line: number) => {
      const inv = insertOldDues(tx, snapshot, c, today, { ...d, due_on: today, label: "Previous dues" });
      tx.audit({ action: "invoice.add_dues", targetType: "invoice", targetId: inv.invoice_no, after: { ...inv, token: "(hidden)" }, reason: `CSV line ${line}` });
    };
    const rowById = new Map(snapshot.customers.map((c) => [c.data.customer_id, c]));
    for (const r of plan.rows) {
      if (r.action === "update") {
        const row = rowById.get(r.customer_id)!;
        const next = tx.update("customers", row, r.data!);
        tx.audit({ action: "import.update", targetType: "customer", targetId: r.customer_id, before: row.data, after: next, reason: `CSV line ${r.line}` });
        if (r.dues) addDues(next, r.dues, r.line);
      } else if (r.action === "create") {
        const id = r.data!.customer_id || tx.nextId("customers");
        const created = tx.insert("customers", { ...r.data!, customer_id: id });
        tx.audit({ action: "import.create", targetType: "customer", targetId: id, after: created, reason: `CSV line ${r.line}` });
        if (r.dues) addDues(created, r.dues, r.line);
      }
    }
    const result: CommitResult = { created: plan.counts.create, updated: plan.counts.update, rejected: plan.counts.reject, backupTab, requestId };
    tx.audit({ action: "import.commit", targetType: "import", targetId: requestId, after: { ...result, filename: input.filename }, reason: input.filename });
    return result;
  },
  recover({ snapshot, requestId }) {
    const a = snapshot.audit.find((x) => x.data.action === "import.commit" && x.data.request_id === requestId);
    return a ? (JSON.parse(a.data.after_json) as CommitResult) : { created: 0, updated: 0, rejected: 0, backupTab: "", requestId };
  },
};

// ───────────────────────────── rollback ─────────────────────────────

const rollbackInput = z.object({ import_request_id: z.string().trim().min(8), reason: z.string().trim().min(3).max(500) });

export interface RollbackResult {
  restored: number;
  removed: number;
  skipped: { customer_id: string; reason: string }[];
}

/** Reverse an import by its request_id. Only rows untouched since the import are changed. */
export const rollbackImport: Operation<z.infer<typeof rollbackInput>, RollbackResult> = {
  name: "import.rollback",
  permission: "import",
  input: rollbackInput,
  plan({ input, snapshot, tx }) {
    const rid = input.import_request_id;
    const commit = snapshot.audit.find((a) => a.data.action === "import.commit" && a.data.request_id === rid);
    if (!commit) throw notFound(`No import with request id ${rid}.`);
    if (snapshot.audit.some((a) => a.data.action === "import.rollback" && a.data.target_id === rid)) throw conflict("This import was already rolled back.");

    const result: RollbackResult = { restored: 0, removed: 0, skipped: [] };
    const current = new Map<string, Row<Customer>>(snapshot.customers.map((c) => [c.data.customer_id, c]));
    const entries = snapshot.audit.filter((a) => a.data.request_id === rid && (a.data.action === "import.update" || a.data.action === "import.create"));
    // Dues bills this import added: removable only while nothing has been paid on them.
    const importDues = (id: string) => snapshot.invoices.filter((i) => i.data.customer_id === id && i.data.request_id === rid);
    const duesTouched = (id: string) => importDues(id).some((i) => i.data.status !== "unpaid" || (i.data.amount_paid || 0) > 0);
    const removeDues = (id: string) => {
      for (const i of importDues(id)) {
        tx.remove("invoices", i);
        tx.audit({ action: "import.rollback.remove_dues", targetType: "invoice", targetId: i.data.invoice_no, before: { ...i.data, token: "(hidden)" }, reason: input.reason });
      }
    };

    for (const e of entries) {
      const id = e.data.target_id;
      const row = current.get(id);
      if (!row) {
        result.skipped.push({ customer_id: id, reason: "no longer exists" });
        continue;
      }
      if (row.data.request_id !== rid) {
        result.skipped.push({ customer_id: id, reason: "changed since the import" });
        continue;
      }
      if (duesTouched(id)) {
        result.skipped.push({ customer_id: id, reason: "payments taken on its imported dues" });
        continue;
      }
      if (e.data.action === "import.create") {
        const used = snapshot.invoices.some((i) => i.data.customer_id === id && i.data.request_id !== rid) || snapshot.payments.some((p) => p.data.customer_id === id);
        if (used) {
          result.skipped.push({ customer_id: id, reason: "has bills or payments" });
          continue;
        }
        removeDues(id);
        tx.remove("customers", row);
        tx.audit({ action: "import.rollback.remove", targetType: "customer", targetId: id, before: row.data, reason: input.reason });
        result.removed++;
      } else {
        let before: Customer;
        try {
          before = JSON.parse(e.data.before_json) as Customer;
        } catch {
          result.skipped.push({ customer_id: id, reason: "audit row unreadable" });
          continue;
        }
        const restored = Object.fromEntries(columnsOf(Customers).map((k) => [k, (before as Record<string, unknown>)[k] ?? ""])) as Customer;
        removeDues(id);
        tx.update("customers", row, restored);
        tx.audit({ action: "import.rollback.restore", targetType: "customer", targetId: id, before: row.data, after: restored, reason: input.reason });
        result.restored++;
      }
    }
    tx.audit({ action: "import.rollback", targetType: "import", targetId: rid, after: result, reason: input.reason });
    return result;
  },
  recover({ snapshot, requestId }) {
    const a = snapshot.audit.find((x) => x.data.action === "import.rollback" && x.data.request_id === requestId);
    return a ? (JSON.parse(a.data.after_json) as RollbackResult) : { restored: 0, removed: 0, skipped: [] };
  },
};
