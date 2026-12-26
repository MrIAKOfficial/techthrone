import { can, type Permission } from "@/lib/auth/permissions";
import { LogoMark } from "@/components/Logo";
import { MobileNav, Sidebar, type NavItem } from "@/components/Nav";
import { requireActor } from "@/lib/server/actor";
import { getSnapshot } from "@/lib/server/read";
import { settingsOf } from "@/lib/snapshot";

export const dynamic = "force-dynamic";

const ITEMS: (NavItem & { perm: Permission })[] = [
  { href: "/", label: "Dashboard", perm: "customers.read" },
  { href: "/customers", label: "Customers", perm: "customers.read" },
  { href: "/invoices", label: "Bills", perm: "customers.read" },
  { href: "/packages", label: "Packages", perm: "packages.read" },
  { href: "/payments", label: "Payments", perm: "payments.read" },
  { href: "/expenses", label: "Expenses", perm: "expenses.read" },
  { href: "/reports", label: "Reports", perm: "reports.read" },
  { href: "/data", label: "Import / Export", perm: "export" },
  { href: "/staff", label: "Staff", perm: "staff.manage" },
  { href: "/settings", label: "Settings", perm: "settings.manage" },
];

export default async function AppLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const actor = await requireActor();
  const settings = settingsOf(await getSnapshot());
  const items = ITEMS.filter(
    (i) =>
      can(actor, i.perm) || (i.href === "/staff" && can(actor, "staff.rights")),
  );
  return (
    <div className="min-h-dvh lg:pl-64">
      <Sidebar
        items={items}
        brand={settings.brand_name}
        tagline={String(settings.brand_tagline ?? "")}
        user={{ name: actor.name, role: actor.role }}
      />
      <header className="sticky top-0 z-30 border-b border-slate-200/80 bg-white/90 backdrop-blur lg:hidden">
        <div className="mx-auto flex max-w-6xl items-center gap-2.5 px-4 py-3">
          <LogoMark size={34} />
          <div className="min-w-0">
            <div className="truncate text-[15px] leading-tight font-bold">
              {settings.brand_name}
            </div>
            <div className="truncate text-[11px] leading-tight text-slate-500">
              {actor.name} · <span className="capitalize">{actor.role}</span>
            </div>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-[90rem] px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-6 sm:pt-6 lg:px-8 lg:pt-8 lg:pb-12">
        {children}
      </main>
      <MobileNav items={items} user={{ name: actor.name, role: actor.role }} />
    </div>
  );
}
