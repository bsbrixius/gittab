# Fork-Style Repository Manager, Workspace Batch Sync & Navigation Hotkeys

Date: 2026-12-25
Status: Draft — awaiting approval

## Intent & Why

Make discovering, opening, switching, and syncing repositories across multi-repo workspaces fast and keyboard-driven, matching the Fork Client `Ctrl+T` workflow:

- Deep-scan one or more saved root folders (e.g. `C:\Development`) and reopen the Repository Manager instantaneously from cached results instead of walking the OS folder picker every time.
- Selecting a repository immediately opens its tab in the repository row **and** persists it into the currently active named workspace (so switching workspaces and returning does not drop it).
- Navigate workspaces and repository tabs completely from the keyboard, and run **Fetch All** / **Pull All** directly from the workspace bar.

## Goals

1. **`Ctrl+T` Repository Manager (`gn-repository-manager-dialog`)**
   - Deep-scans one or more saved root folders using the existing Rust `scan_for_repositories` / `cancel_repository_scan` commands.
   - Displays cached results immediately on open; supports live fuzzy filtering by repository name or relative folder path, visual grouping by subfolder, live progress + cancellation on rescan, and configurable scan depth (1–8, default 4).
   - Selecting a repository opens/focuses its tab via `openRepositoryPath()` and, when a named workspace is active, persists it into that workspace via `addRepositoryToWorkspace()`.
2. **`Ctrl+K` Quick Workspace Switcher (`gn-workspace-switcher`)**
   - Lightweight palette-style fuzzy picker over `"All"` (`Alt+0`) and all saved workspaces (`Alt+1`–`Alt+9` hints, color dot, repo count, description).
3. **Workspace Bar Batch Sync (`gn-workspace-bar`)**
   - Compact **Fetch All** and **Pull All** buttons in the workspace bar's action cluster, powered by a shared batch runner extracted into `src/services/workspace.service.ts` and reused by `gn-workspace-manager-dialog`.
   - Acts on the active named workspace's repositories, or on all currently open repository tabs when `"All"` is active.
4. **Workspace & Tab Navigation Hotkeys (`src/services/keyboard.service.ts`)**
   - `Ctrl+T` (`open-repository-manager`) — Open Repository Manager
   - `Alt+0` (`select-workspace-0`) — Switch to `"All"`
   - `Alt+1`–`Alt+9` (`select-workspace-1`..`9`) — Jump to Workspace 1–9
   - `Alt+Left` / `Alt+Right` (`prev-workspace` / `next-workspace`) — Previous / Next workspace
   - `Ctrl+W` (`close-tab`) — Close active repository tab
   - `Ctrl+Shift+T` (`reopen-closed-tab`) — Reopen last closed repository tab
   - `Ctrl+Shift+W` (`open-workspace-manager`) — Open Workspace Manager dialog
   - `Ctrl+K` (`quick-switch-workspace`) — Open Quick Workspace Switcher

## Non-Goals & Anti-Goals

- **Non-goals:**
  - Replacing or modifying the existing folder-drop / welcome `gn-scan-repositories-dialog` ("Scan or Initialize here?").
  - Adding virtual non-repository tabs to `repositoryStore.openRepositories`.
  - Adding background filesystem watchers on scan root folders.
  - Adding new Rust Tauri commands (reuse existing `scan_for_repositories`, `cancel_repository_scan`, `validate_workspace_repositories`, and `add_repository_to_workspace`).
- **Anti-goals:**
  - Never block opening `Ctrl+T` on a fresh disk walk when cached scan results already exist.
  - Never silently lose a repo added via `Ctrl+T` when switching workspaces and coming back.
  - Never duplicate batch Fetch/Pull safety logic (ref locks, remote-availability checks, network gate refusals, conflict reporting) between `gn-workspace-bar` and `gn-workspace-manager-dialog`.
  - Never intercept `Ctrl+W` inside the embedded terminal (`gn-terminal-panel`) or close a tab behind an open modal.
  - Never bypass `overlay-stack.ts` (`pushOverlay`, `removeOverlay`, `isTopOverlay`), which ESLint (`gitnado/overlay-stack-membership`) enforces.

