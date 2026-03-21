import { useEffect, useMemo, useState, useCallback } from "react";
import Sidebar from "./components/Sidebar";
import RuntimeView, { RuntimeTab } from "./components/RuntimeView";
import LogsView from "./components/LogsView";
import UrlsView from "./components/UrlsView";
import ProcessesView from "./components/ProcessesView";
import GitView from "./components/GitView";
import FilesView from "./components/FilesView";
import {
  addRuntime,
  initializeRuntimeStore,
  refreshGitState,
  refreshStatuses,
  removeUrl,
  setActiveRuntime,
  startRuntime,
  stopRuntime,
  addUrl,
  useRuntimeStore,
  fetchFileTree,
  fetchFilePreview,
  updateDetectionHints,
  runDiagnostics,
} from "./state/runtimeStore";
import "./App.css";

type TabName = RuntimeTab;

function App() {
  const runtimes = useRuntimeStore((s) => s.runtimes);
  const activeRuntimeId = useRuntimeStore((s) => s.activeRuntimeId);
  const isReady = useRuntimeStore((s) => s.isReady);
  const filesState = useRuntimeStore((s) =>
    s.activeRuntimeId ? s.files[s.activeRuntimeId] : undefined,
  );
  const diagnosticsState = useRuntimeStore((s) => s.diagnostics);
  const [activeTab, setActiveTab] = useState<TabName>("logs");

  useEffect(() => {
    initializeRuntimeStore();
  }, []);

  useEffect(() => {
    setActiveTab("logs");
  }, [activeRuntimeId]);

  const activeRuntime = useMemo(
    () => runtimes.find((runtime) => runtime.id === activeRuntimeId),
    [runtimes, activeRuntimeId],
  );

  const handleRefreshGit = useCallback((id: string, options?: { immediate?: boolean }) => {
    refreshGitState(id, options);
  }, []);

  const handleTabChange = (tab: TabName) => {
    setActiveTab(tab);
    if (tab === "git" && activeRuntimeId) {
      handleRefreshGit(activeRuntimeId, { immediate: true });
    }
  };

  const handleFileTreeRefresh = useCallback(
    (relativePath = ".", options?: { force?: boolean }) => {
      if (!activeRuntimeId) {
        return;
      }
      fetchFileTree(activeRuntimeId, relativePath, options);
    },
    [activeRuntimeId],
  );

  const handleFilePreview = useCallback(
    (relativePath: string) => {
      if (!activeRuntimeId) {
        return;
      }
      fetchFilePreview(activeRuntimeId, relativePath);
    },
    [activeRuntimeId],
  );

  return (
    <div className="app-shell">
      <Sidebar
        runtimes={runtimes}
        activeRuntimeId={activeRuntimeId}
        onSelect={setActiveRuntime}
        onAddProject={addRuntime}
      />

      <main className="main-panel">
        {!isReady && <PanelMessage title="Loading runtimes..." />}

        {isReady && !activeRuntime && (
          <PanelMessage title="No projects" subtitle="Add a project to get started." />
        )}

        {isReady && activeRuntime && (
          <RuntimeView
            runtime={activeRuntime}
            activeTab={activeTab}
            onTabChange={handleTabChange}
            onStart={startRuntime}
            onStop={stopRuntime}
            onRefreshStatus={() => refreshStatuses([activeRuntime.id])}
            logsSlot={
              <LogsView
                logs={activeRuntime.logs}
                isRunning={activeRuntime.status === "running"}
              />
            }
            urlsSlot={
              <UrlsView
                urls={activeRuntime.urls}
                onAdd={(url) => addUrl(activeRuntime.id, url)}
                onRemove={(url) => removeUrl(activeRuntime.id, url)}
              />
            }
            processesSlot={
              <ProcessesView
                processes={activeRuntime.processes}
                status={activeRuntime.status}
                onStart={() => startRuntime(activeRuntime.id)}
                onStop={() => stopRuntime(activeRuntime.id)}
                detection={activeRuntime.detection}
                detectionPatterns={activeRuntime.detectionPatterns}
                devPort={activeRuntime.devPort}
                diagnosticsState={diagnosticsState[activeRuntime.id]}
                onDetectionUpdate={(payload) => updateDetectionHints(activeRuntime.id, payload)}
                onRunDiagnostics={() => runDiagnostics(activeRuntime.id)}
              />
            }
            gitSlot={
              <GitView
                git={activeRuntime.git}
                onRefresh={() => handleRefreshGit(activeRuntime.id, { immediate: true })}
              />
            }
            filesSlot={
              <FilesView
                runtimeId={activeRuntime.id}
                runtimePath={activeRuntime.path}
                tree={filesState?.tree}
                loadingPaths={filesState?.loadingPaths}
                errors={filesState?.errors}
                preview={filesState?.preview}
                previewLoading={filesState?.previewLoading}
                previewError={filesState?.previewError}
                onRefresh={handleFileTreeRefresh}
                onPreview={handleFilePreview}
              />
            }
          />
        )}
      </main>
    </div>
  );
}

type PanelMessageProps = {
  title: string;
  subtitle?: string;
};

function PanelMessage({ title, subtitle }: PanelMessageProps) {
  return (
    <div className="panel-message">
      <h2>{title}</h2>
      {subtitle && <p>{subtitle}</p>}
    </div>
  );
}

export default App;
