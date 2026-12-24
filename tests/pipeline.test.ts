import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Operation } from "@/lib/pipeline/execute";
import { executeWrite } from "@/lib/pipeline/execute";
import { OpError } from "@/lib/pipeline/errors";
import { acquireLock } from "@/lib/pipeline/lock";
import { MemoryKvStore } from "@/lib/kv/store";
import { createWorld } from "@/lib/testing/world";
import { SheetsApiError } from "@/lib/sheets/client";

/** A minimal operation: append an expense row plus its audit row. */
const addExpense: Operation<{ amount: number; note: string }, { expenseId: string }> = {
  name: "test.addExpense",
  permission: "expenses.write",
  input: z.object({ amount: z.number().int(), note: z.string() }),
  plan({ input, tx }) {
    const id = tx.nextId("expenses");
    const row = tx.insert("expenses", {
      expense_id: id,
      date: "2026-03-10",
      category: "other",
      parent_company: "",
      amount: input.amount,
      related_package_id: "",
      invoice_ref: "",
      recorded_by: tx.ctx.actor.staffId,
      notes: input.note,
    });
    tx.audit({ action: "expense.record", targetType: "expense", targetId: id, after: row });
    return { expenseId: id };
  },
  recover({ snapshot, requestId }) {
    const row = snapshot.expenses.find((e) => e.data.request_id === requestId);
    return { expenseId: row?.data.expense_id ?? "" };
  },
};

const sneaky: Operation<object, null> = {
  name: "test.sneaky",
  permission: "expenses.write",
  input: z.object({}),
  plan({ tx }) {
    tx.insert("expenses", {
      expense_id: tx.nextId("expenses"),
      date: "2026-03-10",
      category: "other",
      parent_company: "",
      amount: 1,
      related_package_id: "",
      invoice_ref: "",
      recorded_by: "",
      notes: "",
    });
    return null;
  },
};

const RID = "11111111-2222-3333-4444-555555555555";