## Constraints

- **Sequential multi-root scanning:** `src-tauri/src/commands/repo_scan.rs` uses a single shared `SCAN_CANCELLED: AtomicBool` and emits `repository-scan-progress` without a scan ID. Multi-root rescans must therefore walk saved roots **sequentially**, never concurrently, guarded by a monotonic `scanToken` and `pendingCancel` chain (matching `gn-scan-repositories-dialog.ts`).
- **Overlay & dialog registration:** Register `repositoryManager: { repoScoped: false }` and `workspaceSwitcher: { repoScoped: false }` in `src/stores/dialog.store.ts` (`DIALOG_REGISTRY`) so both work on the Welcome screen with zero repositories open. Both components must manage `pushOverlay` / `removeOverlay` / `isTopOverlay` and restore focus on close.
- **No `settings.store.ts` migration churn:** Persist Repository Manager roots, scan depth, and cached scan results in a dedicated `src/stores/repository-manager.store.ts` (`localStorage` key `gittab-repository-manager`, `version: 1`) so `settingsStore` stays at version 8 and `resetToDefaults()` does not wipe saved root folders.
- **Cross-platform `Alt+0..9`:** On macOS, `Option+digit` produces non-ASCII `e.key` values (e.g. `¡`). `KeyboardService.getShortcutKey` must normalize `e.code` matching `Digit0`–`Digit9` to `'0'`–`'9'` when `altKey` is pressed.
- **Refresh contract:** After workspace batch Fetch/Pull finishes, `app-shell.ts` must trigger `handleRefresh()` for the active repository and `scheduleBadgeHydration` for other open tabs in the batch so status and `↑ahead ↓behind` badges stay in sync.

## Approaches Considered

- **Approach A (Selected): Dedicated Fork-style `gn-repository-manager-dialog` + lightweight `gn-workspace-switcher` + shared batch runner in `workspace.service.ts`.**
  - Cleanly isolates Fork-style cached discovery and keyboard UX from the ~900-line drag-drop `gn-scan-repositories-dialog`, keeps `repositoryStore` strictly real repositories, and gives each surface focused unit/E2E coverage.
- **Approach B (Rejected): Dual-mode `gn-scan-repositories-dialog` + `gn-command-palette` workspace filter.**
  - Rejected because `gn-scan-repositories-dialog` carries intricate OS folder-drop re-targeting and init-offer state; layering cached roots, fuzzy search, and workspace assignment onto it risks regressions in both flows.
- **Approach C (Rejected): Virtual "New Tab" page inside `gn-toolbar`'s repository tab row.**
  - Rejected because `repositoryStore.openRepositories`, persistence, watchers, graph, and menu enablement all assume every tab is a real Git repository.

## Detailed Design

### 1. Repository Manager Store (`src/stores/repository-manager.store.ts`)

Zustand vanilla store persisted via `persist` (`name: 'gittab-repository-manager'`, `version: 1`):

- `rootFolders: string[]` — deduplicated list of saved root folder paths (normalized trailing slash stripped, case-insensitive dedupe on Windows paths).
- `scanCache: Record<string, CachedRootScan>` where `CachedRootScan = { root: string; repositories: DiscoveredRepository[]; scannedAt: number; scannedDirectories: number; truncated: boolean }`.
- `maxDepth: number` — default `4`, clamped to `1..8` (matching Rust `DEFAULT_MAX_DEPTH` / `MAX_ALLOWED_DEPTH`).
- Actions: `addRootFolder(path)`, `removeRootFolder(path)` (also removes its cache entry), `setRootScanResult(root, result)`, `clearRootScan(root)`, `setMaxDepth(depth)`, `reset()`.

