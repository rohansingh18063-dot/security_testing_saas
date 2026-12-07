"use client";

import { useId } from "react";
import type { OverviewResponse } from "@audit/shared";
import { niceMax, integerTicks, linearScale, stackSegments } from "./chart-scale";
import {
  CONFIDENCE_LABEL,
  CONFIDENCE_ORDER,
  severityColor,
  sortSeverities,
  type ConfidenceKey,
} from "./palette";

type Row = OverviewResponse["riskDistribution"][number];

const W = 640;
const LABEL_W = 84;
const END_W = 56;
const ROW_H = 30;
const BAR_H = 14; // thin marks
const TOP = 8;
const AXIS_H = 24;

/** Number of open findings of a row, all confidence levels. */
export function rowTotal(r: Row): number {
  return r.confirmed + r.likely + r.potential;
}

/**
 * Severity x confidence as horizontal stacked bars. Colour = severity; the
 * confidence segment is told apart by fill pattern (solid, stripes, dots), so
 * the chart also works without colour vision. Totals are labelled at the bar end.
 */
export function RiskBars({ rows }: { rows: Row[] }) {
  const uid = useId().replace(/:/g, "");
  const sorted = sortSeverities(rows);
  const max = niceMax(Math.max(0, ...sorted.map(rowTotal)));
  const plotW = W - LABEL_W - END_W;
  const scale = linearScale(0, max, 0, plotW);
  const height = TOP + sorted.length * ROW_H + AXIS_H;
  const ticks = integerTicks(max, 4);

  return (
    <figure className="space-y-3">
      <svg
        viewBox={`0 0 ${W} ${height}`}
        role="img"
        aria-label="Open findings by severity and confidence"
        className="w-full max-w-3xl"
      >
        <defs>
          {sorted.map((r) => {
            const c = severityColor(r.severity);
            const id = (k: string) => `${uid}-${r.severity}-${k}`;
            return (
              <g key={r.severity}>
                <pattern id={id("likely")} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                  <rect width="6" height="6" fill="#fff" />
                  <rect width="3" height="6" fill={c} />
                </pattern>
                <pattern id={id("potential")} width="5" height="5" patternUnits="userSpaceOnUse">
                  <rect width="5" height="5" fill="#fff" />
                  <circle cx="2.5" cy="2.5" r="1.3" fill={c} />
                </pattern>
              </g>
            );
          })}
        </defs>

        {ticks.map((t) => (
          <g key={t}>
            <line x1={LABEL_W + scale(t)} x2={LABEL_W + scale(t)} y1={TOP} y2={TOP + sorted.length * ROW_H} stroke="#E2E8F0" strokeWidth="1" />
            <text x={LABEL_W + scale(t)} y={height - 8} textAnchor="middle" fontSize="11" fill="#475569">
              {t}
            </text>
          </g>
        ))}

        {sorted.map((r, i) => {
          const y = TOP + i * ROW_H + (ROW_H - BAR_H) / 2;
          const color = severityColor(r.severity);
          const segs = stackSegments(
            CONFIDENCE_ORDER.map((k) => ({ key: k, value: r[k] })),
            scale,
          );
          const total = rowTotal(r);
          return (
            <g key={r.severity}>
              <text x={LABEL_W - 8} y={y + BAR_H - 2} textAnchor="end" fontSize="12" fill="#0F172A" className="capitalize">
                {r.severity}
              </text>
              {segs.map((s) => {
                const k = s.key as ConfidenceKey;
                const fill = k === "confirmed" ? color : `url(#${uid}-${r.severity}-${k})`;
                return (
                  <rect
                    key={k}
                    x={LABEL_W + s.x}
                    y={y}
                    width={Math.max(1, s.width)}
                    height={BAR_H}
                    rx="2"
                    fill={fill}
                    stroke={color}
                    strokeWidth="1"
                  >
                    <title>{`${r.severity}, ${CONFIDENCE_LABEL[k].toLowerCase()}: ${s.value}`}</title>
                  </rect>
                );
              })}
              <text x={LABEL_W + scale(total) + 6} y={y + BAR_H - 2} fontSize="12" fontWeight="600" fill="#0F172A">
                {total}
              </text>
            </g>
          );
        })}
      </svg>

      <figcaption>
        <ul className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-slate-800" aria-label="Legend">
          {CONFIDENCE_ORDER.map((k) => (
            <li key={k} className="flex items-center gap-1.5">
              <svg width="22" height="12" aria-hidden="true">
                <defs>
                  <pattern id={`${uid}-lg-${k}`} width={k === "likely" ? 6 : 5} height={k === "likely" ? 6 : 5} patternUnits="userSpaceOnUse" patternTransform={k === "likely" ? "rotate(45)" : undefined}>
                    <rect width="6" height="6" fill="#fff" />
                    {k === "likely" ? <rect width="3" height="6" fill="#334155" /> : <circle cx="2.5" cy="2.5" r="1.3" fill="#334155" />}
                  </pattern>
                </defs>
                <rect width="22" height="12" rx="2" fill={k === "confirmed" ? "#334155" : `url(#${uid}-lg-${k})`} stroke="#334155" />
              </svg>
              {CONFIDENCE_LABEL[k]}
            </li>
          ))}
          <li className="text-slate-600">Colour shows severity; the pattern shows how sure the scanner is.</li>
        </ul>
      </figcaption>
    </figure>
  );
}

/** Same data as a table (the chart's accessible alternative and the "table view"). */
export function RiskTable({ rows }: { rows: Row[] }) {
  const sorted = sortSeverities(rows);
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[360px] text-left text-sm">
        <caption className="sr-only">Open findings by severity and confidence</caption>
        <thead>
          <tr className="text-xs text-slate-600">
            <th scope="col" className="py-1 font-medium">Severity</th>
            {CONFIDENCE_ORDER.map((k) => (
              <th key={k} scope="col" className="py-1 text-right font-medium">{CONFIDENCE_LABEL[k]}</th>
            ))}
            <th scope="col" className="py-1 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((r) => (
            <tr key={r.severity} className="border-t border-slate-200">
              <th scope="row" className="py-2 font-medium capitalize">{r.severity}</th>
              {CONFIDENCE_ORDER.map((k) => (
                <td key={k} className="py-2 text-right">{r[k]}</td>
              ))}
              <td className="py-2 text-right font-semibold">{rowTotal(r)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
