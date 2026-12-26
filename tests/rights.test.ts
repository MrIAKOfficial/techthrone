import { describe, expect, it } from "vitest";
import { actorFromStaff, can, effectivePermissions, overridesFor, ROLE_PERMISSIONS } from "@/lib/auth/permissions";
import { setStaffRights, upsertStaff } from "@/lib/domain/admin";
import { createCustomer } from "@/lib/domain/customers";
import { createPackage } from "@/lib/domain/packages";
import { generateInvoice, recordPayment, reversePayment } from "@/lib/domain/billing";
import { createWorld, type World } from "@/lib/testing/world";

/** The signed-in person as the app builds them: role plus their own rights. */
async function who(w: World, staffId: string) {
  const snap = await w.snapshot();
  return actorFromStaff(snap.staff.find((s) => s.data.staff_id === staffId)!.data);
}

async function seed(w: World) {
  const { package: pkg } = await w.value(createPackage, {
    package_name: "Fiber 20",
    speed: "20 Mbps",
    base_price: 1800,
    sell_price: 2500,
    duration_days: 30,
    is_active: true,
    parent_company: "Nayatel",
  });
  const { customer } = await w.value(createCustomer, { name: "Ali Khan", whatsapp: "03001234567", package_id: pkg.package_id });
  return customer;
}

const without = (set: Iterable<string>, ...drop: string[]) => [...set].filter((p) => !drop.includes(p));

describe("rights for each staff member", () => {
  it("stores only the differences from the role and reads them back", () => {
    const text = overridesFor("collector", [...ROLE_PERMISSIONS.collector, "payments.reverse"].filter((p) => p !== "invoices.generate") as never);
    expect(text).toBe("-invoices.generate,+payments.reverse");
    const eff = effectivePermissions("collector", text + ",+nonsense,+settings.manage");
    expect(eff.has("payments.reverse")).toBe(true);
    expect(eff.has("invoices.generate")).toBe(false);
    expect(eff.has("settings.manage")).toBe(false); // owner-only rights never reach collectors
    expect(effectivePermissions("owner", "-customers.read").has("customers.read")).toBe(true);
  });

  it("owner takes a right away and gives another, and it applies straight away", async () => {
    const w = await createWorld();
    const c = await seed(w);
    await w.value(setStaffRights, {
      staff_id: "S-003",
      rights: [...without(ROLE_PERMISSIONS.collector, "invoices.generate"), "payments.reverse"],
    });
    const collector = await who(w, "S-003");
    expect(can(collector, "invoices.generate")).toBe(false);
    await expect(w.run(generateInvoice, { customer_id: c.customer_id }, collector)).rejects.toMatchObject({ code: "forbidden" });

    await w.value(generateInvoice, { customer_id: c.customer_id });
    const { payment } = await w.value(recordPayment, { customer_id: c.customer_id, method: "cash" }, collector);
    await w.value(reversePayment, { payment_id: payment.payment_id, reason: "wrong customer" }, collector);
  });

  it("an old session loses a removed right on its next save", async () => {
    const w = await createWorld();
    const c = await seed(w);
    await w.value(setStaffRights, { staff_id: "S-003", rights: without(ROLE_PERMISSIONS.collector, "invoices.generate") });
    // Session actor still built from the role alone: the fresh Staff row wins.
    await expect(w.run(generateInvoice, { customer_id: c.customer_id }, "collector")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("managers change collectors and viewers only, and only rights they hold themselves", async () => {
    const w = await createWorld();
    const manager = await who(w, "S-002");
    await w.value(setStaffRights, { staff_id: "S-004", rights: [...ROLE_PERMISSIONS.viewer, "payments.record"] }, manager);
    expect(can(await who(w, "S-004"), "payments.record")).toBe(true);

    await expect(
      w.run(setStaffRights, { staff_id: "S-003", rights: [...ROLE_PERMISSIONS.collector, "settings.manage"] }, manager),
    ).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(setStaffRights, { staff_id: "S-002", rights: [] }, manager)).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(setStaffRights, { staff_id: "S-001", rights: [] }, manager)).rejects.toMatchObject({ code: "forbidden" });
    await expect(w.run(setStaffRights, { staff_id: "S-003", rights: [] }, "collector")).rejects.toMatchObject({ code: "forbidden" });
  });

  it("new staff can start with chosen rights; a role change starts from the new role", async () => {
    const w = await createWorld();
    const { staff } = await w.value(upsertStaff, {
      email: "new@example.com",
      name: "New",
      role: "collector",
      status: "active",
      rights: [...without(ROLE_PERMISSIONS.collector, "invoices.generate")],
    });
    expect(staff.permissions).toBe("-invoices.generate");

    const { staff: moved } = await w.value(upsertStaff, { staff_id: staff.staff_id, email: staff.email, name: "New", role: "viewer", status: "active" });
    expect(moved.permissions).toBe("");
    const { staff: kept } = await w.value(upsertStaff, { staff_id: staff.staff_id, email: staff.email, name: "New Name", role: "viewer", status: "active", rights: [...ROLE_PERMISSIONS.viewer, "payments.record"] });
    expect(kept.permissions).toBe("+payments.record");
    const { staff: renamed } = await w.value(upsertStaff, { staff_id: staff.staff_id, email: staff.email, name: "Renamed", role: "viewer", status: "active" });
    expect(renamed.permissions).toBe("+payments.record");
  });
});
