import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import ProcessesView from "../ProcessesView";
import type { RuntimeProcess } from "../../types/runtime";

const primaryProcess: RuntimeProcess = {
  name: "npm run dev",
  command: "npm run dev",
  cwd: "/Users/me/omne",
  pid: 1234,
  source: "runtime",
  status: "running",
};

const codexProcess: RuntimeProcess = {
  name: "codex-helper",
  command: "node codex-helper.js",
  cwd: "/Users/me/omne/.codex",
  pid: 5678,
  source: "codex",
  status: "running",
};

describe("ProcessesView", () => {
  it("renders primary controls and background process metadata", () => {
    const onStart = vi.fn();
    const onStop = vi.fn();

    render(
      <ProcessesView
        processes={[primaryProcess, codexProcess]}
        status="running"
        onStart={onStart}
        onStop={onStop}
        detection={{ method: "runtimeOwned" }}
        detectionPatterns={[]}
        devPort={undefined}
        diagnosticsState={{ loading: false }}
        onDetectionUpdate={vi.fn()}
        onRunDiagnostics={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Start" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Stop" })).not.toBeDisabled();
    expect(screen.getByText("Runtime")).toBeInTheDocument();
    expect(screen.getByText("Codex")).toBeInTheDocument();
    expect(screen.getByText(/5678/)).toBeInTheDocument();
    expect(screen.getByText(/node codex-helper.js/i)).toBeInTheDocument();
    expect(
      screen.getAllByRole("button", { name: /start/i }),
    ).toHaveLength(1);
  });

  it("shows empty background state when no codex helpers exist", () => {
    const process: RuntimeProcess = {
      name: "npm run dev",
      command: "npm run dev",
      cwd: "/Users/me/omne",
      source: "runtime",
      status: "stopped",
    };

    render(
      <ProcessesView
        processes={[process]}
        status="stopped"
        onStart={vi.fn()}
        onStop={vi.fn()}
        detection={undefined}
        detectionPatterns={[]}
        devPort={undefined}
        diagnosticsState={{ loading: false }}
        onDetectionUpdate={vi.fn()}
        onRunDiagnostics={vi.fn()}
      />,
    );

    expect(
      screen.getByText(/no codex background processes detected/i),
    ).toBeInTheDocument();
  });
});
