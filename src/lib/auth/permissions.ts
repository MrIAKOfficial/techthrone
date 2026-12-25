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
  ]),
  collector: new Set<Permission>(["customers.read", "packages.read", "invoices.generate", "payments.record"]),
  viewer: new Set<Permission>(READ),
};

export function can(role: Role | "system", permission: Permission): boolean {
  if (role === "system") return true;
  return ROLE_PERMISSIONS[role]?.has(permission) ?? false;
}

export interface Actor {
  staffId: string;
  email: string;
  name: string;
  role: Role | "system";
}

export const SYSTEM_ACTOR: Actor = { staffId: "system", email: "", name: "System", role: "system" };
