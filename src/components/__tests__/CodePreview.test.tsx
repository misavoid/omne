import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import type { HLJSApi } from "highlight.js";
import CodePreview from "../CodePreview";

const highlightMock = {
  highlight: vi.fn(),
  registerLanguage: vi.fn(),
  getLanguage: vi.fn(),
} as unknown as HLJSApi;

vi.mock("highlight.js/lib/core", () => ({
  default: highlightMock,
}));

const javascriptLanguageMock = vi.fn(() => ({}));

vi.mock("highlight.js/lib/languages/javascript", () => ({
  default: javascriptLanguageMock,
}));

describe("CodePreview", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (highlightMock.getLanguage as unknown as vi.Mock).mockReturnValue(undefined);
    (highlightMock.highlight as unknown as vi.Mock).mockImplementation(() => ({
      value: "<span class='token'>ok</span>",
    }));
  });

  it("shows a loading state until highlighting finishes", async () => {
    const { container } = render(
      <CodePreview content={"const x = 1;"} language="javascript" />,
    );

    expect(screen.getByText(/Loading syntax colors/i)).toBeInTheDocument();

    await waitFor(() => expect(screen.queryByText(/Loading syntax colors/i)).not.toBeInTheDocument());

    const code = container.querySelector("code");
    expect(code?.innerHTML).toContain("token");
    expect(highlightMock.registerLanguage).toHaveBeenCalledWith("javascript", expect.any(Function));
  });

  it("falls back to plain text when highlighting fails", async () => {
    (highlightMock.highlight as unknown as vi.Mock).mockImplementation(() => {
      throw new Error("boom");
    });

    render(<CodePreview content={"console.log('x')"} language="javascript" />);

    await waitFor(() =>
      expect(screen.getByText(/syntax colors unavailable/i)).toBeInTheDocument(),
    );
    expect(screen.getByText("console.log('x')")).toBeInTheDocument();
  });

  it("renders immediately for plaintext", () => {
    render(<CodePreview content={"Plain"} language="plaintext" />);
    expect(screen.queryByText(/Loading syntax colors/i)).not.toBeInTheDocument();
    expect(screen.getByText("Plain")).toBeInTheDocument();
    expect(highlightMock.highlight).not.toHaveBeenCalled();
  });
});
