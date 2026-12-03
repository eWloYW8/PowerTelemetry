"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { nearestPoint, preparePlot, type Bound } from "./plot-data";

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

import type { ChartLineDef } from "../../types";
import {
  defaultChartRenderMaxPoints,
  loadChartRenderMaxPoints,
  uiSettingsChangedEventName,
} from "../../state/ui-settings";
import { nsToPreciseLabel } from "../../utils/time";
import { formatNumber } from "../../utils/units";

type MetricChartProps = {
  chartId: string;
  title: string;
  yLabel: string;
  data: Array<Record<string, number | string>>;
  lines: ChartLineDef[];
  yDomain?: [Bound, Bound];
  showCurrentStatus?: boolean;
  currentValueFormatter?: (value: number, line: ChartLineDef) => string | null;
  connectNulls?: boolean;
};

const windowOptions: Array<{ value: number; label: string }> = [
  { value: 1, label: "1s" },
  { value: 2, label: "2s" },
  { value: 5, label: "5s" },
  { value: 10, label: "10s" },
  { value: 30, label: "30s" },
  { value: 60, label: "1m" },
  { value: 120, label: "2m" },
  { value: 300, label: "5m" },
  { value: 600, label: "10m" },
  { value: 1800, label: "30m" },
  { value: 3600, label: "1h" },
];

const defaultWindowSec = 60;
const left = 64;
const top = 12;
const bottom = 229;

function lineColor(color: string) {
  return `color-mix(in srgb, ${color}, white var(--telemetry-line-tint, 0%))`;
}

function project(value: number, min: number, max: number, from: number, to: number) {
  return from + (value - min) / (max - min) * (to - from);
}

