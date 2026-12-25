"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, useTransition } from "react";
import { PRESET_LABELS, PRESETS, type Preset } from "@/lib/domain/analytics";

export interface FilterOptions {
  packages: { id: string; name: string }[];
  areas: string[];
  methods: { id: string; name: string }[];
  categories: { id: string; name: string }[];
}

export interface Current {
  preset: Preset;
  from: string;
  to: string;
  pkg: string;
  area: string;
  method: string;
  cat: string;
  parent: boolean;
}

/** Filters live in the URL so a view can be bookmarked or shared. */
export function DashboardFilters({ options, current }: { options: FilterOptions; current: Current }) {
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const [pending, start] = useTransition();
  const [sheet, setSheet] = useState(false);
  const [from, setFrom] = useState(current.from);
  const [to, setTo] = useState(current.to);

  function apply(changes: Record<string, string>) {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) {
      if (v) next.set(k, v);
      else next.delete(k);
    }
    if (changes.range && changes.range !== "custom") {
      next.delete("from");
      next.delete("to");
    }
    if (next.get("range") === "month") next.delete("range");
    start(() => router.replace(`${path}${next.size ? `?${next}` : ""}`, { scroll: false }));
  }

  const active = [current.pkg, current.area, current.method, current.cat, current.parent ? "1" : ""].filter(Boolean).length;

  const selects = (
    <>
      <Select label="Package" value={current.pkg} onChange={(v) => apply({ pkg: v })} options={options.packages.map((p) => [p.id, p.name])} all="All packages" />
      <Select label="Area" value={current.area} onChange={(v) => apply({ area: v })} options={options.areas.map((a) => [a, a])} all="All areas" />
      <Select label="Payment method" value={current.method} onChange={(v) => apply({ method: v })} options={options.methods.map((m) => [m.id, m.name])} all="All methods" />
      <Select label="Expense type" value={current.cat} onChange={(v) => apply({ cat: v })} options={options.categories.map((c) => [c.id, c.name])} all="All expenses" />
      <label className="flex items-center gap-2 text-sm text-slate-700">
        <input type="checkbox" className="h-4 w-4 rounded border-slate-300" checked={current.parent} onChange={(e) => apply({ parent: e.target.checked ? "1" : "" })} />
        Count parent-company bills as expenses
      </label>
    </>
  );

  return (
    <div className={`mb-5 transition-opacity ${pending ? "opacity-60" : ""}`} aria-busy={pending}>
      <div className="flex items-center gap-2">
        <div className="-mx-4 flex min-w-0 flex-1 gap-1.5 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Date range">
          {PRESETS.map((p) => (
            <button
              key={p}
              onClick={() => (p === "custom" ? apply({ range: "custom", from, to }) : apply({ range: p }))}
              aria-pressed={current.preset === p}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-xs font-semibold whitespace-nowrap transition ${
                current.preset === p ? "border-slate-900 bg-slate-900 text-white" : "border-slate-200 bg-white text-slate-600 hover:border-slate-400"
              }`}
            >
              {PRESET_LABELS[p]}
            </button>
          ))}
        </div>
        <button onClick={() => setSheet(true)} className="btn btn-secondary btn-sm shrink-0 lg:hidden" aria-haspopup="dialog">
          Filters{active ? <span className="ml-1 rounded-full bg-brand-600 px-1.5 text-[10px] text-white">{active}</span> : null}
        </button>
      </div>

      {current.preset === "custom" && (
        <form
          className="mt-2 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            apply({ range: "custom", from, to });
          }}
        >
          <label className="text-xs text-slate-600">
            From
            <input type="date" className="input mt-0.5 py-1.5" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="text-xs text-slate-600">
            To
            <input type="date" className="input mt-0.5 py-1.5" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
          </label>
          <button className="btn btn-primary btn-sm">Apply</button>
        </form>
      )}

      <div className="mt-3 hidden flex-wrap items-end gap-3 lg:flex">
        {selects}
        {active > 0 && (
          <button className="text-xs font-semibold text-brand-600 hover:underline" onClick={() => apply({ pkg: "", area: "", method: "", cat: "", parent: "" })}>
            Clear filters
          </button>
        )}
      </div>

      {sheet && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 lg:hidden" onClick={() => setSheet(false)}>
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
              {active > 0 && (
                <button className="text-sm font-semibold text-brand-600" onClick={() => apply({ pkg: "", area: "", method: "", cat: "", parent: "" })}>
                  Clear all
                </button>
              )}
            </div>
            <div className="grid gap-4">{selects}</div>
            <button className="btn btn-primary mt-6 w-full" onClick={() => setSheet(false)}>
              Show results
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function Select({ label, value, onChange, options, all }: { label: string; value: string; onChange: (v: string) => void; options: [string, string][]; all: string }) {
  return (
    <label className="block min-w-40 text-xs font-medium text-slate-600">
      {label}
      <select className="input mt-1 py-2" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{all}</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
