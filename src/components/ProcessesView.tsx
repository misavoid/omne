import type { RuntimeInstance, RuntimeProcess } from "../types/runtime";

type ProcessesViewProps = {
  processes: RuntimeInstance["processes"];
  status: RuntimeInstance["status"];
  onStart: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
};

const SOURCE_LABEL: Record<RuntimeProcess["source"], string> = {
  runtime: "Runtime",
  codex: "Codex",
};

function ProcessesView({ processes, status, onStart, onStop }: ProcessesViewProps) {
  const primaryProcess = processes.find((process) => process.source === "runtime");
  const backgroundProcesses = processes.filter((process) => process.source !== "runtime");

  return (
    <div className="processes-view">
      <section className="processes-section">
        <header className="processes-section-header">
          <h3>Primary process</h3>
        </header>
        {primaryProcess ? (
          <div className="process-card controllable">
            <div className="process-header">
              <div className="process-title">
                <strong>{primaryProcess.name}</strong>
                <span className={`status-pill ${primaryProcess.status}`}>
                  {primaryProcess.status}
                </span>
                <span className="source-pill">{SOURCE_LABEL[primaryProcess.source]}</span>
              </div>
              <div className="process-actions">
                <button onClick={onStart} disabled={status === "running"}>
                  Start
                </button>
                <button onClick={onStop} disabled={status !== "running"}>
                  Stop
                </button>
              </div>
            </div>
            <ProcessMeta process={primaryProcess} />
          </div>
        ) : (
          <p className="empty-list">
            Start this runtime to register and control its primary process.
          </p>
        )}
      </section>

      <section className="processes-section">
        <header className="processes-section-header">
          <h3>Background processes</h3>
        </header>
        {backgroundProcesses.length > 0 ? (
          <ul className="process-list">
            {backgroundProcesses.map((process) => (
              <li key={processKey(process)} className="process-card readonly">
                <div className="process-header">
                  <div className="process-title">
                    <strong>{process.name}</strong>
                    <span className={`status-pill ${process.status}`}>{process.status}</span>
                    <span className="source-pill">{SOURCE_LABEL[process.source]}</span>
                  </div>
                </div>
                <ProcessMeta process={process} />
              </li>
            ))}
          </ul>
        ) : (
          <p className="empty-list">
            No Codex background processes detected for this project. Helper processes started
            under the runtime path with "codex" in their command will appear here.
          </p>
        )}
      </section>
    </div>
  );
}

function ProcessMeta({ process }: { process: RuntimeProcess }) {
  return (
    <div className="process-meta">
      <div className="process-meta-item">
        <span>PID</span>
        <span>{typeof process.pid === "number" ? process.pid : "—"}</span>
      </div>
      {process.command && (
        <div className="process-meta-item">
          <span>Command</span>
          <code>{process.command}</code>
        </div>
      )}
      {process.cwd && (
        <div className="process-meta-item">
          <span>Directory</span>
          <code>{process.cwd}</code>
        </div>
      )}
    </div>
  );
}

function processKey(process: RuntimeProcess) {
  return [
    process.source,
    process.pid ?? process.name,
    process.command ?? process.cwd ?? "unknown",
  ].join("-");
}

export default ProcessesView;
