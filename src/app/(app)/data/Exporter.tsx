"use client";

import { toCsv } from "@/lib/csv";

export interface ExportSet {
  name: string;
  label: string;
  columns: string[];
  rows: unknown[][];
}

/** CSV built in the browser from data already loaded — no extra server round trip. */
export function Exporter({
  sets,
  stamp,
}: {
  sets: ExportSet[];
  stamp: string;
}) {
  const download = (s: ExportSet) => {
    const blob = new Blob(["\ufeff", toCsv(s.columns, s.rows)], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s.name}-${stamp}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <ul className="divide-y divide-slate-100">
      {sets.map((s) => (
        <li
          key={s.name}
          className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0"
        >
          <div
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[10px] font-bold text-emerald-700"
            aria-hidden="true"
          >
            CSV
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm leading-snug font-medium text-slate-900">
              {s.label}
            </div>
            <div className="text-xs text-slate-500">
              {s.rows.length} row{s.rows.length === 1 ? "" : "s"} ·{" "}
              {s.columns.length} columns
            </div>
          </div>
          <button
            type="button"
            className="btn-secondary btn-sm shrink-0"
            onClick={() => download(s)}
            aria-label={`Download ${s.label}`}
          >
            <svg
              viewBox="0 0 20 20"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              className="h-3.5 w-3.5"
              aria-hidden="true"
            >
              <path
                d="M10 3v10m0 0-4-4m4 4 4-4M4 16h12"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Download
          </button>
        </li>
      ))}
    </ul>
  );
}
