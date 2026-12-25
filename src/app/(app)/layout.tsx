import { can, type Permission } from "@/lib/auth/permissions";
import { MobileNav, Nav, type NavItem } from "@/components/Nav";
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
      <header className="sticky top-0 z-30 bg-slate-900 text-white md:static">
        <div className="mx-auto max-w-6xl px-4 py-2.5 md:pt-3 md:pb-2">
          <div className="flex items-center justify-between gap-3 md:mb-2">
            <div className="flex min-w-0 items-center gap-2 font-bold">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-brand-600">⌁</span>
              <span className="truncate">{settings.brand_name}</span>
            </div>
            <div className="hidden items-center gap-3 text-sm md:flex">
              <span className="text-slate-300">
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
      <main className="mx-auto max-w-6xl px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:pt-7 md:pb-10">{children}</main>
      <MobileNav items={items} user={{ name: actor.name, role: actor.role }} />
    </div>
  );
}
