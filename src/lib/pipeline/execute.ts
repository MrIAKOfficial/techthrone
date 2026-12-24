import type { z } from "zod";
import { can, type Actor, type Permission } from "@/lib/auth/permissions";
import { REQUEST_ID_RE } from "@/lib/ids";
import type { KvStore } from "@/lib/kv/store";
import { isDefiniteRejection, type SheetsClient } from "@/lib/sheets/client";
import { loadSnapshot, requestIdExists, type Snapshot } from "@/lib/snapshot";
import { OpError, forbidden, invalid } from "./errors";
import { acquireLock } from "./lock";
import { Transaction } from "./tx";

export interface PlanContext<I> {
  input: I;
  snapshot: Snapshot;
  tx: Transaction;
  actor: Actor;
  requestId: string;
  now: Date;
  tz: string;
}

export interface Operation<I, R> {
  name: string;
  permission: Permission;
  input: z.ZodType<I>;
  /** Validate against the fresh snapshot and queue changes on ctx.tx. */
  plan(ctx: PlanContext<I>): R | Promise<R>;
  /** Rebuild the result of a write that committed but whose result was lost. */
  recover?(ctx: { input: I; snapshot: Snapshot; requestId: string }): R;
}

export interface PipelineDeps {
  sheets: SheetsClient;
  kv: KvStore;
  tz: string;
  now?: () => Date;
  /** Monotonic-ish clock for the lock-age guard; injectable for tests. */
  clock?: () => number;
  lockTtlMs?: number;
  lockWaitMs?: number;
  maxHoldMs?: number;
  /** Called after commit, under the lock. Failures are logged, not thrown. */
  invalidate?: () => Promise<void>;
  log?: Pick<Console, "warn" | "error" | "info">;
}

export interface WriteRequest<I, R> {
  requestId: string;
  actor: Actor;
  input: unknown;
  ipHash?: string;
  operation: Operation<I, R>;
}

export interface WriteResult<R> {
  result: R;
  /** Returned from the idempotency store; nothing was written by this call. */
  replayed: boolean;
  /** The request_id was already in the sheet; result rebuilt, nothing re-applied. */
  recovered: boolean;
}

interface StoredResult {
  op: string;
  actor: string;
  result: unknown;
  at: string;
}

const RESULT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * The single write path (brief §2). Every write that touches money or
 * customer state goes through here.
 */
export async function executeWrite<I, R>(deps: PipelineDeps, req: WriteRequest<I, R>): Promise<WriteResult<R>> {
  const now = deps.now ?? (() => new Date());
  const clock = deps.clock ?? Date.now;
  const log = deps.log ?? console;
  const lockTtlMs = deps.lockTtlMs ?? 30_000;
  const maxHoldMs = deps.maxHoldMs ?? 20_000;
  const { operation, actor, requestId } = req;

  if (!REQUEST_ID_RE.test(requestId)) throw invalid("Missing or malformed request id.");
  if (!can(actor.role, operation.permission)) throw forbidden();

  const parsed = operation.input.safeParse(req.input);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    throw invalid(first ? `${first.path.join(".") || "input"}: ${first.message}` : "Invalid input", parsed.error.issues);
  }
  const input = parsed.data;

  const ws = deps.sheets.spreadsheetId;
  const idemKey = `idem:${ws}:${requestId}`;

  const replay = async (): Promise<WriteResult<R> | null> => {
    const raw = await deps.kv.get(idemKey);
    if (!raw) return null;
    const stored = JSON.parse(raw) as StoredResult;
    if (stored.op !== operation.name) {
      throw new OpError("conflict", `Request id was already used for ${stored.op}.`);
    }
    return { result: stored.result as R, replayed: true, recovered: false };
  };

  // 1. Idempotency check.
  const early = await replay();
  if (early) return early;

  // 2. Acquire the ledger lock.
  const lock = await acquireLock(deps.kv, `lock:${ws}`, { ttlMs: lockTtlMs, waitMs: deps.lockWaitMs ?? 15_000, clock });
  try {
    // 3. Check again — a twin may have finished while we waited.
    const twin = await replay();
    if (twin) return twin;

    // 4. Fresh read of the whole workbook, under the lock, never cached.
    const snapshot = await loadSnapshot(deps.sheets, { includeAudit: true });
    if (snapshot.missingTabs.length) {
      throw new OpError("setup", `Workbook is missing tabs: ${snapshot.missingTabs.join(", ")}. Run npm run setup:workbook.`);
    }

    // Re-resolve the actor against the fresh Staff tab: a disabled or demoted
    // account loses its rights immediately, whatever its session says.
    const freshActor = resolveFreshActor(snapshot, actor);
    if (!can(freshActor.role, operation.permission)) throw forbidden();

    const store = async (result: R) => {
      const value: StoredResult = { op: operation.name, actor: freshActor.staffId, result, at: new Date().toISOString() };
      await deps.kv.set(idemKey, JSON.stringify(value), { pxMs: RESULT_TTL_MS });
    };

    // 5. Already in the sheet → the write committed earlier; recover, never re-apply.
    if (requestIdExists(snapshot, requestId)) {
      const result = (operation.recover?.({ input, snapshot, requestId }) ?? ({ recovered: true } as R)) as R;
      await store(result);
      return { result, replayed: false, recovered: true };
    }

    // 6. Plan.
    const at = now();
    const tx = new Transaction(snapshot, { actor: freshActor, requestId, tz: deps.tz, now: at, ipHash: req.ipHash ?? "" });
    const result = await operation.plan({ input, snapshot, tx, actor: freshActor, requestId, now: at, tz: deps.tz });

    if (!tx.isEmpty) {
      // No silent writes.
      if (!tx.hasAudit) {
        throw new OpError("no_audit", `Operation ${operation.name} changed data without writing an audit row.`);
      }
      // A lock older than this may have expired and been taken by someone else.
      const held = clock() - lock.acquiredAt;
      if (held > maxHoldMs) {
        throw new OpError("stale_lock", `Refusing to write: lock held for ${Math.round(held / 1000)}s. Please try again.`);
      }

      // 7. One atomic batchUpdate.
      const requests = tx.toRequests();
      try {
        await deps.sheets.batchUpdate(requests);
      } catch (err) {
        if (isDefiniteRejection(err)) throw err;
        // Ambiguous failure: did Google apply it? Look for our request_id.
        const check = await loadSnapshot(deps.sheets, { includeAudit: true });
        if (!requestIdExists(check, requestId)) throw err;
        log.warn(`[pipeline] ${operation.name} ${requestId}: write reported an error but is present in the sheet; treating as committed.`);
      }

      try {
        await deps.invalidate?.();
      } catch (err) {
        log.error(`[pipeline] cache invalidation failed after ${operation.name} ${requestId}`, err);
      }
    }

    // 8. Store the result, then release the lock (finally).
    await store(result);
    return { result, replayed: false, recovered: false };
  } finally {
    await lock.release().catch((err) => log.error("[pipeline] lock release failed", err));
  }
}

function resolveFreshActor(snapshot: Snapshot, actor: Actor): Actor {
  if (actor.role === "system") return actor;
  const row = snapshot.staff.find((s) => s.data.staff_id === actor.staffId || s.data.email.toLowerCase() === actor.email.toLowerCase());
  if (!row || row.data.status !== "active") throw forbidden("Your account is not active.");
  return { staffId: row.data.staff_id, email: row.data.email, name: row.data.name, role: row.data.role };
}
