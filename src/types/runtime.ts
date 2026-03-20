export type RuntimeInstance = {
  id: string;
  name: string;
  path: string;
  command: string;
  status: "running" | "stopped" | "error";
  logs: string[];
  urls: string[];
  processes: {
    name: string;
    status: "running" | "stopped";
  }[];
  git: {
    branch: string;
    dirty: boolean;
    remoteUrl?: string;
  };
};

export type StoredRuntime = {
  id: string;
  name: string;
  path: string;
  command: string;
  urls: string[];
};
