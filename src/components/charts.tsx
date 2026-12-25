"use client";

import { useEffect, useRef, useState } from "react";

/**
 * Hand-rolled SVG charts (no chart library). Colours are the dataviz
 * reference palette's validated slots: series-1 blue, series-2 orange, and the
 * blue/red diverging pair for profit vs loss. Every chart has a hover tooltip
 * and a table view; text never wears the series colour.
 */

export interface TrendPoint {
  key: string;
  label: string;
  range: string;
  collected: number;
  packageCost: number;
  grossProfit: number;
  expenses: number;
  netProfit: number;
}

const SERIES_1 = "var(--color-series-1)";
const SERIES_2 = "var(--color-series-2)";
const GAIN = "var(--color-gain)";
const LOSS = "var(--color-loss)";

function useWidth<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!ref.current) return;
    const ro = new ResizeObserver(([e]) =>
      setW(Math.floor(e!.contentRect.width)),
    );
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}

/** 12,500 → 12.5k; 1,250,000 → 1.25M. */
export function compact(n: number): string {
  const a = Math.abs(n);
  const sign = n < 0 ? "−" : "";
  if (a >= 1_000_000)
    return `${sign}${+(a / 1_000_000).toFixed(a >= 10_000_000 ? 0 : 2)}M`;
  if (a >= 1_000)
    return `${sign}${+(a / 1_000).toFixed(a >= 100_000 ? 0 : 1)}k`;
  return `${sign}${a}`;
}

