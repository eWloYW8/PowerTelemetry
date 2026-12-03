import type { RawHistorySample } from "../types";

export type HistoryMap = Record<string, Record<string, RawHistorySample[]>>;

const defaultRetentionNs = 3_600_000_000_000n; // 1 hour
export const defaultHistoryLimits = {
  perSeriesMaxPoints: 500,
  totalMaxPoints: 10_000,
} as const;

const minPerSeriesMaxPoints = 100;
const maxPerSeriesMaxPoints = 200_000;
const minTotalMaxPoints = 1_000;
const maxTotalMaxPoints = 2_000_000;

export type HistoryLimitSettings = {
  perSeriesMaxPoints: number;
  totalMaxPoints: number;
};

export type PushHistoryBatchResult = {
  history: HistoryMap;
  totalPoints: number;
};

function clampInt(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.floor(value)));
}

export function normalizeHistoryLimitSettings(input: Partial<HistoryLimitSettings> | null | undefined): HistoryLimitSettings {
  const perSeriesMaxPoints = clampInt(
    Number(input?.perSeriesMaxPoints ?? defaultHistoryLimits.perSeriesMaxPoints),
    minPerSeriesMaxPoints,
    maxPerSeriesMaxPoints,
  );
  const totalRaw = clampInt(
    Number(input?.totalMaxPoints ?? defaultHistoryLimits.totalMaxPoints),
    minTotalMaxPoints,
    maxTotalMaxPoints,
  );
  const totalMaxPoints = Math.max(totalRaw, perSeriesMaxPoints);
  return { perSeriesMaxPoints, totalMaxPoints };
}

// Histories are ordered by timestamp. Evict from their heads instead of sorting
// every retained sample each time a full dashboard receives another batch.
function trimTotalHistoryPoints(history: HistoryMap, limit: number, total: number): HistoryMap {
  if (total <= limit) return history;

  const streams = Object.entries(history).flatMap(([nodeId, categories]) =>
    Object.entries(categories).filter(([, list]) => list.length > 0).map(([category, list]) =>
      ({ nodeId, category, list, offset: 0 })));
  const heap = streams.map((_, index) => index);
  function earlier(i: number, j: number) {
    const a = streams[i], b = streams[j];
    const at = a.list[a.offset].atNs, bt = b.list[b.offset].atNs;
    return at < bt || (at === bt && i < j);
  }
  function siftDown(root: number) {
    let child = root * 2 + 1;
    while (child < heap.length) {
      if (child + 1 < heap.length && earlier(heap[child + 1], heap[child])) child++;
      if (!earlier(heap[child], heap[root])) break;
      [heap[root], heap[child]] = [heap[child], heap[root]];
      root = child;
      child = root * 2 + 1;
    }
  }
  for (let i = (heap.length >> 1) - 1; i >= 0; i--) siftDown(i);
  for (let i = total; i > limit; i--) {
    const stream = streams[heap[0]];
    if (++stream.offset === stream.list.length) {
      heap[0] = heap[heap.length - 1];
      heap.pop();
    }
    siftDown(0);
  }

  const next = { ...history };
  for (const { nodeId, category, list, offset } of streams) {
    if (!offset) continue;
    if (next[nodeId] === history[nodeId]) next[nodeId] = { ...history[nodeId] };
    next[nodeId][category] = list.slice(offset);
  }
  return next;
}

export function countHistoryPoints(history: HistoryMap): number {
  let total = 0;
  for (const nodeHistory of Object.values(history)) {
    for (const list of Object.values(nodeHistory)) {
      total += list.length;
    }
  }
  return total;
}

