import Link from "next/link";
import type { ReactNode } from "react";

export function PageHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900 lg:text-[28px]">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 text-sm text-slate-500">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

const TONES = {
  slate: "bg-slate-100 text-slate-700",
  green: "bg-emerald-50 text-emerald-700 ring-1 ring-emerald-200",
  amber: "bg-amber-50 text-amber-800 ring-1 ring-amber-200",
  red: "bg-red-50 text-red-700 ring-1 ring-red-200",
  blue: "bg-brand-50 text-brand-700 ring-1 ring-brand-100",
  gray: "bg-slate-100 text-slate-500",
} as const;
export type Tone = keyof typeof TONES;

export function Badge({
  tone = "slate",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap ${TONES[tone]}`}
    >
      {children}
    </span>
  );
}

export function Stat({
  label,
  value,
  hint,
  tone,
  href,
  delta,
  emphasis,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  tone?: "red" | "amber" | "green";
  href?: string;
  /** Change vs the previous period; `good` says which direction is good news. */
  delta?: { change: number | null; good: "up" | "down"; label?: string };
  emphasis?: boolean;
}) {
  const color =
    tone === "red"
      ? "text-red-600"
      : tone === "amber"
        ? "text-amber-600"
        : tone === "green"
          ? "text-emerald-600"
          : "text-slate-900";
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="text-xs font-medium text-slate-500">{label}</div>
        {delta && <Delta {...delta} />}
      </div>
      <div
        className={`mt-1.5 font-bold tracking-tight tabular-nums ${emphasis ? "text-2xl sm:text-3xl" : "text-xl sm:text-2xl"} ${color}`}
      >
        {value}
      </div>
      {hint && <div className="mt-1 text-xs text-slate-500">{hint}</div>}
    </>
  );
  const cls = `card block h-full p-4 ${emphasis ? "ring-1 ring-slate-900/5" : ""}`;
  return href ? (
    <Link
      href={href}
      className={`${cls} transition hover:border-brand-500 hover:shadow-md`}
    >
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** ▲ 12% / ▼ 4% chip. The arrow shows direction; the colour says good or bad. */
export function Delta({
  change,
  good,
  label,
}: {
  change: number | null;
  good: "up" | "down";
  label?: string;
}) {
  if (change === null || !Number.isFinite(change)) return null;
  const pct = Math.round(change * 100);
  if (pct === 0)
    return (
      <span className="rounded-md bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold text-slate-500">
        0%
      </span>
    );
  const up = pct > 0;
  const isGood = up === (good === "up");
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${isGood ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700"}`}
      title={label ?? "vs previous period"}
    >
      <span aria-hidden="true">{up ? "▲" : "▼"}</span>
      <span className="sr-only">{up ? "up" : "down"}</span>
      {Math.abs(pct) > 999 ? ">999" : Math.abs(pct)}%
    </span>
  );
}

/** Relative change, or null when there is nothing to compare with. */
export function change(now: number, before: number | undefined): number | null {
  if (before === undefined || before === 0) return null;
  return (now - before) / Math.abs(before);
}

/** `flush`: the body runs edge to edge (lists, tables) under a bordered header. */
export function Card({
  title,
  action,
  children,
  className = "",
  flush = false,
}: {
  title?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  flush?: boolean;
}) {
  const head = (title || action) && (
    <div
      className={`flex items-center justify-between gap-3 ${flush ? "border-b border-slate-100 px-4 py-3 sm:px-5" : "mb-4"}`}
    >
      {title && (
        <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
      )}
      {action}
    </div>
  );
  return (
    <section
      className={`card ${flush ? "overflow-clip" : "p-4 sm:p-5"} ${className}`}
    >
      {head}
      {children}
    </section>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="card px-4 py-10 text-center text-sm text-slate-500">
      {children}
    </div>
  );
}

export function Notice({
  tone = "amber",
  children,
}: {
  tone?: "amber" | "red" | "blue";
  children: ReactNode;
}) {
  const cls =
    tone === "red"
      ? "border-red-200 bg-red-50 text-red-800"
      : tone === "blue"
        ? "border-brand-100 bg-brand-50 text-brand-700"
        : "border-amber-200 bg-amber-50 text-amber-900";
  return (
    <div className={`mb-4 rounded-lg border px-4 py-3 text-sm ${cls}`}>
      {children}
    </div>
  );
}
