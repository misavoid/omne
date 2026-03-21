export type GitError =
  | { kind: "NotGitRepo" }
  | { kind: "GitMissing" }
  | { kind: "CommandFailed"; stderr: string };

export type RuntimeGitState = {
  branch: string;
  dirty: boolean;
  remoteUrl?: string;
  lastUpdated?: number;
  loading: boolean;
  error?: GitError;
};

export type StoredGitState = {
  branch?: string;
  dirty?: boolean;
  remoteUrl?: string;
  lastUpdated?: number;
  error?: GitError;
};

export type RuntimeProcessSource = "runtime" | "codex";

export type RuntimeProcess = {
  name: string;
  pid?: number;
  cwd?: string;
  command?: string;
  source: RuntimeProcessSource;
  status: "running" | "stopped" | "error";
};

export type RuntimeInstance = {
  id: string;
  name: string;
  path: string;
  command: string;
  status: "running" | "stopped" | "error";
  logs: string[];
  urls: string[];
  processes: RuntimeProcess[];
  git: RuntimeGitState;
};

export type StoredRuntime = {
  id: string;
  name: string;
  path: string;
  command: string;
  urls: string[];
  git?: StoredGitState;
};
