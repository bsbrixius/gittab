---
description: Critical TS-to-Rust Tauri IPC naming conventions, command registration steps, security guardrails, and documented false positives for Gitnado.
---

# Tauri IPC Contract & Security Rules

## 1. Tauri IPC Naming Convention (CRITICAL)

Tauri automatically translates Rust `snake_case` command parameter names to TypeScript `camelCase` keys.

- Rust parameter `target_ref: String` → TypeScript argument `targetRef: string`
- Rust parameter `no_ff: Option<bool>` → TypeScript argument `noFf?: boolean`
- Rust parameter `include_untracked: bool` → TypeScript argument `includeUntracked: boolean`

**Rules:**
- Always use `snake_case` in Rust `#[tauri::command]` parameters.
- Always use `camelCase` in TypeScript `invokeCommand` argument objects and `src/types/api.types.ts`.
- Never pass `snake_case` keys from TypeScript to Tauri commands (Tauri silently passes `undefined`).
- Verified automatically by `npm run test:contract` (`scripts/ipc-contract.test.mjs`).

## 2. Adding a New Tauri Command Checklist

1. Implement the `#[tauri::command]` handler in `src-tauri/src/commands/<module>.rs`.
2. Declare the module in `src-tauri/src/commands/mod.rs` (if new).
3. Register the command in `tauri::generate_handler![...]` in `src-tauri/src/lib.rs`.
4. Add matching `camelCase` request/response types in `src/types/api.types.ts`.
5. Add a service wrapper in `src/services/` (e.g. `git.service.ts`).
6. Add Rust tests (`src-tauri/tests/`) and TypeScript tests (`src/**/__tests__/*.test.ts`), then run `npm run test:contract`.

## 3. Security Guardrails

- **Path Traversal:** Never pass user-supplied paths to `Path::join` without validating via `validate_path_within_repo()` from `src-tauri/src/commands/path_utils.rs`.
- **Credentials & OAuth Tokens:** Store secrets exclusively in the OS keyring (`keyring` crate). Never persist tokens or API keys in plaintext files or `localStorage`.
- **Network Permissions:** Remote-touching Git operations must respect the repository network-permission guard (`checkNetworkPermission()`) consistently with sibling operations.
- **CSP:** `src-tauri/tauri.conf.json` enforces a strict Content Security Policy verified by `src-tauri/tests/csp_policy.rs`. Remote HTTP calls belong in Rust (`reqwest`), not the webview.
- **Destructive Operations:** Operations that can discard work (`clean`, force branch delete, hard reset, discard changes, stash drop, rebase, force push) require an explicit native confirmation naming the exact scope and blocking when declined.

## 4. Documented Deliberate Patterns (Not Bugs)

Before reporting findings in these areas, check `CODE_REVIEW.md` and inline `SAFETY:` comments:
- **Command palette highlighting (`src/utils/fuzzy-search.ts`):** `highlightMatch()` escapes all text segments with `escapeHtml()` before wrapping matches in `<mark>`.
- **Graph canvas & `app-shell.ts` listeners:** Event listeners registered in `connectedCallback` / setup have matching teardown in `disconnectedCallback` / `cleanup()`.
- **OAuth public-client secrets:** Desktop OAuth apps are public clients per RFC 6749 §2.1 (PKCE); embedded client identifiers/secrets are intentional.
- **Broad `$HOME/**` filesystem scope:** Required because Git repositories can live anywhere under `$HOME` and the inline editor needs direct file access (see `src-tauri/capabilities/default.json`).
