"use server";

import { revalidatePath } from "next/cache";
import { can } from "@/lib/auth/permissions";
import { deleteStaff, recordExpense, restoreStaff, reverseExpense, updateSettings, setStaffRights,
  upsertStaff } from "@/lib/domain/admin";
import { activateOnCredit, addOldDues, generateInvoice, recordPayment, reversePayment, voidInvoice } from "@/lib/domain/billing";
import { createCustomer, deleteCustomer, restoreCustomer, setCustomerStatus, updateCustomer } from "@/lib/domain/customers";
import { MAX_IMPORT_BYTES, commitImport, planImport, rollbackImport, type ImportPlan } from "@/lib/domain/imports";
import { createPackage, updatePackage } from "@/lib/domain/packages";
import { billMessage, billUrl, waLink } from "@/lib/billing/links";
import { portalUrl } from "@/lib/billing/portal";
import { formatMoney } from "@/lib/format";
import type { Operation } from "@/lib/pipeline/execute";
import { OpError } from "@/lib/pipeline/errors";
import { getActor } from "@/lib/server/actor";
import { appOrigin } from "@/lib/server/origin";
import { businessTz, getKv } from "@/lib/server/deps";
import { pushEnv, sessionEnv } from "@/lib/env";
import { addSubscription, removeSubscription, sendAll, subscriptionSchema } from "@/lib/notify/push";
import { buildReminder } from "@/lib/notify/reminders";
import { getSnapshot } from "@/lib/server/read";
import { runOperation, type ActionResult } from "@/lib/server/run";
import { current, settingsOf } from "@/lib/snapshot";
import { formatDate, todayIn } from "@/lib/time";

/**
 * Server actions. Each is a thin shell: the operation itself checks
 * permissions and validates input inside the write pipeline.
 */

async function run<I, R>(op: Operation<I, R>, requestId: string, input: unknown): Promise<ActionResult<R>> {
  const res = await runOperation(op, input, requestId);
  if (res.ok) revalidatePath("/", "layout");
  return res;
}

export const createPackageAction = async (rid: string, input: unknown) => run(createPackage, rid, input);
export const updatePackageAction = async (rid: string, input: unknown) => run(updatePackage, rid, input);
export const createCustomerAction = async (rid: string, input: unknown) => run(createCustomer, rid, input);
export const updateCustomerAction = async (rid: string, input: unknown) => run(updateCustomer, rid, input);
export const setCustomerStatusAction = async (rid: string, input: unknown) => run(setCustomerStatus, rid, input);
export const voidInvoiceAction = async (rid: string, input: unknown) => run(voidInvoice, rid, input);
export const recordPaymentAction = async (rid: string, input: unknown) => run(recordPayment, rid, input);
export const activateOnCreditAction = async (rid: string, input: unknown) => run(activateOnCredit, rid, input);
export const addOldDuesAction = async (rid: string, input: unknown) => run(addOldDues, rid, input);
export const reversePaymentAction = async (rid: string, input: unknown) => run(reversePayment, rid, input);
export const recordExpenseAction = async (rid: string, input: unknown) => run(recordExpense, rid, input);
export const reverseExpenseAction = async (rid: string, input: unknown) => run(reverseExpense, rid, input);
export const upsertStaffAction = async (rid: string, input: unknown) => run(upsertStaff, rid, input);
export const setStaffRightsAction = async (rid: string, input: unknown) => run(setStaffRights, rid, input);
export const deleteStaffAction = async (rid: string, input: unknown) => run(deleteStaff, rid, input);
export const restoreStaffAction = async (rid: string, input: unknown) => run(restoreStaff, rid, input);
export const deleteCustomerAction = async (rid: string, input: unknown) => run(deleteCustomer, rid, input);
export const restoreCustomerAction = async (rid: string, input: unknown) => run(restoreCustomer, rid, input);
export const updateSettingsAction = async (rid: string, input: unknown) => run(updateSettings, rid, input);
export const rollbackImportAction = async (rid: string, input: unknown) => run(rollbackImport, rid, input);

export interface SendBillResult {
  invoiceNo: string;
  reused: boolean;
  amount: number;
  billUrl: string;
  /** The bill as a PDF, for sharing the file itself. */
  pdfUrl: string;
  waUrl: string;
  /** Text to go with a shared PDF. */
  shareText: string;
}

