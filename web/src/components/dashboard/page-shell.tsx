"use client";

import { memo, useCallback, useEffect, useMemo, useState } from "react";
import { Activity, Cpu, Gauge, HardDrive, MemoryStick, Network } from "lucide-react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

import { NodeSidebar } from "./components/node/node-sidebar";
import { AMDGPUModuleView, amdgpuIndexesFromRegistration } from "./modules/amdgpu/module";
import { CPUModuleView, cpuPackageIDsFromRegistration } from "./modules/cpu/module";
import { GPUModuleView, gpuIndexesFromRegistration } from "./modules/gpu/module";
import { InfiniBandModuleView } from "./modules/infiniband/module";
import { MemoryModuleView } from "./modules/memory/module";
import { NetworkModuleView } from "./modules/network/module";
import { NodesModuleView } from "./modules/nodes/module";
import { PowerModuleView } from "./modules/power/module";
import { ProcessModuleView } from "./modules/process/module";
import { SettingsModuleView } from "./modules/settings/module";
import { StorageModuleView } from "./modules/storage/module";
import { useTelemetryWS } from "./state/ws-client";
import type { NodeRuntime, RawHistorySample, TabKey } from "./types";

const powerViewID = "__power__";
const nodesViewID = "__nodes__";
const settingsViewID = "__settings__";

export function DashboardShell() {
  const {
    wsConnected,
    nodes,
    history,
    historyLimits,
    minSampleIntervalMs,
    processMinSampleIntervalMs,
    setHistoryLimits,
    setMinSampleIntervalMs,
    setProcessMinSampleIntervalMs,
    sendCommand: sendCommandWS,
  } = useTelemetryWS();

  const [selectedNodeId, setSelectedNodeId] = useState("");
  const [activeTab, setActiveTab] = useState<TabKey>("memory");

  useEffect(() => {
    if (nodes.length === 0) {
      if (
        selectedNodeId &&
        selectedNodeId !== settingsViewID &&
        selectedNodeId !== powerViewID &&
        selectedNodeId !== nodesViewID
      ) {
        setSelectedNodeId("");
      }
      return;
    }
    if (
      selectedNodeId === settingsViewID ||
      selectedNodeId === powerViewID ||
      selectedNodeId === nodesViewID
    )
      return;
    if (!selectedNodeId || !nodes.some((n) => n.nodeId === selectedNodeId)) {
      setSelectedNodeId(nodes[0].nodeId);
    }
  }, [nodes, selectedNodeId]);

  const powerSelected = selectedNodeId === powerViewID;
  const nodesSelected = selectedNodeId === nodesViewID;
  const settingsSelected = selectedNodeId === settingsViewID;
  const selectedNode = useMemo(
    () =>
      settingsSelected || powerSelected || nodesSelected
        ? null
        : nodes.find((n) => n.nodeId === selectedNodeId) ?? null,
    [nodes, selectedNodeId, settingsSelected, powerSelected, nodesSelected],
  );

  const selectPower = useCallback(() => setSelectedNodeId(powerViewID), []);
  const selectNodes = useCallback(() => setSelectedNodeId(nodesViewID), []);
  const selectSettings = useCallback(() => setSelectedNodeId(settingsViewID), []);

  return (
    <div className="telemetry-page">
      <div className="mx-auto flex w-full max-w-[2000px] flex-col gap-3 p-3 lg:h-screen lg:flex-row lg:overflow-hidden">
        <NodeSidebar
          wsConnected={wsConnected}
          nodes={nodes}
          selectedNodeId={selectedNodeId}
          onSelectNode={setSelectedNodeId}
          powerSelected={powerSelected}
          onSelectPower={selectPower}
          nodesSelected={nodesSelected}
          onSelectNodes={selectNodes}
          settingsSelected={settingsSelected}
          onSelectSettings={selectSettings}
        />

        <main
          className={
            powerSelected
              ? "min-w-0 flex-1 lg:min-h-0 lg:overflow-hidden"
              : "min-w-0 flex-1 space-y-3 lg:min-h-0 lg:overflow-auto"
          }
        >
          {powerSelected ? (
            <div className="lg:h-full lg:min-h-0">
              <PowerModuleView nodes={nodes} history={history} sendCommand={sendCommandWS} />
            </div>
          ) : nodesSelected ? (
            <NodesModuleView nodes={nodes} history={history} sendCommand={sendCommandWS} />
          ) : settingsSelected ? (
            <SettingsModuleView
              historyLimits={historyLimits}
              minSampleIntervalMs={minSampleIntervalMs}
              processMinSampleIntervalMs={processMinSampleIntervalMs}
              onSaveHistoryLimits={setHistoryLimits}
              onSaveMinSampleIntervalMs={setMinSampleIntervalMs}
              onSaveProcessMinSampleIntervalMs={setProcessMinSampleIntervalMs}
            />
          ) : !selectedNode ? (
            <div className="telemetry-empty p-6 text-sm">Select a node from the panel.</div>
          ) : (
            <NodeTabs
              node={selectedNode}
              historyByCategory={history[selectedNodeId] ?? emptyHistory}
              activeTab={activeTab}
              setActiveTab={setActiveTab}
              sendCommandWS={sendCommandWS}
            />
          )}
        </main>
      </div>
    </div>
  );
}

