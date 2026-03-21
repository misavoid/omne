import { openUrl } from "@tauri-apps/plugin-opener";
import type { GitError, RuntimeInstance } from "../types/runtime";

type GitViewProps = {
  git: RuntimeInstance["git"];
  onRefresh: () => void;
};

function GitView({ git, onRefresh }: GitViewProps) {
  const normalizedRemote =
    git.remoteUrl && git.remoteUrl.startsWith("https://") ? git.remoteUrl : undefined;
  const canOpenRemote = Boolean(normalizedRemote);
  const hasAttemptedRefresh = Boolean(git.lastUpdated);

  return (
    <div className="git-view">
      <div className="git-status-row" aria-live="polite">
        {git.loading && <span className="git-loading">Refreshing…</span>}
        {!git.loading && hasAttemptedRefresh && git.lastUpdated && (
          <span className="git-updated">Last updated {formatTimestamp(git.lastUpdated)}</span>
        )}
        {!git.loading && !hasAttemptedRefresh && <span>Waiting for first refresh…</span>}
      </div>
      <dl>
        <div>
          <dt>Branch</dt>
          <dd>{git.branch}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{git.dirty ? "Dirty" : "Clean"}</dd>
        </div>
        <div>
          <dt>Remote</dt>
          <dd>{normalizedRemote || git.remoteUrl || "Unknown"}</dd>
        </div>
        {git.error && (
          <div>
            <dt>Error</dt>
            <dd className="git-error-text">{describeGitError(git.error)}</dd>
          </div>
        )}
      </dl>
      <div className="git-actions">
        <button onClick={onRefresh} disabled={git.loading}>
          {git.loading ? "Refreshing..." : "Refresh"}
        </button>
        <button
          className="ghost-button"
          disabled={!canOpenRemote}
          onClick={() => {
            if (normalizedRemote) {
              openUrl(normalizedRemote);
            }
          }}
        >
          Open in GitHub
        </button>
      </div>
    </div>
  );
}

export default GitView;

function formatTimestamp(timestamp: number) {
  try {
    return new Date(timestamp).toLocaleString();
  } catch {
    return "";
  }
}

function describeGitError(error: GitError) {
  switch (error.kind) {
    case "NotGitRepo":
      return "This folder is not a Git repository.";
    case "GitMissing":
      return "Git CLI is not available on this system.";
    case "CommandFailed":
      return error.stderr ? `Git command failed: ${error.stderr}` : "Git command failed.";
    default:
      return "Failed to load git info.";
  }
}