export function MetricChart({
  chartId,
  title,
  yLabel,
  data,
  lines,
  yDomain,
  showCurrentStatus = false,
  currentValueFormatter,
  connectNulls = false,
}: MetricChartProps) {
  const storageKey = `telemetry.chart.window.${chartId}`;
  const [windowSec, setWindowSec] = useState<number>(defaultWindowSec);
  const [maxRenderPoints, setMaxRenderPoints] = useState<number>(defaultChartRenderMaxPoints);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(storageKey);
      if (!raw) return;
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return;
      if (!windowOptions.some((o) => o.value === parsed)) return;
      setWindowSec(parsed);
    } catch {
      // ignore localStorage errors
    }
  }, [storageKey]);

  useEffect(() => {
    try {
      window.localStorage.setItem(storageKey, String(windowSec));
    } catch {
      // ignore localStorage errors
    }
  }, [storageKey, windowSec]);

  useEffect(() => {
    const sync = () => setMaxRenderPoints(loadChartRenderMaxPoints());
    sync();
    window.addEventListener(uiSettingsChangedEventName, sync);
    return () => window.removeEventListener(uiSettingsChangedEventName, sync);
  }, []);

  const plotRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [cursor, setCursor] = useState<{ time: number } | { index: number } | null>(null);
  useEffect(() => {
    const el = plotRef.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const plot = useMemo(() => preparePlot(data, lines, windowSec, maxRenderPoints, connectNulls),
    [data, lines, windowSec, maxRenderPoints, connectNulls]);
  const right = Math.max(left + 1, width - 12);
  const dataMin = Number.isFinite(plot.min) ? plot.min : 0;
  const dataMax = Number.isFinite(plot.max) ? plot.max : 0;
  const minY = typeof yDomain?.[0] === "number" ? Math.min(dataMin, yDomain[0]) : dataMin;
  const upper = typeof yDomain?.[1] === "number" ? Math.max(dataMax, yDomain[1]) : dataMax;
  const maxY = upper > minY ? upper : minY + 1;
  const scaleX = (x: number) => project(x, plot.xMin, plot.xMax, left, right);
  const scaleY = (y: number) => project(y, minY, maxY, bottom, top);
  const paths = useMemo(() => plot.series.map(({ drawn }) => drawn.map((point, i) => {
    const move = i === 0 || drawn[i - 1].segment !== point.segment;
    const x = project(point.x, plot.xMin, plot.xMax, left, right);
    const y = project(point.y, minY, maxY, bottom, top);
    return (move ? "M" : "L") + x.toFixed(2) + "," + y.toFixed(2);
  }).join("")), [plot, right, minY, maxY]);
  const hovered = cursor && ("time" in cursor
    ? nearestPoint(plot.visible, cursor.time)
    : plot.visible[Math.min(cursor.index, plot.visible.length - 1)]);
  const xTicks = Math.max(2, Math.min(8, Math.floor((right - left) / 90) + 1));

  const formatXAxisTick = (value: number): string => {
    const d = new Date(value);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    const ss = String(d.getSeconds()).padStart(2, "0");
    const milli = String(d.getMilliseconds()).padStart(3, "0");
    if (windowSec <= 10) {
      return `${mm}:${ss}.${milli}`;
    }
    return `${hh}:${mm}:${ss}`;
  };

  const currentStatusItems = showCurrentStatus ? plot.series.flatMap(({ line, points }) => {
    const last = points.at(-1);
    if (!last) return [];
    const text = currentValueFormatter ? currentValueFormatter(last.y, line) : formatNumber(last.y, 3);
    return text ? [{ line, text }] : [];
  }) : [];

  return (
    <div className="telemetry-panel overflow-hidden">
      <div className="telemetry-panel-header flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <div className="telemetry-title">{title}</div>
            {currentStatusItems.length > 0 ? (
              <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[16px] tracking-tight">
                {currentStatusItems.map((item) => (
                  <span key={`${chartId}-${item.line.key}`} className="inline-flex items-center gap-1">
                    {currentStatusItems.length > 1 ? (
                      <span style={{ color: lineColor(item.line.color) }}>{item.line.label}:</span>
                    ) : null}
                    <span className="text-[var(--telemetry-text)]">{item.text}</span>
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span className="telemetry-muted">Window</span>
          <Select value={String(windowSec)} onValueChange={(value) => setWindowSec(Number(value))}>
            <SelectTrigger aria-label={title + " time window"} size="sm" className="h-7 w-[84px] bg-[var(--telemetry-surface-soft)] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="end" position="popper" side="bottom" sideOffset={4} collisionPadding={8}>
              {windowOptions.map((opt) => (
                <SelectItem key={opt.value} value={String(opt.value)}>
                  {opt.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
      <div className="px-2 py-2">
        <div className="relative" ref={plotRef}>
          <svg
            aria-label={title + " (" + yLabel + ")"}
            role="group"
            tabIndex={0}
            className="block h-[258px] w-full text-[11px] text-[var(--telemetry-muted-fg)]"
            onPointerMove={(event) => {
              const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
              setCursor(x < left || x > right ? null : { time: project(x, left, right, plot.xMin, plot.xMax) });
            }}
            onPointerLeave={() => setCursor(null)}
            onBlur={() => setCursor(null)}
            onKeyDown={(event) => {
              if (event.key === "Escape") { setCursor(null); return; }
              if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
              event.preventDefault();
              const i = hovered ? plot.visible.indexOf(hovered) + (event.key === "ArrowRight" ? 1 : -1) : 0;
              setCursor({ index: Math.max(0, Math.min(plot.visible.length - 1, i)) });
            }}
          >
            {width > left && <>
              {Array.from({ length: 5 }, (_, i) => {
                const value = minY + (maxY - minY) * i / 4;
                const y = scaleY(value);
                return <g key={i}>
                  <line x1={left} x2={right} y1={y} y2={y} stroke="var(--telemetry-border-subtle)" strokeDasharray="3 3" />
                  <text x={left - 5} y={y} dy="0.32em" textAnchor="end" fill="currentColor">{formatNumber(value, 3)}</text>
                </g>;
              })}
              {Array.from({ length: xTicks }, (_, i) => {
                const value = plot.xMin + (plot.xMax - plot.xMin) * i / (xTicks - 1);
                const x = scaleX(value);
                return <g key={i}>
                  <line x1={x} x2={x} y1={top} y2={bottom} stroke="var(--telemetry-border-subtle)" strokeDasharray="3 3" />
                  <text x={x} y={bottom + 18} textAnchor={i === 0 ? "start" : i === xTicks - 1 ? "end" : "middle"} fill="currentColor">{formatXAxisTick(value)}</text>
                </g>;
              })}
              <text transform="translate(11 120) rotate(-90)" textAnchor="middle" fill="currentColor">{yLabel}</text>
              {plot.series.map(({ line, drawn }, i) => drawn.length === 1
                ? <circle key={line.key} cx={scaleX(drawn[0].x)} cy={scaleY(drawn[0].y)} r={2} fill={lineColor(line.color)} />
                : <path key={line.key} d={paths[i]} fill="none" stroke={lineColor(line.color)} strokeWidth={1.25} />)}
              {hovered && <line x1={scaleX(hovered.x)} x2={scaleX(hovered.x)} y1={top} y2={bottom} stroke="var(--telemetry-border-strong)" />}
            </>}
          </svg>
          {hovered && <div role="tooltip" className="telemetry-panel pointer-events-none absolute top-3 z-10 max-w-full p-2 text-[11px] shadow-md"
            style={scaleX(hovered.x) > width / 2 ? { right: width - scaleX(hovered.x) + 6 } : { left: scaleX(hovered.x) + 6 }}>
            <div className="mb-1 font-mono">{nsToPreciseLabel(hovered.ns)}</div>
            {plot.series.map(({ line, points }) => {
              const value = Number(hovered.row[line.key] ?? nearestPoint(points, hovered.x)?.y);
              return <div key={line.key} className="flex justify-between gap-3">
                <span>{line.label}</span><span className="font-mono">{Number.isFinite(value) ? formatNumber(value, 3) : "–"}</span>
              </div>;
            })}
          </div>}
        </div>
        <div className="flex min-h-6 flex-wrap justify-center gap-x-3 text-[11px] text-[var(--telemetry-muted-fg)]">
          {lines.map((line) => <span key={line.key} className="inline-flex items-center gap-1">
            <span className="h-0.5 w-3" style={{ backgroundColor: lineColor(line.color) }} />{line.label}
          </span>)}
        </div>
      </div>
    </div>
  );
}
