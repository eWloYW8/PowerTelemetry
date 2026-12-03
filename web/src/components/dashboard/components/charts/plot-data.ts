import type { ChartLineDef } from "../../types";
import { toBigIntNs } from "../../utils/time";

type Row = Record<string, number | string>;
export type Bound = number | "auto" | "dataMin" | "dataMax";
type Point = { x: number; y: number; segment: number };

export function nearestPoint<T extends { x: number }>(points: T[], x: number): T | undefined {
  let lo = 0;
  let hi = points.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (points[mid].x < x) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return points[0];
  if (lo === points.length || x - points[lo - 1].x <= points[lo].x - x) return points[lo - 1];
  return points[lo];
}

export function preparePlot(data: Row[], lines: ChartLineDef[], windowSec: number, limit: number, connectNulls: boolean) {
  const rows: Array<{ ns: bigint; x: number; row: Row }> = [];
  let latest = 0n;
  let sorted = true;
  for (const row of data) {
    const ns = toBigIntNs(row.tsNs ?? row.ts_ns);
    if (ns <= 0n) continue;
    if (ns < latest) sorted = false;
    if (ns > latest) latest = ns;
    rows.push({ ns, x: Number(ns / 1_000_000n), row });
  }
  if (!sorted) rows.sort((a, b) => a.ns < b.ns ? -1 : a.ns > b.ns ? 1 : 0);
  if (!latest) latest = BigInt(Date.now()) * 1_000_000n;
  const start = latest - BigInt(windowSec) * 1_000_000_000n;
  const visible = rows.slice(rows.findIndex((point) => point.ns >= start));
  let min = Infinity;
  let max = -Infinity;
  const byKey = new Map(lines.map((line) => [line.key, { line, points: [] as Point[], lastRow: -1, segment: 0 }]));
  for (let i = 0; i < visible.length; i++) {
    const { row, x } = visible[i];
    for (const key of Object.keys(row)) {
      const series = byKey.get(key);
      if (!series || row[key] == null) continue;
      const y = Number(row[key]);
      if (!Number.isFinite(y)) continue;
      if (!connectNulls && series.lastRow !== i - 1) series.segment++;
      series.lastRow = i;
      series.points.push({ x, y, segment: series.segment });
      min = Math.min(min, y);
      max = Math.max(max, y);
    }
  }
  const series = Array.from(byKey.values(), ({ line, points }) => {
    // Sample each line independently so asynchronous devices keep their endpoints.
    const drawn = points.length <= limit ? points : Array.from({ length: limit }, (_, i) =>
      points[Math.round(i * (points.length - 1) / (limit - 1))]);
    return { line, points, drawn };
  });
  return { series, visible, min, max, xMin: Number(start / 1_000_000n), xMax: Number(latest / 1_000_000n) };
}