type NodeTabsProps = {
  node: NodeRuntime;
  historyByCategory: Record<string, RawHistorySample[]>;
  activeTab: TabKey;
  setActiveTab: (tab: TabKey) => void;
  sendCommandWS: ReturnType<typeof useTelemetryWS>["sendCommand"];
};

const emptyHistory: Record<string, RawHistorySample[]> = {};

function tabCategories(tab: TabKey) {
  if (tab.startsWith("cpu:")) return ["cpu_ultra_fast", "cpu_medium"];
  if (tab.startsWith("gpu:amd:")) return ["amdgpu_fast"];
  if (tab.startsWith("gpu:nvidia:")) return ["gpu_fast"];
  return [tab];
}

const NodeTabs = memo(function NodeTabs({ node, historyByCategory, activeTab, setActiveTab, sendCommandWS }: NodeTabsProps) {
  const { nodeId: selectedNodeId, latestRaw } = node;
  const registration = node.registration ?? null;
  const [cmdPending, setCmdPending] = useState(false);
  const [cmdMsg, setCmdMsg] = useState("");

  const cpuPackageIds = useMemo(() => cpuPackageIDsFromRegistration(registration), [registration]);

  type GPUEntry = { vendor: "nvidia" | "amd"; index: number; tabValue: string };
  const gpuEntries = useMemo<GPUEntry[]>(() => {
    const entries: GPUEntry[] = [];
    for (const idx of gpuIndexesFromRegistration(registration)) {
      entries.push({ vendor: "nvidia", index: idx, tabValue: `gpu:nvidia:${idx}` });
    }
    for (const idx of amdgpuIndexesFromRegistration(registration)) {
      entries.push({ vendor: "amd", index: idx, tabValue: `gpu:amd:${idx}` });
    }
    return entries;
  }, [registration]);

  const topTabValues = useMemo(() => {
    const values: string[] = [];
    for (const pkg of cpuPackageIds) values.push(`cpu:${pkg}`);
    for (const entry of gpuEntries) values.push(entry.tabValue);
    values.push("memory", "storage", "network", "infiniband", "process");
    return values;
  }, [cpuPackageIds, gpuEntries]);

  useEffect(() => {
    if (topTabValues.length === 0) {
      if (activeTab !== "") setActiveTab("");
      return;
    }
    if (!topTabValues.includes(activeTab)) {
      setActiveTab(topTabValues[0]);
    }
  }, [topTabValues, activeTab]);

  const onChangeTopTab = (value: string) => {
    setActiveTab(value);
  };

  const topTabTriggerClass =
    "h-8 shrink-0 rounded-md px-2 text-[11px] after:hidden data-[state=active]:border data-[state=active]:border-[var(--telemetry-border-strong)] data-[state=active]:bg-[var(--telemetry-accent-soft)]";

  const sendCommand = async (commandType: string, payload: Record<string, unknown>) => {
    if (!selectedNodeId) return;
    setCmdPending(true);
    setCmdMsg("");
    try {
      const result = await sendCommandWS(selectedNodeId, commandType, payload);
      if (!result.ok) {
        setCmdMsg(result.message);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "request failed";
      setCmdMsg(`${commandType}: ${message}`);
    } finally {
      setCmdPending(false);
    }
  };

  return (
    <Tabs value={activeTab} onValueChange={onChangeTopTab} className="space-y-3">
      <div className="sticky top-0 z-30">
        <div className="telemetry-toolbar p-1">
          <div className="overflow-x-auto overflow-y-hidden">
            <TabsList variant="line" className="w-max min-w-full gap-1 bg-transparent p-0">
              {cpuPackageIds.map((pkg) => (
                <TabsTrigger
                  key={`top-cpu-${pkg}`}
                  value={`cpu:${pkg}`}
                  className={topTabTriggerClass}
                >
                  <Cpu className="h-4 w-4" /> CPU {pkg}
                </TabsTrigger>
              ))}
              {gpuEntries.map((entry, seq) => (
                <TabsTrigger
                  key={`top-${entry.tabValue}`}
                  value={entry.tabValue}
                  className={topTabTriggerClass}
                >
                  <Gauge className="h-4 w-4" /> GPU {seq}
                </TabsTrigger>
              ))}
              <TabsTrigger
                value="memory"
                className={topTabTriggerClass}
              >
                <MemoryStick className="h-4 w-4" /> Memory
              </TabsTrigger>
              <TabsTrigger
                value="storage"
                className={topTabTriggerClass}
              >
                <HardDrive className="h-4 w-4" /> Storage
              </TabsTrigger>
              <TabsTrigger
                value="network"
                className={topTabTriggerClass}
              >
                <Network className="h-4 w-4" /> Network
              </TabsTrigger>
              <TabsTrigger
                value="infiniband"
                className={topTabTriggerClass}
              >
                <Network className="h-4 w-4" /> InfiniBand
              </TabsTrigger>
              <TabsTrigger
                value="process"
                className={topTabTriggerClass}
              >
                <Activity className="h-4 w-4" /> Process
              </TabsTrigger>
            </TabsList>
          </div>
        </div>
      </div>

      {cpuPackageIds.map((pkg) => (
        <TabsContent key={`cpu-content-${pkg}`} value={`cpu:${pkg}`} className="space-y-3">
          <CPUModuleView
            nodeId={selectedNodeId}
            packageId={pkg}
            registration={registration}
            latestRaw={latestRaw}
            historyByCategory={historyByCategory}
            cmdPending={cmdPending}
            cmdMsg={cmdMsg}
            sendCommand={sendCommand}
          />
        </TabsContent>
      ))}

      {gpuEntries.map((entry, seq) => (
        <TabsContent
          key={`content-${entry.tabValue}`}
          value={entry.tabValue}
          className="space-y-3"
        >
          {entry.vendor === "nvidia" ? (
            <GPUModuleView
              nodeId={selectedNodeId}
              gpuIndex={entry.index}
              displayIndex={seq}
              registration={registration}
              latestRaw={latestRaw}
              historyByCategory={historyByCategory}
              cmdPending={cmdPending}
              cmdMsg={cmdMsg}
              sendCommand={sendCommand}
            />
          ) : (
            <AMDGPUModuleView
              nodeId={selectedNodeId}
              gpuIndex={entry.index}
              displayIndex={seq}
              registration={registration}
              latestRaw={latestRaw}
              historyByCategory={historyByCategory}
              cmdPending={cmdPending}
              cmdMsg={cmdMsg}
              sendCommand={sendCommand}
            />
          )}
        </TabsContent>
      ))}

      <TabsContent value="memory" className="space-y-3">
        <MemoryModuleView
          registration={registration}
          latestRaw={latestRaw}
          historyByCategory={historyByCategory}
        />
      </TabsContent>

      <TabsContent value="storage" className="space-y-3">
        <StorageModuleView
          latestRaw={latestRaw}
          registration={registration}
          historyByCategory={historyByCategory}
        />
      </TabsContent>

      <TabsContent value="network" className="space-y-3">
        <NetworkModuleView latestRaw={latestRaw} historyByCategory={historyByCategory} />
      </TabsContent>

      <TabsContent value="infiniband" className="space-y-3">
        <InfiniBandModuleView latestRaw={latestRaw} historyByCategory={historyByCategory} />
      </TabsContent>

      <TabsContent value="process" className="space-y-3">
        <ProcessModuleView
          latestRaw={latestRaw}
          cmdPending={cmdPending}
          sendCommand={sendCommand}
          cmdMsg={cmdMsg}
        />
      </TabsContent>
    </Tabs>
  );
}, (prev, next) => {
  if (prev.node.nodeId !== next.node.nodeId || prev.node.registration !== next.node.registration ||
      prev.activeTab !== next.activeTab || prev.setActiveTab !== next.setActiveTab || prev.sendCommandWS !== next.sendCommandWS) return false;
  return tabCategories(next.activeTab).every((category) =>
    prev.node.latestRaw[category] === next.node.latestRaw[category] &&
    (category === "process" || prev.historyByCategory[category] === next.historyByCategory[category]));
});
