"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { PRESET_LABELS, PRESETS, type Preset } from "@/lib/domain/analytics";

export interface SelectFilter {
  /** URL parameter name. */
  param: string;
  label: string;
  /** Label of the "no filter" option, e.g. "All methods". */
  all: string;
  value: string;
  options: [value: string, label: string][];
}

export interface ToggleFilter {
  param: string;
  label: string;
  checked: boolean;
}

/**
 * One filter bar for every list page: search, date-range chips, dropdowns and
 * toggles. Everything lives in the URL, so a filtered view can be bookmarked,
 * shared, and survives a refresh. On phones the dropdowns move into a sheet.
 */
export function ListFilters({
  range,
  search,
  selects = [],
  toggles = [],
  resetParams = [],
}: {
  range?: {
    preset: Preset;
    from: string;
    to: string;
    presets?: readonly Preset[];
    defaultPreset?: Preset;
  };
  search?: { placeholder: string; value: string };
  selects?: SelectFilter[];
  toggles?: ToggleFilter[];
  /** Extra URL params to drop when filters change (e.g. pagination). */
  resetParams?: string[];
}) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [sheet, setSheet] = useState(false);
  const [q, setQ] = useState(search?.value ?? "");
  const [from, setFrom] = useState(range?.from ?? "");
  const [to, setTo] = useState(range?.to ?? "");
  const defaultPreset = range?.defaultPreset ?? "month";

  function apply(changes: Record<string, string>) {
    const next = new URLSearchParams(params.toString());
    for (const p of resetParams) next.delete(p);
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (changes.range !== undefined && changes.range !== "custom") {
      next.delete("from");
      next.delete("to");
    }
    if (next.get("range") === defaultPreset) next.delete("range");
    const qs = next.toString();
    start(() => router.replace(qs ? `${path}?${qs}` : path, { scroll: false }));
  }

  // Keep the selected range chip in view on narrow screens.
  const chips = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const id = requestAnimationFrame(() => {
      const box = chips.current?.parentElement;
      const el = chips.current?.querySelector<HTMLElement>(
        "[aria-pressed=true]",
      );
      if (!box || !el || box.scrollWidth <= box.clientWidth) return;
      const target =
        el.getBoundingClientRect().left -
        box.getBoundingClientRect().left +
        box.scrollLeft -
        box.clientWidth / 2 +
        el.offsetWidth / 2;
      box.scrollLeft = Math.max(0, target);
    });
    return () => cancelAnimationFrame(id);
  }, [range?.preset]);

  // Search: update the URL shortly after typing stops.
  const first = useRef(true);
  useEffect(() => {
    if (!search) return;
    if (first.current) {
      first.current = false;
      return;
    }
    const t = setTimeout(() => apply({ q: q.trim() }), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const applied = [
    ...selects
      .filter((s) => s.value)
      .map((s) => ({
        param: s.param,
        text: `${s.label}: ${s.options.find(([v]) => v === s.value)?.[1] ?? s.value}`,
      })),
    ...toggles
      .filter((t) => t.checked)
      .map((t) => ({ param: t.param, text: t.label })),
  ];
  const clearAll = () =>
    apply(
      Object.fromEntries([
        ...selects.map((s) => [s.param, ""]),
        ...toggles.map((t) => [t.param, ""]),
      ]),
    );

  const controls = (
    <>
      {selects.map((s) => (
        <label
          key={s.param}
          className="block min-w-0 text-xs font-medium text-slate-600 lg:w-40"
        >
          {s.label}
          <select
            className="input mt-1 py-2 text-sm"
            value={s.value}
            onChange={(e) => apply({ [s.param]: e.target.value })}
          >
            <option value="">{s.all}</option>
            {s.options.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
      ))}
      {toggles.map((t) => (
        <label
          key={t.param}
          className="flex items-center gap-2 text-sm text-slate-700 lg:self-end lg:pb-2.5"
        >
          <input
            type="checkbox"
            className="h-4 w-4 rounded border-slate-300"
            checked={t.checked}
            onChange={(e) => apply({ [t.param]: e.target.checked ? "1" : "" })}
          />
          {t.label}
        </label>
      ))}
    </>
  );

  return (
    <div
      className={`card mb-5 p-3 transition-opacity sm:p-4 ${pending ? "opacity-70" : ""}`}
      aria-busy={pending}
    >
      {(search || selects.length > 0 || toggles.length > 0) && (
        <div className="flex gap-2">
          {search && (
            <label className="relative block flex-1">
              <span className="sr-only">Search</span>
              <svg
                viewBox="0 0 24 24"
                className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-slate-400"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <circle cx="11" cy="11" r="7" />
                <path d="m20 20-3.5-3.5" strokeLinecap="round" />
              </svg>
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder={search.placeholder}
                className="input pl-9"
              />
            </label>
          )}
          {(selects.length > 0 || toggles.length > 0) && (
            <button
              type="button"
              onClick={() => setSheet(true)}
              className={`btn-secondary shrink-0 lg:hidden ${search ? "" : "ml-auto"}`}
              aria-haspopup="dialog"
            >
              <svg
                viewBox="0 0 24 24"
                className="h-4 w-4"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                aria-hidden="true"
              >
                <path d="M4 6h16M7 12h10M10 18h4" strokeLinecap="round" />
              </svg>
              Filters
              {applied.length > 0 && (
                <span className="rounded-full bg-brand-600 px-1.5 text-[11px] text-white">
                  {applied.length}
                </span>
              )}
            </button>
          )}
        </div>
      )}

      {range && (
        <div
          className={`-mx-3 overflow-x-auto px-3 [scrollbar-width:none] sm:-mx-4 sm:px-4 ${search || selects.length ? "mt-3" : ""}`}
        >
          <div
            ref={chips}
            className="flex gap-1.5 whitespace-nowrap lg:flex-wrap"
            role="group"
            aria-label="Date range"
          >
            {(range.presets ?? PRESETS).map((p) => {
              const on = range.preset === p;
              return (
                <button
                  key={p}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    p === "custom"
                      ? apply({ range: "custom", from, to })
                      : apply({ range: p })
                  }
                  className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${on ? "bg-slate-900 text-white shadow-sm" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
                >
                  {PRESET_LABELS[p]}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {range?.preset === "custom" && (
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            apply({ range: "custom", from, to });
          }}
        >
          <label className="text-xs font-medium text-slate-600">
            From
            <input
              type="date"
              className="input mt-1 py-1.5"
              value={from}
              max={to}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label className="text-xs font-medium text-slate-600">
            To
            <input
              type="date"
              className="input mt-1 py-1.5"
              value={to}
              min={from}
              onChange={(e) => setTo(e.target.value)}
            />
          </label>
          <button className="btn-primary btn-sm mb-0.5">Apply</button>
        </form>
      )}

      {(selects.length > 0 || toggles.length > 0) && (
        <div className="mt-3 hidden flex-wrap items-end gap-3 border-t border-slate-100 pt-3 lg:flex">
          {controls}
        </div>
      )}

      {applied.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {applied.map((a) => (
            <button
              key={a.param}
              type="button"
              onClick={() => apply({ [a.param]: "" })}
              className="inline-flex items-center gap-1 rounded-full bg-brand-50 py-1 pr-2 pl-2.5 text-xs font-semibold text-brand-700 ring-1 ring-brand-100 hover:bg-brand-100"
              aria-label={`Remove filter ${a.text}`}
            >
              {a.text}
              <span aria-hidden="true">✕</span>
            </button>
          ))}
          {applied.length > 1 && (
            <button
              type="button"
              onClick={clearAll}
              className="px-1 text-xs font-semibold text-slate-500 hover:text-slate-900"
            >
              Clear all
            </button>
          )}
        </div>
      )}

      {sheet && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/50 lg:hidden"
          onClick={() => setSheet(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Filters"
            className="absolute inset-x-0 bottom-0 max-h-[85dvh] overflow-y-auto rounded-t-3xl bg-white p-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-slate-200" />
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">Filters</h2>
              {applied.length > 0 && (
                <button
                  type="button"
                  className="text-sm font-semibold text-brand-600"
                  onClick={clearAll}
                >
                  Clear all
                </button>
              )}
            </div>
            <div className="grid gap-4">{controls}</div>
            <button
              type="button"
              className="btn-primary mt-6 w-full"
              onClick={() => setSheet(false)}
            >
              Show results
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