describe("executeWrite", () => {
  it("writes the change and an audit row in a single batchUpdate", async () => {
    const w = await createWorld();
    const before = w.sheets.commits.length;
    const { result } = await w.run(addExpense, { amount: 500, note: "fuel" });
    expect(result.expenseId).toBe("EXP-00001");
    expect(w.sheets.commits.length - before).toBe(1);
    const snap = await w.snapshot();
    expect(snap.expenses).toHaveLength(1);
    const audit = snap.audit.filter((a) => a.data.action === "expense.record");
    expect(audit).toHaveLength(1);
    expect(audit[0]!.data).toMatchObject({ actor_id: "S-001", actor_role: "owner", target_id: "EXP-00001" });
    expect(w.invalidations).toBe(1);
  });

  it("replays a repeated request id without writing again", async () => {
    const w = await createWorld();
    const first = await w.run(addExpense, { amount: 500, note: "a" }, "owner", RID);
    const commits = w.sheets.commits.length;
    const second = await w.run(addExpense, { amount: 500, note: "a" }, "owner", RID);
    expect(second.replayed).toBe(true);
    expect(second.result).toEqual(first.result);
    expect(w.sheets.commits.length).toBe(commits);
    expect((await w.snapshot()).expenses).toHaveLength(1);
  });

  it("recovers from the sheet when the stored result was lost, without re-applying", async () => {
    const w = await createWorld();
    await w.run(addExpense, { amount: 500, note: "a" }, "owner", RID);
    await w.kv.del(`idem:${w.sheets.spreadsheetId}:${RID}`); // e.g. crash after commit
    const commits = w.sheets.commits.length;
    const again = await w.run(addExpense, { amount: 500, note: "a" }, "owner", RID);
    expect(again.recovered).toBe(true);
    expect(again.result.expenseId).toBe("EXP-00001");
    expect(w.sheets.commits.length).toBe(commits);
    expect((await w.snapshot()).expenses).toHaveLength(1);
  });

  it("rejects reuse of a request id for a different operation", async () => {
    const w = await createWorld();
    await w.run(addExpense, { amount: 1, note: "" }, "owner", RID);
    await expect(w.run({ ...addExpense, name: "other" }, { amount: 1, note: "" }, "owner", RID)).rejects.toMatchObject({ code: "conflict" });
  });

  it("serialises concurrent writes on the lock — no duplicate IDs, nothing lost", async () => {
    const w = await createWorld();
    w.sheets.latencyMs = 5;
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => w.run(addExpense, { amount: i + 1, note: `n${i}` })));
    const ids = results.map((r) => r.result.expenseId);
    expect(new Set(ids).size).toBe(8);
    const snap = await w.snapshot();
    expect(snap.expenses).toHaveLength(8);
    expect(snap.expenses.reduce((s, e) => s + e.data.amount, 0)).toBe(36);
  });

  it("concurrent twins with the same request id write once", async () => {
    const w = await createWorld();
    w.sheets.latencyMs = 5;
    const [a, b] = await Promise.all([w.run(addExpense, { amount: 9, note: "" }, "owner", RID), w.run(addExpense, { amount: 9, note: "" }, "owner", RID)]);
    expect(a.result).toEqual(b.result);
    expect((await w.snapshot()).expenses).toHaveLength(1);
  });

  it("throws when an operation changes data without an audit row", async () => {
    const w = await createWorld();
    const commits = w.sheets.commits.length;
    await expect(w.run(sneaky, {})).rejects.toMatchObject({ code: "no_audit" });
    expect(w.sheets.commits.length).toBe(commits);
    expect((await w.snapshot()).expenses).toHaveLength(0);
  });

  it("refuses to write when the lock has been held too long", async () => {
    const w = await createWorld();
    let t = 0;
    const slow: Operation<object, null> = {
      ...sneaky,
      name: "test.slow",
      plan(ctx) {
        t += 21_000; // planning took 21s
        return addExpense.plan({ ...ctx, input: { amount: 1, note: "" } }) && null;
      },
    };
    await expect(executeWrite({ ...w.deps, clock: () => t }, { operation: slow, input: {}, actor: w.actors.owner, requestId: RID })).rejects.toMatchObject({
      code: "stale_lock",
    });
    expect((await w.snapshot()).expenses).toHaveLength(0);
  });

  it("releases the lock after a failed plan", async () => {
    const w = await createWorld();
    const failing: Operation<object, null> = { ...sneaky, name: "fail", plan: () => { throw new OpError("invalid", "nope"); } };
    await expect(w.run(failing, {})).rejects.toThrow("nope");
    expect(await w.kv.get(`lock:${w.sheets.spreadsheetId}`)).toBeNull();
    await expect(w.run(addExpense, { amount: 1, note: "" })).resolves.toBeTruthy();
  });

  it("does not store an error under the request id, so a fixed retry succeeds", async () => {
    const w = await createWorld();
    w.sheets.failNextUpdate = new SheetsApiError("bad request", 400, "");
    await expect(w.run(addExpense, { amount: 1, note: "" }, "owner", RID)).rejects.toThrow("bad request");
    const ok = await w.run(addExpense, { amount: 1, note: "" }, "owner", RID);
    expect(ok.replayed).toBe(false);
    expect((await w.snapshot()).expenses).toHaveLength(1);
  });

  it("treats an ambiguous write failure as committed when the request id is in the sheet", async () => {
    const w = await createWorld();
    const real = w.sheets.batchUpdate.bind(w.sheets);
    let once = true;
    w.sheets.batchUpdate = async (reqs) => {
      await real(reqs);
      if (once) {
        once = false;
        throw new SheetsApiError("socket hang up", 0, "");
      }
    };
    const res = await w.run(addExpense, { amount: 7, note: "" });
    expect(res.result.expenseId).toBe("EXP-00001");
    expect((await w.snapshot()).expenses).toHaveLength(1);
  });

  it("logs, not throws, when cache invalidation fails", async () => {
    const w = await createWorld();
    const errors: unknown[] = [];
    const res = await executeWrite(
      { ...w.deps, invalidate: async () => { throw new Error("redis down"); }, log: { ...console, error: (...a: unknown[]) => errors.push(a) } },
      { operation: addExpense, input: { amount: 1, note: "" }, actor: w.actors.owner, requestId: RID },
    );
    expect(res.result.expenseId).toBe("EXP-00001");
    expect(errors).toHaveLength(1);
  });

  it("enforces permissions server-side, including against the fresh Staff tab", async () => {
    const w = await createWorld();
    await expect(w.run(addExpense, { amount: 1, note: "" }, "collector")).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(addExpense, { amount: 1, note: "" }, "viewer")).rejects.toMatchObject({ code: "forbidden" });
    // A session claiming owner for an account that is really a viewer.
    await expect(w.run(addExpense, { amount: 1, note: "" }, { ...w.actors.viewer, role: "owner" })).rejects.toMatchObject({ code: "forbidden" });
  });

  it("validates input and request id at the boundary", async () => {
    const w = await createWorld();
    await expect(w.run(addExpense, { amount: 1.5, note: "" })).rejects.toMatchObject({ code: "invalid" });
    await expect(w.run(addExpense, { amount: 1, note: "" }, "owner", "x")).rejects.toMatchObject({ code: "invalid" });
  });
});

describe("lock", () => {
  it("only the holder's token can release it", async () => {
    const kv = new MemoryKvStore();
    const a = await acquireLock(kv, "lock:x", { ttlMs: 30_000, waitMs: 0 });
    await expect(acquireLock(kv, "lock:x", { ttlMs: 30_000, waitMs: 0 })).rejects.toMatchObject({ code: "busy" });
    await kv.set("lock:x", "someone-else", {});
    await a.release(); // must not delete another holder's lock
    expect(await kv.get("lock:x")).toBe("someone-else");
  });

  it("expires after its TTL", async () => {
    let t = 0;
    const kv = new MemoryKvStore(() => t);
    await acquireLock(kv, "lock:y", { ttlMs: 30_000, waitMs: 0, clock: () => t });
    t = 30_001;
    await expect(acquireLock(kv, "lock:y", { ttlMs: 30_000, waitMs: 0, clock: () => t })).resolves.toBeTruthy();
  });
});
