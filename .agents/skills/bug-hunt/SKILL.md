---
name: bug-hunt
description: >-
  Use this skill when the user asks to hunt for bugs, audit a feature area, or
  find bad implementations and incoherent UX across existing Gitnado code (not
  diff-scoped). Supports a feature area name (e.g. "stash", "rebase"), a file or
  directory path, or "recent" churn.
---

# Bug Hunt

Hunt for **real defects a user would actually hit** in Gitnado. This is not a diff review — audit a *feature area as it exists today*, including code nobody has touched in months.

Three classes of defect are in scope, weighted equally:

1. **Bugs** — wrong behaviour, crashes, data loss, races, unhandled failures.
2. **Bad implementations** — code that "works" but is wired wrong: duplicated logic that has drifted, state that can't be reached, contracts held together by coincidence, error handling that swallows.
3. **Incorrect or incoherent UX & Polish** — flows that dead-end, silent failures, focus/Escape/Enter dialog issues, closing on error and losing user input, stale dialog state across repo switches, layout/overflow breaks on long names, the same operation behaving differently depending on where the user invoked it, missing empty/loading/error/disabled states, confirmations that lie about what they do.

## Ground Rules

- **Prove it or drop it.** Every finding must cite `file:line` and be traceable in the code you actually read. If you cannot state a concrete repro — "user does X with Y state, gets Z, should get W" — it is not a finding.
- **No invented nitpicks.** Style, naming preferences, "could be more idiomatic", missing comments, hypothetical futures — all out of scope unless they cause a defect.
- **A pattern that looks wrong may be deliberate.** `CODE_REVIEW.md` documents past false positives (escaped-then-highlighted HTML, listener cleanup in `disconnectedCallback`, OAuth public-client secrets, broad `$HOME` fs scope). Check it before reporting anything in those areas, and check for `SAFETY:` comments.
- **Read the whole path before judging.** A missing `.catch()` may be caught upstream; a missing toast may be shown by the caller. Follow the call chain to both ends.
- **Do not fix anything yet.** Produce a ranked findings report first. Fixes happen only after the user picks.

## Phase 0 — Scope and Inventory

Establish the surface before reading line by line:

- If the user names a feature (e.g. `stash`, `rebase`, `worktrees`), locate every layer it touches: `src-tauri/src/commands/*.rs`, `src/services/*.ts`, `src/types/api.types.ts`, the owning component(s), the store slice, and its tests.
- If the user asks for `recent`, run `git log --since="3 weeks ago" --name-only --pretty=format:` to rank files by churn and audit the top ~15.
- If no scope is given, ask which area to audit — do not audit all Rust command files at once.

Write a short inventory of every **user-reachable entry point** into the target area: toolbar buttons, context menus, command palette (`gn-command-palette.ts`), keyboard shortcuts (`keyboard.service.ts`), dialogs, and drag-and-drop. Divergence between entry points is a major source of defects.

## Phase 1 — Trace Each Flow End to End

For each entry point, walk the full stack and note where it breaks:

```text
user gesture → component handler → service (git.service.ts / *.service.ts)
  → invokeCommand → Rust command → git2 / process
  → Result → TS return type → store mutation → re-render → user feedback
```

Bugs in this codebase concentrate at the **seams**. At each arrow ask: what happens on failure, on empty, on slow, and on a second concurrent call?

## Phase 2 — Defect Taxonomy

Hunt these patterns deliberately:

### A. Contract Seams (TS ↔ Rust)
- `snake_case` leaking into an `invokeCommand` argument object or `gitService.*` call (Tauri silently passes `undefined`). Also verify against `npm run test:contract` (`scripts/ipc-contract.test.mjs`).
- TS interface in `src/types/api.types.ts` disagreeing with the Rust struct it mirrors (extra field, wrong optionality, renamed field, unpopulated field).
- `Option<T>` → `T | null` vs `T | undefined` mismatches; truthiness checks (`if (x)`) where `0` or `""` is valid.
- Rust returning `Ok(vec![])` where the caller renders "error", or `Err` where empty is normal.

### B. Event Wiring
- `CustomEvent` dispatched with no listener anywhere — grep for matching `@name=` / `addEventListener`.
- **Sibling asymmetry:** `handleAdd` dispatches `foo-changed` while `handleRemove`/`handleUpdate` omit it.
- State-modifying handlers in `src/app-shell.ts` calling only `graphCanvas?.refresh?.()` instead of `handleRefresh()` (leaving store, search index, and `repository-refresh` listeners stale).
- Window-level events (`ai-settings-changed`, etc.) dispatched by some state-changing handlers but not others.