export function applyHistoryLimits(history: HistoryMap, limitsInput: Partial<HistoryLimitSettings> | null | undefined): HistoryMap {
  const limits = normalizeHistoryLimitSettings(limitsInput);

  const perSeriesTrimmed: HistoryMap = {};
  for (const [nodeId, nodeHistory] of Object.entries(history)) {
    const nextNodeHistory: Record<string, RawHistorySample[]> = {};
    for (const [category, list] of Object.entries(nodeHistory)) {
      if (list.length > limits.perSeriesMaxPoints) {
        nextNodeHistory[category] = list.slice(list.length - limits.perSeriesMaxPoints);
      } else {
        nextNodeHistory[category] = list;
      }
    }
    perSeriesTrimmed[nodeId] = nextNodeHistory;
  }

  return trimTotalHistoryPoints(perSeriesTrimmed, limits.totalMaxPoints, countHistoryPoints(perSeriesTrimmed));
}

export function pushHistory(
  history: HistoryMap,
  nodeId: string,
  category: string,
  sample: RawHistorySample,
  retentionNs = defaultRetentionNs,
  limitsInput: Partial<HistoryLimitSettings> | null | undefined = defaultHistoryLimits,
): HistoryMap {
  return pushHistoryBatch(
    history,
    [{ nodeId, category, sample }],
    retentionNs,
    limitsInput,
  );
}

export function pushHistoryBatch(
  history: HistoryMap,
  updates: Array<{ nodeId: string; category: string; sample: RawHistorySample }>,
  retentionNs = defaultRetentionNs,
  limitsInput: Partial<HistoryLimitSettings> | null | undefined = defaultHistoryLimits,
): HistoryMap {
  return pushHistoryBatchWithTotal(history, updates, retentionNs, limitsInput).history;
}

export function pushHistoryBatchWithTotal(
  history: HistoryMap,
  updates: Array<{ nodeId: string; category: string; sample: RawHistorySample }>,
  retentionNs = defaultRetentionNs,
  limitsInput: Partial<HistoryLimitSettings> | null | undefined = defaultHistoryLimits,
  totalPointsHint?: number,
): PushHistoryBatchResult {
  if (updates.length === 0) {
    return {
      history,
      totalPoints: totalPointsHint ?? countHistoryPoints(history),
    };
  }

  const limits = normalizeHistoryLimitSettings(limitsInput);
  const grouped = new Map<string, Array<{ atNs: bigint; sample: RawHistorySample }>>();
  for (const update of updates) {
    const key = `${update.nodeId}\u0000${update.category}`;
    const list = grouped.get(key) ?? [];
    list.push({ atNs: update.sample.atNs, sample: update.sample });
    grouped.set(key, list);
  }

  const next: HistoryMap = { ...history };
  let changed = false;
  let totalDelta = 0;

  for (const [key, list] of grouped.entries()) {
    const sep = key.indexOf("\u0000");
    const nodeId = key.slice(0, sep);
    const category = key.slice(sep + 1);

    const nodeHistory = next[nodeId] ?? history[nodeId] ?? {};
    const sourceList = nodeHistory[category] ?? [];
    const sourceListLength = sourceList.length;
    const additions = list.map((entry) => entry.sample);
    if (additions.length === 0) continue;

    const appended = sourceList.concat(additions);
    // A delayed packet can precede the existing tail or another point in this batch.
    for (let i = Math.max(1, sourceListLength); i < appended.length; i++) {
      if (appended[i].atNs < appended[i - 1].atNs) {
        appended.sort((a, b) => a.atNs < b.atNs ? -1 : a.atNs > b.atNs ? 1 : 0);
        break;
      }
    }
    const minTs = appended[appended.length - 1].atNs - retentionNs;
    let start = Math.max(0, appended.length - limits.perSeriesMaxPoints);
    while (start < appended.length && appended[start].atNs < minTs) start++;
    const nextList = start ? appended.slice(start) : appended;

    next[nodeId] = {
      ...nodeHistory,
      [category]: nextList,
    };
    totalDelta += nextList.length - sourceListLength;
    changed = true;
  }

  if (!changed) {
    return {
      history,
      totalPoints: totalPointsHint ?? countHistoryPoints(history),
    };
  }

  const totalPoints = (totalPointsHint ?? countHistoryPoints(history)) + totalDelta;
  return {
    history: trimTotalHistoryPoints(next, limits.totalMaxPoints, totalPoints),
    totalPoints: Math.min(totalPoints, limits.totalMaxPoints),
  };
}
