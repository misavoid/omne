# Plan 007 - Make Git tab fetch real metadata

## Why
- The Git tab always shows `Branch: unknown` and `Remote: Unknown` because we only fetch metadata when the user opens the tab and errors are swallowed.
- Without proactive refresh, users cannot trust the Git status and the "Open in GitHub" button may point nowhere.

## Current Behavior
1. `GitView` renders whatever lives in `runtime.git`, which defaults to `{ branch: "unknown", dirty: false }`.
2. `handleTabChange` triggers `refreshGitState` only when switching into the tab, and the call has no loading indicator or error feedback.
3. The backend command `git_state` returns fallback strings when `.git` is missing or `git` CLI errors, so the UI cannot distinguish "not a repo" vs "command missing".
4. We never persist fetched git info, so switching runtimes or reloading resets the tab to unknown again.

## Proposed Changes
1. **Eager refresh strategy**: invoke `refreshGitState(activeRuntimeId)` inside `setActiveRuntime`, and once after `initializeRuntimeStore` resolves (debounced per runtime). Maintain a `git.loading` flag per runtime in store state so the UI reflects fetch progress.
2. **Structured backend errors**: update `git_state` to return `Result<GitState, GitError>` where `GitError` includes discriminated `kind` values (e.g., `NotGitRepo`, `GitMissing`, `CommandFailed { stderr }`). Serialize these so the frontend can show distinct messages.
3. **UI feedback**: enhance `GitView` to show (a) a spinner + "Refreshing…" when loading, (b) "Last updated …" timestamp, (c) explicit error row when the backend reports an error, and (d) disable/hide "Open in GitHub" unless we have a normalized HTTPS remote.
4. **State persistence**: extend `RuntimeInstance.git` to include `lastUpdated?: number`, `error?: GitError`. When `refreshGitState` resolves, write the response into state and call `persistRuntimes` so git info survives reloads.

## Testing / Validation
- Vitest: component test for `GitView` verifying loading indicator, error badge, and disabled button without remote; mock store selectors accordingly.
- Rust: unit test for `git_state` ensuring `.git` absence returns `NotGitRepo`, and CLI failure surfaces stderr in `GitError::CommandFailed`.

## Risks & Open Questions
- Persisting git metadata increases the size of `runtimes.json`; acceptable but confirm we do not sync secrets.
- Need to confirm how frequently we should refresh automatically to avoid hammering `git status`; current plan limits fetching to active runtime change and manual refresh.
- If users add private repos requiring auth, `git remote get-url` may fail; we should surface stderr without leaking credentials.

## Implementation Notes – March 21, 2026
- Added per-runtime git metadata (`branch/dirty/remoteUrl/lastUpdated/loading/error`) to `RuntimeInstance` plus persistence via optional `StoredGitState`. Git refreshes now start during store initialization, after adding a runtime, and whenever the active runtime changes, using a 400 ms debounce to avoid thrashing while still letting manual refreshes run immediately.
- The backend `git_state` command now returns `{ state, error }` where `error.kind` is `NotGitRepo`, `GitMissing`, or `CommandFailed { stderr }`. A new Rust unit test covers the not-a-repo and malformed `.git` cases; frontend state stores structured errors so the UI can display contextual messaging and preserve the last refresh timestamp across reloads.
- `GitView` shows a loading indicator, last-updated text, and a dedicated error row. “Open in GitHub” is disabled unless the runtime has a normalized HTTPS remote, and the refresh button is disabled while an in-flight request is running. New Vitest coverage asserts loading/error rendering and remote button gating.
- Persistence includes git metadata so reloading the app keeps the latest known branch/dirty/remote/error state, while `save_runtimes` omits git payloads that remain at their default (`unknown`/clean) values to limit file bloat.
