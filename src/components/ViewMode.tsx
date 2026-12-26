"use client";

import { useSyncExternalStore, type ReactNode } from "react";

export type ViewMode = "cards" | "list";

const EVENT = "techthrone:view-mode";
const keyOf = (page: string) => `view-mode:${page}`;

function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** The list/cards choice for one page, remembered on this device. */
export function useViewMode(
  page: string,
  fallback: ViewMode = "cards",
): [ViewMode, (m: ViewMode) => void] {
  const mode = useSyncExternalStore(
    subscribe,
    () => {
      try {
        const v = localStorage.getItem(keyOf(page));
        return v === "list" || v === "cards" ? v : fallback;
      } catch {
        return fallback;
      }
    },
    () => fallback,
  );
  const set = (m: ViewMode) => {
    try {
      localStorage.setItem(keyOf(page), m);
    } catch {
      /* private mode: choice just isn't remembered */
    }
    window.dispatchEvent(new Event(EVENT));
  };
  return [mode, set];
}

const ICONS: Record<ViewMode, ReactNode> = {
  cards: (
    <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />
  ),
  list: <path d="M4 6h16M4 12h16M4 18h16" />,
};

export function ViewToggle({
  mode,
  onChange,
}: {
  mode: ViewMode;
  onChange: (m: ViewMode) => void;
}) {
  return (
    <div
      role="group"
      aria-label="Show as"
      className="inline-flex shrink-0 rounded-lg border border-slate-200 bg-white p-0.5"
    >
      {(["cards", "list"] as const).map((m) => (
        <button
          key={m}
          type="button"
          aria-pressed={mode === m}
          onClick={() => onChange(m)}
          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition ${mode === m ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100"}`}
        >
          <svg
            viewBox="0 0 24 24"
            className="h-3.5 w-3.5"
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            aria-hidden="true"
          >
            {ICONS[m]}
          </svg>
          {m === "cards" ? "Cards" : "List"}
        </button>
      ))}
    </div>
  );
}

/**
 * For server pages: both layouts are rendered on the server and this shows
 * the one the person picked, with the switch above it.
 */
export function ViewSwitch({
  page,
  label,
  cards,
  list,
}: {
  page: string;
  label?: ReactNode;
  cards: ReactNode;
  list: ReactNode;
}) {
  const [mode, setMode] = useViewMode(page);
  return (
    <>
      <div className="mb-3 flex items-center justify-between gap-3">
        <div className="min-w-0 text-xs text-slate-500">{label}</div>
        <ViewToggle mode={mode} onChange={setMode} />
      </div>
      {mode === "cards" ? cards : list}
    </>
  );
}
