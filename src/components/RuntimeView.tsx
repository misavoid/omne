import type { ReactNode } from "react";
import type { RuntimeInstance } from "../types/runtime";

export type RuntimeTab = "logs" | "urls" | "processes" | "git" | "files";

type RuntimeViewProps = {
  runtime: RuntimeInstance;
  activeTab: RuntimeTab;
  onTabChange: (tab: RuntimeTab) => void;
  onStart: (id: string) => void | Promise<void>;
  onStop: (id: string) => void | Promise<void>;
  onRefreshStatus: () => void | Promise<void>;
  logsSlot: ReactNode;
  urlsSlot: ReactNode;
  processesSlot: ReactNode;
  gitSlot: ReactNode;
  filesSlot: ReactNode;
};

const TABS: { id: RuntimeTab; label: string }[] = [
  { id: "logs", label: "Logs" },
  { id: "urls", label: "URLs" },
  { id: "processes", label: "Processes" },
  { id: "git", label: "Git" },
  { id: "files", label: "Files" },
];

function RuntimeView({
  runtime,
  activeTab,
  onTabChange,
  onStart,
  onStop,
  onRefreshStatus,
  logsSlot,
  urlsSlot,
  processesSlot,
  gitSlot,
  filesSlot,
}: RuntimeViewProps) {
  return (
    <section className="runtime-view">
      <header className="runtime-header">
        <div>
          <p className="runtime-path">{runtime.path}</p>
          <h1>{runtime.name}</h1>
        </div>
        <div className="runtime-actions">
          <span className={`status-pill ${runtime.status}`}>{runtime.status}</span>
          <button onClick={() => onStart(runtime.id)} disabled={runtime.status === "running"}>
            Start
          </button>
          <button onClick={() => onStop(runtime.id)} disabled={runtime.status !== "running"}>
            Stop
          </button>
          <button className="ghost-button" onClick={onRefreshStatus}>
            Refresh
          </button>
        </div>
      </header>

      <nav className="runtime-tabs">
        {TABS.map((tab) => (
          <button
            key={tab.id}
            className={activeTab === tab.id ? "active" : ""}
            onClick={() => onTabChange(tab.id)}
          >
            {tab.label}
          </button>
        ))}
      </nav>

      <div className="runtime-body">
        {activeTab === "logs" && logsSlot}
        {activeTab === "urls" && urlsSlot}
        {activeTab === "processes" && processesSlot}
        {activeTab === "git" && gitSlot}
        {activeTab === "files" && filesSlot}
      </div>
    </section>
  );
}

export default RuntimeView;