/** Generate (or reuse) the bill and return a wa.me link with the bill URL in the message. */
export async function sendBillAction(
  rid: string,
  input: {
    customer_id: string;
    replace?: boolean;
    package_amount?: number;
    charges?: { label: string; amount: number }[];
    period_from?: string;
    issued_on?: string;
  },
): Promise<ActionResult<SendBillResult>> {
  const res = await run(generateInvoice, rid, input);
  if (!res.ok) return res;
  const { invoice, customer, reused } = res.result;
  const settings = settingsOf(await getSnapshot());
  const origin = await appOrigin();
  const url = billUrl(origin, invoice);
  const account = portalUrl(origin, customer.customer_id, sessionEnv().SESSION_SECRET);
  return {
    ok: true,
    replayed: res.replayed,
    result: {
      invoiceNo: invoice.invoice_no,
      reused,
      amount: invoice.amount,
      billUrl: url,
      pdfUrl: url.replace(/\/bill\/([^?]+)\?/, "/bill/$1/pdf?"),
      waUrl: waLink(customer.whatsapp, billMessage(settings, customer, invoice, url, account)),
      shareText: `${settings.brand_name} bill ${invoice.invoice_no}: ${formatMoney(invoice.amount, invoice.currency || settings.currency)}, due ${formatDate(invoice.due_on)}.\nView online: ${url}`,
    },
  };
}

export async function previewImportAction(csv: string): Promise<ActionResult<ImportPlan>> {
  const actor = await getActor();
  if (!actor || !can(actor, "import")) return { ok: false, error: "You do not have permission to import." };
  if (csv.length > MAX_IMPORT_BYTES) return { ok: false, error: "File is too large (900 KB max) — split it into parts." };
  try {
    const plan = planImport(csv, await getSnapshot(), todayIn(businessTz(), new Date()));
    // Keep the preview payload small.
    plan.rows = plan.rows.map(({ data: _d, ...r }) => (void _d, r));
    return { ok: true, result: plan };
  } catch (err) {
    if (err instanceof OpError) return { ok: false, error: err.message };
    console.error("[import] preview failed", err);
    return { ok: false, error: "Could not read that file." };
  }
}

export const commitImportAction = async (rid: string, input: unknown) => run(commitImport, rid, input);

/* ---------- Daily reminder notifications (per device) ---------- */

export async function subscribePushAction(input: unknown): Promise<ActionResult<null>> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: "Please sign in again." };
  const parsed = subscriptionSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "This browser sent an invalid subscription." };
  await addSubscription(getKv(), actor.staffId, parsed.data);
  return { ok: true, result: null };
}

export async function unsubscribePushAction(endpoint: string): Promise<ActionResult<null>> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: "Please sign in again." };
  if (typeof endpoint === "string" && endpoint) await removeSubscription(getKv(), endpoint, actor.staffId);
  return { ok: true, result: null };
}

/** Sends the morning reminder now, to this person's devices only. */
export async function testPushAction(): Promise<ActionResult<{ sent: number }>> {
  const actor = await getActor();
  if (!actor) return { ok: false, error: "Please sign in again." };
  let env;
  try {
    env = pushEnv();
  } catch {
    return { ok: false, error: "Notifications are not set up on the server yet." };
  }
  const snapshot = await getSnapshot();
  const settings = settingsOf(snapshot);
  const data = {
    customers: current(snapshot.customers).map((r) => r.data),
    packages: snapshot.packages.map((r) => r.data),
    payments: snapshot.payments.map((r) => r.data),
    invoices: snapshot.invoices.map((r) => r.data),
    expenses: snapshot.expenses.map((r) => r.data),
  };
  const msg = buildReminder("morning", data, todayIn(businessTz()), { showMoney: can(actor, "reports.read"), currency: settings.currency, brand: settings.brand_name });
  const res = await sendAll(
    getKv(),
    { publicKey: env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT },
    () => ({ ...msg, title: `Test · ${msg.title}` }),
    (s) => s.staffId === actor.staffId,
  );
  if (!res.sent) return { ok: false, error: "No device of yours is subscribed. Turn reminders on first." };
  return { ok: true, result: { sent: res.sent } };
}
