"use client";

import { toCsv } from "@/lib/csv";

export interface ExportSet {
  name: string;
  label: string;
  columns: string[];
  rows: unknown[][];
}

/** CSV built in the browser from data already loaded — no extra server round trip. */
export function Exporter({ sets, stamp }: { sets: ExportSet[]; stamp: string }) {
  const download = (s: ExportSet) => {
    const blob = new Blob(["\ufeff", toCsv(s.columns, s.rows)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${s.name}-${stamp}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="grid gap-2 sm:grid-cols-2">
      {sets.map((s) => (
        <button key={s.name} className="btn-secondary justify-between" onClick={() => download(s)}>
          <span>{s.label}</span>
          <span className="text-xs font-normal text-slate-500">{s.rows.length} rows</span>
        </button>
      ))}
    </div>
  );
}
