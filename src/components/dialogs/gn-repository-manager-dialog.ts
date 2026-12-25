/**
 * Fork-Style Repository Manager Dialog (`Ctrl+T`)
 *
 * Deep-scans one or more saved root folders using the existing backend scan
 * commands, opens instantaneously from cached scan results, supports live
 * fuzzy filtering grouped by subfolder, and persists newly opened repositories
 * into the active named workspace when one is selected.
 */

import { LitElement, html, css, nothing, type PropertyValues } from 'lit';
import { customElement, property, state, query } from 'lit/decorators.js';
import type { UnlistenFn } from '@tauri-apps/api/event';
import { sharedStyles } from '../../styles/shared-styles.ts';
import {
  repositoryManagerStore,
  normalizeRepoPathKey,
  MIN_SCAN_MAX_DEPTH,
  MAX_SCAN_MAX_DEPTH,
  type CachedRootScan,
} from '../../stores/repository-manager.store.ts';
import {
  scanForRepositories,
  cancelRepositoryScan,
  onRepositoryScanProgress,
  type DiscoveredRepository,
  type RepositoryScanProgress,
} from '../../services/repo-scan.service.ts';
import { openRepositoryPath } from '../../services/repository-open.service.ts';
import { addRepositoryToWorkspace } from '../../services/workspace.service.ts';
import { openDialog } from '../../services/dialog.service.ts';
import { showToast } from '../../services/notification.service.ts';
import { repositoryStore, workspaceStore, settingsStore } from '../../stores/index.ts';
import { fuzzyScore, highlightMatch } from '../../utils/fuzzy-search.ts';
import { pushOverlay, removeOverlay, isTopOverlay } from '../../utils/overlay-stack.ts';

interface RepositoryRowItem {
  repo: DiscoveredRepository;
  repoKey: string;
  groupLabel: string;
  relativePath: string;
}

const DEPTH_OPTIONS = Array.from(
  { length: MAX_SCAN_MAX_DEPTH - MIN_SCAN_MAX_DEPTH + 1 },
  (_, i) => MIN_SCAN_MAX_DEPTH + i,
);

/** Last path segment for display in root chips and progress lines. */
function folderName(path: string): string {
  const segments = path.split(/[\\/]/).filter(Boolean);
  return segments[segments.length - 1] ?? path;
}

/**
 * Derive the visual subfolder group header (e.g. `Development / clients`) and
 * relative path (e.g. `clients/acme-web`) for a repository discovered under
 * `root`. Preserves display casing while matching via `normalizeRepoPathKey`.
 */
function computeRelativeGroupAndPath(
  root: string,
  repoPath: string,
  repoName: string,
): { groupLabel: string; relativePath: string } {
  const rootBase = folderName(root);
  const cleanRoot = root.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const cleanRepo = repoPath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const rootNorm = normalizeRepoPathKey(root);
  const repoNorm = normalizeRepoPathKey(repoPath);

  if (repoNorm === rootNorm) {
    return { groupLabel: rootBase, relativePath: repoName };
  }

  const prefix = rootNorm.endsWith('/') ? rootNorm : `${rootNorm}/`;
  if (rootNorm && repoNorm.startsWith(prefix)) {
    const sliceStart = rootNorm === '/' ? 1 : cleanRoot.length + 1;
    const rel = cleanRepo.slice(sliceStart);
    const segments = rel.split('/').filter(Boolean);
    if (segments.length <= 1) {
      return { groupLabel: rootBase, relativePath: rel || repoName };
    }
    const parentSegments = segments.slice(0, -1);
    return {
      groupLabel: `${rootBase} / ${parentSegments.join(' / ')}`,
      relativePath: rel,
    };
  }

  return { groupLabel: rootBase, relativePath: cleanRepo || repoPath };
}

