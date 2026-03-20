import { useState, FormEvent } from "react";
import type { RuntimeInstance } from "../types/runtime";

type SidebarProps = {
  runtimes: RuntimeInstance[];
  activeRuntimeId?: string;
  onSelect: (id: string) => void;
  onAddProject: (payload: { name: string; path: string; command?: string }) => Promise<void>;
};

function Sidebar({ runtimes, activeRuntimeId, onSelect, onAddProject }: SidebarProps) {
  const [isAdding, setIsAdding] = useState(false);

  return (
    <aside className="sidebar">
      <div className="sidebar-header">
        <strong>Omne</strong>
        <button className="ghost-button" onClick={() => setIsAdding(true)}>
          Add Project
        </button>
      </div>

      <div className="runtime-list">
        {runtimes.length === 0 && <p className="empty-list">No runtimes yet.</p>}
        <ul>
          {runtimes.map((runtime) => {
            const isActive = runtime.id === activeRuntimeId;
            return (
              <li key={runtime.id}>
                <button
                  className={`runtime-item ${isActive ? "active" : ""}`}
                  onClick={() => onSelect(runtime.id)}
                >
                  <span className={`status-dot ${runtime.status}`} />
                  <div className="runtime-meta">
                    <span className="runtime-name">{runtime.name}</span>
                    <span className="runtime-status">{runtime.status}</span>
                  </div>
                </button>
              </li>
            );
          })}
        </ul>
      </div>

      {isAdding && (
        <AddProjectDialog
          onClose={() => setIsAdding(false)}
          onSave={onAddProject}
        />
      )}
    </aside>
  );
}

type AddProjectDialogProps = {
  onClose: () => void;
  onSave: (payload: { name: string; path: string; command?: string }) => Promise<void>;
};

function AddProjectDialog({ onClose, onSave }: AddProjectDialogProps) {
  const [name, setName] = useState("");
  const [path, setPath] = useState("");
  const [command, setCommand] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!path.trim()) {
      setError("Project path is required.");
      return;
    }
    try {
      setIsSaving(true);
      await onSave({ name, path, command });
      setName("");
      setPath("");
      setCommand("");
      setError(null);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to add project.");
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div
      className="dialog-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <form className="dialog" onSubmit={handleSubmit}>
        <h3>Add Project</h3>
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} />
        </label>
        <label>
          Path
          <input
            value={path}
            onChange={(event) => setPath(event.target.value)}
            required
            placeholder="/Users/me/project"
          />
        </label>
        <label>
          Command
          <input
            value={command}
            onChange={(event) => setCommand(event.target.value)}
            placeholder="npm run dev (auto-detected if empty)"
          />
        </label>
        {error && <p className="form-error">{error}</p>}
        <div className="dialog-actions">
          <button type="button" className="ghost-button" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" disabled={isSaving}>
            {isSaving ? "Adding..." : "Add"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default Sidebar;
