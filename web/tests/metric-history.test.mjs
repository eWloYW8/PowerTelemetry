import assert from "node:assert/strict";
import test from "node:test";
import { applyHistoryLimits, countHistoryPoints, pushHistoryBatchWithTotal } from "../src/components/dashboard/state/metric-history.ts";

const limits = { perSeriesMaxPoints: 400, totalMaxPoints: 1000 };
const update = (nodeId, tick) => ({ nodeId, category: "cpu", sample: { atNs: BigInt(tick), sample: {} } });

test("a delayed sample respects both age and per-series limits", () => {
  const initial = pushHistoryBatchWithTotal({}, [update("a", 200), update("a", 210)], 15n, limits);
  const next = pushHistoryBatchWithTotal(initial.history, [update("a", 180), update("a", 205)], 15n, limits, initial.totalPoints);
  assert.deepEqual(next.history.a.cpu.map((s) => s.atNs), [200n, 205n, 210n]);
  assert.equal(next.totalPoints, 3);
  assert.equal(initial.history.a.cpu.length, 2);

  const full = Array.from({ length: 410 }, (_, i) => update("a", 410 - i));
  const trimmed = pushHistoryBatchWithTotal({}, full, 1000n, limits);
  assert.equal(trimmed.totalPoints, limits.perSeriesMaxPoints);
  assert.equal(trimmed.history.a.cpu[0].atNs, 11n);
});

test("global eviction preserves timestamp ties, point counts and unaffected series", () => {
  const data = Array.from({ length: 1200 }, (_, i) => update("node" + (i % 4), Math.floor(i / 4)));
  const initial = pushHistoryBatchWithTotal({}, data, 1000n, { ...limits, totalMaxPoints: 2000 });
  const capped = applyHistoryLimits(initial.history, limits);
  const next = pushHistoryBatchWithTotal(capped, [update("node3", 300)], 1000n, limits, 1000);
  assert.equal(next.totalPoints, countHistoryPoints(next.history));
  assert.equal(next.totalPoints, 1000);
  assert.equal(next.history.node0.cpu[0].atNs, 51n);
  assert.equal(capped.node0.cpu[0].atNs, 50n);
  assert.equal(next.history.node1, capped.node1);
  assert.equal(next.history.node2.cpu, capped.node2.cpu);
  assert.equal(next.history.node3.cpu.at(-1).atNs, 300n);
});
