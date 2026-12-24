import { EnvError } from "@/lib/env";
import { executeWrite, type Operation } from "@/lib/pipeline/execute";
import { OpError } from "@/lib/pipeline/errors";
import { SheetsApiError } from "@/lib/sheets/client";
import { getActor } from "./actor";
import { businessTz, getKv, getSheets } from "./deps";
import { rateLimit } from "./ratelimit";
import { invalidateReadCache } from "./read";
import { requestIpHash } from "./request";

export type ActionResult<R> = { ok: true; result: R; replayed?: boolean } | { ok: false; error: string; code?: string };

/** The one way a server action writes: resolve the actor, then executeWrite. */
export async function runOperation<I, R>(operation: Operation<I, R>, input: unknown, requestId: unknown): Promise<ActionResult<R>> {
  try {
    const actor = await getActor();
    if (!actor) return { ok: false, error: "Your session has ended. Please sign in again.", code: "unauthenticated" };
    const kv = getKv();
    if (!(await rateLimit(kv, `write:${actor.staffId}`, 60, 60_000))) {
      return { ok: false, error: "Too many changes in a minute. Please wait a moment.", code: "rate_limited" };
    }
    const { result, replayed } = await executeWrite(
      { sheets: getSheets(), kv, tz: businessTz(), invalidate: invalidateReadCache },
      { operation, input, actor, requestId: String(requestId ?? ""), ipHash: await requestIpHash() },
    );
    return { ok: true, result, replayed };
  } catch (err) {
    if (err instanceof OpError) return { ok: false, error: err.message, code: err.code };
    if (err instanceof EnvError) {
      console.error(err.message);
      return { ok: false, error: "The server is not fully configured. Check the environment variables.", code: "setup" };
    }
    if (err instanceof SheetsApiError) {
      console.error("[action] sheets error", err.status, err.message);
      return { ok: false, error: "Google Sheets did not accept the change. Nothing was saved; please try again.", code: "sheets" };
    }
    console.error("[action] unexpected error", err);
    return { ok: false, error: "Something went wrong. Nothing was saved.", code: "internal" };
  }
}
