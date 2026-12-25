import { createHash } from "node:crypto";
import webpush from "web-push";
import { z } from "zod";
import type { KvStore } from "@/lib/kv/store";

/**
 * Web Push subscriptions, kept in Redis as one small JSON map (a team has a
 * handful of devices). Each device belongs to a staff member; the sender
 * looks the person up again at send time, so disabled staff get nothing.
 */

const KEY = "push:subscriptions";

export const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2000),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});
export type PushSub = z.infer<typeof subscriptionSchema>;

interface Stored {
  staffId: string;
  sub: PushSub;
  addedAt: string;
}

const idOf = (endpoint: string) => createHash("sha256").update(endpoint).digest("hex").slice(0, 32);

async function load(kv: KvStore): Promise<Record<string, Stored>> {
  const raw = await kv.get(KEY);
  if (!raw) return {};
  try {
    return JSON.parse(raw) as Record<string, Stored>;
  } catch {
    return {};
  }
}

const save = (kv: KvStore, all: Record<string, Stored>) => kv.set(KEY, JSON.stringify(all));

export async function addSubscription(kv: KvStore, staffId: string, sub: PushSub) {
  const all = await load(kv);
  all[idOf(sub.endpoint)] = { staffId, sub, addedAt: new Date().toISOString() };
  await save(kv, all);
}

export async function removeSubscription(kv: KvStore, endpoint: string, staffId?: string) {
  const all = await load(kv);
  const id = idOf(endpoint);
  if (all[id] && (!staffId || all[id].staffId === staffId)) {
    delete all[id];
    await save(kv, all);
  }
}

export async function listSubscriptions(kv: KvStore): Promise<Stored[]> {
  return Object.values(await load(kv));
}

export interface PushKeys {
  publicKey: string;
  privateKey: string;
  subject: string;
}

export interface Message {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/**
 * Send one message per subscription (built per recipient). Subscriptions the
 * push service says are gone (404/410) are removed.
 */
export async function sendAll(kv: KvStore, keys: PushKeys, build: (staffId: string) => Message | null, only?: (s: Stored) => boolean) {
  const subs = (await listSubscriptions(kv)).filter((s) => !only || only(s));
  let sent = 0;
  let skipped = 0;
  const gone: string[] = [];
  await Promise.all(
    subs.map(async (s) => {
      const msg = build(s.staffId);
      if (!msg) {
        skipped++;
        return;
      }
      try {
        await webpush.sendNotification(s.sub as webpush.PushSubscription, JSON.stringify(msg), {
          vapidDetails: { subject: keys.subject, publicKey: keys.publicKey, privateKey: keys.privateKey },
          TTL: 60 * 60 * 4,
          urgency: "normal",
          topic: msg.tag,
        });
        sent++;
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) gone.push(s.sub.endpoint);
        else console.error("[push] send failed", code ?? err);
      }
    }),
  );
  for (const endpoint of gone) await removeSubscription(kv, endpoint);
  return { sent, skipped, removed: gone.length, total: subs.length };
}
