import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { actorFromStaff, can, type Actor, type Permission } from "@/lib/auth/permissions";
import { SESSION_COOKIE, verifySession } from "@/lib/auth/session";
import { sessionEnv } from "@/lib/env";
import { getSnapshot } from "./read";

/** The signed-in staff member, resolved against the Staff tab, or null. */
export const getActor = cache(async (): Promise<Actor | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await verifySession(token, sessionEnv().SESSION_SECRET);
  if (!session) return null;
  const snapshot = await getSnapshot();
  const row = snapshot.staff.find((s) => s.data.email.toLowerCase() === session.e);
  if (!row || row.data.status !== "active") return null;
  return actorFromStaff(row.data);
});

/** For pages: redirect to sign-in when signed out, to / when lacking permission. */
export async function requireActor(permission?: Permission): Promise<Actor> {
  const actor = await getActor();
  if (!actor) redirect("/signin");
  if (permission && !can(actor, permission)) redirect("/?denied=1");
  return actor;
}
