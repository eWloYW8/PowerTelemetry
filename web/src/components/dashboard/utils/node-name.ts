import type { NodeRuntime } from "../types";

export function nodeName(node: NodeRuntime) {
  const full = String(node.registration?.basic?.hostname ?? "").trim() || node.nodeId;
  const dot = full.indexOf(".");
  const isAddress = full.includes(":") || /^(?:\d{1,3}\.){3}\d{1,3}$/.test(full);
  return { full, short: dot > 0 && !isAddress ? full.slice(0, dot) : full };
}

export function compareNodeNames(a: NodeRuntime, b: NodeRuntime) {
  return nodeName(a).short.localeCompare(nodeName(b).short) || a.nodeId.localeCompare(b.nodeId);
}
