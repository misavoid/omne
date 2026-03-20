import { openUrl, openPath } from "@tauri-apps/plugin-opener";
import type { RuntimeInstance } from "../types/runtime";

type GitViewProps = {
  git: RuntimeInstance["git"];
  onRefresh: () => void;
  repoPath: string;
};

function GitView({ git, onRefresh, repoPath }: GitViewProps) {
  const canOpenRemote = Boolean(git.remoteUrl);

  return (
    <div className="git-view">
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
          <dd>{git.remoteUrl || "Unknown"}</dd>
        </div>
      </dl>
      <div className="git-actions">
        <button onClick={onRefresh}>Refresh</button>
        <button
          className="ghost-button"
          disabled={!canOpenRemote}
          onClick={() => {
            if (git.remoteUrl) {
              openUrl(git.remoteUrl);
            } else {
              openPath(repoPath);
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
