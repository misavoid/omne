import { useEffect, useRef } from "react";

type LogsViewProps = {
  logs: string[];
  isRunning: boolean;
};

function LogsView({ logs, isRunning }: LogsViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (container) {
      container.scrollTop = container.scrollHeight;
    }
  }, [logs]);

  return (
    <div className="logs-view" ref={containerRef}>
      {logs.length === 0 && <p className="empty-list">No logs yet.</p>}
      {logs.length === 0 && isRunning && (
        <p className="logs-notice">
          Log streaming only works for processes launched from Omne. External processes will appear
          as running but will not stream output here.
        </p>
      )}
      {logs.map((line, index) => (
        <pre key={`${index}-${line.slice(0, 8)}`} className="log-line">
          {line}
        </pre>
      ))}
    </div>
  );
}

export default LogsView;