### 2. Repository Manager Dialog (`src/components/dialogs/gn-repository-manager-dialog.ts`)

- **Entry points:** `Ctrl+T`, Command Palette (`Open Repository Manager`), and a Repository Manager icon button in `gn-toolbar` `.menu-buttons` (tooltip `Repository Manager (Ctrl+T)`).
- **Header & Controls:**
  - Auto-focused fuzzy search `<input>` matching repo name and relative subfolder path via `fuzzyScore` / `highlightMatch` (`src/utils/fuzzy-search.ts`).
  - Saved root folder chips (folder basename, full-path tooltip, `×` remove button), `+ Add Folder` button (opens directory picker via `openDialog({ title: 'Add Repository Root Folder', directory: true, multiple: false })`), compact `Depth` selector (`1`–`8`, default `4`; changing depth triggers a rescan when roots exist), and `↻ Rescan` / `Cancel` toggle button.
- **Empty state (no saved roots):**
  - Explains that picking a root folder (e.g. `C:\Development`) deep-scans it for Git repositories, with a primary `Add Root Folder…` button.
  - If `settingsStore.getState().defaultClonePath` is non-empty, also offers a one-click `Use default clone folder (<path>)` button (never silently scans an unasked folder).
- **Scanning & Caching:**
  - Opening with cached roots renders cached results immediately. Any newly added root (or root with no cache entry) starts scanning automatically.
  - Sequential multi-root scan updates `scanCache` after each root completes, subscribes to `onRepositoryScanProgress`, shows live progress (`Scanning <root> — N folders, M repos found`), supports cancellation via `cancelRepositoryScan()`, and surfaces a warning notice if any root hit `truncated: true`.
- **Results List & Keyboard Navigation:**
  - Flat keyboard-navigable index across repos grouped visually under non-selectable subfolder headers (e.g. `Development / clients`).
  - Deduplicates repos by normalized path if nested roots overlap.
  - Each row renders: repo name (with fuzzy match highlight), relative path, optional `bare` badge, `open` badge (if in `repositoryStore.openRepositories`), and `in workspace` badge (when a named workspace is active and already contains the repo).
  - Supports `ArrowUp`, `ArrowDown`, `Home`, `End`, `Enter`, and `Escape` (`isTopOverlay(this)`), plus `gn-command-palette`'s `pointerMovedSinceOpen` hover guard.
- **Selection Behavior:**
  1. Calls `openRepositoryPath(repo.path)` (opens tab or focuses if already open; surfaces error toast if opening fails and leaves dialog open).
  2. Checks `workspaceStore.getState().activeWorkspaceId`:
     - If non-null (a named workspace is active) and the workspace does not already contain `repo.path` (normalized comparison), calls `addRepositoryToWorkspace(activeWorkspaceId, repo.path, repo.name)` and updates `workspaceStore.getState().addOrUpdateWorkspace(result.data)`. If saving to the workspace fails, shows a warning toast (tab remains open).
     - If `null` (`"All"`), only opens the tab.
  3. Closes the dialog.

### 3. Quick Workspace Switcher (`src/components/dialogs/gn-workspace-switcher.ts`)

- **Entry points:** `Ctrl+K` and Command Palette (`Switch Workspace…`).
- Palette-style modal (matching `gn-command-palette.ts` geometry, overlay-stack membership, focus restoration, and `pointerMovedSinceOpen` hover guard).
- Lists `"All"` first (showing open tab count, `Alt+0` badge, active check), followed by every saved workspace (color dot, name, description, repo count, `Alt+1`–`Alt+9` badge for the first 9, active check).
- Fuzzy-filters by workspace name and description; `Enter` or click switches via `setActiveWorkspaceId(null)` or `switchToWorkspace(ws)` and closes. Footer shows navigation hints and a quick `Manage Workspaces… (Ctrl+Shift+W)` action.