function niceMax(v: number): number {
  if (v <= 0) return 0;
  const p = 10 ** Math.floor(Math.log10(v));
  const m = v / p;
  return (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
}

/** A bar whose data end has 4px rounded corners and whose base sits flat on the baseline. */
function barPath(x: number, w: number, y0: number, y1: number): string {
  const h = Math.abs(y1 - y0);
  if (h < 0.5) return "";
  const r = Math.min(4, w / 2, h);
  if (y1 < y0) {
    // grows up from the baseline
    return `M${x},${y0}V${y1 + r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 + r}V${y0}Z`;
  }
  return `M${x},${y0}V${y1 - r}Q${x},${y1} ${x + r},${y1}H${x + w - r}Q${x + w},${y1} ${x + w},${y1 - r}V${y0}Z`;
}

type Mode = "flow" | "net";

export function TrendChart({
  points,
  currency,
  granularity,
}: {
  points: TrendPoint[];
  currency: string;
  granularity: string;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const [mode, setMode] = useState<Mode>("flow");
  const [hover, setHover] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const money = (n: number) =>
    `${n < 0 ? "−" : ""}${currency} ${Math.abs(n).toLocaleString("en-US")}`;

  const H = 220;
  const pad = { l: 40, r: 8, t: 10, b: 26 };
  const plotW = Math.max(0, width - pad.l - pad.r);
  const plotH = H - pad.t - pad.b;

  const values =
    mode === "flow"
      ? points.flatMap((p) => [p.collected, p.expenses])
      : points.map((p) => p.netProfit);
  const hi = niceMax(Math.max(0, ...values));
  const lo = -niceMax(Math.max(0, ...values.map((v) => -v)));
  const span = hi - lo || 1;
  const y = (v: number) => pad.t + ((hi - v) / span) * plotH;
  const ticks =
    lo < 0
      ? [lo, lo / 2, 0, hi / 2, hi].filter((v, i, a) => a.indexOf(v) === i)
      : [0, hi / 4, hi / 2, (3 * hi) / 4, hi];

  const n = Math.max(1, points.length);
  const slot = plotW / n;
  const groupW = Math.min(44, slot * 0.72);
  const barW =
    mode === "flow"
      ? Math.max(2, (groupW - 2) / 2)
      : Math.max(2, Math.min(28, slot * 0.6));
  const every = Math.max(1, Math.ceil(n / Math.max(1, Math.floor(plotW / 46))));
  const hp = hover !== null ? points[hover] : null;

  const totals = points.reduce(
    (s, p) => ({
      collected: s.collected + p.collected,
      expenses: s.expenses + p.expenses,
      net: s.net + p.netProfit,
    }),
    { collected: 0, expenses: 0, net: 0 },
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div
          className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs font-semibold"
          role="tablist"
          aria-label="Chart"
        >
          {(["flow", "net"] as const).map((m) => (
            <button
              key={m}
              role="tab"
              aria-selected={mode === m}
              onClick={() => setMode(m)}
              className={`rounded-md px-3 py-1.5 transition ${mode === m ? "bg-white text-slate-900 shadow-sm" : "text-slate-500 hover:text-slate-800"}`}
            >
              {m === "flow" ? "Collected vs expenses" : "Net profit"}
            </button>
          ))}
        </div>
        <button
          className="text-xs font-semibold text-brand-600 hover:underline"
          onClick={() => setTable((t) => !t)}
        >
          {table ? "Show chart" : "Show table"}
        </button>
      </div>

      {mode === "flow" ? (
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          <Legend
            color={SERIES_1}
            label={`Collected · ${money(totals.collected)}`}
          />
          <Legend
            color={SERIES_2}
            label={`Expenses · ${money(totals.expenses)}`}
          />
        </div>
      ) : (
        <div className="mb-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600">
          <Legend color={GAIN} label="Profit" />
          <Legend color={LOSS} label="Loss" />
          <span>Total {money(totals.net)}</span>
        </div>
      )}

      {table ? (
        <div className="max-h-72 overflow-auto rounded-xl border border-slate-200">
          <table className="table text-xs">
            <thead className="sticky top-0">
              <tr>
                <th>
                  {granularity === "day"
                    ? "Day"
                    : granularity === "week"
                      ? "Week of"
                      : "Month"}
                </th>
                <th className="text-right">Collected</th>
                <th className="text-right">Package cost</th>
                <th className="text-right">Expenses</th>
                <th className="text-right">Net</th>
              </tr>
            </thead>
            <tbody>
              {points.map((p) => (
                <tr key={p.key}>
                  <td className="whitespace-nowrap">{p.range}</td>
                  <td className="text-right tabular-nums">
                    {money(p.collected)}
                  </td>
                  <td className="text-right tabular-nums">
                    {money(p.packageCost)}
                  </td>
                  <td className="text-right tabular-nums">
                    {money(p.expenses)}
                  </td>
                  <td
                    className={`text-right font-semibold tabular-nums ${p.netProfit < 0 ? "text-red-700" : ""}`}
                  >
                    {money(p.netProfit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div ref={ref} className="relative" onMouseLeave={() => setHover(null)}>
          {width > 0 && (
            <svg
              width={width}
              height={H}
              role="img"
              aria-label={
                mode === "flow"
                  ? "Collected and expenses over time"
                  : "Net profit over time"
              }
              className="block"
            >
              {ticks.map((t) => (
                <g key={t}>
                  <line
                    x1={pad.l}
                    x2={width - pad.r}
                    y1={y(t)}
                    y2={y(t)}
                    stroke={t === 0 ? "#94a3b8" : "#e2e8f0"}
                    strokeWidth={1}
                  />
                  <text
                    x={pad.l - 6}
                    y={y(t)}
                    dy="0.32em"
                    textAnchor="end"
                    className="fill-slate-400 text-[10px] tabular-nums"
                  >
                    {compact(t)}
                  </text>
                </g>
              ))}
              {points.map((p, i) => {
                const cx = pad.l + slot * i + slot / 2;
                const active = hover === i;
                return (
                  <g key={p.key} opacity={hover === null || active ? 1 : 0.45}>
                    {mode === "flow" ? (
                      <>
                        <path
                          d={barPath(cx - barW - 1, barW, y(0), y(p.collected))}
                          fill={SERIES_1}
                        />
                        <path
                          d={barPath(cx + 1, barW, y(0), y(p.expenses))}
                          fill={SERIES_2}
                        />
                      </>
                    ) : (
                      <path
                        d={barPath(cx - barW / 2, barW, y(0), y(p.netProfit))}
                        fill={p.netProfit < 0 ? LOSS : GAIN}
                      />
                    )}
                    {i % every === 0 && (
                      <text
                        x={cx}
                        y={H - 8}
                        textAnchor="middle"
                        className="fill-slate-500 text-[10px]"
                      >
                        {p.label}
                      </text>
                    )}
                    {/* Hit target: the whole column, much bigger than the bars. */}
                    <rect
                      x={pad.l + slot * i}
                      y={pad.t}
                      width={slot}
                      height={plotH}
                      fill="transparent"
                      onMouseEnter={() => setHover(i)}
                      onTouchStart={() => setHover(i)}
                      onClick={() => setHover(i)}
                    />
                  </g>
                );
              })}
              {hp && hover !== null && (
                <line
                  x1={pad.l + slot * hover + slot / 2}
                  x2={pad.l + slot * hover + slot / 2}
                  y1={pad.t}
                  y2={pad.t + plotH}
                  stroke="#94a3b8"
                  strokeDasharray="3 3"
                  pointerEvents="none"
                />
              )}
            </svg>
          )}
          {hp && hover !== null && (
            <div
              className="pointer-events-none absolute top-0 z-10 w-52 rounded-xl border border-slate-200 bg-white p-3 text-xs shadow-lg"
              style={{
                left: Math.min(
                  Math.max(0, pad.l + slot * hover + slot / 2 - 104),
                  Math.max(0, width - 208),
                ),
              }}
            >
              <div className="mb-1.5 font-semibold text-slate-900">
                {hp.range}
              </div>
              <Row
                color={SERIES_1}
                label="Collected"
                value={money(hp.collected)}
              />
              <Row label="Package cost" value={money(-hp.packageCost)} />
              <Row
                color={SERIES_2}
                label="Expenses"
                value={money(-hp.expenses)}
              />
              <div className="mt-1.5 border-t border-slate-100 pt-1.5">
                <Row
                  color={hp.netProfit < 0 ? LOSS : GAIN}
                  label="Net profit"
                  value={money(hp.netProfit)}
                  bold
                />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        className="h-2.5 w-2.5 rounded-sm"
        style={{ background: color }}
        aria-hidden="true"
      />
      {label}
    </span>
  );
}

function Row({
  color,
  label,
  value,
  bold,
}: {
  color?: string;
  label: string;
  value: string;
  bold?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-3 ${bold ? "font-semibold text-slate-900" : "text-slate-600"}`}
    >
      <span className="inline-flex items-center gap-1.5">
        <span
          className="h-2 w-2 rounded-sm"
          style={{ background: color ?? "transparent" }}
          aria-hidden="true"
        />
        {label}
      </span>
      <span className="tabular-nums">{value}</span>
    </div>
  );
}

export interface BarItem {
  key: string;
  label: string;
  amount: number;
  sub?: string;
  href?: string;
}

/** Ranked horizontal bars: label and value printed beside every bar, one hue. */
export function BarList({
  items,
  color = "series-1",
  currency,
  empty,
}: {
  items: BarItem[];
  color?: "series-1" | "series-2";
  currency: string;
  empty: string;
}) {
  const [hover, setHover] = useState<string | null>(null);
  if (!items.length)
    return <p className="py-6 text-center text-sm text-slate-400">{empty}</p>;
  const max = Math.max(...items.map((i) => Math.abs(i.amount)), 1);
  const total = items.reduce((s, i) => s + i.amount, 0);
  const shown = items.slice(0, 8);
  const rest = items.slice(8);
  const all = rest.length
    ? [
        ...shown,
        {
          key: "_other",
          label: `Other (${rest.length})`,
          amount: rest.reduce((s, i) => s + i.amount, 0),
        },
      ]
    : shown;
  return (
    <ul className="space-y-2.5">
      {all.map((it) => {
        const pct = total ? Math.round((it.amount / total) * 100) : 0;
        return (
          <li
            key={it.key}
            onMouseEnter={() => setHover(it.key)}
            onMouseLeave={() => setHover(null)}
            title={`${it.label}: ${currency} ${it.amount.toLocaleString("en-US")} (${pct}%)`}
          >
            <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate font-medium text-slate-700">
                {it.label}
              </span>
              <span className="shrink-0 text-slate-900 tabular-nums">
                {currency} {it.amount.toLocaleString("en-US")}
                <span className="ml-1.5 text-xs text-slate-400">{pct}%</span>
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-slate-100">
              <div
                className="h-full rounded-full transition-opacity"
                style={{
                  width: `${Math.max(2, (Math.abs(it.amount) / max) * 100)}%`,
                  background: `var(--color-${color})`,
                  opacity: hover && hover !== it.key ? 0.45 : 1,
                }}
              />
            </div>
            {"sub" in it && it.sub && (
              <div className="mt-0.5 text-xs text-slate-500">{it.sub}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
