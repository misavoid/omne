import { useEffect, useMemo, useState } from "react";
import type {
  ProcessDiagnostic,
  RuntimeDetectionState,
  RuntimeInstance,
  RuntimeProcess,
} from "../types/runtime";

type ProcessesViewProps = {
  processes: RuntimeInstance["processes"];
  status: RuntimeInstance["status"];
  onStart: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
  detection?: RuntimeDetectionState;
  detectionPatterns: string[];
  devPort?: number;
  diagnosticsState?: DiagnosticsMeta;
  onDetectionUpdate: (payload: { patterns: string[]; devPort?: number }) => void | Promise<void>;
  onRunDiagnostics: () => void | Promise<void>;
};

const SOURCE_LABEL: Record<RuntimeProcess["source"], string> = {
  runtime: "Runtime",
  codex: "Codex",
};

type DiagnosticsMeta = {
  loading: boolean;
  error?: string;
};

function ProcessesView({
  processes,
  status,
  onStart,
  onStop,
  detection,
  detectionPatterns,
  devPort,
  diagnosticsState,
  onDetectionUpdate,
  onRunDiagnostics,
}: ProcessesViewProps) {
  const primaryProcess = processes.find((process) => process.source === "runtime");
  const backgroundProcesses = processes.filter((process) => process.source !== "runtime");
  const [patternDraft, setPatternDraft] = useState("");
  const [portDraft, setPortDraft] = useState(devPort ? String(devPort) : "");

  const detectionMethodLabel = useMemo(() => describeDetectionMethod(detection?.method), [detection]);

  useEffect(() => {
    setPortDraft(devPort ? String(devPort) : "");
  }, [devPort]);

  const handleAddPattern = () => {
    const trimmed = patternDraft.trim();
    if (!trimmed) return;
    const nextPatterns = [...detectionPatterns, trimmed];
    onDetectionUpdate({ patterns: nextPatterns, devPort });
    setPatternDraft("");
  };

  const handleRemovePattern = (index: number) => {
    const next = detectionPatterns.filter((_, idx) => idx !== index);
    onDetectionUpdate({ patterns: next, devPort });
  };

  const handlePortSave = () => {
    const value = portDraft.trim();
    if (!value) {
      onDetectionUpdate({ patterns: detectionPatterns, devPort: undefined });
      return;
    }
    const parsed = Number(value);
    if (!Number.isNaN(parsed) && parsed > 0) {
      onDetectionUpdate({ patterns: detectionPatterns, devPort: parsed });
    }
  };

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

      <section className="processes-section detection-panel">
        <header className="processes-section-header">
          <h3>Detection</h3>
        </header>
        <div className="detection-summary">
          <p>
            <strong>Method:</strong> {detectionMethodLabel}
          </p>
          <p>
            <strong>Details:</strong> {detection?.reason ?? "No detection info yet."}
          </p>
          {detection?.variantLabel && (
            <p>
              <strong>Match context:</strong> {detection.variantLabel}
              {detection.variantPath && (
                <>
                  {" "}
                  <span className="muted-text">({detection.variantPath})</span>
                </>
              )}
            </p>
          )}
          {detection?.hostMode && detection?.hostBinaryPath && (
            <p>
              <strong>Host:</strong>{" "}
              {formatHostContext(detection.hostMode, detection.hostBinaryPath)}
            </p>
          )}
          {detection?.matchedPid && (
            <p>
              <strong>PID:</strong> {detection.matchedPid}
            </p>
          )}
          {detection?.updatedAt && (
            <p>
              <strong>Updated:</strong> {new Date(detection.updatedAt).toLocaleTimeString()}
            </p>
          )}
          <div className="detection-actions">
            <button onClick={onRunDiagnostics} disabled={diagnosticsState?.loading}>
              {diagnosticsState?.loading ? "Running diagnostics..." : "Run diagnostics"}
            </button>
            {detection?.candidates && detection.candidates.length > 0 && (
              <button className="ghost-button" onClick={() => copyDiagnostics(detection.candidates)}>
                Copy report
              </button>
            )}
          </div>
          {diagnosticsState?.error && <p className="form-error">{diagnosticsState.error}</p>}
        </div>

        <div className="detection-config">
          <div>
            <h4>Regex hints</h4>
            {detectionPatterns.length === 0 && <p className="empty-list">No patterns configured.</p>}
            {detectionPatterns.length > 0 && (
              <ul className="pattern-list">
                {detectionPatterns.map((pattern, index) => (
                  <li key={`${pattern}-${index}`}>
                    <code>{pattern}</code>
                    <button className="ghost-button" onClick={() => handleRemovePattern(index)}>
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <div className="pattern-input">
              <input
                value={patternDraft}
                onChange={(event) => setPatternDraft(event.target.value)}
                placeholder="e.g. npm.*tauri dev"
              />
              <button onClick={handleAddPattern} disabled={!patternDraft.trim()}>
                Add
              </button>
            </div>
          </div>
          <div>
            <h4>Dev port</h4>
            <div className="pattern-input">
              <input
                value={portDraft}
                onChange={(event) => setPortDraft(event.target.value)}
                placeholder="1430"
              />
              <button onClick={handlePortSave}>Save port</button>
            </div>
          </div>
        </div>

        {detection?.candidates && detection.candidates.length > 0 && (
          <DiagnosticsTable rows={detection.candidates} />
        )}
      </section>
    </div>
  );
}

function DiagnosticsTable({ rows }: { rows: ProcessDiagnostic[] }) {
  return (
    <div className="detection-table">
      <h4>Diagnostics candidates</h4>
      <div className="detection-table-scroll">
        <table>
          <thead>
            <tr>
              <th>PID</th>
          <th>Strategy</th>
          <th>Variant</th>
          <th>Score</th>
          <th>Command</th>
          <th>Directory</th>
          <th>Reason</th>
        </tr>
      </thead>
          <tbody>
        {rows.map((row, index) => (
          <tr key={`${row.pid ?? index}-${row.strategy}`}>
            <td>{row.pid ?? "—"}</td>
            <td>{row.strategy}</td>
            <td>{row.variant ?? "—"}</td>
            <td>{row.score?.toFixed(2) ?? "—"}</td>
            <td>{row.command ?? "—"}</td>
            <td>{row.cwd ?? row.canonicalCwd ?? row.pwdEnv ?? "—"}</td>
            <td>{row.reason ?? (row.matched ? "Matched" : "Skipped")}</td>
          </tr>
        ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function copyDiagnostics(rows: ProcessDiagnostic[]) {
  const payload = JSON.stringify(rows, null, 2);
  if (typeof navigator === "undefined") {
    return;
  }
  navigator.clipboard?.writeText(payload).catch((error) => console.warn("Failed to copy diagnostics", error));
}

function describeDetectionMethod(method?: RuntimeDetectionState["method"]) {
  switch (method) {
    case "runtimeOwned":
      return "Managed by Omne";
    case "canonicalPath":
      return "Canonical path match";
    case "commandTokens":
      return "Command tokens match";
    case "regexHint":
      return "Regex hint match";
    case "portProbe":
      return "Port probe match";
    case "unknown":
    default:
      return "Unknown";
  }
}

function formatHostContext(mode: "dev" | "packaged", path: string) {
  const label = mode === "dev" ? "Dev build" : "Installed build";
  return `${label}: ${path}`;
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
          <code title={process.command}>{process.command}</code>
        </div>
      )}
      {process.cwd && (
        <div className="process-meta-item">
          <span>Directory</span>
          <code title={process.cwd}>{process.cwd}</code>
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
