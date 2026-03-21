import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Event } from "@tauri-apps/api/event";
import type { FileNode, FilePreview } from "../types/files";
import type {
  GitError,
  RuntimeDetectionState,
  RuntimeGitState,
  RuntimeInstance,
  RuntimeProcess,
  RuntimeProcessSource,
  ProcessDiagnostic,
  StoredGitState,
  StoredRuntime,
} from "../types/runtime";

type RuntimeStoreState = {
  runtimes: RuntimeInstance[];
  activeRuntimeId?: string;
  isReady: boolean;
  files: Record<string, FilesState>;
  diagnostics: Record<string, DiagnosticsState>;
};

type LogPayload = {
  runtimeId: string;
  line: string;
  stream: string;
};

type BackendStatus = {
  id: string;
  status: "running" | "stopped" | "error";
  pid?: number;
  processes?: RuntimeProcess[];
  detection?: RuntimeDetectionState;
};

type DiagnosticsResponse = {
  id: string;
  detection: RuntimeDetectionState;
  candidates: ProcessDiagnostic[];
};

type GitSnapshot = {
  branch: string;
  dirty: boolean;
  remoteUrl?: string;
};

type GitStateResponse = {
  state?: GitSnapshot;
  error?: GitError;
};

type FilesState = {
  tree?: FileNode;
  loadingPaths: Record<string, boolean>;
  errors: Record<string, string | undefined>;
  fetchedAt: Record<string, number | undefined>;
  preview?: FilePreview;
  previewLoading: boolean;
  previewError?: string;
};

type DiagnosticsState = {
  loading: boolean;
  error?: string;
};

type Listener = () => void;

const MAX_LOG_LINES = 500;
const FILE_TREE_REFRESH_THRESHOLD = 3_000;
const GIT_REFRESH_DEBOUNCE_MS = 400;

let state: RuntimeStoreState = {
  runtimes: [],
  activeRuntimeId: undefined,
  isReady: false,
  files: {},
  diagnostics: {},
};

const listeners = new Set<Listener>();
let logUnlisten: (() => void) | null = null;
let initPromise: Promise<void> | null = null;
const gitRefreshTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function useRuntimeStore<T>(selector: (state: RuntimeStoreState) => T): T {
  return useSyncExternalStore(subscribe, () => selector(state), () => selector(state));
}

