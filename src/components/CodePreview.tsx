import { useEffect, useState, type HTMLAttributes } from "react";
import type { HighlightLanguage } from "../lib/syntax";
import type { HLJSApi, LanguageFn } from "highlight.js";

type CodePreviewProps = {
  content: string;
  language: HighlightLanguage;
} & HTMLAttributes<HTMLDivElement>;

type HighlightState =
  | { status: "loading"; html: string | null }
  | { status: "ready"; html: string | null }
  | { status: "error"; html: string | null };

type LanguageLoader = () => Promise<{ default: LanguageFn }>;

const LANGUAGE_LOADERS: Partial<Record<HighlightLanguage, LanguageLoader>> = {
  javascript: () => import("highlight.js/lib/languages/javascript"),
  typescript: () => import("highlight.js/lib/languages/typescript"),
  json: () => import("highlight.js/lib/languages/json"),
  markdown: () => import("highlight.js/lib/languages/markdown"),
  rust: () => import("highlight.js/lib/languages/rust"),
  python: () => import("highlight.js/lib/languages/python"),
  bash: () => import("highlight.js/lib/languages/bash"),
};

let highlightCore: HLJSApi | null = null;
let highlightCorePromise: Promise<HLJSApi> | null = null;
const languagePromises = new Map<HighlightLanguage, Promise<void>>();

async function loadHighlightCore(): Promise<HLJSApi> {
  if (highlightCore) {
    return highlightCore;
  }
  if (!highlightCorePromise) {
    highlightCorePromise = import("highlight.js/lib/core").then((module) => {
      highlightCore = module.default;
      return module.default;
    });
  }
  return highlightCorePromise;
}

async function ensureLanguage(hljs: HLJSApi, language: HighlightLanguage) {
  if (language === "plaintext") {
    return;
  }
  if (hljs.getLanguage(language)) {
    return;
  }
  const loader = LANGUAGE_LOADERS[language];
  if (!loader) {
    throw new Error(`Unsupported highlight language: ${language}`);
  }
  let registration = languagePromises.get(language);
  if (!registration) {
    registration = loader().then((module) => {
      hljs.registerLanguage(language, module.default);
    });
    languagePromises.set(language, registration);
  }
  await registration;
}

async function highlightContent(content: string, language: HighlightLanguage): Promise<string | null> {
  if (language === "plaintext") {
    return null;
  }
  const hljs = await loadHighlightCore();
  await ensureLanguage(hljs, language);
  const result = hljs.highlight(content, { language });
  return result.value;
}

export default function CodePreview({
  content,
  language,
  className,
  ...rest
}: CodePreviewProps) {
  const [state, setState] = useState<HighlightState>(() =>
    language === "plaintext" ? { status: "ready", html: null } : { status: "loading", html: null },
  );

  useEffect(() => {
    let isCancelled = false;
    if (language === "plaintext") {
      setState({ status: "ready", html: null });
      return () => {
        isCancelled = true;
      };
    }

    setState({ status: "loading", html: null });
    highlightContent(content, language)
      .then((html) => {
        if (isCancelled) {
          return;
        }
        setState({ status: "ready", html });
      })
      .catch((error) => {
        console.error("Failed to highlight preview", error);
        if (isCancelled) {
          return;
        }
        setState({ status: "error", html: null });
      });

    return () => {
      isCancelled = true;
    };
  }, [content, language]);

  const rootClassName = ["code-preview", className, state.status === "loading" ? "is-loading" : ""]
    .filter(Boolean)
    .join(" ");

  let statusMessage: string | null = null;
  if (state.status === "loading") {
    statusMessage = "Loading syntax colors…";
  } else if (state.status === "error") {
    statusMessage = "Showing plain text; syntax colors unavailable.";
  }

  return (
    <div className={rootClassName} {...rest}>
      {statusMessage && (
        <p className={`code-preview-status ${state.status === "error" ? "error" : ""}`}>
          {statusMessage}
        </p>
      )}
      <pre>
        <code
          className={`hljs language-${language}`}
          {...(state.status === "ready" && state.html
            ? { dangerouslySetInnerHTML: { __html: state.html } }
            : { children: content })}
        />
      </pre>
    </div>
  );
}