### C. Feedback and States
- **Silent error paths:** `if (result.success) {...}` with no `else`, or an `else` that only calls `console.error` without surfacing feedback to the user.
- Missing **empty / loading / disabled** states (double-submit while in flight, long Git ops with no progress, blank lists with no empty message).
- **Dialog lifecycle & flow:** closing on failure and losing user input, staying open with no message, retaining stale form/error state across close/reopen or `repositoryPath` switches, missing Escape-to-close or Enter-to-submit, broken focus trap/restore, or overlay stack violations.
- **Visual & layout polish:** long branch/file/repo/commit strings overflowing without truncation (`text-overflow: ellipsis` / `min-width: 0`), inconsistent spacing or button hierarchy, jarring layout shifts.
- Inconsistent toast vs inline (`this.error`/`this.success`) feedback between sibling handlers.

### D. Cross-Provider Coherence
Compare `github`, `gitlab`, `bitbucket`, and `azure_devops` (dialogs, OAuth flows, Rust commands) for missing pagination, error mapping, rate-limit handling, token refresh, empty states, or confirmations present in sibling providers.

### E. Async, Races, Staleness
- Unawaited promises and `.then()` without `.catch()`.
- **Concurrent-flow singletons:** module-level mutable state shared across overlapping flows (e.g., pending/current/inFlight singletons that should be keyed in a `Map`).
- **Stale results:** async calls resolving after the user switched repository, branch, or commit and writing into the wrong context (`openRepositories[]` + `activeIndex`).
- Code assuming a single open repository or indexing `openRepositories` without both lower and upper bounds checks.
- Watchers/intervals/listeners registered in `connectedCallback` (or service `init`) with no matching teardown.

### F. Rust Backend
- `Path::join` on user-supplied paths without `validate_path_within_repo()` from `path_utils.rs`.
- `.unwrap()` / `.expect()` on user input, repo state, or I/O outside `#[cfg(test)]`.
- Raw `git2` or I/O error strings surfaced directly to users with no translation.
- Repo-mutating or network operations skipping the network-permission check or repo pin honoured by siblings.
- Missing validation on refs, branch names, or remote names before shelling out or calling `git2`.

### G. Destructive Operations
For `clean`, force branch delete, hard reset, discard changes, stash drop, rebase, and force push: verify an explicit confirmation exists, names *exactly* what will be destroyed (count and scope), blocks execution when declined, and states any recovery path.

### H. Dead Ends and Half-Wired Features
- Buttons/menu items calling no-op handlers or unregistered Tauri commands.
- `TODO` / `FIXME` / `not implemented` on user-reachable paths.
- Features exposed in one surface but missing from command palette or keyboard shortcuts without reason.
- Settings persisted but never read, or requiring a restart the UI never mentions.

## Phase 3 — Verify Before Reporting

For every candidate finding, run an adversarial pass to **try to refute it**: re-read surrounding code, call sites, upstream guards, caller error handling, `SAFETY:` comments, and tests. Drop any finding where you cannot close the gap.

Classify survivors as:
- **CONFIRMED** — full path traced with a concrete repro.
- **PLAUSIBLE** — real defect in the code read, with one link (explicitly named) that could not be verified statically.

## Phase 4 — Report

Rank by severity (user-visible data loss/crashes → wrong behaviour → incoherent UX → bad-implementation risk). Use this format per finding:

```markdown
### [SEVERITY] Short title
**Where:** src/path/file.ts:123 (+ any other sites)
**Verdict:** CONFIRMED | PLAUSIBLE
**What breaks:** concrete repro — state, gesture, observed result, expected result.
**Why:** the mechanism, in one or two sentences.
**Minimal fix:** the smallest change that resolves it. No refactors.
**Test gap:** which existing test should have caught this and why it didn't, or the test to add.
```

End with exactly one line: `VERDICT: N issues found` or `VERDICT: NO ISSUES FOUND`.

Do **not** write findings to a file in the repo or commit anything during the audit.

## Scaling Up & Fix Gate

For a scope larger than ~5 files, dispatch independent parallel `research` subagents auditing the **entire** scope holistically (do not split by lens), then deduplicate and verify every candidate against Phase 3 before reporting the union.

If the user asks to apply fixes afterwards, run the full verification gate before handing back changes:

```bash
npm run lint && npm run typecheck && npm test && cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings
```
