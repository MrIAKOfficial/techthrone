import { NextResponse, type NextRequest } from "next/server";
import { actorFromStaff, can } from "@/lib/auth/permissions";
import { pushEnv } from "@/lib/env";
import { sendAll } from "@/lib/notify/push";
import { buildReminder, SLOTS, type Slot } from "@/lib/notify/reminders";
import { cronAuthorised } from "@/lib/server/cron-auth";
import { businessTz, getKv } from "@/lib/server/deps";
import { getSnapshot } from "@/lib/server/read";
import { current, settingsOf } from "@/lib/snapshot";
import { todayIn } from "@/lib/time";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Three times a day: a "check the system" push to every staff device that opted in. */
export async function GET(req: NextRequest) {
  try {
    if (!cronAuthorised(req)) return NextResponse.json({ error: "unauthorised" }, { status: 401 });
    const slot = req.nextUrl.searchParams.get("slot") as Slot;
    if (!SLOTS.includes(slot)) return NextResponse.json({ error: "bad slot" }, { status: 400 });

    const env = pushEnv();
    const snapshot = await getSnapshot();
    const settings = settingsOf(snapshot);
    const today = todayIn(businessTz());
    const data = {
      customers: current(snapshot.customers).map((r) => r.data),
      packages: snapshot.packages.map((r) => r.data),
      payments: snapshot.payments.map((r) => r.data),
      invoices: snapshot.invoices.map((r) => r.data),
      expenses: snapshot.expenses.map((r) => r.data),
    };
    const staff = new Map(snapshot.staff.map((r) => [r.data.staff_id, r.data]));
    const opts = { currency: settings.currency, brand: settings.brand_name };
    const withMoney = buildReminder(slot, data, today, { ...opts, showMoney: true });
    const withoutMoney = buildReminder(slot, data, today, { ...opts, showMoney: false });

    const result = await sendAll(getKv(), { publicKey: env.NEXT_PUBLIC_VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject: env.VAPID_SUBJECT }, (staffId) => {
      const person = staff.get(staffId);
      if (!person || person.status !== "active") return null;
      return can(actorFromStaff(person), "reports.read") ? withMoney : withoutMoney;
    });
    console.info("[cron] reminder", slot, result);
    return NextResponse.json({ ok: true, slot, ...result });
  } catch (err) {
    console.error("[cron] reminder failed", err);
    return NextResponse.json({ ok: false, error: "reminder failed — see function logs" }, { status: 500 });
  }
}
