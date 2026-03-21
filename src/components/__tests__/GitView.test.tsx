import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import GitView from "../GitView";
import type { RuntimeInstance } from "../../types/runtime";
import { openUrl } from "@tauri-apps/plugin-opener";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openUrl: vi.fn(),
}));

const baseGitState = (): RuntimeInstance["git"] => ({
  branch: "main",
  dirty: false,
  remoteUrl: undefined,
  lastUpdated: undefined,
  loading: false,
});

describe("GitView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows loading indicator and disables refresh button", () => {
    const git = { ...baseGitState(), loading: true };
    render(<GitView git={git} onRefresh={vi.fn()} />);

    expect(screen.getByText("Refreshing…")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Refreshing..." })).toBeDisabled();
  });

  it("renders last updated timestamp and error message", () => {
    const git = {
      ...baseGitState(),
      lastUpdated: 1_700_000_000_000,
      error: { kind: "NotGitRepo" as const },
    };
    render(<GitView git={git} onRefresh={vi.fn()} />);

    expect(screen.getByText(/Last updated/i)).toBeInTheDocument();
    expect(screen.getByText(/not a git repository/i)).toBeInTheDocument();
  });

  it("enables GitHub button only when HTTPS remote exists", () => {
    const onRefresh = vi.fn();
    const { rerender } = render(<GitView git={baseGitState()} onRefresh={onRefresh} />);

    const githubButton = screen.getByRole("button", { name: "Open in GitHub" });
    expect(githubButton).toBeDisabled();

    const git = { ...baseGitState(), remoteUrl: "https://github.com/acme/awesome" };
    rerender(<GitView git={git} onRefresh={onRefresh} />);

    const enabledButton = screen.getByRole("button", { name: "Open in GitHub" });
    fireEvent.click(enabledButton);
    expect(openUrl).toHaveBeenCalledWith("https://github.com/acme/awesome");
  });
});
