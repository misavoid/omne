import { useSyncExternalStore } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Event } from "@tauri-apps/api/event";
import type { FileNode, FilePreview } from "../types/files";
import type { RuntimeInstance, StoredRuntime } from "../types/runtime";

type RuntimeStoreState = {
  runtimes: RuntimeInstance[];
  activeRuntimeId?: string;
  isReady: boolean;
  files: Record<string, FilesState>;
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
};

type GitState = {
  branch: string;
  dirty: boolean;
  remoteUrl?: string;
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

type Listener = () => void;

const MAX_LOG_LINES = 500;
const FILE_TREE_REFRESH_THRESHOLD = 3_000;

let state: RuntimeStoreState = {
  runtimes: [],
  activeRuntimeId: undefined,
  isReady: false,
  files: {},
};

const listeners = new Set<Listener>();
let logUnlisten: (() => void) | null = null;
let initPromise: Promise<void> | null = null;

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
  const command =
    payload.command?.trim() || (await detectDefaultCommand(payload.path.trim()));
  if (!command) {
    throw new Error("Unable to detect a command for this project. Please enter one.");
  }

  const runtime: StoredRuntime = {
    id: crypto.randomUUID(),
    name: payload.name.trim() || "New Project",
    path: payload.path.trim(),
    command,
    urls: payload.urls ?? [],
  };

  updateState((prev) => ({
    ...prev,
    runtimes: [...prev.runtimes, toRuntimeInstance(runtime)],
    activeRuntimeId: runtime.id,
  }));

  await persistRuntimes();
}

export function setActiveRuntime(id: string) {
  updateState((prev) => ({ ...prev, activeRuntimeId: id }));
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
      processes: rt.processes.map((process, index) =>
        index === 0 ? { ...process, status: "running" } : process,
      ),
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
      processes: rt.processes.map((process, index) =>
        index === 0 ? { ...process, status: "stopped" } : process,
      ),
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
        return {
          ...runtime,
          status: nextStatus.status,
          processes: runtime.processes.map((process, index) =>
            index === 0
              ? { ...process, status: nextStatus.status === "running" ? "running" : "stopped" }
              : process,
          ),
        };
      }),
    }));
  } catch (error) {
    console.error("Failed to refresh statuses", error);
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

export async function refreshGitState(runtimeId: string) {
  const runtime = state.runtimes.find((entry) => entry.id === runtimeId);
  if (!runtime) return;

  try {
    const info = await invoke<GitState>("git_state", { path: runtime.path });
    updateRuntime(runtimeId, (rt) => ({
      ...rt,
      git: {
        branch: info.branch ?? rt.git.branch,
        dirty: info.dirty ?? rt.git.dirty,
        remoteUrl: info.remoteUrl ?? rt.git.remoteUrl,
      },
    }));
  } catch (error) {
    console.error("Failed to refresh git state", error);
  }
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
};

function toRuntimeInstance(runtime: StoredRuntime): RuntimeInstance {
  return {
    ...runtime,
    status: "stopped",
    logs: [],
    urls: runtime.urls ?? [],
    processes: [
      {
        name: runtime.command,
        status: "stopped",
      },
    ],
    git: {
      branch: "unknown",
      dirty: false,
    },
  };
}

async function readPersistedRuntimes(): Promise<StoredRuntime[]> {
  try {
    const result = await invoke<StoredRuntime[]>("load_runtimes");
    if (Array.isArray(result)) {
      return result;
    }
  } catch (error) {
    console.error("Failed to load runtimes", error);
  }
  return [];
}

async function persistRuntimes() {
  try {
    const payload = state.runtimes.map<StoredRuntime>((runtime) => ({
      id: runtime.id,
      name: runtime.name,
      path: runtime.path,
      command: runtime.command,
      urls: runtime.urls,
    }));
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
