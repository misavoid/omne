import { describe, it, expect } from "vitest";
import { detectLanguage, describeLanguage } from "../syntax";

describe("detectLanguage", () => {
  it("detects TypeScript from common extensions", () => {
    expect(detectLanguage("src/index.ts")).toBe("typescript");
    expect(detectLanguage("src/app.tsx")).toBe("typescript");
  });

  it("maps JSX files to JavaScript highlighting", () => {
    expect(detectLanguage("components/button.jsx")).toBe("javascript");
  });

  it("prefers mime hints when provided", () => {
    expect(detectLanguage("README", "text/markdown")).toBe("markdown");
  });

  it("falls back to plain text when it cannot detect", () => {
    expect(detectLanguage("LICENSE")).toBe("plaintext");
  });
});

describe("describeLanguage", () => {
  it("provides human-friendly labels", () => {
    expect(describeLanguage("bash")).toBe("Shell");
    expect(describeLanguage("plaintext")).toBe("Plain text");
  });
});
