import type { Role } from "@/lib/schema";

export const PERMISSIONS = [
  "customers.read",
  "customers.write",
  "packages.read",
  "packages.write",
  "invoices.generate",
  "invoices.void",
  /** Activate service before payment; the bill becomes an outstanding due. */
  "credit.grant",
  "payments.read",
  "payments.record",
  "payments.reverse",
  "expenses.read",
  "expenses.write",
  "reports.read",
  "import",
  "export",
  "staff.manage",
  /** Allow or disallow individual rights for collectors and viewers. */
  "staff.rights",
  "settings.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

const READ: Permission[] = ["customers.read", "packages.read", "payments.read", "expenses.read", "reports.read", "export"];

export const ROLE_PERMISSIONS: Record<Role, ReadonlySet<Permission>> = {
  owner: new Set(PERMISSIONS),
  manager: new Set<Permission>([
    ...READ,
    "customers.write",
    "packages.write",
    "invoices.generate",
    "invoices.void",
    "credit.grant",
    "payments.record",
    "payments.reverse",
    "expenses.write",
    "import",
    "staff.rights",
  ]),
  collector: new Set<Permission>(["customers.read", "packages.read", "invoices.generate", "payments.record"]),
  viewer: new Set<Permission>(READ),
};

export interface Actor {
  staffId: string;
  email: string;
  name: string;
  role: Role | "system";
  /** This person's own rights (role defaults plus what was allowed or taken away). */
  perms?: ReadonlySet<Permission>;
}

/** Whether a role, or a signed-in person with their own rights, may do something. */
export function can(who: Actor | Role | "system", permission: Permission): boolean {
  if (typeof who === "string") {
    if (who === "system") return true;
    return ROLE_PERMISSIONS[who]?.has(permission) ?? false;
  }
  if (who.role === "system") return true;
  if (who.perms) return who.perms.has(permission);
  return ROLE_PERMISSIONS[who.role]?.has(permission) ?? false;
}

/** What each right means, for the Rights screen. Grouped in display order. */
export const PERMISSION_INFO: Record<Permission, { group: string; label: string }> = {
  "customers.read": { group: "Customers", label: "See customers and bills" },
  "customers.write": { group: "Customers", label: "Add, edit and delete customers" },
  "invoices.generate": { group: "Bills", label: "Send bills" },
  "invoices.void": { group: "Bills", label: "Void or write off bills" },
  "credit.grant": { group: "Bills", label: "Activate before payment (pay later), add old dues, accept part of a bill" },
  "payments.read": { group: "Payments", label: "See payments" },
  "payments.record": { group: "Payments", label: "Record payments" },
  "payments.reverse": { group: "Payments", label: "Reverse payments" },
  "packages.read": { group: "Packages", label: "See packages" },
  "packages.write": { group: "Packages", label: "Add and edit packages" },
  "expenses.read": { group: "Money", label: "See expenses" },
  "expenses.write": { group: "Money", label: "Add and reverse expenses" },
  "reports.read": { group: "Money", label: "See dashboard money, profit and reports" },
  export: { group: "Data", label: "Export data" },
  import: { group: "Data", label: "Import customers" },
  "staff.rights": { group: "Admin", label: "Change other staff's rights (collectors and viewers)" },
  "staff.manage": { group: "Admin", label: "Add, edit and remove staff" },
  "settings.manage": { group: "Admin", label: "Change settings" },
};

/** Rights only an owner may hand out. */
export const OWNER_ONLY: ReadonlySet<Permission> = new Set(["staff.manage", "staff.rights", "settings.manage"]);

const isPermission = (p: string): p is Permission => (PERMISSIONS as readonly string[]).includes(p);

/**
 * A staff member's rights: their role's defaults, then the changes stored on
 * their row ("+payments.reverse,-invoices.void"). Owners always have everything.
 */
export function effectivePermissions(role: Role, overrides: string | undefined): ReadonlySet<Permission> {
  const set = new Set(ROLE_PERMISSIONS[role] ?? []);
  if (role === "owner") return set;
  for (const raw of (overrides ?? "").split(",")) {
    const t = raw.trim();
    const p = t.slice(1);
    if (!isPermission(p) || OWNER_ONLY.has(p) && role !== "manager") continue;
    if (t.startsWith("+")) set.add(p);
    else if (t.startsWith("-")) set.delete(p);
  }
  return set;
}

/** Store only the differences from the role's defaults, in a fixed order. */
export function overridesFor(role: Role, wanted: Iterable<Permission>): string {
  const want = new Set(wanted);
  const base = ROLE_PERMISSIONS[role];
  return PERMISSIONS.flatMap((p) => (want.has(p) && !base.has(p) ? [`+${p}`] : !want.has(p) && base.has(p) ? [`-${p}`] : [])).join(",");
}

/** The signed-in person for a Staff row. */
export function actorFromStaff(row: { staff_id: string; email: string; name: string; role: Role; permissions?: string }): Actor {
  return {
    staffId: row.staff_id,
    email: row.email,
    name: row.name || row.email,
    role: row.role,
    perms: effectivePermissions(row.role, row.permissions),
  };
}

/**
 * Whose rights an editor may change. Nobody changes their own or an owner's.
 * Owners change anyone else's; with "staff.rights", managers change collectors
 * and viewers.
 */
export function canEditRights(editor: Actor, target: { staff_id: string; role: Role }): boolean {
  if (target.role === "owner" || target.staff_id === editor.staffId) return false;
  if (editor.role === "owner" || editor.role === "system") return true;
  return can(editor, "staff.rights") && (target.role === "collector" || target.role === "viewer");
}

/** Which rights an editor may switch on or off for someone. */
export function grantable(editor: Actor): ReadonlySet<Permission> {
  if (editor.role === "owner" || editor.role === "system") return new Set(PERMISSIONS);
  return new Set(PERMISSIONS.filter((p) => can(editor, p) && !OWNER_ONLY.has(p)));
}

export const SYSTEM_ACTOR: Actor = { staffId: "system", email: "", name: "System", role: "system" };
