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

export type DetectionMethod =
  | "runtimeOwned"
  | "canonicalPath"
  | "commandTokens"
  | "regexHint"
  | "portProbe"
  | "unknown";

export type ProcessDiagnostic = {
  pid?: number;
  cwd?: string;
  canonicalCwd?: string;
  pwdEnv?: string;
  exe?: string;
  command?: string;
  score?: number;
  strategy: string;
  matched: boolean;
  reason?: string;
  variant?: string;
};

export type RuntimeDetectionState = {
  method?: DetectionMethod;
  reason?: string;
  matchedPid?: number;
  updatedAt?: number;
  candidates?: ProcessDiagnostic[];
  variantLabel?: string;
  variantPath?: string;
  hostMode?: "dev" | "packaged";
  hostBinaryPath?: string;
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
  detection?: RuntimeDetectionState;
  detectionPatterns: string[];
  devPort?: number;
};

export type StoredRuntime = {
  id: string;
  name: string;
  path: string;
  command: string;
  urls: string[];
  git?: StoredGitState;
  detectionPatterns?: string[];
  devPort?: number;
  canonicalPath?: string;
};
