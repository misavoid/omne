# Plan 008 - Syntax-highlight file previews

## Why
- Files tab currently renders previews as raw `<pre>` text, making large files hard to scan and masking syntax errors that good highlighting would reveal.
- Users want IDE-like readability without leaving Omne.

## Current Behavior
1. `FilesView` calls `fetchFilePreview`, stores `{ relativePath, content, truncated }`, and renders it via `<pre class="preview-content">{preview.content}</pre>` with no formatting.
2. There is no language detection, so even short TypeScript snippets are monochrome.
3. CSS only handles layout; no theme variables exist for code tokens.

## Proposed Changes
1. **Library integration**: add `highlight.js` (preferred for simplicity) as a dependency plus a dark theme CSS (e.g., `atom-one-dark`). Configure Vite to include only the languages we care about (ts, js, jsx, tsx, json, md, rs, py, sh) via dynamic imports.
2. **Language mapping helper**: create `src/lib/syntax.ts` exporting `detectLanguage(relativePath: string, mime?: string)` that maps extensions to highlight.js language keys and falls back to `plaintext`.
3. **CodePreview component**: new component under `src/components/CodePreview.tsx` that accepts `content`, `language`, and `truncated`. It should lazy-load highlight.js (`import("highlight.js/lib/core")`) the first time it renders, memoize highlighted HTML, and fall back to escaping/plain text if highlighting fails. Use `dangerouslySetInnerHTML` only after sanitizing via `hljs.highlight` output.
4. **FilesView wiring**: replace the inline `<pre>` with `<CodePreview ...>`; pass `detectLanguage(preview.relativePath)` and show a small badge naming the detected language.
5. **Styling**: add `.code-preview` styles in `App.css` (or a module) to mirror the app's dark palette, including scrollbars and a background matching the rest of Omne.

## Testing / Validation
- Vitest: unit test for `detectLanguage` (ts/js/md fallback) and component test for `CodePreview` verifying (a) loading state before hljs arrives, (b) highlighted markup after the promise resolves, and (c) plaintext fallback when highlight throws.
- Manual: open TS, JSON, Markdown, and unknown files to ensure tokens colorize correctly and truncated banner still shows.

## Risks & Open Questions
- highlight.js bundle size grows with each language; mitigate by manually registering only required grammars.
- Need to ensure lazy-loading works inside Tauri context; fallback to eager import if dynamic import breaks on some platforms.
- Binary/large files remain unsupported; highlight.js expects UTF-8, so keep existing guardrails from `read_file`.

## Notes (March 21, 2026)
- Pulled in `highlight.js` and constrained Vite pre-bundling to the exact grammars we register (js/ts/json/markdown/rust/python/bash) so lazy chunks stay tiny in Tauri.
- Added `src/lib/syntax.ts` with `detectLanguage` plus a `describeLanguage` helper; FilesView now shows a language badge beside the truncated banner.
- Introduced `CodePreview` to lazy-load the core + requested grammar, surface per-language loading/fallback states, and safely inject highlighted HTML.
- Replaced the raw `<pre>` preview with `CodePreview`, added a dark `.code-preview` theme in `App.css`, and wired Vitest coverage for both detection logic and the new component (loading, success, fallback).
