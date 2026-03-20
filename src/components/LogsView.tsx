import { useEffect, useRef } from "react";

type LogsViewProps = {
  logs: string[];
};

function LogsView({ logs }: LogsViewProps) {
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
      {logs.map((line, index) => (
        <pre key={`${index}-${line.slice(0, 8)}`} className="log-line">
          {line}
        </pre>
      ))}
    </div>
  );
}

export default LogsView;