### 4. Shared Batch Fetch All / Pull All (`workspace.service.ts`, `workspace.store.ts`, `gn-workspace-bar.ts`, `gn-workspace-manager-dialog.ts`)

- **`workspaceStore` additions (non-persisted):**
  - `batchOperation: 'fetch' | 'pull' | null` and `setBatchOperation(op)`.
  - Prevents overlapping Fetch All / Pull All runs across both `gn-workspace-bar` and `gn-workspace-manager-dialog`.
- **Shared runners in `src/services/workspace.service.ts`:**
  - `fetchWorkspaceRepositories(targets, options?)` and `pullWorkspaceRepositories(targets, options?)`, where each target is `{ path: string; name: string }` and `options` accepts optional `repoStatuses?: Map<string, WorkspaceRepoStatus>` (and optional `workspaceId?: string` so `gn-workspace-bar` can call `validateWorkspaceRepositories(workspaceId)` up front when no preloaded `repoStatuses` map is passed).
  - Preserves every existing safety invariant from `gn-workspace-manager-dialog.ts`:
    - Unavailable (`!exists || !isValidRepo`) counted as `unavailable` without invoking git.
    - `hasConfiguredRemote` check via `getRemotes(path)` before attempting network ops.
    - Per-repo `tryAcquireRefOp` / `releaseRefOp` around `pull` (reporting `busy` repos by name).
    - `gitService.isNetworkGateRefusal` counted as `skipped`.
    - `MERGE_CONFLICT` / `REBASE_CONFLICT` reported distinctly as `conflicted` by name.
    - Single summary toast with severity (`success` / `info` / `warning`).
- **`gn-workspace-bar.ts`:**
  - Adds compact **Fetch All** and **Pull All** icon buttons inside `.workspace-actions` before `+` (New Workspace) and `✎` (Manage Workspaces), separated by a subtle divider.
  - Scope: active named workspace's repositories, or all currently open tabs (`repositoryStore.openRepositories`) when `"All"` is active.
  - Tooltips name the exact scope (e.g. `Fetch all 4 repositories in "Work"` or `Fetch all 3 open repositories`).
  - Disabled when target list is empty or `batchOperation !== null`; running button shows spinner + `aria-busy="true"`.
  - Dispatches bubbling, composed `workspace-batch-complete` event carrying `{ paths: string[]; operation: 'fetch' | 'pull' }` on finish.
- **`gn-workspace-manager-dialog.ts`:**
  - Delegates `handleFetchAll` and `handlePullAll` to the shared helpers (passing `this.repoStatuses`), then calls `refreshStatus()` and dispatches `workspace-batch-complete`.
- **`app-shell.ts`:**
  - Handles `workspace-batch-complete`: calls `this.handleRefresh()` (for the active repo) and schedules badge hydration (`scheduleBadgeHydration`) for every other open tab whose path was in the batch.

### 5. Navigation Hotkeys & Per-Workspace Closed-Tab History

