"use client";

import Link from "next/link";
import { LogoMark } from "./Logo";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

export interface NavItem {
  href: string;
  label: string;
}

const isActive = (path: string, href: string) =>
  href === "/" ? path === "/" : path === href || path.startsWith(`${href}/`);

/** Large screens: a fixed sidebar with every section. */
export function Sidebar({
  items,
  brand,
  tagline,
  user,
}: {
  items: NavItem[];
  brand: string;
  tagline: string;
  user: { name: string; role: string };
}) {
  const path = usePathname();
  return (
    <aside
      className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-slate-950 text-slate-300 lg:flex"
      aria-label="Sidebar"
    >
      <div className="flex items-center gap-3 px-5 pt-6 pb-5">
        <LogoMark
          size={38}
          className="drop-shadow-[0_4px_12px_rgba(37,99,235,0.35)]"
        />
        <div className="min-w-0">
          <div className="truncate text-[15px] font-bold text-white">
            {brand}
          </div>
          <div className="truncate text-[11px] text-slate-400">
            {tagline || "Billing & customers"}
          </div>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3" aria-label="Main">
        <ul className="space-y-0.5">
          {items.map((it) => {
            const active = isActive(path, it.href);
            return (
              <li key={it.href}>
                <Link
                  href={it.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${active ? "bg-white/10 text-white" : "text-slate-400 hover:bg-white/5 hover:text-white"}`}
                >
                  <span className={active ? "text-brand-100" : ""}>
                    <Icon name={it.href} active={active} small />
                  </span>
                  {it.label}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div className="m-3 rounded-xl bg-white/5 p-3">
        <div className="truncate text-sm font-semibold text-white">
          {user.name}
        </div>
        <div className="mb-2 text-xs text-slate-400 capitalize">
          {user.role}
        </div>
        <form action="/api/auth/signout" method="post">
          <button className="w-full rounded-lg border border-white/10 px-3 py-1.5 text-xs font-semibold text-slate-200 hover:bg-white/10">
            Sign out
          </button>
        </form>
      </div>
    </aside>
  );
}

const PRIMARY = ["/", "/customers", "/invoices", "/payments"];

/**
 * Phones: a bottom tab bar with the four most used screens and "More" for the
 * rest, so every screen is one tap away and nothing hides off the edge.
 */
export function MobileNav({
  items,
  user,
}: {
  items: NavItem[];
  user: { name: string; role: string };
}) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const primary = PRIMARY.map((h) => items.find((i) => i.href === h))
    .filter((i): i is NavItem => !!i)
    .slice(0, 4);
  const rest = items.filter((i) => !primary.includes(i));
  const moreActive = rest.some((i) => isActive(path, i.href));

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <nav
        className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden"
        aria-label="Main"
      >
        <ul
          className="mx-auto grid max-w-md"
          style={{
            gridTemplateColumns: `repeat(${primary.length + 1}, minmax(0, 1fr))`,
          }}
        >
          {primary.map((it) => {
            const active = isActive(path, it.href);
            return (
              <li key={it.href}>
                <Link
                  href={it.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-semibold ${active ? "text-brand-600" : "text-slate-500"}`}
                >
                  <Icon name={it.href} active={active} />
                  {SHORT[it.href] ?? it.label}
                </Link>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-expanded={open}
              className={`flex h-16 w-full flex-col items-center justify-center gap-1 text-[11px] font-semibold ${moreActive || open ? "text-brand-600" : "text-slate-500"}`}
            >
              <Icon name="more" active={moreActive} />
              More
            </button>
          </li>
        </ul>
      </nav>

      {open && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 lg:hidden"
          onClick={() => setOpen(false)}
          role="presentation"
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="All sections"
            className="absolute inset-x-0 bottom-0 rounded-t-2xl bg-white p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" />
            <div className="mb-3 flex items-center justify-between">
              <div className="min-w-0">
                <div className="truncate font-semibold">{user.name}</div>
                <div className="text-xs text-slate-500 capitalize">
                  {user.role}
                </div>
              </div>
              <form action="/api/auth/signout" method="post">
                <button className="btn-secondary btn-sm">Sign out</button>
              </form>
            </div>
            <ul className="grid grid-cols-3 gap-2">
              {items.map((it) => {
                const active = isActive(path, it.href);
                return (
                  <li key={it.href}>
                    <Link
                      href={it.href}
                      onClick={() => setOpen(false)}
                      aria-current={active ? "page" : undefined}
                      className={`flex h-20 flex-col items-center justify-center gap-1.5 rounded-xl border text-center text-xs font-semibold ${active ? "border-brand-500 bg-brand-50 text-brand-700" : "border-slate-200 text-slate-700"}`}
                    >
                      <Icon name={it.href} active={active} />
                      {it.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

const SHORT: Record<string, string> = { "/": "Home" };

const PATHS: Record<string, string> = {
  "/": "M3 11.5 12 4l9 7.5M5 10v10h5v-6h4v6h5V10",
  "/customers":
    "M16 19v-1a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v1M9 10a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM22 19v-1a4 4 0 0 0-3-3.87M16 3.13a3.5 3.5 0 0 1 0 6.75",
  "/payments": "M2 7h20v12H2zM2 11h20M6 15h4",
  "/invoices": "M14 3H6v18h12V7l-4-4ZM14 3v4h4M9 12h6M9 16h6",
  "/packages":
    "M12 3 3 7.5 12 12l9-4.5L12 3ZM3 12l9 4.5 9-4.5M3 16.5 12 21l9-4.5",
  "/expenses": "M12 2v20M17 6H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6",
  "/reports": "M4 20V10M10 20V4M16 20v-7M22 20H2",
  "/data": "M12 3v12m0 0-4-4m4 4 4-4M4 17v3h16v-3",
  "/staff": "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21a8 8 0 0 1 16 0",
  "/settings":
    "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z",
  more: "M4 6h16M4 12h16M4 18h16",
  wifi: "M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M2 9a15 15 0 0 1 20 0M12 19.5h.01",
  filter: "M3 5h18l-7 8.5V19l-4 2v-7.5L3 5Z",
};

export function Icon({
  name,
  active,
  small,
}: {
  name: string;
  active?: boolean;
  small?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={small ? "h-5 w-5" : "h-6 w-6"}
      fill="none"
      stroke="currentColor"
      strokeWidth={active ? 2.2 : 1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name] ?? PATHS.more} />
    </svg>
  );
}
