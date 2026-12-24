import { randomUUID } from "node:crypto";
import type { Actor } from "@/lib/auth/permissions";
import { MemoryKvStore } from "@/lib/kv/store";
import { executeWrite, type Operation, type PipelineDeps } from "@/lib/pipeline/execute";
import type { Role } from "@/lib/schema";
import { setupWorkbook } from "@/lib/sheets/setup";
import { encodeRow } from "@/lib/sheets/codec";
import { Staff } from "@/lib/schema";
import { loadSnapshot } from "@/lib/snapshot";
import { FakeSheetsClient } from "./fake-sheets";

const TZ = "Asia/Karachi";

/**
 * A complete in-memory system: fake workbook (set up exactly like
 * production), in-memory Redis, a controllable clock and one staff member per
 * role.
 */
export async function createWorld(opts: { now?: string } = {}) {
  const sheets = new FakeSheetsClient();
  const kv = new MemoryKvStore();
  let current = new Date(opts.now ?? "2026-03-10T07:00:00Z"); // 12:00 in Karachi
  await setupWorkbook(sheets, { tz: TZ, ownerEmail: "owner@example.com", ownerName: "Owner", now: current });

  // One account per non-owner role.
  const staffSheet = (await sheets.getMetadata()).find((s) => s.title === Staff.name)!;
  const extra = (["manager", "collector", "viewer"] as Role[]).map((role, i) => ({
    staff_id: `S-00${i + 2}`,
    email: `${role}@example.com`,
    name: role,
    role,
    status: "active",
    added_on: "2026-01-01",
    notes: "",
    request_id: "seed",
  }));
  await sheets.batchUpdate([
    { appendCells: { sheetId: staffSheet.sheetId, rows: extra.map((r) => ({ values: encodeRow(Staff, r) })), fields: "userEnteredValue" } },
  ]);

  const actors: Record<Role, Actor> = {
    owner: { staffId: "S-001", email: "owner@example.com", name: "Owner", role: "owner" },
    manager: { staffId: "S-002", email: "manager@example.com", name: "manager", role: "manager" },
    collector: { staffId: "S-003", email: "collector@example.com", name: "collector", role: "collector" },
    viewer: { staffId: "S-004", email: "viewer@example.com", name: "viewer", role: "viewer" },
  };

  let invalidations = 0;
  const deps: PipelineDeps = {
    sheets,
    kv,
    tz: TZ,
    now: () => current,
    lockWaitMs: 5_000,
    invalidate: async () => {
      invalidations++;
    },
    log: { warn: () => {}, error: () => {}, info: () => {} },
  };

  return {
    sheets,
    kv,
    deps,
    actors,
    tz: TZ,
    get invalidations() {
      return invalidations;
    },
    setNow(iso: string) {
      current = new Date(iso);
    },
    now: () => current,
    snapshot: () => loadSnapshot(sheets),
    run<I, R>(operation: Operation<I, R>, input: unknown, as: Role | Actor = "owner", requestId: string = randomUUID()) {
      const actor = typeof as === "string" ? actors[as] : as;
      return executeWrite(deps, { operation, input, actor, requestId, ipHash: "test" });
    },
    async value<I, R>(operation: Operation<I, R>, input: unknown, as: Role | Actor = "owner") {
      return (await this.run(operation, input, as)).result;
    },
  };
}

export type World = Awaited<ReturnType<typeof createWorld>>;
