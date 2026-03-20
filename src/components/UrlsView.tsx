import { FormEvent, useState } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";

type UrlsViewProps = {
  urls: string[];
  onAdd: (url: string) => Promise<void>;
  onRemove: (url: string) => Promise<void>;
};

function UrlsView({ urls, onAdd, onRemove }: UrlsViewProps) {
  const [newUrl, setNewUrl] = useState("");
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!newUrl.trim()) return;
    try {
      await onAdd(newUrl.trim());
      setNewUrl("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save URL.");
    }
  };

  return (
    <div className="urls-view">
      <form className="url-form" onSubmit={handleSubmit}>
        <input
          value={newUrl}
          onChange={(event) => setNewUrl(event.target.value)}
          placeholder="https://localhost:3000"
        />
        <button type="submit">Add</button>
      </form>
      {error && <p className="form-error">{error}</p>}

      {urls.length === 0 && <p className="empty-list">No URLs tracked.</p>}
      <ul className="url-list">
        {urls.map((url) => (
          <li key={url} className="url-item">
            <span>{url}</span>
            <div className="url-actions">
              <button type="button" onClick={() => openUrl(url)}>
                Open
              </button>
              <button type="button" className="ghost-button" onClick={() => onRemove(url)}>
                Remove
              </button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

export default UrlsView;
