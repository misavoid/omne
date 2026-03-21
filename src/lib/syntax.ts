export type HighlightLanguage =
  | "plaintext"
  | "javascript"
  | "typescript"
  | "json"
  | "markdown"
  | "rust"
  | "python"
  | "bash";

const EXTENSION_LANGUAGE_MAP: Record<string, HighlightLanguage> = {
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  cts: "typescript",
  json: "json",
  jsonc: "json",
  md: "markdown",
  mdown: "markdown",
  markdown: "markdown",
  rs: "rust",
  py: "python",
  pyw: "python",
  sh: "bash",
  bash: "bash",
  zsh: "bash",
  fish: "bash",
  env: "bash",
  envrc: "bash",
};

const MIME_LANGUAGE_MAP: Record<string, HighlightLanguage> = {
  "application/json": "json",
  "application/x-sh": "bash",
  "application/x-shellscript": "bash",
  "text/markdown": "markdown",
  "text/x-python": "python",
  "text/x-rustsrc": "rust",
  "text/x-shellscript": "bash",
  "text/x-typescript": "typescript",
  "text/x-yaml": "plaintext",
};

const LANGUAGE_LABELS: Record<HighlightLanguage, string> = {
  plaintext: "Plain text",
  javascript: "JavaScript",
  typescript: "TypeScript",
  json: "JSON",
  markdown: "Markdown",
  rust: "Rust",
  python: "Python",
  bash: "Shell",
};

export function detectLanguage(relativePath: string, mime?: string): HighlightLanguage {
  const normalizedMime = mime?.split(";")[0]?.trim().toLowerCase();
  if (normalizedMime && MIME_LANGUAGE_MAP[normalizedMime]) {
    return MIME_LANGUAGE_MAP[normalizedMime];
  }

  const filename = relativePath.split(/[\\/]/).pop() ?? relativePath;
  const match = filename.toLowerCase().match(/\.([^.]+)$/);
  if (!match) {
    return "plaintext";
  }
  const extension = match[1];
  return EXTENSION_LANGUAGE_MAP[extension] ?? "plaintext";
}

export function describeLanguage(language: HighlightLanguage): string {
  return LANGUAGE_LABELS[language] ?? "Plain text";
}
