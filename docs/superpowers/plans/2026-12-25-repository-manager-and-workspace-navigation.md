# Fork-Style Repository Manager, Workspace Batch Sync & Navigation Hotkeys Implementation Plan

> **For agentic workers:** Execute via the user's requested `/swarm` workflow (parallel non-colliding workers + dedicated verifier). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a Fork-style `Ctrl+T` Repository Manager (deep-scanning saved root folders with cached instant open and active-workspace persistence), a `Ctrl+K` Quick Workspace Switcher, Workspace Bar Fetch All / Pull All backed by a shared batch runner, and complete workspace & tab navigation hotkeys.

**Architecture:** Dedicated Zustand persistence store (`repository-manager.store.ts`) paired with two new Lit modal overlays (`gn-repository-manager-dialog.ts` and `gn-workspace-switcher.ts`) registered as `repoScoped: false` in `dialog.store.ts`. Batch Fetch/Pull All is extracted into `workspace.service.ts` with shared in-flight locking in `workspace.store.ts` so `gn-workspace-bar.ts` and `gn-workspace-manager-dialog.ts` share one safety-hardened implementation. Per-workspace closed-tab history lives in `repository.store.ts`, and all 8 new shortcuts register in `keyboard.service.ts` and wire through `app-shell.ts`.

**Tech Stack:** TypeScript 6.0+, Lit 3.3+, Zustand 5.1+, Tauri 2.0 IPC (`scan_for_repositories`, `cancel_repository_scan`, `validate_workspace_repositories`, `add_repository_to_workspace`), Web Test Runner + `@open-wc/testing`, ESLint 10 (`gitnado/overlay-stack-membership`).

**Spec:** `docs/superpowers/specs/2026-12-25-repository-manager-and-workspace-navigation-design.md`

## Global Constraints

- Reuse existing Rust commands (`scan_for_repositories`, `cancel_repository_scan`, `validate_workspace_repositories`, `add_repository_to_workspace`); add no new Rust commands or dependencies.
- Multi-root scans MUST run sequentially (never concurrently) because Rust `SCAN_CANCELLED` is a single `AtomicBool` and `repository-scan-progress` carries no scan ID.
- Every new overlay (`gn-repository-manager-dialog`, `gn-workspace-switcher`) MUST participate in `src/utils/overlay-stack.ts` (`pushOverlay`, `removeOverlay`, `isTopOverlay`) and restore focus on close.
- Do NOT modify `src/stores/settings.store.ts` schema version (`version: 8`); persist Repository Manager state in `src/stores/repository-manager.store.ts` (`gittab-repository-manager`).
- Keep `Ctrl+W` (`close-tab`) webview-only in `keyboard.service.ts` (do NOT attach a native menu accelerator to `close-repository-tab` in `APP_MENU_ACTIONS`) so `Ctrl+W` inside `gn-terminal-panel` continues to work.
- All user-facing failures MUST surface via `showToast()` or inline error state — never swallow errors with `console.error` only.
- State-mutating workspace batch operations MUST notify `app-shell.ts` to call `handleRefresh()` and `scheduleBadgeHydration()` for background open tabs.
- Note: working tree has unrelated user edits; do NOT run `git add -A` or touch unrelated files.

## Review Focus

