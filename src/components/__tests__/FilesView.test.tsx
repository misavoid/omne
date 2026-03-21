import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import FilesView from "../FilesView";
import type { FileNode } from "../../types/files";
import { openPath } from "@tauri-apps/plugin-opener";

vi.mock("@tauri-apps/plugin-opener", () => ({
  openPath: vi.fn(() => Promise.resolve()),
}));

vi.mock("@tauri-apps/api/path", () => ({
  join: vi.fn((...parts: string[]) => Promise.resolve(parts.join("/"))),
  dirname: vi.fn(async (input: string) => {
    const segments = input.split("/").filter(Boolean);
    return segments.length > 1 ? `/${segments.slice(0, -1).join("/")}` : "/";
  }),
}));

const writeTextMock = vi.fn<(value: string) => Promise<void>>(() => Promise.resolve());

const baseTree: FileNode = {
  name: "project",
  relativePath: ".",
  type: "directory",
  isSymlink: false,
  truncated: false,
  children: [
    {
      name: "src",
      relativePath: "src",
      type: "directory",
      isSymlink: false,
      truncated: false,
      children: [
        {
          name: "index.ts",
          relativePath: "src/index.ts",
          type: "file",
          isSymlink: false,
          truncated: false,
        },
      ],
    },
  ],
};

function buildTree(overrides?: Partial<FileNode>): FileNode {
  const clone = JSON.parse(JSON.stringify(baseTree)) as FileNode;
  return {
    ...clone,
    ...overrides,
  };
}

describe("FilesView", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    writeTextMock.mockReset();
    Object.assign(navigator as Navigator & { clipboard: { writeText: typeof writeTextMock } }, {
      clipboard: {
        writeText: writeTextMock,
      },
    });
  });

  afterEach(() => {
    cleanup();
  });

  it("invokes preview when selecting a file", () => {
    const tree = buildTree();
    const onPreview = vi.fn();
    render(
      <FilesView
        runtimeId="rt-1"
        runtimePath="/Users/me/project"
        tree={tree}
        loadingPaths={{}}
        errors={{}}
        previewLoading={false}
        onRefresh={vi.fn()}
        onPreview={onPreview}
      />,
    );

    fireEvent.click(screen.getByLabelText("Toggle src"));
    const fileButton = screen.getByLabelText("Select index.ts");
    fireEvent.click(fileButton);
    expect(onPreview).toHaveBeenCalledWith("src/index.ts");
  });

  it("refreshes root tree when toolbar refresh is used", () => {
    const tree = buildTree();
    const onRefresh = vi.fn();
    render(
      <FilesView
        runtimeId="rt-1"
        runtimePath="/Users/me/project"
        tree={tree}
        loadingPaths={{ ".": false }}
        errors={{}}
        previewLoading={false}
        onRefresh={onRefresh}
        onPreview={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText("Refresh file tree"));
    expect(onRefresh).toHaveBeenLastCalledWith(".", { force: true });
  });

  it("requests deeper listing when expanding a truncated directory", () => {
    const tree: FileNode = {
      name: "project",
      relativePath: ".",
      type: "directory",
      isSymlink: false,
      truncated: false,
      children: [
        {
          name: "logs",
          relativePath: "logs",
          type: "directory",
          isSymlink: false,
          truncated: true,
          children: [],
        },
      ],
    };
    const onRefresh = vi.fn();
    render(
      <FilesView
        runtimeId="rt-1"
        runtimePath="/Users/me/project"
        tree={tree}
        loadingPaths={{}}
        errors={{}}
        previewLoading={false}
        onRefresh={onRefresh}
        onPreview={vi.fn()}
      />,
    );

    const dirButton = screen.getByLabelText("Toggle logs");
    fireEvent.click(dirButton);
    expect(onRefresh).toHaveBeenCalledWith("logs", { force: true });
  });

  it("opens and copies the selected file via preview actions", async () => {
    const tree = buildTree();
    const preview = {
      relativePath: "src/index.ts",
      content: "console.log('hello')",
      truncated: false,
    };
    render(
      <FilesView
        runtimeId="rt-1"
        runtimePath="/Users/me/project"
        tree={tree}
        loadingPaths={{}}
        errors={{}}
        preview={preview}
        previewLoading={false}
        onRefresh={vi.fn()}
        onPreview={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByLabelText("Toggle src"));
    const fileButton = screen.getByLabelText("Select index.ts");
    fireEvent.click(fileButton);

    fireEvent.click(screen.getByRole("button", { name: /open externally/i }));
    await waitFor(() => expect(openPath).toHaveBeenCalled());

    fireEvent.click(screen.getByRole("button", { name: /copy path/i }));
    await waitFor(() => expect(writeTextMock).toHaveBeenCalledWith("/Users/me/project/src/index.ts"));
  });

  it("toggles IDE mode layout", () => {
    const tree = buildTree();
    const { container } = render(
      <FilesView
        runtimeId="rt-1"
        runtimePath="/Users/me/project"
        tree={tree}
        loadingPaths={{ ".": false }}
        errors={{}}
        previewLoading={false}
        onRefresh={vi.fn()}
        onPreview={vi.fn()}
      />,
    );

    const root = container.querySelector(".files-view");
    expect(root?.classList.contains("ide-mode")).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "IDE Mode" }));
    expect(root?.classList.contains("ide-mode")).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "Exit IDE Mode" }));
    expect(root?.classList.contains("ide-mode")).toBe(false);
  });
});