@customElement('gn-repository-manager-dialog')
export class GnRepositoryManagerDialog extends LitElement {
  static styles = [
    sharedStyles,
    css`
      :host {
        display: none;
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: var(--z-modal, 200);
      }

      :host([open]) {
        display: flex;
        justify-content: center;
        align-items: flex-start;
        padding-top: 10vh;
      }

      .overlay {
        position: absolute;
        inset: 0;
        background: rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(2px);
      }

      .dialog {
        position: relative;
        display: flex;
        flex-direction: column;
        width: 100%;
        max-width: 680px;
        max-height: 75vh;
        background: var(--color-bg-secondary);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        box-shadow: var(--shadow-lg);
        overflow: hidden;
      }

      .search-container {
        display: flex;
        align-items: center;
        gap: var(--spacing-sm);
        padding: var(--spacing-md);
        border-bottom: 1px solid var(--color-border);
      }

      .search-icon {
        width: 18px;
        height: 18px;
        color: var(--color-text-muted);
        flex-shrink: 0;
      }

      .search-input {
        flex: 1;
        min-width: 0;
        background: transparent;
        border: none;
        color: var(--color-text-primary);
        font-size: var(--font-size-md);
        outline: none;
      }

      .search-input::placeholder {
        color: var(--color-text-muted);
      }

      .repo-count {
        font-size: var(--font-size-xs);
        color: var(--color-text-muted);
        flex-shrink: 0;
      }

      .controls-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--spacing-sm);
        padding: var(--spacing-xs) var(--spacing-md);
        border-bottom: 1px solid var(--color-border);
        background: var(--color-bg-tertiary);
        flex-wrap: wrap;
      }

      .roots-list {
        display: flex;
        align-items: center;
        gap: var(--spacing-xs);
        flex-wrap: wrap;
        min-width: 0;
        flex: 1;
      }

      .root-chip {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        max-width: 200px;
        padding: 2px 6px;
        border-radius: var(--radius-sm);
        background: var(--color-bg-secondary);
        border: 1px solid var(--color-border);
        font-size: var(--font-size-xs);
        color: var(--color-text-primary);
      }

      .root-chip-name {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .root-chip-remove {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 14px;
        height: 14px;
        padding: 0;
        border: none;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--color-text-muted);
        cursor: pointer;
        font-size: 12px;
        line-height: 1;
      }

      .root-chip-remove:hover {
        background: var(--color-bg-hover);
        color: var(--color-text-primary);
      }

      .controls-actions {
        display: flex;
        align-items: center;
        gap: var(--spacing-xs);
        flex-shrink: 0;
      }

      .depth-label {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: var(--font-size-xs);
        color: var(--color-text-secondary);
      }

      .depth-select {
        padding: 2px 6px;
        border-radius: var(--radius-sm);
        border: 1px solid var(--color-border);
        background: var(--color-bg-secondary);
        color: var(--color-text-primary);
        font-size: var(--font-size-xs);
        cursor: pointer;
      }

      .action-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 3px 8px;
        border-radius: var(--radius-sm);
        border: 1px solid var(--color-border);
        background: var(--color-bg-secondary);
        color: var(--color-text-primary);
        font-size: var(--font-size-xs);
        cursor: pointer;
        transition: background var(--transition-fast);
      }

      .action-btn:hover:not(:disabled) {
        background: var(--color-bg-hover);
      }

      .action-btn:disabled {
        opacity: 0.5;
        cursor: not-allowed;
      }

      .action-btn.primary {
        background: var(--btn-primary-gradient, var(--color-primary));
        color: var(--color-text-inverse);
        border-color: transparent;
      }

      .action-btn.primary:hover:not(:disabled) {
        background: var(--btn-primary-hover-gradient, var(--color-primary-hover));
      }

      .scan-progress {
        display: flex;
        align-items: center;
        gap: var(--spacing-sm);
        padding: var(--spacing-xs) var(--spacing-md);
        border-bottom: 1px solid var(--color-border);
        background: var(--color-bg-secondary);
        font-size: var(--font-size-xs);
        color: var(--color-text-secondary);
      }

      .spinner {
        width: 14px;
        height: 14px;
        border: 2px solid var(--color-border);
        border-top-color: var(--color-primary);
        border-radius: 50%;
        animation: spin 0.8s linear infinite;
        flex-shrink: 0;
      }

      @keyframes spin {
        to {
          transform: rotate(360deg);
        }
      }

      @media (prefers-reduced-motion: reduce) {
        .spinner {
          animation-duration: 3s;
        }
      }

      .notice {
        padding: var(--spacing-xs) var(--spacing-md);
        border-bottom: 1px solid var(--color-border);
        font-size: var(--font-size-xs);
        background: var(--color-bg-tertiary);
        color: var(--color-text-secondary);
      }

      .notice.warning {
        color: var(--color-warning);
      }

      .error-message {
        padding: var(--spacing-xs) var(--spacing-md);
        border-bottom: 1px solid var(--color-border);
        font-size: var(--font-size-xs);
        color: var(--color-error);
        background: var(--color-bg-tertiary);
      }

      .results {
        flex: 1;
        overflow-y: auto;
        padding: var(--spacing-xs);
        min-height: 160px;
      }

      .group-header {
        padding: var(--spacing-xs) var(--spacing-sm);
        font-size: var(--font-size-xs);
        font-weight: var(--font-weight-medium);
        color: var(--color-text-muted);
        user-select: none;
      }

      .repo-item {
        display: flex;
        align-items: center;
        gap: var(--spacing-sm);
        padding: var(--spacing-xs) var(--spacing-md);
        border-radius: var(--radius-md);
        cursor: pointer;
        transition: background var(--transition-fast);
      }

      .repo-item:hover,
      .repo-item.selected {
        background: var(--color-bg-hover);
      }

      .repo-item.selected {
        background: var(--color-primary);
        color: var(--color-text-inverse);
      }

      .repo-info {
        min-width: 0;
        flex: 1;
      }

      .repo-name {
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .repo-path {
        font-size: var(--font-size-xs);
        color: var(--color-text-muted);
        font-family: var(--font-family-mono, var(--font-mono));
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .repo-item.selected .repo-path {
        color: rgba(255, 255, 255, 0.8);
      }

      .repo-name mark,
      .repo-path mark {
        background: var(--color-warning);
        color: var(--color-text-primary);
        border-radius: 2px;
        padding: 0 1px;
      }

      .repo-item.selected mark {
        background: rgba(255, 255, 255, 0.3);
        color: inherit;
      }

      .badges {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
      }

      .badge {
        font-size: var(--font-size-xs);
        padding: 1px 6px;
        border-radius: var(--radius-sm);
        border: 1px solid var(--color-border);
        color: var(--color-text-secondary);
        background: var(--color-bg-tertiary);
        white-space: nowrap;
      }

      .repo-item.selected .badge {
        border-color: rgba(255, 255, 255, 0.35);
        background: rgba(255, 255, 255, 0.18);
        color: var(--color-text-inverse);
      }

      .empty-state {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: var(--spacing-md);
        padding: var(--spacing-xl, 24px) var(--spacing-lg);
        text-align: center;
      }

      .empty-title {
        font-size: var(--font-size-md);
        font-weight: var(--font-weight-semibold);
        color: var(--color-text-primary);
      }

      .empty-description {
        max-width: 440px;
        font-size: var(--font-size-sm);
        color: var(--color-text-secondary);
      }

      .empty-actions {
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        gap: var(--spacing-sm);
      }

      .empty-btn {
        padding: var(--spacing-sm) var(--spacing-md);
        border-radius: var(--radius-md);
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
        cursor: pointer;
      }

      .empty-btn-primary {
        background: var(--btn-primary-gradient, var(--color-primary));
        color: var(--color-text-inverse);
        border: none;
      }

      .empty-btn-primary:hover {
        background: var(--btn-primary-hover-gradient, var(--color-primary-hover));
      }

      .empty-btn-secondary {
        background: transparent;
        color: var(--color-text-secondary);
        border: 1px solid var(--color-border);
      }

      .empty-btn-secondary:hover {
        background: var(--color-bg-hover);
        color: var(--color-text-primary);
      }

      .empty-matches {
        padding: var(--spacing-lg);
        text-align: center;
        color: var(--color-text-muted);
        font-size: var(--font-size-sm);
      }

      .footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: var(--spacing-md);
        padding: var(--spacing-sm) var(--spacing-md);
        border-top: 1px solid var(--color-border);
        font-size: var(--font-size-xs);
        color: var(--color-text-muted);
      }

      .footer-hints {
        display: flex;
        align-items: center;
        gap: var(--spacing-md);
      }

      .footer-hint {
        display: flex;
        align-items: center;
        gap: var(--spacing-xs);
      }

      .footer-hint kbd {
        padding: 2px 4px;
        background: var(--color-bg-tertiary);
        border-radius: var(--radius-sm);
        font-family: var(--font-family-mono, var(--font-mono));
      }

      .workspace-context {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `,
  ];