1. **Path normalization across Windows/POSIX separators, trailing slashes, and casing:** Comparing a scanned repo path (`C:\Development\App\`) against open tabs, saved workspaces, or existing scan roots (`c:/development/app`) must normalize consistently so duplicates are never added and badges (`open`, `in workspace`) stay accurate — pinned in Tasks 1 and 4.
2. **Cancel / rescan / close race during sequential multi-root scanning:** Closing `gn-repository-manager-dialog` or triggering a new rescan while root 1 of 2 is scanning must cancel the in-flight walk, await `pendingCancel` before starting the next scan, and drop late progress/result callbacks via monotonic `scanToken` — pinned in Task 4.
3. **`Ctrl+W` isolation from modals and embedded terminal:** Pressing `Ctrl+W` while a modal overlay is open or while focus is inside `gn-terminal-panel` must never close the repository tab underneath — pinned in Tasks 3 and 6.
4. **`Ctrl+Shift+T` skipping already-reopened tabs:** If a closed tab was manually reopened (e.g. via `Ctrl+T`) before pressing `Ctrl+Shift+T`, `popClosedTab` must skip already-open paths and reopen the next genuinely closed tab in that workspace scope — pinned in Task 3.
5. **Workspace Bar batch sync failure & missing-repo resilience:** Calling Fetch/Pull All from `gn-workspace-bar` on a named workspace with a missing repo or an IPC throw must classify `unavailable` repos via `validateWorkspaceRepositories`, report a single accurate summary toast, and always reset `workspaceStore.batchOperation` back to `null` in `finally` — pinned in Task 2.

---

### Task 1: Repository Manager Store (`repository-manager.store.ts`)

**Files:**
- Create: `src/stores/repository-manager.store.ts`
- Test: `src/stores/__tests__/repository-manager.store.test.ts`

**Interfaces:**
- Consumes: `DiscoveredRepository`, `RepositoryScanResult` from `src/services/repo-scan.service.ts`
- Produces:
  - `export const DEFAULT_SCAN_MAX_DEPTH = 4`
  - `export const MIN_SCAN_MAX_DEPTH = 1`
  - `export const MAX_SCAN_MAX_DEPTH = 8`
  - `export function normalizeRepoPathKey(path: string): string` (trims whitespace, converts `\` to `/`, strips trailing `/` unless root like `/` or `C:/`, lowercases Windows drive-letter paths `/^[a-z]:\//i`)
  - `export function clampScanMaxDepth(depth: number): number`
  - `export interface CachedRootScan { root: string; repositories: DiscoveredRepository[]; scannedAt: number; scannedDirectories: number; truncated: boolean }`
  - `export interface RepositoryManagerState { rootFolders: string[]; scanCache: Record<string, CachedRootScan>; maxDepth: number; addRootFolder: (path: string) => boolean; removeRootFolder: (path: string) => void; setRootScanResult: (root: string, result: RepositoryScanResult) => void; clearRootScan: (root: string) => void; setMaxDepth: (depth: number) => void; reset: () => void }`
  - `export const repositoryManagerStore` (Zustand vanilla store persisted with `name: 'gittab-repository-manager'`, `version: 1`)

- [ ] **Step 1: Write failing unit tests in `src/stores/__tests__/repository-manager.store.test.ts`**
  - Test `addRootFolder` trims trailing slashes, deduplicates Windows case/separator variants (`C:\Development\` vs `c:/development`), returns `true` on insert and `false` on duplicate/empty.
  - Test `removeRootFolder` removes the root AND its matching `scanCache` entry regardless of trailing slash / separator form.
  - Test `setRootScanResult` stores cached repositories, `scannedDirectories`, `truncated`, and a numeric `scannedAt` keyed by normalized root key; `clearRootScan` deletes only that root's cache.
  - Test `setMaxDepth` clamps values into `1..8` and falls back to `4` for `NaN`/`Infinity`.
  - Test `reset()` restores empty `rootFolders`, empty `scanCache`, and `maxDepth: 4`.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx web-test-runner src/stores/__tests__/repository-manager.store.test.ts`
  - Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/stores/repository-manager.store.ts`**
  - Implement `normalizeRepoPathKey`, `clampScanMaxDepth`, and persisted `repositoryManagerStore` matching the exact interface above. Store `scanCache` keyed by `normalizeRepoPathKey(root)` so Windows separator/case variations always hit the same cache entry.

- [ ] **Step 4: Run test to verify it passes**
  - Run: `npx web-test-runner src/stores/__tests__/repository-manager.store.test.ts`
  - Expected: PASS (all cases green).

---

### Task 2: Shared Batch Fetch All / Pull All & Workspace Bar Controls

**Files:**
- Modify: `src/stores/workspace.store.ts`
- Modify: `src/services/workspace.service.ts`
- Modify: `src/components/toolbar/gn-workspace-bar.ts`
- Modify: `src/components/dialogs/gn-workspace-manager-dialog.ts`
- Test: `src/services/__tests__/workspace.service.test.ts`
- Test: `src/components/toolbar/__tests__/gn-workspace-bar.test.ts`
- Verify existing: `src/components/dialogs/__tests__/gn-workspace-batch-gate.test.ts`

**Interfaces:**
- Consumes: `gitService` (`getRemotes`, `fetch`, `pull`, `isNetworkGateRefusal`), `hasConfiguredRemote`, `tryAcquireRefOp`, `releaseRefOp`, `showToast`, `repositoryStore`
- Produces:
  - In `src/stores/workspace.store.ts`:
    - `batchOperation: 'fetch' | 'pull' | null` (NOT persisted in `partialize`)
    - `setBatchOperation: (op: 'fetch' | 'pull' | null) => void`
  - In `src/services/workspace.service.ts`:
    - `export interface BatchRepoTarget { path: string; name: string }`
    - `export interface BatchSyncOptions { workspaceId?: string; repoStatuses?: Map<string, WorkspaceRepoStatus> }`
    - `export interface BatchSyncSummary { kind: 'fetch' | 'pull'; succeeded: number; failed: string[]; conflicted: string[]; noRemote: string[]; skipped: number; busy: string[]; unavailable: number; attemptedPaths: string[] }`
    - `export async function fetchWorkspaceRepositories(targets: BatchRepoTarget[], options?: BatchSyncOptions): Promise<BatchSyncSummary | null>` (returns `null` if another batch op is already running in `workspaceStore.batchOperation`)
    - `export async function pullWorkspaceRepositories(targets: BatchRepoTarget[], options?: BatchSyncOptions): Promise<BatchSyncSummary | null>`
  - In `src/components/toolbar/gn-workspace-bar.ts` and `src/components/dialogs/gn-workspace-manager-dialog.ts`:
    - Dispatches bubbling, composed `CustomEvent<{ paths: string[]; operation: 'fetch' | 'pull' }>('workspace-batch-complete', ...)` upon batch completion.

- [ ] **Step 1: Write failing unit tests in `src/services/__tests__/workspace.service.test.ts` and `src/components/toolbar/__tests__/gn-workspace-bar.test.ts`**
  - In `workspace.service.test.ts`:
    - `fetchWorkspaceRepositories` validates via `validate_workspace_repositories` when `workspaceId` is supplied without `repoStatuses`, counts `!exists || !isValidRepo` as `unavailable`, skips no-remote repos by name, counts network-gate refusals as `skipped`, emits one summary toast, and resets `workspaceStore.batchOperation` to `null` even if an invoke rejects unexpectedly.
    - `pullWorkspaceRepositories` acquires/releases `tryAcquireRefOp`/`releaseRefOp` per repo, reports `busy`, `conflicted` (`MERGE_CONFLICT` / `REBASE_CONFLICT`), `noRemote`, `failed`, `skipped`, and `unavailable` by name in one summary toast, and returns `null` without running if `batchOperation` is already active.
  - In `gn-workspace-bar.test.ts`:
    - Renders `.workspace-fetch-all-btn` and `.workspace-pull-all-btn` in `.workspace-actions`, disabled when no repos in scope (0 open tabs in `"All"` or 0 repos in active workspace).
    - Clicking Fetch All in a named workspace runs batch fetch over that workspace's repositories, disables both buttons with `aria-busy="true"` on the active one while running, and dispatches `workspace-batch-complete` with `{ paths, operation: 'fetch' }`.
    - Clicking Pull All in `"All"` mode runs batch pull over all currently open tabs in `repositoryStore.openRepositories` and dispatches `workspace-batch-complete` with `{ paths, operation: 'pull' }`.

- [ ] **Step 2: Run tests to verify they fail**
  - Run: `npx web-test-runner src/services/__tests__/workspace.service.test.ts src/components/toolbar/__tests__/gn-workspace-bar.test.ts`
  - Expected: FAIL (missing exports / buttons).

- [ ] **Step 3: Implement shared batch sync & wire both surfaces**
  - Add `batchOperation` / `setBatchOperation` to `src/stores/workspace.store.ts` (keep `partialize` persisting only `activeWorkspaceId`; reset `batchOperation: null` in `reset()`).
  - Implement `fetchWorkspaceRepositories` and `pullWorkspaceRepositories` in `src/services/workspace.service.ts` preserving the exact toast copy, severity rules, ref-lock handling, and no-remote checks from `gn-workspace-manager-dialog.ts`, wrapped in `try { ... } finally { workspaceStore.getState().setBatchOperation(null); }`.
  - Refactor `gn-workspace-manager-dialog.ts` `handleFetchAll` / `handlePullAll` to call the shared helpers (passing `repoStatuses: this.repoStatuses`), read `workspaceStore.batchOperation` for button disabled/label state, call `refreshStatus()`, and dispatch `workspace-batch-complete`.
  - Update `gn-workspace-bar.ts` to subscribe to `repositoryStore` (for `"All"` open-tab count) and `workspaceStore.batchOperation`, render compact Fetch All & Pull All buttons (with scope-specific `title` and `aria-label`, spinner animation when active, thin divider before `+` / `✎`), and dispatch `workspace-batch-complete` on finish.

- [ ] **Step 4: Run tests including existing batch-gate regression suite**
  - Run: `npx web-test-runner src/services/__tests__/workspace.service.test.ts src/components/toolbar/__tests__/gn-workspace-bar.test.ts src/components/dialogs/__tests__/gn-workspace-batch-gate.test.ts`
  - Expected: PASS (all new and existing batch-gate tests green).

---

### Task 3: Per-Workspace Closed-Tab History & Navigation Hotkeys

**Files:**
- Modify: `src/stores/repository.store.ts`
- Modify: `src/services/keyboard.service.ts`
- Test: `src/stores/__tests__/repository.store.test.ts`
- Test: `src/services/__tests__/keyboard.service.test.ts`

**Interfaces:**
- Consumes: `workspaceStore` (for current `activeWorkspaceId` scope when `removeRepository` records a closed tab)
- Produces:
  - In `src/stores/repository.store.ts`:
    - `export const ALL_WORKSPACE_SCOPE = '__all__'`
    - `export interface ClosedTabEntry { path: string; name: string }`
    - `closedTabsByScope: Record<string, ClosedTabEntry[]>` (in-memory only, NOT persisted in `partialize`)
    - `popClosedTab: (scopeKey: string) => ClosedTabEntry | null`
  - In `src/services/keyboard.service.ts`:
    - `registerDefaultShortcuts` extended optional actions:
      - `openRepositoryManager?: () => void` (`open-repository-manager`, `Ctrl+T`, category `'Navigation'`)
      - `closeTab?: () => void` (`close-tab`, `Ctrl+W`, category `'View'`)
      - `reopenClosedTab?: () => void` (`reopen-closed-tab`, `Ctrl+Shift+T`, category `'View'`)
      - `openWorkspaceManager?: () => void` (`open-workspace-manager`, `Ctrl+Shift+W`, category `'Navigation'`)
      - `quickSwitchWorkspace?: () => void` (`quick-switch-workspace`, `Ctrl+K`, category `'Navigation'`)
      - `previousWorkspace?: () => void` (`prev-workspace`, `Alt+ArrowLeft`, category `'Navigation'`)
      - `nextWorkspace?: () => void` (`next-workspace`, `Alt+ArrowRight`, category `'Navigation'`)
      - `selectWorkspace?: (index: number) => void` (`select-workspace-0` on `Alt+0`, `select-workspace-1`..`9` on `Alt+1`..`Alt+9`, category `'Navigation'`)
    - `KeyboardService.getShortcutKey` normalizes `e.code` matching `/^Digit([0-9])$/` to that digit when `altKey` is pressed (macOS `Option+digit` compatibility).

- [ ] **Step 1: Write failing unit tests in `src/stores/__tests__/repository.store.test.ts` and `src/services/__tests__/keyboard.service.test.ts`**
  - In `repository.store.test.ts`:
    - Closing a tab via `removeRepository` pushes `{ path, name }` onto `closedTabsByScope[activeWorkspaceId ?? '__all__']`, deduplicates re-closes of the same path, and caps each scope at 20 entries.
    - `replaceOpenRepositories` does NOT push replaced workspace tabs into `closedTabsByScope`.
    - `popClosedTab(scopeKey)` returns LIFO entries for that scope only (closing in `ws-a` is not popped in `ws-b`), skips any entry whose path is already open in `openRepositories`, and returns `null` when empty.
  - In `keyboard.service.test.ts`:
    - `Ctrl+T`, `Ctrl+W`, `Ctrl+Shift+T`, `Ctrl+Shift+W`, `Ctrl+K`, `Alt+ArrowLeft`, `Alt+ArrowRight`, `Alt+0`, and `Alt+1`..`Alt+9` invoke their registered callbacks.
    - `Alt+1` dispatched with macOS-style `{ key: '¡', code: 'Digit1', altKey: true }` triggers `selectWorkspace(1)`; `Alt+0` with `{ key: 'º', code: 'Digit0', altKey: true }` triggers `selectWorkspace(0)`.
    - `Ctrl+W` dispatched from inside `gn-terminal-panel` is NOT intercepted by `KeyboardService`.
    - `Alt+1` / `Alt+ArrowRight` are blocked while an overlay is open (`isOverlayOpen()`) or focus is in an `<input>`.

- [ ] **Step 2: Run tests to verify they fail**
  - Run: `npx web-test-runner src/stores/__tests__/repository.store.test.ts src/services/__tests__/keyboard.service.test.ts`
  - Expected: FAIL (missing `popClosedTab`, missing shortcut registrations, macOS `Alt+Digit` mismatch).

- [ ] **Step 3: Implement closed-tab stack and shortcut registrations**
  - Update `src/stores/repository.store.ts` with `ALL_WORKSPACE_SCOPE`, `ClosedTabEntry`, `closedTabsByScope`, recording inside `removeRepository`, `popClosedTab(scopeKey)`, and clearing in `reset()`.
  - Update `src/services/keyboard.service.ts` `getShortcutKey` to normalize `Digit0`–`Digit9` when `altKey` is pressed, and register all new shortcuts in `registerDefaultShortcuts`.

- [ ] **Step 4: Run tests to verify they pass**
  - Run: `npx web-test-runner src/stores/__tests__/repository.store.test.ts src/services/__tests__/keyboard.service.test.ts src/services/__tests__/keyboard.service.terminal.test.ts src/services/__tests__/keyboard.service.native-editing.test.ts`
  - Expected: PASS (all keyboard & store tests green).

---

### Task 4: Fork-Style Repository Manager Dialog (`gn-repository-manager-dialog.ts`)

**Files:**
- Create: `src/components/dialogs/gn-repository-manager-dialog.ts`
- Test: `src/components/dialogs/__tests__/gn-repository-manager-dialog.test.ts`

**Interfaces:**
- Consumes:
  - `repositoryManagerStore`, `normalizeRepoPathKey`, `MIN_SCAN_MAX_DEPTH`, `MAX_SCAN_MAX_DEPTH` from `src/stores/repository-manager.store.ts`
  - `scanForRepositories`, `cancelRepositoryScan`, `onRepositoryScanProgress`, `DiscoveredRepository` from `src/services/repo-scan.service.ts`
  - `openRepositoryPath` from `src/services/repository-open.service.ts`
  - `addRepositoryToWorkspace` from `src/services/workspace.service.ts`
  - `openDialog` from `src/services/dialog.service.ts`
  - `fuzzyScore`, `highlightMatch` from `src/utils/fuzzy-search.ts`
  - `pushOverlay`, `removeOverlay`, `isTopOverlay` from `src/utils/overlay-stack.ts`
  - `repositoryStore`, `workspaceStore`, `settingsStore`, `showToast`
- Produces:
  - `@customElement('gn-repository-manager-dialog') export class GnRepositoryManagerDialog extends LitElement`
  - `@property({ type: Boolean, reflect: true }) open = false`
  - `public focusSearch(): void` (for pressing `Ctrl+T` while already open)
  - `public close(): void` (dispatches bubbling, composed `'close'` event and restores previous focus)

- [ ] **Step 1: Write failing unit tests in `src/components/dialogs/__tests__/gn-repository-manager-dialog.test.ts`**
  - Empty state: shows `"Add Root Folder…"` button; when `settingsStore.defaultClonePath` is set, also renders `"Use default clone folder"` one-click button without auto-scanning before click.
  - Instant cached open: when `repositoryManagerStore` has cached repos for a root, opening renders grouped subfolder sections immediately without triggering `scan_for_repositories`.
  - Fuzzy search & keyboard navigation: typing filters by repo name and relative subfolder path, `ArrowDown`/`ArrowUp`/`Home`/`End` move active index across non-header repo rows, parked cursor does not hijack selection until `mousemove`, `Escape` closes only when `isTopOverlay(el)`.
  - Selecting a repo when a named workspace is active: calls `openRepositoryPath(repo.path)` AND invokes `add_repository_to_workspace` (unless already in workspace under normalized Windows/POSIX path comparison), updates `workspaceStore`, and closes dialog. When `"All"` is active, opens tab only (never invokes `add_repository_to_workspace`).
  - Sequential multi-root scan & cancel/close race: with 2 roots, scans root 1 then root 2 sequentially; changing Depth selector triggers rescan with `maxDepth`; closing or clicking Rescan mid-scan calls `cancel_repository_scan`, waits for `pendingCancel`, and drops late progress/results from the old `scanToken`.
  - Deduplication & badges: overlapping roots deduplicate by `normalizeRepoPathKey`, and rows display `bare`, `open`, and `in workspace` badges accurately across slash/case differences.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx web-test-runner src/components/dialogs/__tests__/gn-repository-manager-dialog.test.ts`
  - Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/components/dialogs/gn-repository-manager-dialog.ts`**
  - Implement modal overlay matching GitTab's palette/dialog styling (`sharedStyles`), overlay-stack membership (`pushOverlay`/`removeOverlay`/`isTopOverlay`), focus capture & restore, root chips (`×` remove), `+ Add Folder`, Depth `<select>` (`1..8`), `Rescan`/`Cancel`, live progress + truncation notice, subfolder grouping, fuzzy filtering, keyboard navigation, and active-workspace persistence on selection.
  - Ensure `eslint` rule `gitnado/overlay-stack-membership` passes cleanly.

- [ ] **Step 4: Run tests to verify they pass**
  - Run: `npx web-test-runner src/components/dialogs/__tests__/gn-repository-manager-dialog.test.ts`
  - Expected: PASS (all cases green).

---

### Task 5: Quick Workspace Switcher (`gn-workspace-switcher.ts`)

**Files:**
- Create: `src/components/dialogs/gn-workspace-switcher.ts`
- Test: `src/components/dialogs/__tests__/gn-workspace-switcher.test.ts`

**Interfaces:**
- Consumes: `workspaceStore`, `repositoryStore`, `switchToWorkspace`, `DEFAULT_WORKSPACE_COLOR`, `fuzzyScore`, `highlightMatch`, `pushOverlay`, `removeOverlay`, `isTopOverlay`
- Produces:
  - `@customElement('gn-workspace-switcher') export class GnWorkspaceSwitcher extends LitElement`
  - `@property({ type: Boolean, reflect: true }) open = false`
  - `public focusSearch(): void`
  - `public close(): void` (dispatches `'close'` event and restores focus)
  - Dispatches bubbling, composed `'open-workspace-manager'` when the footer's `"Manage Workspaces…"` button is clicked.

- [ ] **Step 1: Write failing unit tests in `src/components/dialogs/__tests__/gn-workspace-switcher.test.ts`**
  - Renders `"All"` first (with open repo count and `Alt+0` badge) followed by each saved workspace (color dot, name, description, repo count, `Alt+1..9` hint, active check).
  - Fuzzy-filters by workspace name and description; shows empty-match state when query matches nothing.
  - `ArrowDown`/`ArrowUp` + `Enter` switches via `switchToWorkspace(ws)` (or clears `activeWorkspaceId` for `"All"`) and closes; respects `pointerMovedSinceOpen` hover guard and `isTopOverlay(el)` for `Escape`.
  - Clicking footer `"Manage Workspaces…"` closes switcher and dispatches `open-workspace-manager`.

- [ ] **Step 2: Run test to verify it fails**
  - Run: `npx web-test-runner src/components/dialogs/__tests__/gn-workspace-switcher.test.ts`
  - Expected: FAIL (module not found).

- [ ] **Step 3: Implement `src/components/dialogs/gn-workspace-switcher.ts`**
  - Implement compact palette-style overlay reusing `sharedStyles`, `fuzzyScore`/`highlightMatch`, and full `overlay-stack` + focus restore lifecycle.

- [ ] **Step 4: Run tests to verify they pass**
  - Run: `npx web-test-runner src/components/dialogs/__tests__/gn-workspace-switcher.test.ts`
  - Expected: PASS (all cases green).

---

### Task 6: App Shell, Toolbar, Dialog Registry & Full Validation Gate

**Files:**
- Modify: `src/stores/dialog.store.ts`
- Modify: `src/stores/index.ts`
- Modify: `src/components/dialogs/index.ts`
- Modify: `src/components/toolbar/gn-toolbar.ts`
- Modify: `src/app-shell.ts`
- Test: `src/__tests__/app-shell-workspace-nav.test.ts`
- Test (update): `src/components/toolbar/__tests__/gn-toolbar.test.ts`

**Interfaces:**
- Consumes: Tasks 1–5 exports (`repositoryManagerStore`, `GnRepositoryManagerDialog`, `GnWorkspaceSwitcher`, `popClosedTab`, `ALL_WORKSPACE_SCOPE`, `registerDefaultShortcuts` new callbacks, `workspace-batch-complete` event)
- Produces:
  - `DIALOG_REGISTRY` entries: `repositoryManager: { repoScoped: false }`, `workspaceSwitcher: { repoScoped: false }`
  - `gn-toolbar.ts`: Repository Manager icon button in `.menu-buttons` dispatching bubbling, composed `'open-repository-manager'`
  - `app-shell.ts`: mounts `<gn-repository-manager-dialog>` and `<gn-workspace-switcher>` outside the `${this.activeRepository ? ...}` block; wires all 8 new shortcuts, Command Palette entries (`Open Repository Manager`, `Switch Workspace…`), and `@workspace-batch-complete` handler calling `handleRefresh()` + `scheduleBadgeHydration()` for other open tabs in the batch.

- [ ] **Step 1: Write failing integration tests in `src/__tests__/app-shell-workspace-nav.test.ts` and toolbar button test in `src/components/toolbar/__tests__/gn-toolbar.test.ts`**
  - In `gn-toolbar.test.ts`: clicking the Repository Manager toolbar button dispatches `open-repository-manager`.
  - In `app-shell-workspace-nav.test.ts`:
    - `Ctrl+T` opens `gn-repository-manager-dialog` even with zero repositories open; pressing `Ctrl+T` again focuses its search input.
    - `Ctrl+K` opens `gn-workspace-switcher`; `Ctrl+Shift+W` opens `gn-workspace-manager-dialog`.
    - `Alt+0`, `Alt+1`..`Alt+9`, `Alt+Left`, `Alt+Right` switch across `[All, ...workspaces]` with wrap-around (and no-op cleanly when out of bounds or 0 workspaces).
    - `Ctrl+W` closes the active repo tab when no overlay is open, and does NOT close it when a modal overlay is open (`isOverlayOpen()`).
    - `Ctrl+Shift+T` reopens the last closed tab in the current workspace scope via `openRepositoryPath`, and shows an info toast when there is nothing to reopen.
    - Receiving `workspace-batch-complete` triggers refresh for the active repository and schedules badge hydration for other open tabs in `detail.paths`.
    - Command Palette includes `Open Repository Manager` and `Switch Workspace…`.

- [ ] **Step 2: Run tests to verify they fail**
  - Run: `npx web-test-runner src/__tests__/app-shell-workspace-nav.test.ts src/components/toolbar/__tests__/gn-toolbar.test.ts`
  - Expected: FAIL (missing dialog registry keys / handlers / button).

- [ ] **Step 3: Wire `dialog.store.ts`, `stores/index.ts`, `dialogs/index.ts`, `gn-toolbar.ts`, and `app-shell.ts`**
  - Add `repositoryManager` and `workspaceSwitcher` (`repoScoped: false`) to `DIALOG_REGISTRY` in `src/stores/dialog.store.ts`.
  - Export `repositoryManagerStore` from `src/stores/index.ts` (and attach to `__GITNADO_STORES__` in dev mode) and export `GnRepositoryManagerDialog`, `GnWorkspaceSwitcher` from `src/components/dialogs/index.ts`.
  - Add the Repository Manager button in `src/components/toolbar/gn-toolbar.ts` `.menu-buttons` (`title="Repository Manager (Ctrl+T)"`, `aria-label="Repository Manager"`).
  - In `src/app-shell.ts`:
    - Import `./components/dialogs/gn-repository-manager-dialog.ts` and `./components/dialogs/gn-workspace-switcher.ts`.
    - Wire all 8 new shortcuts inside `registerDefaultShortcuts({ ... })` with `!isOverlayOpen()` guard on `closeTab` and `reopenClosedTab`, workspace cycling helper over `[null, ...workspaces]`, and focus-search behavior when `Ctrl+T` / `Ctrl+K` fires while already open.
    - Add `Open Repository Manager` and `Switch Workspace…` to `getPaletteCommands()`.
    - Listen to `@open-repository-manager` on `<gn-toolbar>` and `@workspace-batch-complete` on `<gn-toolbar>` and `<gn-workspace-manager-dialog>` → call `this.handleRefresh()` and `this.scheduleBadgeHydration(p)` for other open tabs in `e.detail.paths`.
    - Render `<gn-repository-manager-dialog>` and `<gn-workspace-switcher>` alongside `<gn-workspace-manager-dialog>` outside the `this.activeRepository` block.

- [ ] **Step 4: Run full verification gate**
  - Run: `npm run lint && npm run typecheck && npm test`
  - Expected: 0 lint errors (including `gitnado/overlay-stack-membership`), 0 typecheck errors, all contract tests (including `menu-contract.test.mjs` and `ipc-contract.test.mjs`) and Web Test Runner suites PASS.
