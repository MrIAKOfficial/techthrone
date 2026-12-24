import { can, type Permission } from "@/lib/auth/permissions";
import { Nav, type NavItem } from "@/components/Nav";
import { requireActor } from "@/lib/server/actor";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

const ITEMS: (NavItem & { perm: Permission })[] = [
  { href: "/", label: "Dashboard", perm: "customers.read" },
  { href: "/customers", label: "Customers", perm: "customers.read" },
  { href: "/packages", label: "Packages", perm: "packages.read" },
  { href: "/payments", label: "Payments", perm: "payments.read" },
  { href: "/expenses", label: "Expenses", perm: "expenses.read" },
  { href: "/reports", label: "Reports", perm: "reports.read" },
  { href: "/data", label: "Import / Export", perm: "export" },
  { href: "/staff", label: "Staff", perm: "staff.manage" },
  { href: "/settings", label: "Settings", perm: "settings.manage" },
];

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const actor = await requireActor();
  const settings = settingsOf(await getSnapshot());
  const items = ITEMS.filter((i) => can(actor.role, i.perm));
  return (
    <div className="min-h-dvh">
      <header className="bg-slate-900 text-white">
        <div className="mx-auto max-w-6xl px-4 pt-3 pb-2">
          <div className="mb-2 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 font-bold">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-brand-600">⌁</span>
              {settings.brand_name}
            </div>
            <div className="flex items-center gap-3 text-sm">
              <span className="hidden text-slate-300 sm:inline">
                {actor.name} · <span className="capitalize">{actor.role}</span>
              </span>
              <form action="/api/auth/signout" method="post">
                <button className="rounded-lg px-2 py-1 text-slate-300 hover:bg-white/10 hover:text-white">Sign out</button>
              </form>
            </div>
          </div>
          <Nav items={items} />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-5 sm:py-7">{children}</main>
    </div>
  );
}