  @property({ type: Boolean, reflect: true }) open = false;

  @state() private rootFolders: string[] = [];
  @state() private scanCache: Record<string, CachedRootScan> = {};
  @state() private maxDepth = 4;
  @state() private defaultClonePath = '';
  @state() private openRepoKeys: Set<string> = new Set();
  @state() private activeWorkspaceId: string | null = null;
  @state() private activeWorkspaceName: string | null = null;
  @state() private activeWorkspaceRepoKeys: Set<string> = new Set();

  @state() private searchQuery = '';
  @state() private selectedIndex = 0;
  @state() private flatItems: RepositoryRowItem[] = [];

  @state() private isScanning = false;
  @state() private isCancelling = false;
  @state() private scanningRoot = '';
  @state() private scanningRootIndex = 0;
  @state() private scanningRootTotal = 0;
  @state() private scanProgress: RepositoryScanProgress | null = null;
  @state() private error = '';
  @state() private isOpening = false;

  @query('.search-input') private searchInput?: HTMLInputElement;

  private previouslyFocused: HTMLElement | null = null;
  private pointerMovedSinceOpen = false;
  private unsubscribers: Array<() => void> = [];

  /** Monotonic token guarding against late scan progress/results. */
  private scanToken = 0;
  private cancelRequested = false;
  private scanIssued = false;
  private pendingCancel?: Promise<unknown>;
  private progressUnlisten?: UnlistenFn;

