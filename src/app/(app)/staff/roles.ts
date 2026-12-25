import type { Role } from "@/lib/schema";

export const ROLE_INFO: Record<Role, { label: string; help: string }> = {
  owner: { label: "Owner", help: "Everything, including staff and settings" },
  manager: {
    label: "Manager",
    help: "Customers, packages, bills, payments, reversals, expenses, import, reports",
  },
  collector: {
    label: "Collector",
    help: "Send bills, record payments, view customers",
  },
  viewer: { label: "Viewer", help: "Can look at everything, change nothing" },
};
