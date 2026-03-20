import type { RuntimeInstance } from "../types/runtime";

type ProcessesViewProps = {
  processes: RuntimeInstance["processes"];
  status: RuntimeInstance["status"];
  onStart: () => void | Promise<void>;
  onStop: () => void | Promise<void>;
};

function ProcessesView({ processes, status, onStart, onStop }: ProcessesViewProps) {
  return (
    <div className="processes-view">
      {processes.length === 0 && <p className="empty-list">No processes defined.</p>}
      <ul>
        {processes.map((process) => (
          <li key={process.name} className="process-item">
            <div>
              <strong>{process.name}</strong>
              <span className={`status-pill ${process.status}`}>{process.status}</span>
            </div>
            <div className="process-actions">
              <button onClick={onStart} disabled={status === "running"}>
                Start
              </button>
              <button onClick={onStop} disabled={status !== "running"}>
                Stop
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default ProcessesView;