- **Closed-tab history (`src/stores/repository.store.ts`):**
  - In-memory (non-persisted) `closedTabsByScope: Record<string, Array<{ path: string; name: string }>>` (max 20 per scope, keyed by `activeWorkspaceId ?? '__all__'`).
  - `removeRepository(path)` records `{ path, name }` under the current `workspaceStore.getState().activeWorkspaceId ?? '__all__'` scope (deduplicating prior entries for the same path).
  - `replaceOpenRepositories(...)` does **not** record replaced workspace tabs as closed.
  - `popClosedTab(scopeKey)` pops the most recent entry not currently in `openRepositories`, returning `null` if none.
  - `Ctrl+Shift+T` pops for the current workspace scope and opens it via `openRepositoryPath(entry.path)` (never mutating a different workspace's saved repo list; toasts if nothing to reopen or if opening fails).
- **Shortcut registrations (`src/services/keyboard.service.ts` + `src/app-shell.ts`):**
  - `open-repository-manager`: `Ctrl+T` — opens `dialogs.open('repositoryManager')` (if already open, focuses its search input).
  - `quick-switch-workspace`: `Ctrl+K` — opens `dialogs.open('workspaceSwitcher')`.
  - `open-workspace-manager`: `Ctrl+Shift+W` — opens Workspace Manager dialog (`handleOpenWorkspaceManager`).
  - `close-tab`: `Ctrl+W` — closes the active repository tab **only when `!isOverlayOpen()`** and a tab is open. Deliberately kept webview-only (no native menu accelerator on `close-repository-tab` in `APP_MENU_ACTIONS`) so `Ctrl+W` inside `gn-terminal-panel` continues to reach xterm (delete word in bash/vim) instead of being intercepted by the OS menu bar.
  - `reopen-closed-tab`: `Ctrl+Shift+T` — reopens the last closed tab for the current workspace scope (guarded by `!isOverlayOpen()`).
  - `prev-workspace` / `next-workspace`: `Alt+ArrowLeft` / `Alt+ArrowRight` — cycles through `[null ("All"), ...workspaces]` matching the visual `gn-workspace-bar` strip, wrapping at the ends (no-op when there are 0 named workspaces).
  - `select-workspace-0`: `Alt+0` — switches to `"All"` (`setActiveWorkspaceId(null)`).
  - `select-workspace-1`..`9`: `Alt+1`..`Alt+9` — switches to `workspaces[n - 1]` via `switchToWorkspace` (no-op if fewer than `n` workspaces exist).
  - `KeyboardService.getShortcutKey`: normalizes `e.code` `Digit0`–`Digit9` to `'0'`–`'9'` when `altKey` is pressed so macOS `Option+0..9` resolves cleanly.
- **Command Palette parity:** Add `Open Repository Manager` (`Ctrl+T`) and `Switch Workspace…` (`Ctrl+K`) entries in `app-shell.ts` alongside existing workspace commands.

## Decisions Made After Technical Review (Please Confirm)

1. **`Ctrl+W` stays webview-only (no native menu accelerator):** Attaching `CmdOrCtrl+W` to the native File menu would intercept `Ctrl+W` before the embedded terminal sees it on Windows/Linux (breaking delete-word in bash/vim). Keeping it in `keyboard.service.ts` with a `!isOverlayOpen()` guard protects both the terminal and open modals.
2. **`Ctrl+Shift+T` closed-tab history is scoped per workspace** (and opens tabs without mutating saved workspaces): Closing a tab in Workspace A, switching to Workspace B, and pressing `Ctrl+Shift+T` will not pull Workspace A's repo into Workspace B; switching back to Workspace A still restores it.
3. **Batch Fetch/Pull All validates named workspaces and refreshes background tabs:** Calling Fetch/Pull All from the workspace bar validates named workspace paths (matching the Workspace Manager dialog's `unavailable` reporting) and hydrates `↑ahead ↓behind` badges for background open tabs alongside `handleRefresh()` for the active tab.
4. **`Alt+Left` / `Alt+Right` cycles `[All, Workspace 1, ..., Workspace N]` with wrap-around:** Matches the visual workspace bar left-to-right and mirrors `Ctrl+Tab` wrap behavior.
5. **Compact Depth selector (1–8, default 4) inside `Ctrl+T`:** Placed next to `Rescan` in the roots strip so users can tune deep-search depth right from the modal; changing depth triggers a rescan when roots exist.

## What's Left to the Builder

- Exact SVG icon paths, spacing/token styling, and transitions consistent with `shared-styles.ts` and existing dialogs (`gn-command-palette`, `gn-workspace-manager-dialog`).
- Rendering optimization for large discovered repository lists.
- Exact unit test (`src/**/__tests__/*.test.ts`) and E2E test (`e2e/tests/*.spec.ts`) file layout and Tauri IPC mocks.