  private handleDocumentKeyDown = (e: KeyboardEvent): void => {
    if (!this.open || !isTopOverlay(this)) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      this.close();
    }
  };

  connectedCallback(): void {
    super.connectedCallback();
    document.addEventListener('keydown', this.handleDocumentKeyDown);
    this.syncStores();
    this.unsubscribers = [
      repositoryManagerStore.subscribe(() => this.syncStores()),
      repositoryStore.subscribe(() => this.syncStores()),
      workspaceStore.subscribe(() => this.syncStores()),
      settingsStore.subscribe(() => this.syncStores()),
    ];
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener('keydown', this.handleDocumentKeyDown);
    for (const unsub of this.unsubscribers) {
      unsub();
    }
    this.unsubscribers = [];
    this.abortScan();
    removeOverlay(this);
  }

  willUpdate(changedProps: PropertyValues): void {
    if (changedProps.has('open') && this.open) {
      this.searchQuery = '';
      this.selectedIndex = 0;
      this.error = '';
      this.syncStores();
    }
  }

  updated(changedProps: PropertyValues): void {
    if (!changedProps.has('open')) return;

    if (this.open) {
      pushOverlay(this);
      this.previouslyFocused = document.activeElement as HTMLElement | null;
      this.pointerMovedSinceOpen = false;

      const uncachedRoots = this.rootFolders.filter(
        (root) => !this.scanCache[normalizeRepoPathKey(root)],
      );
      if (uncachedRoots.length > 0) {
        void this.startScanRoots(uncachedRoots);
      }

      requestAnimationFrame(() => {
        this.focusSearch();
      });
    } else {
      removeOverlay(this);
      this.abortScan();
      this.searchInput?.blur();
      const restore = this.previouslyFocused;
      this.previouslyFocused = null;
      if (restore && restore.isConnected) {
        restore.focus();
      }
    }
  }

  /** Focus the fuzzy search input (e.g. when `Ctrl+T` is pressed while already open). */
  public focusSearch(): void {
    this.searchInput?.focus();
    this.searchInput?.select();
  }

  /** Close the dialog and notify parent shell. */
  public close(): void {
    if (!this.open) return;
    this.open = false;
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
  }

  private syncStores(): void {
    const manager = repositoryManagerStore.getState();
    const repoState = repositoryStore.getState();
    const wsState = workspaceStore.getState();
    const settings = settingsStore.getState();

    this.rootFolders = manager.rootFolders;
    this.scanCache = manager.scanCache;
    this.maxDepth = manager.maxDepth;
    this.defaultClonePath = settings.defaultClonePath.trim();

    this.openRepoKeys = new Set(
      repoState.openRepositories.map((r) => normalizeRepoPathKey(r.repository.path)),
    );

    this.activeWorkspaceId = wsState.activeWorkspaceId;
    const activeWs = wsState.activeWorkspaceId
      ? wsState.workspaces.find((w) => w.id === wsState.activeWorkspaceId)
      : undefined;
    this.activeWorkspaceName = activeWs?.name ?? null;
    this.activeWorkspaceRepoKeys = new Set(
      (activeWs?.repositories ?? []).map((r) => normalizeRepoPathKey(r.path)),
    );

    this.rebuildFilteredItems();
  }

  private rebuildFilteredItems(): void {
    const seen = new Set<string>();
    const allItems: RepositoryRowItem[] = [];

    for (const root of this.rootFolders) {
      const cached = this.scanCache[normalizeRepoPathKey(root)];
      if (!cached) continue;

      const rootForDisplay = cached.root || root;
      for (const repo of cached.repositories) {
        const repoKey = normalizeRepoPathKey(repo.path);
        if (!repoKey || seen.has(repoKey)) continue;
        seen.add(repoKey);

        const { groupLabel, relativePath } = computeRelativeGroupAndPath(
          rootForDisplay,
          repo.path,
          repo.name,
        );
        allItems.push({ repo, repoKey, groupLabel, relativePath });
      }
    }

    const queryLower = this.searchQuery.trim().toLowerCase();
    let ordered: RepositoryRowItem[];

    if (!queryLower) {
      ordered = this.groupItems(
        [...allItems].sort(
          (a, b) =>
            a.groupLabel.localeCompare(b.groupLabel) ||
            a.repo.name.localeCompare(b.repo.name),
        ),
      );
    } else {
      const scored = allItems
        .map((item) => {
          const nameScore = fuzzyScore(item.repo.name, queryLower);
          const pathScore = fuzzyScore(item.relativePath, queryLower);
          const groupScore = fuzzyScore(item.groupLabel, queryLower);
          const score = Math.max(nameScore > 0 ? nameScore * 2 : 0, pathScore, groupScore);
          return { item, score };
        })
        .filter(({ score }) => score > 0)
        .sort(
          (a, b) =>
            b.score - a.score || a.item.repo.name.localeCompare(b.item.repo.name),
        )
        .map(({ item }) => item);

      // Display order === array order: stable-partition by groupLabel.
      ordered = this.groupItems(scored);
    }

    this.flatItems = ordered;
    if (ordered.length === 0) {
      this.selectedIndex = 0;
    } else if (this.selectedIndex >= ordered.length) {
      this.selectedIndex = ordered.length - 1;
    }
  }

  private groupItems(items: RepositoryRowItem[]): RepositoryRowItem[] {
    const grouped = new Map<string, RepositoryRowItem[]>();
    for (const item of items) {
      const bucket = grouped.get(item.groupLabel);
      if (bucket) {
        bucket.push(item);
      } else {
        grouped.set(item.groupLabel, [item]);
      }
    }
    return [...grouped.values()].flat();
  }

  private detachProgress(): void {
    const unlisten = this.progressUnlisten;
    this.progressUnlisten = undefined;
    unlisten?.();
  }

  /**
   * Issue a single `cancel_repository_scan` call for the currently running walk
   * and track it on `pendingCancel` so any subsequent scan waits for it before
   * starting (the backend clears its shared cancellation flag on scan start).
   */
  private issueCancel(): ReturnType<typeof cancelRepositoryScan> {
    this.scanIssued = false;
    const cancelling = cancelRepositoryScan().finally(() => {
      if (this.pendingCancel === cancelling) {
        this.pendingCancel = undefined;
      }
    });
    this.pendingCancel = cancelling;
    return cancelling;
  }

  /** Stop any in-flight scan and drop any late progress/results via scanToken. */
  private abortScan(): void {
    if (this.isScanning) {
      this.cancelRequested = true;
      if (this.scanIssued) {
        void this.issueCancel();
      }
    }
    this.scanToken++;
    this.detachProgress();
    this.isScanning = false;
    this.isCancelling = false;
    this.scanProgress = null;
    this.scanningRoot = '';
    this.scanningRootIndex = 0;
    this.scanningRootTotal = 0;
  }

  /**
   * Sequentially scan the provided root folders. Multi-root walks MUST never
   * overlap because Rust uses a single shared `SCAN_CANCELLED` AtomicBool and
   * `repository-scan-progress` carries no scan ID.
   */
  private async startScanRoots(roots: string[]): Promise<void> {
    if (roots.length === 0) return;

    this.abortScan();
    const token = ++this.scanToken;
    this.isScanning = true;
    this.isCancelling = false;
    this.cancelRequested = false;
    this.scanIssued = false;
    this.scanProgress = null;
    this.scanningRoot = roots[0];
    this.scanningRootIndex = 1;
    this.scanningRootTotal = roots.length;
    this.error = '';

    while (this.pendingCancel) {
      await this.pendingCancel;
      if (token !== this.scanToken) return;
    }
    if (this.cancelRequested) {
      this.finishScanUi(token);
      return;
    }

    const unlisten = await onRepositoryScanProgress((progress) => {
      if (token === this.scanToken && this.isScanning) {
        this.scanProgress = progress;
      }
    });

    if (token !== this.scanToken) {
      unlisten();
      return;
    }
    this.progressUnlisten = unlisten;
    if (this.cancelRequested) {
      this.finishScanUi(token);
      return;
    }

    const maxDepth = repositoryManagerStore.getState().maxDepth;
    const failures: string[] = [];

    for (let i = 0; i < roots.length; i++) {
      if (token !== this.scanToken || this.cancelRequested) break;

      const root = roots[i];
      const rootKey = normalizeRepoPathKey(root);
      const stillPresent = repositoryManagerStore
        .getState()
        .rootFolders.some((r) => normalizeRepoPathKey(r) === rootKey);
      if (!stillPresent) continue;

      this.scanningRoot = root;
      this.scanningRootIndex = i + 1;
      this.scanProgress = null;

      while (this.pendingCancel) {
        await this.pendingCancel;
        if (token !== this.scanToken || this.cancelRequested) break;
      }
      if (token !== this.scanToken || this.cancelRequested) break;

      this.scanIssued = true;
      const response = await scanForRepositories(root, maxDepth);
      this.scanIssued = false;

      if (token !== this.scanToken) return;

      if (!response.success || !response.data) {
        failures.push(`${folderName(root)}: ${response.error?.message ?? 'Failed to scan folder'}`);
        continue;
      }

      if (this.cancelRequested || response.data.cancelled) {
        break;
      }

      const stillConfigured = repositoryManagerStore
        .getState()
        .rootFolders.some((r) => normalizeRepoPathKey(r) === rootKey);
      if (stillConfigured) {
        repositoryManagerStore.getState().setRootScanResult(root, response.data);
      }
    }

    if (this.progressUnlisten === unlisten) {
      this.detachProgress();
    }
    if (token !== this.scanToken) return;

    this.finishScanUi(token);

    if (failures.length > 0) {
      this.error = failures.join('; ');
      showToast(
        failures.length === 1
          ? `Scan failed for ${failures[0]}`
          : `Scan failed for ${failures.length} folders`,
        'error',
      );
    }
  }

  private finishScanUi(token: number): void {
    if (token !== this.scanToken) return;
    this.detachProgress();
    this.isScanning = false;
    this.isCancelling = false;
    this.scanProgress = null;
    this.scanningRoot = '';
    this.scanningRootIndex = 0;
    this.scanningRootTotal = 0;
  }

  private async handleCancelScan(): Promise<void> {
    this.isCancelling = true;
    this.cancelRequested = true;
    if (!this.scanIssued) return;
    const result = await this.issueCancel();
    if (!result.success) {
      this.isCancelling = false;
      this.scanIssued = true;
      showToast(result.error?.message ?? 'Failed to cancel the scan', 'error');
    }
  }

  private async handleAddFolder(): Promise<void> {
    try {
      const result = await openDialog({
        title: 'Add Repository Root Folder',
        directory: true,
        multiple: false,
      });
      const selectedPath = Array.isArray(result) ? result[0] : result;
      if (!selectedPath) return;

      this.addAndScanRoot(selectedPath);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not open folder picker';
      showToast(message, 'error');
    }
  }

  private handleUseDefaultCloneFolder(): void {
    if (!this.defaultClonePath) return;
    this.addAndScanRoot(this.defaultClonePath);
  }

  private addAndScanRoot(path: string): void {
    const added = repositoryManagerStore.getState().addRootFolder(path);
    if (!added) {
      showToast('That root folder is already added', 'info');
      return;
    }

    const state = repositoryManagerStore.getState();
    const uncachedRoots = state.rootFolders.filter(
      (root) => !state.scanCache[normalizeRepoPathKey(root)],
    );
    if (uncachedRoots.length > 0) {
      void this.startScanRoots(uncachedRoots);
    }
  }

  private handleRemoveRoot(root: string): void {
    const removedKey = normalizeRepoPathKey(root);
    const wasScanningRemoved =
      this.isScanning && normalizeRepoPathKey(this.scanningRoot) === removedKey;

    repositoryManagerStore.getState().removeRootFolder(root);
    const remainingRoots = repositoryManagerStore.getState().rootFolders;

    if (remainingRoots.length === 0) {
      this.abortScan();
      return;
    }

    if (wasScanningRemoved) {
      const remainingUncached = remainingRoots.filter(
        (r) => !repositoryManagerStore.getState().scanCache[normalizeRepoPathKey(r)],
      );
      if (remainingUncached.length > 0) {
        void this.startScanRoots(remainingUncached);
      } else {
        this.abortScan();
      }
    }
  }

  private handleDepthChange(e: Event): void {
    const select = e.target as HTMLSelectElement;
    const nextDepth = Number(select.value);
    repositoryManagerStore.getState().setMaxDepth(nextDepth);

    const roots = repositoryManagerStore.getState().rootFolders;
    if (roots.length > 0) {
      void this.startScanRoots(roots);
    }
  }

  private handleRescanOrCancel(): void {
    if (this.isScanning) {
      void this.handleCancelScan();
      return;
    }
    const roots = repositoryManagerStore.getState().rootFolders;
    if (roots.length > 0) {
      void this.startScanRoots(roots);
    }
  }

  private handleSearchInput(e: Event): void {
    const target = e.target as HTMLInputElement;
    this.searchQuery = target.value;
    this.selectedIndex = 0;
    this.rebuildFilteredItems();
  }

  private handleSearchKeyDown(e: KeyboardEvent): void {
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (this.flatItems.length > 0) {
          this.selectedIndex = Math.min(this.selectedIndex + 1, this.flatItems.length - 1);
          this.scrollSelectedIntoView();
        }
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (this.flatItems.length > 0) {
          this.selectedIndex = Math.max(this.selectedIndex - 1, 0);
          this.scrollSelectedIntoView();
        }
        break;
      case 'Home':
        if (this.flatItems.length > 0) {
          e.preventDefault();
          this.selectedIndex = 0;
          this.scrollSelectedIntoView();
        }
        break;
      case 'End':
        if (this.flatItems.length > 0) {
          e.preventDefault();
          this.selectedIndex = this.flatItems.length - 1;
          this.scrollSelectedIntoView();
        }
        break;
      case 'Enter': {
        e.preventDefault();
        const item = this.flatItems[this.selectedIndex];
        if (item) {
          void this.handleSelectRepo(item.repo);
        }
        break;
      }
      case 'Escape':
        if (!isTopOverlay(this)) return;
        e.preventDefault();
        this.close();
        break;
    }
  }

  private scrollSelectedIntoView(): void {
    void this.updateComplete.then(() => {
      const selected = this.shadowRoot?.querySelector('.repo-item.selected');
      selected?.scrollIntoView({ block: 'nearest' });
    });
  }

  private handleRowHover(index: number): void {
    if (!this.pointerMovedSinceOpen) return;
    this.selectedIndex = index;
  }

  private handleRowMove(index: number): void {
    this.pointerMovedSinceOpen = true;
    this.selectedIndex = index;
  }

  private handleRowClick(index: number): void {
    this.selectedIndex = index;
    const item = this.flatItems[index];
    if (item) {
      void this.handleSelectRepo(item.repo);
    }
  }

  private async handleSelectRepo(repo: DiscoveredRepository): Promise<void> {
    if (this.isOpening) return;
    this.isOpening = true;
    this.error = '';

    try {
      const outcome = await openRepositoryPath(repo.path);
      if (outcome.status === 'error') {
        const message = outcome.message ?? 'Failed to open repository';
        this.error = message;
        showToast(message, 'error');
        return;
      }

      const wsState = workspaceStore.getState();
      const activeWorkspaceId = wsState.activeWorkspaceId;
      if (activeWorkspaceId !== null) {
        const activeWs = wsState.workspaces.find((w) => w.id === activeWorkspaceId);
        const repoKey = normalizeRepoPathKey(repo.path);
        const alreadyInWorkspace =
          activeWs?.repositories.some((r) => normalizeRepoPathKey(r.path) === repoKey) ?? false;

        if (!alreadyInWorkspace) {
          const addResult = await addRepositoryToWorkspace(
            activeWorkspaceId,
            repo.path,
            repo.name,
          );
          if (addResult.success && addResult.data) {
            workspaceStore.getState().addOrUpdateWorkspace(addResult.data);
          } else {
            showToast(
              addResult.error?.message ??
                'Opened repository, but failed to add it to the active workspace',
              'warning',
            );
          }
        }
      }

      this.close();
    } finally {
      this.isOpening = false;
    }
  }

  private handleOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) {
      this.close();
    }
  }

  private hasTruncatedCache(): boolean {
    return this.rootFolders.some(
      (root) => this.scanCache[normalizeRepoPathKey(root)]?.truncated === true,
    );
  }

  private renderResults() {
    if (this.rootFolders.length === 0) {
      return html`
        <div class="empty-state">
          <div class="empty-title">Add a root folder to discover repositories</div>
          <div class="empty-description">
            Pick a folder such as <code>C:\Development</code> or <code>~/code</code> to
            deep-scan for Git repositories and open them instantly from cache.
          </div>
          <div class="empty-actions">
            <button
              class="empty-btn empty-btn-primary"
              type="button"
              @click=${this.handleAddFolder}
            >
              Add Root Folder…
            </button>
            ${this.defaultClonePath
              ? html`
                  <button
                    class="empty-btn empty-btn-secondary"
                    type="button"
                    @click=${this.handleUseDefaultCloneFolder}
                  >
                    Use default clone folder (${this.defaultClonePath})
                  </button>
                `
              : nothing}
          </div>
        </div>
      `;
    }

    if (this.flatItems.length === 0) {
      if (this.isScanning) {
        return html`<div class="empty-matches">Scanning for repositories…</div>`;
      }
      if (this.searchQuery.trim()) {
        return html`<div class="empty-matches">No matching repositories</div>`;
      }
      return html`<div class="empty-matches">No Git repositories found in saved root folders</div>`;
    }

    const sections: unknown[] = [];
    let currentGroup: string | null = null;
    const queryText = this.searchQuery.trim();

    this.flatItems.forEach((item, index) => {
      if (item.groupLabel !== currentGroup) {
        currentGroup = item.groupLabel;
        sections.push(
          html`<div class="group-header" role="presentation">${item.groupLabel}</div>`,
        );
      }

      const isOpen = this.openRepoKeys.has(item.repoKey);
      const inWorkspace =
        this.activeWorkspaceId !== null && this.activeWorkspaceRepoKeys.has(item.repoKey);
      const highlightedName = highlightMatch(item.repo.name, queryText);
      const highlightedPath = highlightMatch(item.relativePath, queryText);
      // SAFETY: innerHTML is safe here — highlightMatch() calls escapeHtml() on all text
      // segments before wrapping matched characters in <mark> tags. See fuzzy-search.ts.

      sections.push(html`
        <div
          class="repo-item ${index === this.selectedIndex ? 'selected' : ''}"
          role="option"
          aria-selected=${index === this.selectedIndex}
          @click=${() => this.handleRowClick(index)}
          @mouseenter=${() => this.handleRowHover(index)}
          @mousemove=${() => this.handleRowMove(index)}
        >
          <div class="repo-info">
            <div class="repo-name" .innerHTML=${highlightedName}></div>
            <div class="repo-path" .innerHTML=${highlightedPath}></div>
          </div>
          <div class="badges">
            ${item.repo.isBare ? html`<span class="badge badge-bare">bare</span>` : nothing}
            ${isOpen ? html`<span class="badge badge-open">open</span>` : nothing}
            ${inWorkspace ? html`<span class="badge badge-workspace">in workspace</span>` : nothing}
          </div>
        </div>
      `);
    });

    return sections;
  }

  render() {
    const truncated = this.hasTruncatedCache();
    const rootSuffix =
      this.scanningRootTotal > 1
        ? ` (${this.scanningRootIndex}/${this.scanningRootTotal})`
        : '';

    return html`
      <div class="overlay" @click=${this.handleOverlayClick}></div>
      <div class="dialog" role="dialog" aria-modal="true" aria-label="Repository Manager">
        <div class="search-container">
          <svg
            class="search-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input
            class="search-input"
            type="text"
            placeholder="Filter repositories by name or folder..."
            .value=${this.searchQuery}
            @input=${this.handleSearchInput}
            @keydown=${this.handleSearchKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="repo-manager-results"
            aria-autocomplete="list"
            aria-label="Filter repositories"
          />
          ${this.rootFolders.length > 0
            ? html`<span class="repo-count">
                ${this.flatItems.length}
                ${this.flatItems.length === 1 ? 'repo' : 'repos'}
              </span>`
            : nothing}
        </div>

        <div class="controls-bar">
          <div class="roots-list">
            ${this.rootFolders.map(
              (root) => html`
                <span class="root-chip" title=${root}>
                  <span class="root-chip-name">${folderName(root)}</span>
                  <button
                    class="root-chip-remove"
                    type="button"
                    aria-label="Remove ${folderName(root)}"
                    title="Remove ${root}"
                    @click=${() => this.handleRemoveRoot(root)}
                  >
                    ×
                  </button>
                </span>
              `,
            )}
          </div>
          <div class="controls-actions">
            <button
              class="action-btn"
              type="button"
              @click=${this.handleAddFolder}
            >
              + Add Folder
            </button>
            <label class="depth-label">
              Depth
              <select
                class="depth-select"
                aria-label="Scan depth"
                .value=${String(this.maxDepth)}
                @change=${this.handleDepthChange}
              >
                ${DEPTH_OPTIONS.map(
                  (d) => html`<option value=${String(d)} ?selected=${d === this.maxDepth}>${d}</option>`,
                )}
              </select>
            </label>
            <button
              class="action-btn"
              type="button"
              ?disabled=${this.isScanning ? this.isCancelling : this.rootFolders.length === 0}
              @click=${this.handleRescanOrCancel}
            >
              ${this.isScanning ? (this.isCancelling ? 'Cancelling…' : 'Cancel') : '↻ Rescan'}
            </button>
          </div>
        </div>

        ${this.isScanning
          ? html`
              <div class="scan-progress" role="status">
                <span class="spinner" aria-hidden="true"></span>
                <span>
                  Scanning ${folderName(this.scanningRoot)}${rootSuffix}${this.scanProgress
                    ? ` — ${this.scanProgress.scannedDirectories} folders, ${this.scanProgress.found} ${this.scanProgress.found === 1 ? 'repo' : 'repos'} found`
                    : '…'}
                </span>
              </div>
            `
          : nothing}

        ${truncated
          ? html`
              <div class="notice warning">
                Scan stopped early after reaching its limit. Lower the scan depth or add a narrower
                subfolder to ensure all repositories appear.
              </div>
            `
          : nothing}

        ${this.error ? html`<div class="error-message" role="alert">${this.error}</div>` : nothing}

        <div class="results" id="repo-manager-results" role="listbox">
          ${this.renderResults()}
        </div>

        <div class="footer">
          <div class="footer-hints">
            <span class="footer-hint"><kbd>↑↓</kbd> navigate</span>
            <span class="footer-hint"><kbd>↵</kbd> open</span>
            <span class="footer-hint"><kbd>esc</kbd> close</span>
          </div>
          ${this.activeWorkspaceName
            ? html`<span class="workspace-context">
                Adds to workspace: ${this.activeWorkspaceName}
              </span>`
            : nothing}
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gn-repository-manager-dialog': GnRepositoryManagerDialog;
  }
}