function subscribe(listener: Listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit() {
  listeners.forEach((listener) => listener());
}

function setState(next: RuntimeStoreState) {
  state = next;
  emit();
}

function updateState(mutator: (prev: RuntimeStoreState) => RuntimeStoreState) {
  setState(mutator(state));
}

function updateRuntime(
  runtimeId: string,
  mutator: (runtime: RuntimeInstance) => RuntimeInstance,
) {
  updateState((prev) => ({
    ...prev,
    runtimes: prev.runtimes.map((runtime) =>
      runtime.id === runtimeId ? mutator(runtime) : runtime,
    ),
  }));
}

function defaultFilesState(): FilesState {
  return {
    tree: undefined,
    loadingPaths: {},
    errors: {},
    fetchedAt: {},
    preview: undefined,
    previewLoading: false,
    previewError: undefined,
  };
}

function updateFilesState(runtimeId: string, mutator: (prev: FilesState) => FilesState) {
  updateState((prev) => {
    const current = prev.files[runtimeId] ?? defaultFilesState();
    return {
      ...prev,
      files: {
        ...prev.files,
        [runtimeId]: mutator(current),
      },
    };
  });
}

function cancelPendingGitRefresh(runtimeId: string) {
  const timer = gitRefreshTimers.get(runtimeId);
  if (timer) {
    clearTimeout(timer);
    gitRefreshTimers.delete(runtimeId);
  }
}

export async function initializeRuntimeStore() {
  if (initPromise) {
    return initPromise;
  }

  initPromise = (async () => {
    const stored = await readPersistedRuntimes();
    const runtimes = stored.map(toRuntimeInstance);
    setState({
      ...state,
      runtimes,
      activeRuntimeId: runtimes[0]?.id,
      isReady: true,
    });

    await ensureLogSubscription();
    const ids = runtimes.map((runtime) => runtime.id);
    if (ids.length) {
      await refreshStatuses(ids);
    }
    runtimes.forEach((runtime) => {
      refreshGitState(runtime.id, { immediate: true });
    });
  })();

  return initPromise;
}

async function ensureLogSubscription() {
  if (logUnlisten) {
    return;
  }

  try {
    await invoke("stream_logs");
  } catch (error) {
    console.error("Failed to start log stream", error);
  }

  logUnlisten = await listen<LogPayload>("log", (event: Event<LogPayload>) => {
    if (!event.payload) {
      return;
    }
    appendLog(event.payload.runtimeId, `[${event.payload.stream}] ${event.payload.line}`);
    if (event.payload.stream === "system") {
      refreshStatuses([event.payload.runtimeId]);
    }
  });
}

function appendLog(runtimeId: string, message: string) {
  updateRuntime(runtimeId, (runtime) => {
    const logs = [...runtime.logs, message];
    if (logs.length > MAX_LOG_LINES) {
      logs.splice(0, logs.length - MAX_LOG_LINES);
    }
    return {
      ...runtime,
      logs,
    };
  });
}

export async function addRuntime(payload: {
  name: string;
  path: string;
  command?: string;
  urls?: string[];
}) {
  const trimmedPath = payload.path.trim();
  let resolvedPath: string;
  try {
    resolvedPath = await resolveRuntimePath(trimmedPath);
  } catch (error) {
    throw new Error(toErrorMessage(error, "Failed to resolve project path."));
  }

  const command =
    payload.command?.trim() || (await detectDefaultCommand(resolvedPath));
  if (!command) {
    throw new Error("Unable to detect a command for this project. Please enter one.");
  }

  const runtime: StoredRuntime = {
    id: crypto.randomUUID(),
    name: payload.name.trim() || "New Project",
    path: resolvedPath,
    command,
    urls: payload.urls ?? [],
    detectionPatterns: [],
    canonicalPath: resolvedPath,
  };

  updateState((prev) => ({
    ...prev,
    runtimes: [...prev.runtimes, toRuntimeInstance(runtime)],
    activeRuntimeId: runtime.id,
  }));

  await persistRuntimes();
  refreshGitState(runtime.id, { immediate: true });
}

export function setActiveRuntime(id: string) {
  if (state.activeRuntimeId === id) {
    return;
  }
  updateState((prev) => ({ ...prev, activeRuntimeId: id }));
  refreshGitState(id);
}

export async function startRuntime(id: string) {
  const runtime = state.runtimes.find((entry) => entry.id === id);
  if (!runtime) return;

  try {
    await invoke("start_project", {
      id: runtime.id,
      path: runtime.path,
      command: runtime.command,
    });
    updateRuntime(runtime.id, (rt) => ({
      ...rt,
      status: "running",
      processes: updatePrimaryProcessStatus(rt, "running"),
    }));
  } catch (error) {
    console.error("Failed to start runtime", error);
    appendLog(runtime.id, `[system] Failed to start: ${String(error)}`);
  }
  await refreshStatuses([runtime.id]);
}

export async function stopRuntime(id: string) {
  const runtime = state.runtimes.find((entry) => entry.id === id);
  if (!runtime) return;

  try {
    await invoke("stop_project", { id: runtime.id });
    updateRuntime(runtime.id, (rt) => ({
      ...rt,
      status: "stopped",
      processes: updatePrimaryProcessStatus(rt, "stopped"),
    }));
  } catch (error) {
    console.error("Failed to stop runtime", error);
    appendLog(runtime.id, `[system] Failed to stop: ${String(error)}`);
  }
  await refreshStatuses([runtime.id]);
}

export async function refreshStatuses(ids?: string[]) {
  try {
    const statuses = await invoke<BackendStatus[]>("get_status", {
      ids,
    });

    updateState((prev) => ({
      ...prev,
      runtimes: prev.runtimes.map((runtime) => {
        const nextStatus = statuses.find((status) => status.id === runtime.id);
        if (!nextStatus) {
          return runtime;
        }
        const appliedStatus = nextStatus.status;
        return {
          ...runtime,
          status: appliedStatus,
          processes: mergeProcessesFromBackend(runtime, nextStatus.processes, appliedStatus),
          detection: mergeDetectionState(runtime.detection, nextStatus.detection),
        };
      }),
    }));
  } catch (error) {
    console.error("Failed to refresh statuses", error);
  }
}

export async function updateDetectionHints(runtimeId: string, payload: { patterns: string[]; devPort?: number }) {
  const runtime = state.runtimes.find((entry) => entry.id === runtimeId);
  if (!runtime) return;
  const sanitized = payload.patterns
    .map((pattern) => pattern.trim())
    .filter((pattern, index, list) => pattern.length > 0 && list.indexOf(pattern) === index);
  updateRuntime(runtimeId, (rt) => ({
    ...rt,
    detectionPatterns: sanitized,
    devPort: payload.devPort,
    detection: rt.detection && {
      ...rt.detection,
      candidates: undefined,
    },
  }));
  await persistRuntimes();
}

export async function runDiagnostics(runtimeId: string) {
  updateState((prev) => ({
    ...prev,
    diagnostics: {
      ...prev.diagnostics,
      [runtimeId]: { loading: true, error: undefined },
    },
  }));
  try {
    const result = await invoke<DiagnosticsResponse[]>("diagnose_processes", {
      ids: [runtimeId],
    });
    const payload = result.find((entry) => entry.id === runtimeId);
    if (payload) {
      updateRuntime(runtimeId, (rt) => ({
        ...rt,
        detection: mergeDetectionState(rt.detection, {
          ...payload.detection,
          candidates: payload.candidates,
        }),
      }));
    }
    updateState((prev) => ({
      ...prev,
      diagnostics: {
        ...prev.diagnostics,
        [runtimeId]: { loading: false, error: undefined },
      },
    }));
  } catch (error) {
    console.error("Diagnostics command failed", error);
    updateState((prev) => ({
      ...prev,
      diagnostics: {
        ...prev.diagnostics,
        [runtimeId]: {
          loading: false,
          error: toErrorMessage(error, "Failed to run diagnostics."),
        },
      },
    }));
  }
}

export async function addUrl(runtimeId: string, url: string) {
  const trimmed = url.trim();
  if (!trimmed) return;

  updateRuntime(runtimeId, (runtime) => {
    if (runtime.urls.includes(trimmed)) {
      return runtime;
    }
    return {
      ...runtime,
      urls: [...runtime.urls, trimmed],
    };
  });
  await persistRuntimes();
}

export async function removeUrl(runtimeId: string, url: string) {
  updateRuntime(runtimeId, (runtime) => ({
    ...runtime,
    urls: runtime.urls.filter((entry) => entry !== url),
  }));
  await persistRuntimes();
}

export function refreshGitState(runtimeId: string, options?: { immediate?: boolean }) {
  if (options?.immediate) {
    cancelPendingGitRefresh(runtimeId);
    return performGitRefresh(runtimeId);
  }

  cancelPendingGitRefresh(runtimeId);
  const timer = setTimeout(() => {
    gitRefreshTimers.delete(runtimeId);
    void performGitRefresh(runtimeId);
  }, GIT_REFRESH_DEBOUNCE_MS);
  gitRefreshTimers.set(runtimeId, timer);
}

async function performGitRefresh(runtimeId: string) {
  const runtime = state.runtimes.find((entry) => entry.id === runtimeId);
  if (!runtime) return;

  updateRuntime(runtimeId, (rt) => ({
    ...rt,
    git: {
      ...rt.git,
      loading: true,
    },
  }));

  try {
    const result = await invoke<GitStateResponse>("git_state", {
      args: { path: runtime.path },
    });
    const completedAt = Date.now();
    updateRuntime(runtimeId, (rt) => {
      const snapshot = result.state
        ? {
            branch: result.state.branch,
            dirty: result.state.dirty,
            remoteUrl: result.state.remoteUrl,
          }
        : {};
      return {
        ...rt,
        git: {
          ...rt.git,
          ...snapshot,
          error: result.error,
          lastUpdated: completedAt,
          loading: false,
        },
      };
    });
  } catch (error) {
    console.error("Failed to refresh git state", error);
    const completedAt = Date.now();
    const fallbackError: GitError = {
      kind: "CommandFailed",
      stderr: toErrorMessage(error, "Failed to refresh git state."),
    };
    updateRuntime(runtimeId, (rt) => ({
      ...rt,
      git: {
        ...rt.git,
        error: fallbackError,
        lastUpdated: completedAt,
        loading: false,
      },
    }));
  }

  await persistRuntimes();
}

export async function fetchFileTree(
  runtimeId: string,
  relativePath = ".",
  options?: { force?: boolean; depth?: number },
) {
  const runtime = state.runtimes.find((entry) => entry.id === runtimeId);
  if (!runtime) return;

  const normalizedPath = normalizeRelativePath(relativePath);
  const filesState = state.files[runtimeId];
  const lastFetched = filesState?.fetchedAt[normalizedPath] ?? 0;
  const isLoading = filesState?.loadingPaths[normalizedPath];
  const requestedAt = Date.now();
  if (
    !options?.force &&
    (isLoading || (lastFetched && requestedAt - lastFetched < FILE_TREE_REFRESH_THRESHOLD))
  ) {
    return;
  }

  updateFilesState(runtimeId, (prev) => ({
    ...prev,
    loadingPaths: { ...prev.loadingPaths, [normalizedPath]: true },
    errors: { ...prev.errors, [normalizedPath]: undefined },
  }));

  try {
    const result = await invoke<FileNode>("list_files", {
      args: {
        root: normalizedPath,
        relative_to: runtime.path,
        depth: options?.depth ?? 2,
      },
    });
    updateFilesState(runtimeId, (prev) => ({
      ...prev,
      tree: mergeFileTree(prev.tree, normalizedPath, result),
      loadingPaths: { ...prev.loadingPaths, [normalizedPath]: false },
      errors: { ...prev.errors, [normalizedPath]: undefined },
      fetchedAt: { ...prev.fetchedAt, [normalizedPath]: Date.now() },
    }));
  } catch (error) {
    const message = toErrorMessage(error, "Failed to load files.");
    console.error("Failed to load files", { runtimeId, relativePath: normalizedPath, error });
    updateFilesState(runtimeId, (prev) => ({
      ...prev,
      loadingPaths: { ...prev.loadingPaths, [normalizedPath]: false },
      errors: { ...prev.errors, [normalizedPath]: message },
    }));
  }
}

export async function fetchFilePreview(
  runtimeId: string,
  relativePath: string,
  options?: { force?: boolean },
) {
  const runtime = state.runtimes.find((entry) => entry.id === runtimeId);
  if (!runtime) return;
  const normalizedPath = normalizeRelativePath(relativePath);
  const filesState = state.files[runtimeId];
  if (
    !options?.force &&
    filesState?.previewLoading &&
    filesState.preview?.relativePath === normalizedPath
  ) {
    return;
  }

  updateFilesState(runtimeId, (prev) => ({
    ...prev,
    previewLoading: true,
    previewError: undefined,
  }));

  try {
    const preview = await invoke<FilePreview>("read_file", {
      args: {
        path: normalizedPath,
        relative_to: runtime.path,
      },
    });
    updateFilesState(runtimeId, (prev) => ({
      ...prev,
      preview,
      previewLoading: false,
      previewError: undefined,
    }));
  } catch (error) {
    const message = toErrorMessage(error, "Failed to preview file.");
    console.error("Failed to preview file", { runtimeId, relativePath: normalizedPath, error });
    updateFilesState(runtimeId, (prev) => ({
      ...prev,
      previewLoading: false,
      previewError: message,
    }));
  }
}

export const runtimeActions = {
  initializeRuntimeStore,
  addRuntime,
  setActiveRuntime,
  startRuntime,
  stopRuntime,
  refreshStatuses,
  addUrl,
  removeUrl,
  refreshGitState,
  fetchFileTree,
  fetchFilePreview,
  updateDetectionHints,
  runDiagnostics,
};

const PRIMARY_PROCESS_SOURCE: RuntimeProcessSource = "runtime";

function buildPrimaryProcess(params: {
  command: string;
  path: string;
  status: RuntimeInstance["status"];
  pid?: number;
  name?: string;
}): RuntimeProcess {
  const label = params.name ?? params.command;
  return {
    name: label,
    command: params.command,
    cwd: params.path,
    pid: params.pid,
    source: PRIMARY_PROCESS_SOURCE,
    status: params.status,
  };
}

function ensurePrimaryProcess(
  runtime: RuntimeInstance,
  status: RuntimeInstance["status"],
): RuntimeProcess[] {
  if (runtime.processes.some((process) => process.source === PRIMARY_PROCESS_SOURCE)) {
    return runtime.processes;
  }
  const others = runtime.processes.filter((process) => process.source !== PRIMARY_PROCESS_SOURCE);
  return [
    buildPrimaryProcess({ command: runtime.command, path: runtime.path, status }),
    ...others,
  ];
}

function updatePrimaryProcessStatus(
  runtime: RuntimeInstance,
  status: RuntimeInstance["status"],
): RuntimeProcess[] {
  let updated = false;
  const processes = runtime.processes.map((process) => {
    if (!updated && process.source === PRIMARY_PROCESS_SOURCE) {
      updated = true;
      return { ...process, status };
    }
    return process;
  });

  if (!updated) {
    processes.unshift(buildPrimaryProcess({ command: runtime.command, path: runtime.path, status }));
  }

  return processes;
}

function mergeProcessesFromBackend(
  runtime: RuntimeInstance,
  backendProcesses: RuntimeProcess[] | undefined,
  status: RuntimeInstance["status"],
): RuntimeProcess[] {
  if (!backendProcesses || backendProcesses.length === 0) {
    return ensurePrimaryProcess(runtime, status);
  }

  const normalized = backendProcesses.map((process) => {
    if (process.source === PRIMARY_PROCESS_SOURCE) {
      return buildPrimaryProcess({
        command: process.command ?? runtime.command,
        path: process.cwd ?? runtime.path,
        status: process.status ?? status,
        pid: process.pid,
        name: process.name ?? runtime.command,
      });
    }
    return {
      ...process,
      name: process.name ?? process.command ?? "Background process",
      status: process.status ?? "running",
    };
  });

  if (!normalized.some((process) => process.source === PRIMARY_PROCESS_SOURCE)) {
    normalized.unshift(buildPrimaryProcess({ command: runtime.command, path: runtime.path, status }));
  }

  return normalized;
}

function mergeDetectionState(
  current: RuntimeDetectionState | undefined,
  incoming?: RuntimeDetectionState,
): RuntimeDetectionState | undefined {
  if (!incoming) {
    return current;
  }
  return {
    ...incoming,
    candidates: incoming.candidates ?? current?.candidates,
  };
}

function toRuntimeInstance(runtime: StoredRuntime): RuntimeInstance {
  return {
    id: runtime.id,
    name: runtime.name,
    path: runtime.path,
    command: runtime.command,
    status: "stopped",
    logs: [],
    urls: runtime.urls ?? [],
    processes: [buildPrimaryProcess({ command: runtime.command, path: runtime.path, status: "stopped" })],
    git: hydrateGitState(runtime.git),
    detection: undefined,
    detectionPatterns: runtime.detectionPatterns ?? [],
    devPort: runtime.devPort,
  };
}

function hydrateGitState(stored?: StoredGitState): RuntimeGitState {
  return {
    branch: stored?.branch ?? "unknown",
    dirty: stored?.dirty ?? false,
    remoteUrl: stored?.remoteUrl,
    lastUpdated: stored?.lastUpdated,
    error: stored?.error,
    loading: false,
  };
}

function serializeGitState(git: RuntimeGitState): StoredGitState | undefined {
  if (
    git.branch === "unknown" &&
    !git.dirty &&
    !git.remoteUrl &&
    !git.lastUpdated &&
    !git.error
  ) {
    return undefined;
  }
  return {
    branch: git.branch,
    dirty: git.dirty,
    remoteUrl: git.remoteUrl,
    lastUpdated: git.lastUpdated,
    error: git.error,
  };
}

async function readPersistedRuntimes(): Promise<StoredRuntime[]> {
  try {
    const result = await invoke<StoredRuntime[]>("load_runtimes");
    if (Array.isArray(result)) {
      const canonicalized = await canonicalizeStoredRuntimePaths(result);
      if (canonicalized.changed) {
        try {
          await invoke("save_runtimes", { runtimes: canonicalized.runtimes });
        } catch (error) {
          console.error("Failed to persist canonicalized runtimes", error);
        }
      }
      return canonicalized.runtimes;
    }
  } catch (error) {
    console.error("Failed to load runtimes", error);
  }
  return [];
}

async function persistRuntimes() {
  try {
    const payload = state.runtimes.map<StoredRuntime>((runtime) => {
      const git = serializeGitState(runtime.git);
      return {
        id: runtime.id,
        name: runtime.name,
        path: runtime.path,
        command: runtime.command,
        urls: runtime.urls,
        canonicalPath: runtime.path,
        detectionPatterns: runtime.detectionPatterns,
        ...(runtime.devPort !== undefined ? { devPort: runtime.devPort } : {}),
        ...(git ? { git } : {}),
      };
    });
    await invoke("save_runtimes", { runtimes: payload });
  } catch (error) {
    console.error("Failed to persist runtimes", error);
  }
}

async function detectDefaultCommand(projectPath: string): Promise<string> {
  try {
    const value = await invoke<string | null>("detect_default_command", { path: projectPath });
    return value ?? "";
  } catch (error) {
    console.error("Failed to detect command", error);
    return "";
  }
}

function normalizeRelativePath(value: string): string {
  if (!value) {
    return ".";
  }
  const trimmed = value.replace(/^\.\/+/, "").replace(/\/+$/, "");
  return trimmed.length ? trimmed : ".";
}

function mergeFileTree(existing: FileNode | undefined, relativePath: string, incoming: FileNode): FileNode {
  const normalized = normalizeRelativePath(relativePath);
  if (!existing || normalized === "." || existing.relativePath === normalized) {
    return incoming;
  }
  const { node, changed } = replaceNode(existing, normalized, incoming);
  return changed ? node : existing;
}

function toErrorMessage(error: unknown, fallback: string) {
  if (error instanceof Error) {
    return error.message || fallback;
  }
  if (typeof error === "string") {
    return error;
  }
  try {
    return JSON.stringify(error);
  } catch {
    return fallback;
  }
}

function replaceNode(node: FileNode, target: string, incoming: FileNode): { node: FileNode; changed: boolean } {
  if (node.relativePath === target) {
    return { node: incoming, changed: true };
  }
  if (!node.children || node.children.length === 0) {
    return { node, changed: false };
  }
  let updated = false;
  const children = node.children.map((child) => {
    const result = replaceNode(child, target, incoming);
    if (result.changed) {
      updated = true;
    }
    return result.node;
  });
  if (!updated) {
    return { node, changed: false };
  }
  return {
    node: {
      ...node,
      children,
    },
    changed: true,
  };
}

async function canonicalizeStoredRuntimePaths(
  runtimes: StoredRuntime[],
): Promise<{ runtimes: StoredRuntime[]; changed: boolean }> {
  let changed = false;
  const updated: StoredRuntime[] = [];
  for (const runtime of runtimes) {
    let nextRuntime = runtime;
    try {
      const resolved = await resolveRuntimePath(runtime.path);
      const needsUpdate = resolved !== runtime.path || runtime.canonicalPath !== resolved;
      if (needsUpdate) {
        nextRuntime = { ...runtime, path: resolved, canonicalPath: resolved };
        changed = true;
      }
    } catch (error) {
      console.warn("Failed to canonicalize runtime path", {
        runtimeId: runtime.id,
        path: runtime.path,
        error,
      });
    }
    if (!nextRuntime.canonicalPath) {
      nextRuntime = { ...nextRuntime, canonicalPath: nextRuntime.path };
    }
    updated.push(nextRuntime);
  }
  return { runtimes: updated, changed };
}

async function resolveRuntimePath(path: string): Promise<string> {
  return invoke<string>("resolve_path", { path });
}
