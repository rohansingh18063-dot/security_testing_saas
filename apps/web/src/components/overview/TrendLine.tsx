"use client";

import type { OverviewResponse } from "@audit/shared";
import { integerTicks, plotTrend, polylinePoints } from "./chart-scale";
import { shortCommit, shortDate } from "./format";
import { TREND_COLOR } from "./palette";

type Trend = OverviewResponse["trend"];

const W = 640;
const H = 240;
const M = { top: 16, right: 84, bottom: 44, left: 36 };

/**
 * Open findings over audits, one point per audit, annotated with the audited
 * commit. Thin line, small points, y axis from zero. The last value is labelled
 * directly instead of through a legend (one series only).
 */
export function TrendLine({ trend }: { trend: Trend }) {
  const plotW = W - M.left - M.right;
  const plotH = H - M.top - M.bottom;
  const { points, yMax } = plotTrend(trend, plotW, plotH);
  const ticks = integerTicks(yMax, 4);
  const last = points[points.length - 1];
  const first = points[0];

  return (
    <figure className="space-y-2">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Open findings over audits" className="w-full max-w-3xl">
        <g transform={`translate(${M.left},${M.top})`}>
          {ticks.map((t) => {
            const y = plotH - (t / yMax) * plotH;
            return (
              <g key={t}>
                <line x1={0} x2={plotW} y1={y} y2={y} stroke="#E2E8F0" strokeWidth="1" />
                <text x={-8} y={y + 4} textAnchor="end" fontSize="11" fill="#475569">
                  {t}
                </text>
              </g>
            );
          })}
          {points.length > 1 ? (
            <polyline points={polylinePoints(points)} fill="none" stroke={TREND_COLOR} strokeWidth="2" strokeLinejoin="round" />
          ) : null}
          {points.map((p) => (
            <circle key={p.auditId} cx={p.x} cy={p.y} r="3.5" fill="#fff" stroke={TREND_COLOR} strokeWidth="2">
              <title>{`${shortDate(p.at)}, commit ${shortCommit(p.commit)}: ${p.open} open`}</title>
            </circle>
          ))}
          {last ? (
            <text x={last.x + 10} y={last.y + 4} fontSize="12" fontWeight="600" fill="#0F172A">
              {last.open} open
            </text>
          ) : null}
          {first ? (
            <text x={first.x} y={plotH + 18} textAnchor={points.length === 1 ? "middle" : "start"} fontSize="11" fill="#475569">
              {shortDate(first.at)} ({shortCommit(first.commit)})
            </text>
          ) : null}
          {last && points.length > 1 ? (
            <text x={last.x} y={plotH + 18} textAnchor="end" fontSize="11" fill="#475569">
              {shortDate(last.at)} ({shortCommit(last.commit)})
            </text>
          ) : null}
        </g>
      </svg>
      <figcaption className="text-xs text-slate-700">
        Open means open, acknowledged or reopened. Points are one per audit, evenly spaced in audit order, not by date.
        The scale starts at zero.
      </figcaption>
    </figure>
  );
}

export function TrendTable({ trend }: { trend: Trend }) {
  const rows = [...trend].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[360px] text-left text-sm">
        <caption className="sr-only">Open findings per audit</caption>
        <thead>
          <tr className="text-xs text-slate-600">
            <th scope="col" className="py-1 font-medium">Date</th>
            <th scope="col" className="py-1 font-medium">Commit</th>
            <th scope="col" className="py-1 text-right font-medium">Open findings</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.auditId} className="border-t border-slate-200">
              <td className="py-2">{shortDate(r.at)}</td>
              <td className="py-2 font-mono text-xs">{shortCommit(r.commit)}</td>
              <td className="py-2 text-right font-semibold">{r.open}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
