# GitTab Project Rules

GitTab is a cross-platform Git GUI client built with **Tauri 2.0**, **Lit** web components, and **Rust**. It is privacy-first, offline-first, and ships with no telemetry or account requirements.

## Tech Stack

- **Frontend:** TypeScript 6.0+, Lit 3.3+, Vite 8.4+, Zustand 5.1+, `@lit/localize`
- **Backend:** Rust (edition 2021, MSRV 1.95), Tauri 2.0, `git2` 0.21 (libgit2) + system Git for complex ops (rebase, submodules, `git archive`), SQLite (`rusqlite` + `sqlite-vec`)
- **Testing:** Node contract tests (`npm run test:contract`), Web Test Runner + `@open-wc/testing` (frontend unit), Cargo test (Rust unit/integration), Playwright (E2E)
- **Linting & Formatting:** ESLint 10 (`eslint.config.mjs` + custom `eslint-rules/`), Prettier, `cargo fmt`, `cargo clippy`

## Repository Structure

```text
├── src/                      # Frontend (TypeScript / Lit)
│   ├── components/           # UI web components (common, dialogs, graph, panels, sidebar, toolbar)
│   ├── graph/                # Commit graph renderer
│   ├── i18n/                 # Localization (do not hand-edit src/i18n/generated/)
│   ├── mixins/               # Component mixins
│   ├── services/             # Tauri IPC wrappers and domain services
│   ├── stores/               # Zustand state stores (openRepositories[] + activeIndex)
│   ├── styles/               # CSS and design tokens
│   ├── types/                # TypeScript types (api.types.ts mirrors Rust IPC models)
│   └── utils/                # Helper utilities
├── src-tauri/                # Backend (Rust / Tauri)
│   ├── src/
│   │   ├── commands/         # #[tauri::command] handlers (commands/mod.rs, path_utils.rs)
│   │   ├── models/           # Serde data structures
│   │   ├── services/         # Git, AI, OAuth, indexing, watcher business logic
│   │   ├── utils/            # Shared Rust utilities
│   │   └── lib.rs            # Tauri app builder & command registration
│   └── tests/                # Rust integration tests (including csp_policy.rs)
├── e2e/                      # Playwright end-to-end tests
├── eslint-rules/             # Repo-specific ESLint rules
├── scripts/                  # Contract tests and build scripts
└── docs/                     # Project documentation
```

## Commands & Verification Gate

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Start Vite frontend dev server (port 1420) |
| `npm run tauri:dev` | Run full desktop app in dev mode |
| `npm run build` | Type-check and build frontend |
| `npm run tauri:build` | Build production desktop bundle |
| `npm run lint` / `npm run lint:fix` | Lint `src` and `e2e` with ESLint |
| `npm run format:check` / `npm run format` | Check / format `src` with Prettier |
| `npm run typecheck` | Type-check `src` and `e2e` |
| `npm test` | Run contract tests (`npm run test:contract`) + Web Test Runner unit tests |
| `npm run test:e2e` | Run Playwright E2E suite |
| `npm run localize:extract` / `localize:build` | Extract / rebuild `@lit/localize` catalogs |
| `cd src-tauri && cargo fmt --check` | Check Rust formatting |
| `cd src-tauri && cargo clippy --all-targets -- -D warnings` | Lint Rust code (deny warnings) |
| `cd src-tauri && cargo test` | Run Rust unit and integration tests |

Run the full validation gate before committing or opening a PR:

```bash
npm run lint && npm run typecheck && npm test && cd src-tauri && cargo fmt --check && cargo clippy --all-targets -- -D warnings
```

## Frontend Standards

- **Lit Components:** Use `@customElement('gn-...')`, `@property()`, and `@state()` decorators (`useDefineForClassFields: false`, `experimentalDecorators: true`).
- **Overlay Stack Rule:** `eslint.config.mjs` enforces `gitnado/overlay-stack-membership` on `src/components/**/*.ts` — any overlay/dialog/escape-capturing component must participate properly in the overlay stack.
- **State & Multi-Repo Safety:** `openRepositories[]` + `activeIndex` supports multiple open tabs/repos. Never assume a single open repo, guard bounds, and verify repo context is still active after `await` boundaries.
- **Event Wiring:** State-mutating handlers in `src/app-shell.ts` must trigger `handleRefresh()` (not just `graphCanvas?.refresh?.()`) so stores, search index, and `repository-refresh` listeners stay in sync.
- **Error Feedback:** Surface user-facing failures via toast (`showToast()`) or inline error state — never swallow errors with only `console.error`.
- **Testing:** Add frontend unit tests in `src/**/__tests__/*.test.ts` using `@open-wc/testing` (mocking Tauri IPC) and E2E tests in `e2e/tests/*.spec.ts` for user-facing flows.

## Rust Backend Standards

- **Error Handling:** Use `thiserror` for structured errors and `anyhow` for application-level errors. Never call `.unwrap()` or `.expect()` on user input, repo state, or I/O outside `#[cfg(test)]`.
- **Git Operations:** Prefer `git2` (libgit2) for speed and portability; shell out to system Git only for operations libgit2 handles poorly (e.g., interactive rebase, submodules, `git archive`), and sanitize/validate all arguments (refs, branch/remote names).
- **Testing:** Add Rust tests in `src-tauri/tests/` or inline `#[cfg(test)]` modules using temporary repositories.

## Boundaries & Exclusions

- **Do not edit generated or build outputs:** `node_modules/`, `dist/`, `src-tauri/target/`, `src/i18n/generated/`, `e2e/test-results/`, `playwright-report/`.
- **Do not modify without explicit request:** `.github/workflows/`, `src-tauri/tauri.conf.json` (changes affect CSP and capabilities — see `src-tauri/tests/csp_policy.rs`).
- **Do not introduce:** telemetry, analytics, tracking, mandatory cloud/account dependencies, plaintext credential storage, or unjustified new dependencies.

## Additional Context

- See `.agents/rules/tauri-ipc-and-security.md` for critical TS↔Rust IPC naming rules, command registration steps, security invariants, and known false positives.
- See `CODE_REVIEW.md` before flagging security/memory patterns with existing `SAFETY:` rationale.
- Workspace skills live in `.agents/skills/` (`bug-hunt`, `polish`).
