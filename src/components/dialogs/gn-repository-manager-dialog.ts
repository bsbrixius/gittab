/**
 * Fork-Style Repository Manager Dialog (`Ctrl+T`)
 *
 * Deep-scans one or more saved root folders using the existing backend scan
 * commands, opens instantaneously from cached scan results, renders a
 * Fork-inspired collapsible folder tree (plus a collapsible Recent section),
 * supports tri-state folder checkboxes for bulk add/open, live fuzzy filtering,
 * and persists newly opened repositories into the active named workspace when
 * one is selected.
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
import type { RecentRepository } from '../../stores/repository.store.ts';

interface TreeRepoLeaf {
  repo: DiscoveredRepository;
  repoKey: string;
  relativePath: string;
  ancestorPath: string;
}

interface RepoTreeFolderNode {
  id: string;
  name: string;
  depth: number;
  selfRepo?: TreeRepoLeaf;
  folders: RepoTreeFolderNode[];
  repos: TreeRepoLeaf[];
  allRepoKeys: string[];
}

type VisibleTreeRow =
  | {
      kind: 'recent';
      id: string;
      repo: DiscoveredRepository;
      repoKey: string;
      depth: number;
    }
  | {
      kind: 'folder';
      id: string;
      folder: RepoTreeFolderNode;
      parentId: string | null;
      expanded: boolean;
      depth: number;
    }
  | {
      kind: 'repo';
      id: string;
      leaf: TreeRepoLeaf;
      parentId: string | null;
      depth: number;
      isSelfRepo?: boolean;
    };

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
 * Derive all relative path segments and display relative path for a repository
 * discovered under `root`. Preserves display casing while matching via
 * `normalizeRepoPathKey` (including Windows drive roots like `D:\`).
 */
function computeRelativeSegments(
  root: string,
  repoPath: string,
  repoName: string,
): { segments: string[]; relativePath: string } {
  const cleanRoot = root.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const cleanRepo = repoPath.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  const rootNorm = normalizeRepoPathKey(root);
  const repoNorm = normalizeRepoPathKey(repoPath);

  if (repoNorm === rootNorm) {
    return { segments: [], relativePath: repoName };
  }

  const prefix = rootNorm.endsWith('/') ? rootNorm : `${rootNorm}/`;
  if (rootNorm && repoNorm.startsWith(prefix)) {
    const sliceStart = rootNorm === '/' ? 1 : cleanRoot.length + 1;
    const rel = cleanRepo.slice(sliceStart);
    const segments = rel.split('/').filter(Boolean);
    return {
      segments,
      relativePath: rel || repoName,
    };
  }

  return { segments: [], relativePath: cleanRepo || repoPath };
}

function finalizeFolderNode(node: RepoTreeFolderNode): string[] {
  node.folders.sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  node.repos.sort((a, b) => a.repo.name.localeCompare(b.repo.name, undefined, { sensitivity: 'base' }));

  const allKeys: string[] = [];
  if (node.selfRepo) {
    allKeys.push(node.selfRepo.repoKey);
  }
  for (const child of node.folders) {
    allKeys.push(...finalizeFolderNode(child));
  }
  for (const leaf of node.repos) {
    allKeys.push(leaf.repoKey);
  }
  node.allRepoKeys = allKeys;
  return allKeys;
}

function filterFolderNode(
  node: RepoTreeFolderNode,
  queryLower: string,
  ancestorMatched: boolean,
): RepoTreeFolderNode | null {
  const folderMatches = ancestorMatched || fuzzyScore(node.name, queryLower) > 0;
  const filteredSelfRepo =
    node.selfRepo &&
    (folderMatches ||
      fuzzyScore(node.selfRepo.repo.name, queryLower) > 0 ||
      fuzzyScore(node.selfRepo.relativePath, queryLower) > 0 ||
      fuzzyScore(node.selfRepo.ancestorPath, queryLower) > 0)
      ? node.selfRepo
      : undefined;

  const filteredFolders: RepoTreeFolderNode[] = [];
  for (const child of node.folders) {
    const kept = filterFolderNode(child, queryLower, folderMatches);
    if (kept) filteredFolders.push(kept);
  }

  const filteredRepos = folderMatches
    ? node.repos
    : node.repos.filter(
        (leaf) =>
          fuzzyScore(leaf.repo.name, queryLower) > 0 ||
          fuzzyScore(leaf.relativePath, queryLower) > 0 ||
          fuzzyScore(leaf.ancestorPath, queryLower) > 0,
      );

  if (!filteredSelfRepo && filteredFolders.length === 0 && filteredRepos.length === 0) {
    return null;
  }

  const allKeys: string[] = [];
  if (filteredSelfRepo) {
    allKeys.push(filteredSelfRepo.repoKey);
  }
  for (const child of filteredFolders) {
    allKeys.push(...child.allRepoKeys);
  }
  for (const leaf of filteredRepos) {
    allKeys.push(leaf.repoKey);
  }

  return {
    ...node,
    selfRepo: filteredSelfRepo,
    folders: filteredFolders,
    repos: filteredRepos,
    allRepoKeys: allKeys,
  };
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
        z-index: calc(var(--z-modal, 200) + 10);
      }

      :host([open]) {
        display: flex;
        justify-content: center;
        align-items: flex-start;
        padding-top: 8vh;
      }

      .overlay {
        position: absolute;
        inset: 0;
        background: rgba(11, 17, 32, 0.68);
        backdrop-filter: blur(2px);
      }

      .dialog {
        position: relative;
        display: flex;
        flex-direction: column;
        width: 100%;
        max-width: 720px;
        max-height: 80vh;
        background: var(--color-bg-secondary);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-lg);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.48);
        overflow: hidden;
      }

      .modal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 10px 16px;
        background: var(--color-bg-tertiary);
        border-bottom: 1px solid var(--color-border);
        flex-shrink: 0;
      }

      .modal-title-group {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }

      .modal-header-icon {
        width: 16px;
        height: 16px;
        color: var(--color-accent, var(--color-primary));
        flex-shrink: 0;
      }

      .modal-title {
        font-size: 14px;
        font-weight: var(--font-weight-semibold);
        color: var(--color-text-primary);
      }

      .header-kbd {
        padding: 1px 6px;
        border-radius: var(--radius-sm);
        border: 1px solid var(--color-border);
        background: var(--color-bg-primary);
        color: var(--color-text-secondary);
        font-family: var(--font-family-mono, var(--font-mono));
        font-size: 10.5px;
        line-height: 1.4;
      }

      .modal-close-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 26px;
        height: 26px;
        border-radius: var(--radius-md);
        border: 1px solid var(--color-border);
        background: var(--color-bg-secondary);
        color: var(--color-text-secondary);
        cursor: pointer;
        flex-shrink: 0;
        transition:
          background var(--transition-fast),
          border-color var(--transition-fast),
          color var(--transition-fast);
      }

      .modal-close-btn:hover {
        background: var(--color-bg-hover);
        border-color: var(--color-border-strong);
        color: var(--color-text-primary);
      }

      .modal-close-btn svg {
        width: 13px;
        height: 13px;
      }

      .search-container {
        padding: 10px 16px;
        background: var(--color-bg-secondary);
        border-bottom: 1px solid var(--color-border);
      }

      .search-box {
        display: flex;
        align-items: center;
        gap: 8px;
        height: 36px;
        padding: 0 11px;
        border-radius: var(--radius-md);
        border: 1px solid var(--color-border-strong);
        background: var(--color-bg-primary);
        transition:
          border-color var(--transition-fast),
          box-shadow var(--transition-fast);
      }

      .search-box:focus-within {
        border-color: var(--color-accent, var(--color-primary));
        box-shadow: 0 0 0 1px var(--color-accent-bg);
      }

      .search-box:focus-within .search-icon {
        color: var(--color-accent, var(--color-primary));
      }

      .search-icon {
        width: 15px;
        height: 15px;
        color: var(--color-text-muted);
        flex-shrink: 0;
        transition: color var(--transition-fast);
      }

      .search-input {
        flex: 1;
        min-width: 0;
        background: transparent;
        border: none;
        color: var(--color-text-primary);
        font-size: var(--font-size-sm);
        outline: none;
      }

      .search-input::placeholder {
        color: var(--color-text-muted);
      }

      .repo-count {
        font-size: var(--font-size-xs);
        font-family: var(--font-family-mono, var(--font-mono));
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
        min-height: 200px;
      }

      .section-header {
        display: flex;
        align-items: center;
        gap: 6px;
        width: 100%;
        padding: 4px var(--spacing-sm);
        margin-top: 2px;
        border: none;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--color-text-secondary);
        font-size: var(--font-size-xs);
        font-weight: var(--font-weight-semibold);
        text-align: left;
        cursor: pointer;
        user-select: none;
      }

      .section-header:hover {
        background: var(--color-bg-hover);
        color: var(--color-text-primary);
      }

      .section-count {
        margin-left: auto;
        font-weight: var(--font-weight-normal);
        color: var(--color-text-muted);
      }

      .chevron {
        width: 12px;
        height: 12px;
        color: var(--color-text-muted);
        flex-shrink: 0;
        transition: transform var(--transition-fast);
      }

      .chevron.expanded {
        transform: rotate(90deg);
      }

      .tree-row {
        display: flex;
        align-items: center;
        gap: 6px;
        min-height: 28px;
        padding: 3px var(--spacing-sm);
        padding-left: calc(var(--spacing-sm) + 8px + var(--tree-depth, 0) * 18px);
        border-radius: var(--radius-sm);
        cursor: pointer;
        transition: background var(--transition-fast);
      }

      .tree-row:hover {
        background: var(--color-bg-hover);
      }

      .tree-row.checked-row:not(.selected) {
        background: var(--color-accent-bg);
      }

      .tree-row.selected {
        background: var(--color-primary);
        color: var(--color-text-inverse);
      }

      .tree-checkbox {
        appearance: none;
        -webkit-appearance: none;
        width: 15px;
        height: 15px;
        margin: 0;
        border-radius: 4px;
        border: 1.5px solid var(--color-border-strong);
        background: var(--color-bg-primary);
        cursor: pointer;
        flex-shrink: 0;
        display: inline-grid;
        place-content: center;
        position: relative;
        transition:
          background var(--transition-fast),
          border-color var(--transition-fast);
      }

      .tree-checkbox:checked,
      .tree-checkbox:indeterminate {
        background: var(--color-primary);
        border-color: var(--color-primary);
      }

      .tree-checkbox:checked::after {
        content: '';
        width: 8px;
        height: 4.5px;
        border-left: 1.8px solid #ffffff;
        border-bottom: 1.8px solid #ffffff;
        transform: rotate(-45deg) translate(0.5px, -0.5px);
      }

      .tree-checkbox:indeterminate::after {
        content: '';
        width: 8px;
        height: 2px;
        border-radius: 1px;
        background: #ffffff;
      }

      .tree-row.selected .tree-checkbox:checked,
      .tree-row.selected .tree-checkbox:indeterminate {
        border-color: #ffffff;
      }

      .tree-icon {
        width: 15px;
        height: 15px;
        flex-shrink: 0;
      }

      .folder-icon {
        color: var(--color-accent, var(--color-primary));
      }

      .tree-row.selected .folder-icon {
        color: var(--color-text-inverse);
      }

      .repo-icon {
        color: var(--color-text-secondary);
      }

      .tree-row.selected .repo-icon {
        color: var(--color-text-inverse);
      }

      .tree-row.selected .chevron {
        color: rgba(255, 255, 255, 0.85);
      }

      .folder-name {
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
        color: var(--color-text-primary);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        flex: 1;
        min-width: 0;
      }

      .tree-row.selected .folder-name {
        color: var(--color-text-inverse);
      }

      .folder-count {
        font-size: 11px;
        color: var(--color-text-muted);
        padding: 0 6px;
        border-radius: var(--radius-full, 999px);
        background: var(--color-bg-tertiary);
        flex-shrink: 0;
      }

      .tree-row.selected .folder-count {
        background: rgba(255, 255, 255, 0.2);
        color: var(--color-text-inverse);
      }

      .repo-info {
        min-width: 0;
        flex: 1;
        display: flex;
        align-items: baseline;
        gap: var(--spacing-sm);
      }

      .repo-name {
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        flex-shrink: 0;
        max-width: 60%;
      }

      .repo-path {
        font-size: var(--font-size-xs);
        color: var(--color-text-muted);
        font-family: var(--font-family-mono, var(--font-mono));
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }

      .tree-row.selected .repo-path {
        color: rgba(255, 255, 255, 0.8);
      }

      .repo-name mark,
      .repo-path mark,
      .folder-name mark {
        background: var(--color-warning);
        color: var(--color-text-primary);
        border-radius: 2px;
        padding: 0 1px;
      }

      .tree-row.selected mark {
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
        font-size: 11px;
        padding: 1px 6px;
        border-radius: var(--radius-sm);
        border: 1px solid var(--color-border);
        color: var(--color-text-secondary);
        background: var(--color-bg-tertiary);
        white-space: nowrap;
      }

      .badge-open,
      .badge-workspace,
      .badge-parent-repo {
        background: var(--color-accent-bg);
        color: var(--color-accent, var(--color-primary));
        border-color: color-mix(in srgb, var(--color-accent, var(--color-primary)) 35%, transparent);
      }

      .badge-root-repo {
        background: var(--color-bg-tertiary);
        color: var(--color-text-secondary);
        border-color: var(--color-border-strong);
      }

      .tree-row.selected .badge {
        border-color: rgba(255, 255, 255, 0.35);
        background: rgba(255, 255, 255, 0.18);
        color: var(--color-text-inverse);
      }

      .chevron-spacer {
        width: 12px;
        height: 12px;
        flex-shrink: 0;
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
        background: var(--color-bg-tertiary);
      }

      .footer-hints {
        display: flex;
        align-items: center;
        gap: var(--spacing-md);
        flex-wrap: wrap;
      }

      .footer-hint {
        display: flex;
        align-items: center;
        gap: var(--spacing-xs);
      }

      .footer-hint kbd {
        padding: 2px 4px;
        background: var(--color-bg-secondary);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-sm);
        font-family: var(--font-family-mono, var(--font-mono));
      }

      .bulk-actions {
        display: flex;
        align-items: center;
        gap: var(--spacing-xs);
        flex-shrink: 0;
      }

      .workspace-context {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .selected-pill {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: 5px;
        background: var(--color-accent-bg);
        color: var(--color-accent, var(--color-primary));
        font-family: var(--font-family-mono, var(--font-mono));
        font-size: 11.5px;
        font-weight: var(--font-weight-semibold);
        flex-shrink: 0;
      }
    `,
  ];

  @property({ type: Boolean, reflect: true }) open = false;
  @property({ type: String }) targetWorkspaceId: string | null = null;

  @state() private rootFolders: string[] = [];
  @state() private scanCache: Record<string, CachedRootScan> = {};
  @state() private maxDepth = 4;
  @state() private defaultClonePath = '';
  @state() private recentRepositories: RecentRepository[] = [];
  @state() private openRepoKeys: Set<string> = new Set();
  @state() private activeWorkspaceId: string | null = null;
  @state() private activeWorkspaceName: string | null = null;
  @state() private activeWorkspaceRepoKeys: Set<string> = new Set();

  @state() private searchQuery = '';
  @state() private selectedIndex = 0;
  @state() private recentExpanded = true;
  @state() private reposExpanded = true;
  @state() private expandedFolders: Set<string> = new Set();
  @state() private checkedRepoKeys: Set<string> = new Set();

  @state() private treeFolders: RepoTreeFolderNode[] = [];
  @state() private treeRepos: TreeRepoLeaf[] = [];
  @state() private visibleRows: VisibleTreeRow[] = [];
  @state() private totalDiscoveredCount = 0;

  @state() private isScanning = false;
  @state() private isCancelling = false;
  @state() private scanningRoot = '';
  @state() private scanningRootIndex = 0;
  @state() private scanningRootTotal = 0;
  @state() private scanProgress: RepositoryScanProgress | null = null;
  @state() private error = '';
  @state() private isOpening = false;

  @query('.search-input') private searchInput?: HTMLInputElement;

  private repoByKey: Map<string, DiscoveredRepository> = new Map();
  private previouslyFocused: HTMLElement | null = null;
  private pointerMovedSinceOpen = false;
  private initializedExpandedRoots: Set<string> = new Set();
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
      this.checkedRepoKeys = new Set();
      this.error = '';
      this.syncStores();
    } else if (changedProps.has('targetWorkspaceId')) {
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
    this.recentRepositories = repoState.recentRepositories;

    this.openRepoKeys = new Set(
      repoState.openRepositories.map((r) => normalizeRepoPathKey(r.repository.path)),
    );

    const effectiveWsId = this.targetWorkspaceId ?? wsState.activeWorkspaceId;
    this.activeWorkspaceId = effectiveWsId;
    const activeWs = effectiveWsId
      ? wsState.workspaces.find((w) => w.id === effectiveWsId)
      : undefined;
    this.activeWorkspaceName = activeWs?.name ?? null;
    this.activeWorkspaceRepoKeys = new Set(
      (activeWs?.repositories ?? []).map((r) => normalizeRepoPathKey(r.path)),
    );

    this.rebuildTree();
  }

  private ensureFolderNode(
    parentFolders: RepoTreeFolderNode[],
    id: string,
    name: string,
    depth: number,
  ): RepoTreeFolderNode {
    let existing = parentFolders.find((f) => f.id === id);
    if (!existing) {
      existing = { id, name, depth, folders: [], repos: [], allRepoKeys: [] };
      parentFolders.push(existing);
    }
    return existing;
  }

  private rebuildTree(): void {
    const seen = new Set<string>();
    const repoByKey = new Map<string, DiscoveredRepository>();
    const rootFolderNodes: RepoTreeFolderNode[] = [];
    const rootDirectRepos: TreeRepoLeaf[] = [];
    const multipleRoots = this.rootFolders.length > 1;

    // Seed recent repos in repoByKey so bulk open works for recent-only items too.
    for (const recent of this.recentRepositories) {
      const key = normalizeRepoPathKey(recent.path);
      if (key && !repoByKey.has(key)) {
        repoByKey.set(key, { path: recent.path, name: recent.name, isBare: false });
      }
    }

    const collectedRoots: Array<{
      rootForDisplay: string;
      rootKey: string;
      entries: Array<{
        repo: DiscoveredRepository;
        repoKey: string;
        segments: string[];
        relativePath: string;
      }>;
    }> = [];

    for (const root of this.rootFolders) {
      const rootKey = normalizeRepoPathKey(root);
      const cached = this.scanCache[rootKey];
      if (!cached) continue;

      const rootForDisplay = cached.root || root;
      const entries: Array<{
        repo: DiscoveredRepository;
        repoKey: string;
        segments: string[];
        relativePath: string;
      }> = [];

      for (const repo of cached.repositories) {
        const repoKey = normalizeRepoPathKey(repo.path);
        if (!repoKey || repoKey === '.git' || repoKey.endsWith('/.git') || seen.has(repoKey)) {
          continue;
        }
        seen.add(repoKey);
        repoByKey.set(repoKey, repo);

        const { segments, relativePath } = computeRelativeSegments(
          rootForDisplay,
          repo.path,
          repo.name,
        );
        entries.push({ repo, repoKey, segments, relativePath });
      }

      collectedRoots.push({ rootForDisplay, rootKey, entries });
    }

    // Identify repositories that also contain other discovered repositories
    // so they render once as expandable repo-folders instead of duplicate rows.
    const allDiscoveredKeys = Array.from(seen);
    const parentRepoKeys = new Set<string>();
    for (const key of allDiscoveredKeys) {
      const prefix = key.endsWith('/') ? key : `${key}/`;
      if (allDiscoveredKeys.some((other) => other !== key && other.startsWith(prefix))) {
        parentRepoKeys.add(key);
      }
    }

    for (const { rootForDisplay, rootKey, entries } of collectedRoots) {
      let rootNode: RepoTreeFolderNode | null = null;
      let baseFolders = rootFolderNodes;
      let baseRepos = rootDirectRepos;
      let baseDepth = 0;
      let idPrefix = `${rootKey}::`;

      if (multipleRoots || (this.rootFolders.length === 1 && parentRepoKeys.has(rootKey))) {
        const rootNodeId = `root::${rootKey}`;
        rootNode = this.ensureFolderNode(
          rootFolderNodes,
          rootNodeId,
          folderName(rootForDisplay),
          0,
        );
        if (!this.initializedExpandedRoots.has(rootNodeId)) {
          this.initializedExpandedRoots.add(rootNodeId);
          this.expandedFolders = new Set([...this.expandedFolders, rootNodeId]);
        }
        baseFolders = rootNode.folders;
        baseRepos = rootNode.repos;
        baseDepth = 1;
        idPrefix = `${rootNodeId}/`;
      }

      for (const { repo, repoKey, segments, relativePath } of entries) {
        if (segments.length === 0) {
          const leaf: TreeRepoLeaf = { repo, repoKey, relativePath, ancestorPath: '' };
          if (rootNode) {
            rootNode.selfRepo = leaf;
          } else {
            baseRepos.push(leaf);
          }
          continue;
        }

        if (parentRepoKeys.has(repoKey)) {
          let currentFolders = baseFolders;
          let currentNode: RepoTreeFolderNode | null = null;
          let pathId = idPrefix;

          for (let i = 0; i < segments.length; i++) {
            const segment = segments[i];
            pathId += `${segment.toLowerCase()}/`;
            currentNode = this.ensureFolderNode(currentFolders, pathId, segment, baseDepth + i);
            currentFolders = currentNode.folders;
          }

          if (currentNode) {
            currentNode.selfRepo = {
              repo,
              repoKey,
              relativePath,
              ancestorPath: segments.slice(0, -1).join(' / '),
            };
          }
          continue;
        }

        const folderSegments = segments.slice(0, -1);
        const leaf: TreeRepoLeaf = {
          repo,
          repoKey,
          relativePath,
          ancestorPath: folderSegments.join(' / '),
        };

        if (folderSegments.length === 0) {
          baseRepos.push(leaf);
          continue;
        }

        let currentFolders = baseFolders;
        let currentNode: RepoTreeFolderNode | null = null;
        let pathId = idPrefix;

        for (let i = 0; i < folderSegments.length; i++) {
          const segment = folderSegments[i];
          pathId += `${segment.toLowerCase()}/`;
          currentNode = this.ensureFolderNode(currentFolders, pathId, segment, baseDepth + i);
          currentFolders = currentNode.folders;
        }

        currentNode?.repos.push(leaf);
      }
    }

    for (const folder of rootFolderNodes) {
      finalizeFolderNode(folder);
    }
    rootFolderNodes.sort((a, b) =>
      a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }),
    );
    rootDirectRepos.sort((a, b) =>
      a.repo.name.localeCompare(b.repo.name, undefined, { sensitivity: 'base' }),
    );

    this.repoByKey = repoByKey;
    this.totalDiscoveredCount = seen.size;

    const queryLower = this.searchQuery.trim().toLowerCase();
    let displayFolders = rootFolderNodes;
    let displayRepos = rootDirectRepos;

    if (queryLower) {
      displayFolders = rootFolderNodes
        .map((folder) => filterFolderNode(folder, queryLower, false))
        .filter((f): f is RepoTreeFolderNode => f !== null);
      displayRepos = rootDirectRepos.filter(
        (leaf) =>
          fuzzyScore(leaf.repo.name, queryLower) > 0 ||
          fuzzyScore(leaf.relativePath, queryLower) > 0,
      );
    }

    this.treeFolders = displayFolders;
    this.treeRepos = displayRepos;

    // Prune checked keys that no longer exist in any root or recent list.
    if (this.checkedRepoKeys.size > 0) {
      const validChecked = new Set<string>();
      for (const key of this.checkedRepoKeys) {
        if (repoByKey.has(key)) validChecked.add(key);
      }
      if (validChecked.size !== this.checkedRepoKeys.size) {
        this.checkedRepoKeys = validChecked;
      }
    }

    this.rebuildVisibleRows(Boolean(queryLower));
  }

  private rebuildVisibleRows(isSearching: boolean): void {
    const rows: VisibleTreeRow[] = [];

    if (!isSearching && this.recentExpanded && this.recentRepositories.length > 0) {
      for (const recent of this.recentRepositories) {
        const repoKey = normalizeRepoPathKey(recent.path);
        if (!repoKey) continue;
        rows.push({
          kind: 'recent',
          id: `recent::${repoKey}`,
          repo: this.repoByKey.get(repoKey) ?? {
            path: recent.path,
            name: recent.name,
            isBare: false,
          },
          repoKey,
          depth: 0,
        });
      }
    }

    if (this.reposExpanded || isSearching) {
      const walkFolder = (folder: RepoTreeFolderNode, parentId: string | null): void => {
        const expanded = isSearching || this.expandedFolders.has(folder.id);
        rows.push({
          kind: 'folder',
          id: folder.id,
          folder,
          parentId,
          expanded,
          depth: folder.depth,
        });
        if (!expanded) return;
        if (folder.selfRepo) {
          rows.push({
            kind: 'repo',
            id: `repo::${folder.selfRepo.repoKey}`,
            leaf: folder.selfRepo,
            parentId: folder.id,
            depth: folder.depth + 1,
            isSelfRepo: true,
          });
        }
        for (const child of folder.folders) {
          walkFolder(child, folder.id);
        }
        for (const leaf of folder.repos) {
          rows.push({
            kind: 'repo',
            id: `repo::${leaf.repoKey}`,
            leaf,
            parentId: folder.id,
            depth: folder.depth + 1,
          });
        }
      };

      for (const folder of this.treeFolders) {
        walkFolder(folder, null);
      }
      for (const leaf of this.treeRepos) {
        rows.push({
          kind: 'repo',
          id: `repo::${leaf.repoKey}`,
          leaf,
          parentId: null,
          depth: 0,
        });
      }
    }

    this.visibleRows = rows;
    if (rows.length === 0) {
      this.selectedIndex = 0;
    } else if (this.selectedIndex >= rows.length) {
      this.selectedIndex = rows.length - 1;
    }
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
    this.initializedExpandedRoots.delete(`root::${removedKey}`);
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
    this.rebuildTree();
  }

  private toggleRecentSection(): void {
    this.recentExpanded = !this.recentExpanded;
    this.rebuildVisibleRows(Boolean(this.searchQuery.trim()));
  }

  private toggleReposSection(): void {
    this.reposExpanded = !this.reposExpanded;
    this.rebuildVisibleRows(Boolean(this.searchQuery.trim()));
  }

  private toggleFolderExpanded(folderId: string): void {
    const next = new Set(this.expandedFolders);
    if (next.has(folderId)) {
      next.delete(folderId);
    } else {
      next.add(folderId);
    }
    this.expandedFolders = next;
    this.rebuildVisibleRows(Boolean(this.searchQuery.trim()));
  }

  private setFolderExpanded(folderId: string, expand: boolean): void {
    const currentlyExpanded = this.expandedFolders.has(folderId);
    if (currentlyExpanded === expand) return;
    const next = new Set(this.expandedFolders);
    if (expand) {
      next.add(folderId);
    } else {
      next.delete(folderId);
    }
    this.expandedFolders = next;
    this.rebuildVisibleRows(Boolean(this.searchQuery.trim()));
  }

  private toggleRepoChecked(repoKey: string): void {
    const next = new Set(this.checkedRepoKeys);
    if (next.has(repoKey)) {
      next.delete(repoKey);
    } else {
      next.add(repoKey);
    }
    this.checkedRepoKeys = next;
  }

  private toggleFolderChecked(folder: RepoTreeFolderNode): void {
    const next = new Set(this.checkedRepoKeys);
    const allChecked =
      folder.allRepoKeys.length > 0 && folder.allRepoKeys.every((key) => next.has(key));
    if (allChecked) {
      for (const key of folder.allRepoKeys) {
        next.delete(key);
      }
    } else {
      for (const key of folder.allRepoKeys) {
        next.add(key);
      }
    }
    this.checkedRepoKeys = next;
  }

  private clearCheckedRepos(): void {
    this.checkedRepoKeys = new Set();
  }

  private handleSearchKeyDown(e: KeyboardEvent): void {
    const row = this.visibleRows[this.selectedIndex];

    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (this.visibleRows.length > 0) {
          this.selectedIndex = Math.min(this.selectedIndex + 1, this.visibleRows.length - 1);
          this.scrollSelectedIntoView();
        }
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (this.visibleRows.length > 0) {
          this.selectedIndex = Math.max(this.selectedIndex - 1, 0);
          this.scrollSelectedIntoView();
        }
        break;
      case 'ArrowRight':
        if (row?.kind === 'folder' && !row.expanded) {
          e.preventDefault();
          this.setFolderExpanded(row.folder.id, true);
        }
        break;
      case 'ArrowLeft':
        if (row?.kind === 'folder' && row.expanded && !this.searchQuery.trim()) {
          e.preventDefault();
          this.setFolderExpanded(row.folder.id, false);
        } else if (row && (row.kind === 'folder' || row.kind === 'repo') && row.parentId) {
          const parentIdx = this.visibleRows.findIndex(
            (r) => r.kind === 'folder' && r.folder.id === row.parentId,
          );
          if (parentIdx >= 0) {
            e.preventDefault();
            this.selectedIndex = parentIdx;
            this.scrollSelectedIntoView();
          }
        }
        break;
      case 'Home':
        if (this.visibleRows.length > 0) {
          e.preventDefault();
          this.selectedIndex = 0;
          this.scrollSelectedIntoView();
        }
        break;
      case 'End':
        if (this.visibleRows.length > 0) {
          e.preventDefault();
          this.selectedIndex = this.visibleRows.length - 1;
          this.scrollSelectedIntoView();
        }
        break;
      case 'Enter':
        e.preventDefault();
        if (row?.kind === 'folder') {
          this.toggleFolderExpanded(row.folder.id);
        } else if (row?.kind === 'repo') {
          void this.handleSelectRepo(row.leaf.repo);
        } else if (row?.kind === 'recent') {
          void this.handleSelectRepo(row.repo);
        }
        break;
      case 'Escape':
        if (!isTopOverlay(this)) return;
        e.preventDefault();
        this.close();
        break;
    }
  }

  private scrollSelectedIntoView(): void {
    void this.updateComplete.then(() => {
      const selected = this.shadowRoot?.querySelector('.tree-row.selected');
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
    const row = this.visibleRows[index];
    if (!row) return;
    if (row.kind === 'folder') {
      this.toggleFolderExpanded(row.folder.id);
    } else if (row.kind === 'repo') {
      void this.handleSelectRepo(row.leaf.repo);
    } else if (row.kind === 'recent') {
      void this.handleSelectRepo(row.repo);
    }
  }

  private async openAndMaybePersistToWorkspace(
    repo: DiscoveredRepository,
  ): Promise<{ opened: boolean; alreadyOpen: boolean; error?: string; workspaceWarn?: string }> {
    const outcome = await openRepositoryPath(repo.path);
    if (outcome.status === 'error') {
      return { opened: false, alreadyOpen: false, error: outcome.message ?? 'Failed to open repository' };
    }

    let workspaceWarn: string | undefined;
    const wsState = workspaceStore.getState();
    const activeWorkspaceId = wsState.activeWorkspaceId;
    if (activeWorkspaceId !== null) {
      const activeWs = wsState.workspaces.find((w) => w.id === activeWorkspaceId);
      const repoKey = normalizeRepoPathKey(repo.path);
      const alreadyInWorkspace =
        activeWs?.repositories.some((r) => normalizeRepoPathKey(r.path) === repoKey) ?? false;

      if (!alreadyInWorkspace) {
        const addResult = await addRepositoryToWorkspace(activeWorkspaceId, repo.path, repo.name);
        if (addResult.success && addResult.data) {
          workspaceStore.getState().addOrUpdateWorkspace(addResult.data);
        } else {
          workspaceWarn =
            addResult.error?.message ??
            'Opened repository, but failed to add it to the active workspace';
        }
      }
    }

    return {
      opened: outcome.status === 'opened',
      alreadyOpen: outcome.status === 'already-open',
      workspaceWarn,
    };
  }

  private async addRepoToTargetWorkspace(
    targetWorkspaceId: string,
    repo: DiscoveredRepository,
  ): Promise<{ added: boolean; alreadyInWorkspace: boolean; error?: string }> {
    const wsState = workspaceStore.getState();
    const targetWs = wsState.workspaces.find((w) => w.id === targetWorkspaceId);
    const repoKey = normalizeRepoPathKey(repo.path);
    const alreadyInWorkspace =
      targetWs?.repositories.some((r) => normalizeRepoPathKey(r.path) === repoKey) ?? false;

    if (alreadyInWorkspace) {
      return { added: false, alreadyInWorkspace: true };
    }

    const addResult = await addRepositoryToWorkspace(targetWorkspaceId, repo.path, repo.name);
    if (addResult.success && addResult.data) {
      workspaceStore.getState().addOrUpdateWorkspace(addResult.data);
      return { added: true, alreadyInWorkspace: false };
    }
    return {
      added: false,
      alreadyInWorkspace: false,
      error: addResult.error?.message ?? 'Failed to add repository to workspace',
    };
  }

  private async handleSelectRepo(repo: DiscoveredRepository): Promise<void> {
    if (this.isOpening) return;
    this.isOpening = true;
    this.error = '';

    try {
      if (this.targetWorkspaceId) {
        const result = await this.addRepoToTargetWorkspace(this.targetWorkspaceId, repo);
        if (result.error) {
          this.error = result.error;
          showToast(result.error, 'error');
          return;
        }
        const wsName = this.activeWorkspaceName ?? 'workspace';
        this.dispatchEvent(
          new CustomEvent('workspace-repos-added', {
            detail: { workspaceId: this.targetWorkspaceId, addedCount: result.added ? 1 : 0 },
            bubbles: true,
            composed: true,
          }),
        );
        showToast(
          result.added
            ? `Added ${repo.name} to "${wsName}"`
            : `${repo.name} is already in "${wsName}"`,
          result.added ? 'success' : 'info',
        );
        this.close();
        return;
      }

      const result = await this.openAndMaybePersistToWorkspace(repo);
      if (result.error) {
        this.error = result.error;
        showToast(result.error, 'error');
        return;
      }
      if (result.workspaceWarn) {
        showToast(result.workspaceWarn, 'warning');
      }
      this.close();
    } finally {
      this.isOpening = false;
    }
  }

  private async handleOpenCheckedRepos(): Promise<void> {
    if (this.isOpening || this.checkedRepoKeys.size === 0) return;

    const repos: DiscoveredRepository[] = [];
    for (const key of this.checkedRepoKeys) {
      const repo = this.repoByKey.get(key);
      if (repo) repos.push(repo);
    }
    if (repos.length === 0) return;

    this.isOpening = true;
    this.error = '';

    if (this.targetWorkspaceId) {
      const targetId = this.targetWorkspaceId;
      const wsName = this.activeWorkspaceName ?? 'workspace';
      let added = 0;
      let alreadyInWorkspace = 0;
      const failures: string[] = [];

      try {
        for (const repo of repos) {
          const result = await this.addRepoToTargetWorkspace(targetId, repo);
          if (result.error) {
            failures.push(`${repo.name}: ${result.error}`);
          } else if (result.added) {
            added++;
          } else if (result.alreadyInWorkspace) {
            alreadyInWorkspace++;
          }
        }
      } finally {
        this.isOpening = false;
      }

      if (added > 0) {
        this.dispatchEvent(
          new CustomEvent('workspace-repos-added', {
            detail: { workspaceId: targetId, addedCount: added },
            bubbles: true,
            composed: true,
          }),
        );
      }

      if (failures.length > 0) {
        this.error =
          failures.length === 1
            ? `Could not add ${failures[0]}`
            : `Could not add ${failures.length} of ${repos.length} repositories: ${failures.join('; ')}`;
        showToast(
          added > 0
            ? `Added ${added} of ${repos.length} repositories to "${wsName}"`
            : `Could not add selected repositories to "${wsName}"`,
          added > 0 ? 'warning' : 'error',
        );
        return;
      }

      if (added > 0) {
        showToast(
          added === 1
            ? `Added 1 repository to "${wsName}"`
            : `Added ${added} repositories to "${wsName}"`,
          'success',
        );
      } else if (alreadyInWorkspace > 0) {
        showToast(
          alreadyInWorkspace === 1
            ? `That repository is already in "${wsName}"`
            : `Those ${alreadyInWorkspace} repositories are already in "${wsName}"`,
          'info',
        );
      }

      this.checkedRepoKeys = new Set();
      this.close();
      return;
    }

    let opened = 0;
    let alreadyOpen = 0;
    const failures: string[] = [];
    const workspaceWarnings: string[] = [];

    try {
      for (const repo of repos) {
        const result = await this.openAndMaybePersistToWorkspace(repo);
        if (result.error) {
          failures.push(`${repo.name}: ${result.error}`);
        } else {
          if (result.opened) opened++;
          if (result.alreadyOpen) alreadyOpen++;
          if (result.workspaceWarn) workspaceWarnings.push(`${repo.name}: ${result.workspaceWarn}`);
        }
      }
    } finally {
      this.isOpening = false;
    }

    if (failures.length > 0) {
      this.error =
        failures.length === 1
          ? `Could not open ${failures[0]}`
          : `Could not open ${failures.length} of ${repos.length} repositories: ${failures.join('; ')}`;
      showToast(
        opened > 0
          ? `Opened ${opened} of ${repos.length} repositories`
          : 'Could not open the selected repositories',
        opened > 0 ? 'warning' : 'error',
      );
      return;
    }

    if (workspaceWarnings.length > 0) {
      showToast(
        `Opened ${opened + alreadyOpen} repositories (${workspaceWarnings.length} failed to save to workspace)`,
        'warning',
      );
    } else if (opened > 0) {
      const wsSuffix = this.activeWorkspaceName ? ` into "${this.activeWorkspaceName}"` : '';
      showToast(
        opened === 1
          ? `Opened 1 repository${wsSuffix}`
          : `Opened ${opened} repositories${wsSuffix}`,
        'success',
      );
    } else if (alreadyOpen > 0) {
      showToast(
        alreadyOpen === 1
          ? 'That repository is already open'
          : `${alreadyOpen} repositories are already open`,
        'info',
      );
    }

    this.checkedRepoKeys = new Set();
    this.close();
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

  private renderChevron(expanded: boolean) {
    return html`
      <svg
        class="chevron ${expanded ? 'expanded' : ''}"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <polyline points="9 18 15 12 9 6"></polyline>
      </svg>
    `;
  }

  private renderFolderIcon(expanded: boolean) {
    if (expanded) {
      return html`
        <svg class="tree-icon folder-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <path d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v1H4.5L2 18V6z"></path>
          <path d="M3.2 19.5 5.4 11h16.4l-2.2 8.5a1.5 1.5 0 0 1-1.45 1.1H4.65a1.5 1.5 0 0 1-1.45-1.1z" opacity="0.88"></path>
        </svg>
      `;
    }
    return html`
      <svg class="tree-icon folder-icon" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M2 6a2 2 0 0 1 2-2h5l2 2h9a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6z"></path>
      </svg>
    `;
  }

  private renderRepoIcon() {
    return html`
      <svg
        class="tree-icon repo-icon"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        stroke-width="1.75"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
      >
        <path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"></path>
        <path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"></path>
      </svg>
    `;
  }

  private renderBadges(repo: DiscoveredRepository, repoKey: string, isSelfRepo = false) {
    const isOpen = this.openRepoKeys.has(repoKey);
    const inWorkspace =
      this.activeWorkspaceId !== null && this.activeWorkspaceRepoKeys.has(repoKey);
    return html`
      <div class="badges">
        ${isSelfRepo ? html`<span class="badge badge-root-repo">root</span>` : nothing}
        ${repo.isBare ? html`<span class="badge badge-bare">bare</span>` : nothing}
        ${isOpen ? html`<span class="badge badge-open">open</span>` : nothing}
        ${inWorkspace ? html`<span class="badge badge-workspace">in workspace</span>` : nothing}
      </div>
    `;
  }

  private renderRow(row: VisibleTreeRow, index: number, queryText: string) {
    const selected = index === this.selectedIndex;

    if (row.kind === 'folder') {
      const { folder, expanded, depth } = row;
      const total = folder.allRepoKeys.length;
      const checkedCount = folder.allRepoKeys.reduce(
        (acc, key) => acc + (this.checkedRepoKeys.has(key) ? 1 : 0),
        0,
      );
      const allChecked = total > 0 && checkedCount === total;
      const indeterminate = checkedCount > 0 && checkedCount < total;
      const highlightedFolder = highlightMatch(folder.name, queryText);
      // SAFETY: innerHTML is safe — highlightMatch() escapes all text before <mark>.

      return html`
        <div
          class="tree-row folder-row ${allChecked ? 'checked-row' : ''} ${selected ? 'selected' : ''}"
          style="--tree-depth: ${depth};"
          role="treeitem"
          aria-expanded=${expanded}
          aria-selected=${selected}
          @click=${() => this.handleRowClick(index)}
          @mouseenter=${() => this.handleRowHover(index)}
          @mousemove=${() => this.handleRowMove(index)}
        >
          ${this.renderChevron(expanded)}
          <input
            type="checkbox"
            class="tree-checkbox folder-checkbox"
            .checked=${allChecked}
            .indeterminate=${indeterminate}
            aria-label="Select all repositories in ${folder.name}"
            @click=${(e: MouseEvent) => e.stopPropagation()}
            @change=${() => this.toggleFolderChecked(folder)}
          />
          ${this.renderFolderIcon(expanded)}
          <span class="folder-name" .innerHTML=${highlightedFolder}></span>
          ${folder.selfRepo ? html`<span class="badge badge-parent-repo">repo</span>` : nothing}
          <span class="folder-count">${total}</span>
        </div>
      `;
    }

    const repo = row.kind === 'recent' ? row.repo : row.leaf.repo;
    const repoKey = row.kind === 'recent' ? row.repoKey : row.leaf.repoKey;
    const pathText = row.kind === 'recent' ? repo.path : row.leaf.relativePath;
    const checked = this.checkedRepoKeys.has(repoKey);
    const highlightedName = highlightMatch(repo.name, queryText);
    const highlightedPath = highlightMatch(pathText, queryText);
    // SAFETY: innerHTML is safe — highlightMatch() escapes all text before <mark>.

    return html`
      <div
        class="tree-row repo-item ${row.kind === 'recent' ? 'recent-item' : ''} ${checked ? 'checked-row' : ''} ${selected ? 'selected' : ''}"
        style="--tree-depth: ${row.depth};"
        role="option"
        aria-selected=${selected}
        title=${repo.path}
        @click=${() => this.handleRowClick(index)}
        @mouseenter=${() => this.handleRowHover(index)}
        @mousemove=${() => this.handleRowMove(index)}
      >
        <span class="chevron-spacer" aria-hidden="true"></span>
        <input
          type="checkbox"
          class="tree-checkbox repo-checkbox"
          .checked=${checked}
          aria-label="Select ${repo.name}"
          @click=${(e: MouseEvent) => e.stopPropagation()}
          @change=${() => this.toggleRepoChecked(repoKey)}
        />
        ${this.renderRepoIcon()}
        <div class="repo-info">
          <div class="repo-name" .innerHTML=${highlightedName}></div>
          <div class="repo-path" .innerHTML=${highlightedPath}></div>
        </div>
        ${this.renderBadges(repo, repoKey, row.kind === 'repo' && Boolean(row.isSelfRepo))}
      </div>
    `;
  }

  private renderResults() {
    const queryText = this.searchQuery.trim();
    const isSearching = queryText.length > 0;

    if (this.rootFolders.length === 0 && (this.recentRepositories.length === 0 || isSearching)) {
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

    const recentRows = this.visibleRows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => row.kind === 'recent');
    const repoRows = this.visibleRows
      .map((row, index) => ({ row, index }))
      .filter(({ row }) => row.kind !== 'recent');

    const hasRepoMatches = this.treeFolders.length > 0 || this.treeRepos.length > 0;

    return html`
      ${!isSearching && this.recentRepositories.length > 0
        ? html`
            <button
              class="section-header section-recent"
              type="button"
              aria-expanded=${this.recentExpanded}
              @click=${this.toggleRecentSection}
            >
              ${this.renderChevron(this.recentExpanded)}
              <span>Recent</span>
              <span class="section-count">${this.recentRepositories.length}</span>
            </button>
            ${recentRows.map(({ row, index }) => this.renderRow(row, index, queryText))}
          `
        : nothing}

      ${this.rootFolders.length > 0
        ? html`
            <button
              class="section-header section-repositories"
              type="button"
              aria-expanded=${this.reposExpanded || isSearching}
              @click=${this.toggleReposSection}
            >
              ${this.renderChevron(this.reposExpanded || isSearching)}
              <span>Repositories</span>
              <span class="section-count">${this.totalDiscoveredCount}</span>
            </button>
            ${hasRepoMatches
              ? repoRows.map(({ row, index }) => this.renderRow(row, index, queryText))
              : this.isScanning
                ? html`<div class="empty-matches">Scanning for repositories…</div>`
                : isSearching
                  ? html`<div class="empty-matches">No matching repositories</div>`
                  : html`<div class="empty-matches">No Git repositories found in saved root folders</div>`}
          `
        : html`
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
          `}
    `;
  }

  render() {
    const truncated = this.hasTruncatedCache();
    const rootSuffix =
      this.scanningRootTotal > 1
        ? ` (${this.scanningRootIndex}/${this.scanningRootTotal})`
        : '';
    const checkedCount = this.checkedRepoKeys.size;
    const bulkLabel = this.activeWorkspaceName
      ? this.isOpening
        ? 'Adding…'
        : `Add ${checkedCount} to "${this.activeWorkspaceName}"`
      : this.isOpening
        ? 'Opening…'
        : `Open Selected (${checkedCount})`;

    return html`
      <div class="overlay" @click=${this.handleOverlayClick}></div>
      <div class="dialog" role="dialog" aria-modal="true" aria-label="Repository Manager">
        <div class="modal-header">
          <div class="modal-title-group">
            <svg
              class="modal-header-icon"
              viewBox="0 0 16 16"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.3 1.5h4.7A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z"></path>
            </svg>
            <span class="modal-title">${this.targetWorkspaceId
              ? this.activeWorkspaceName
                ? `Add Repositories to ${this.activeWorkspaceName}`
                : 'Add Repositories to Workspace'
              : 'Repository Manager'}</span>
            ${this.targetWorkspaceId ? nothing : html`<kbd class="header-kbd">Ctrl+T</kbd>`}
          </div>
          <button
            class="modal-close-btn"
            type="button"
            aria-label="Close Repository Manager"
            title="Close (Esc)"
            @click=${() => this.close()}
          >
            <svg
              viewBox="0 0 12 12"
              fill="none"
              stroke="currentColor"
              stroke-width="1.5"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="m2.5 2.5 7 7m0-7-7 7"></path>
            </svg>
          </button>
        </div>

        <div class="search-container">
          <div class="search-box">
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
                  ${this.totalDiscoveredCount}
                  ${this.totalDiscoveredCount === 1 ? 'repo' : 'repos'}
                </span>`
              : nothing}
          </div>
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

        <div class="results" id="repo-manager-results" role="tree">
          ${this.renderResults()}
        </div>

        <div class="footer">
          ${checkedCount > 0
            ? html`
                <span class="workspace-context">
                  <span class="selected-pill">${checkedCount} selected</span>
                  ${this.activeWorkspaceName
                    ? ` Ready to add to "${this.activeWorkspaceName}"`
                    : ` ${checkedCount === 1 ? 'repository' : 'repositories'} ready to open`}
                </span>
                <div class="bulk-actions">
                  <button
                    class="action-btn"
                    type="button"
                    ?disabled=${this.isOpening}
                    @click=${this.clearCheckedRepos}
                  >
                    Clear
                  </button>
                  <button
                    class="action-btn primary bulk-open-btn"
                    type="button"
                    ?disabled=${this.isOpening}
                    @click=${this.handleOpenCheckedRepos}
                  >
                    ${bulkLabel}
                  </button>
                </div>
              `
            : html`
                <div class="footer-hints">
                  <span class="footer-hint"><kbd>↑↓</kbd> navigate</span>
                  <span class="footer-hint"><kbd>←→</kbd> fold</span>
                  <span class="footer-hint"><kbd>↵</kbd> open</span>
                  <span class="footer-hint"><kbd>esc</kbd> close</span>
                </div>
                ${this.activeWorkspaceName
                  ? html`<span class="workspace-context">
                      ${this.targetWorkspaceId
                        ? `Adding to "${this.activeWorkspaceName}"`
                        : `Adds to workspace: ${this.activeWorkspaceName}`}
                    </span>`
                  : nothing}
              `}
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
