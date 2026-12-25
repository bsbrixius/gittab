/**
 * Quick Workspace Switcher Component
 * Palette-style fuzzy picker for switching between "All" and saved workspaces (Ctrl+K)
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, property, state, query } from 'lit/decorators.js';
import { sharedStyles } from '../../styles/shared-styles.ts';
import { workspaceStore } from '../../stores/workspace.store.ts';
import { repositoryStore } from '../../stores/repository.store.ts';
import {
  DEFAULT_WORKSPACE_COLOR,
  switchToWorkspace,
} from '../../services/workspace.service.ts';
import { showToast } from '../../services/notification.service.ts';
import { fuzzyScore, highlightMatch } from '../../utils/fuzzy-search.ts';
import { pushOverlay, removeOverlay, isTopOverlay } from '../../utils/overlay-stack.ts';
import {
  renderAllWorkspacesIcon,
  renderCheckIcon,
  renderManageWorkspacesIcon,
} from '../common/gittab-icons.ts';
import type { Workspace } from '../../types/git.types.ts';

interface SwitcherEntry {
  id: string;
  workspace: Workspace | null;
  name: string;
  description: string;
  color: string | null;
  repoCount: number;
  shortcut: string | null;
  isActive: boolean;
}

@customElement('gn-workspace-switcher')
export class GnWorkspaceSwitcher extends LitElement {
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
        padding-top: 15vh;
      }

      .overlay {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        background: rgba(0, 0, 0, 0.5);
        backdrop-filter: blur(2px);
      }

      .palette {
        position: relative;
        display: flex;
        flex-direction: column;
        width: 100%;
        max-width: 560px;
        max-height: 60vh;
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
        width: 20px;
        height: 20px;
        color: var(--color-text-muted);
        flex-shrink: 0;
      }

      .search-input {
        flex: 1;
        background: transparent;
        border: none;
        color: var(--color-text-primary);
        font-size: var(--font-size-md);
        outline: none;
      }

      .search-input::placeholder {
        color: var(--color-text-muted);
      }

      .results {
        flex: 1;
        overflow-y: auto;
        padding: var(--spacing-xs);
      }

      .workspace-item {
        display: flex;
        align-items: center;
        gap: var(--spacing-sm);
        padding: var(--spacing-sm) var(--spacing-md);
        border-radius: var(--radius-md);
        cursor: pointer;
        transition: background var(--transition-fast);
      }

      .workspace-item:hover {
        background: var(--color-bg-hover);
      }

      .workspace-item.selected {
        background: var(--color-primary);
        color: var(--color-text-inverse);
      }

      .workspace-leading {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        flex-shrink: 0;
      }

      .workspace-all-icon {
        width: 16px;
        height: 16px;
        opacity: 0.8;
      }

      .workspace-color-dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        flex-shrink: 0;
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.22);
      }

      .workspace-item.selected .workspace-color-dot {
        box-shadow: 0 0 0 1.5px rgba(255, 255, 255, 0.65);
      }

      .workspace-info {
        flex: 1;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }

      .workspace-name {
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .workspace-description {
        font-size: var(--font-size-xs);
        color: var(--color-text-muted);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .workspace-item.selected .workspace-description {
        color: rgba(255, 255, 255, 0.8);
      }

      .workspace-name mark,
      .workspace-description mark {
        background: var(--color-warning);
        color: var(--color-text-primary);
        border-radius: 2px;
        padding: 0 1px;
      }

      .workspace-item.selected .workspace-name mark,
      .workspace-item.selected .workspace-description mark {
        background: rgba(255, 255, 255, 0.3);
        color: inherit;
      }

      .workspace-meta {
        display: flex;
        align-items: center;
        gap: var(--spacing-sm);
        flex-shrink: 0;
      }

      .workspace-count {
        font-size: var(--font-size-xs);
        color: var(--color-text-muted);
        white-space: nowrap;
      }

      .workspace-item.selected .workspace-count {
        color: rgba(255, 255, 255, 0.85);
      }

      .workspace-active-check {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: var(--color-primary);
      }

      .workspace-item.selected .workspace-active-check {
        color: var(--color-text-inverse);
      }

      .check-icon {
        width: 15px;
        height: 15px;
      }

      .workspace-shortcut {
        font-size: var(--font-size-xs);
        padding: 2px 6px;
        background: var(--color-bg-tertiary);
        border-radius: var(--radius-sm);
        color: var(--color-text-muted);
        font-family: var(--font-mono);
      }

      .workspace-item.selected .workspace-shortcut {
        background: rgba(255, 255, 255, 0.2);
        color: var(--color-text-inverse);
      }

      .empty {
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

      .footer-hint kbd,
      .manage-btn kbd {
        padding: 2px 4px;
        background: var(--color-bg-tertiary);
        border-radius: var(--radius-sm);
        font-family: var(--font-mono);
        font-size: 11px;
      }

      .manage-btn {
        display: inline-flex;
        align-items: center;
        gap: var(--spacing-xs);
        padding: 4px 8px;
        border: 1px solid transparent;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--color-text-secondary);
        font-size: var(--font-size-xs);
        cursor: pointer;
        transition: background var(--transition-fast), color var(--transition-fast), border-color var(--transition-fast);
      }

      .manage-btn:hover {
        background: var(--color-bg-hover);
        border-color: var(--color-border);
        color: var(--color-text-primary);
      }

      .manage-icon {
        width: 13px;
        height: 13px;
        flex-shrink: 0;
      }
    `,
  ];

  @property({ type: Boolean, reflect: true }) open = false;

  @state() private workspaces: Workspace[] = [];
  @state() private activeWorkspaceId: string | null = null;
  @state() private openRepoCount = 0;
  @state() private searchQuery = '';
  @state() private selectedIndex = 0;

  @query('.search-input') private searchInput!: HTMLInputElement;

  /** Focus owner at open time, restored on close. */
  private previouslyFocused: HTMLElement | null = null;

  /**
   * False until a real pointer movement lands on the list after open,
   * preventing synthetic Chromium boundary mouseenter events under a
   * parked cursor from hijacking the selection.
   */
  private pointerMovedSinceOpen = false;

  private unsubscribeWorkspaces?: () => void;
  private unsubscribeRepositories?: () => void;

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

    const wsState = workspaceStore.getState();
    this.workspaces = wsState.workspaces;
    this.activeWorkspaceId = wsState.activeWorkspaceId;
    this.unsubscribeWorkspaces = workspaceStore.subscribe((state) => {
      this.workspaces = state.workspaces;
      this.activeWorkspaceId = state.activeWorkspaceId;
    });

    this.openRepoCount = repositoryStore.getState().openRepositories.length;
    this.unsubscribeRepositories = repositoryStore.subscribe((state) => {
      this.openRepoCount = state.openRepositories.length;
    });
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    document.removeEventListener('keydown', this.handleDocumentKeyDown);
    this.unsubscribeWorkspaces?.();
    this.unsubscribeRepositories?.();
    removeOverlay(this);
  }

  willUpdate(changedProps: Map<string, unknown>): void {
    if (changedProps.has('open') && this.open) {
      this.searchQuery = '';
      this.selectedIndex = 0;
    }
    if (changedProps.has('workspaces') || changedProps.has('searchQuery')) {
      const count = this.getFilteredEntries().length;
      if (count === 0) {
        this.selectedIndex = 0;
      } else if (this.selectedIndex >= count) {
        this.selectedIndex = count - 1;
      }
    }
  }

  updated(changedProps: Map<string, unknown>): void {
    if (changedProps.has('open')) {
      if (this.open) {
        pushOverlay(this);
        this.previouslyFocused = document.activeElement as HTMLElement | null;
        this.pointerMovedSinceOpen = false;
        requestAnimationFrame(() => {
          this.focusSearch();
        });
      } else {
        removeOverlay(this);
        this.searchInput?.blur();
        const restore = this.previouslyFocused;
        this.previouslyFocused = null;
        if (restore && restore.isConnected) {
          restore.focus();
        }
      }
    }
  }

  public focusSearch(): void {
    this.searchInput?.focus();
  }

  public close(): void {
    this.open = false;
    this.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
  }

  private getAllEntries(): SwitcherEntry[] {
    const allEntry: SwitcherEntry = {
      id: '__all__',
      workspace: null,
      name: 'All',
      description: '',
      color: null,
      repoCount: this.openRepoCount,
      shortcut: 'Alt+0',
      isActive: this.activeWorkspaceId === null,
    };

    const workspaceEntries: SwitcherEntry[] = this.workspaces.map((ws, index) => ({
      id: ws.id,
      workspace: ws,
      name: ws.name,
      description: ws.description || '',
      color: ws.color || DEFAULT_WORKSPACE_COLOR,
      repoCount: ws.repositories.length,
      shortcut: index < 9 ? `Alt+${index + 1}` : null,
      isActive: this.activeWorkspaceId === ws.id,
    }));

    return [allEntry, ...workspaceEntries];
  }

  private getFilteredEntries(): SwitcherEntry[] {
    const entries = this.getAllEntries();
    const query = this.searchQuery.trim().toLowerCase();
    if (!query) {
      return entries;
    }

    return entries
      .map((entry) => {
        const nameScore = fuzzyScore(entry.name, query);
        const descScore = entry.description ? fuzzyScore(entry.description, query) : 0;
        const score = nameScore > 0 ? nameScore * 2 + descScore : descScore;
        return { entry, score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ entry }) => entry);
  }

  private handleInput(e: Event): void {
    const target = e.target as HTMLInputElement;
    this.searchQuery = target.value;
    this.selectedIndex = 0;
  }

  private handleKeyDown(e: KeyboardEvent): void {
    const entries = this.getFilteredEntries();
    switch (e.key) {
      case 'ArrowDown':
        e.preventDefault();
        if (entries.length > 0) {
          this.selectedIndex = Math.min(this.selectedIndex + 1, entries.length - 1);
          this.scrollSelectedIntoView();
        }
        break;
      case 'ArrowUp':
        e.preventDefault();
        if (entries.length > 0) {
          this.selectedIndex = Math.max(this.selectedIndex - 1, 0);
          this.scrollSelectedIntoView();
        }
        break;
      case 'Home':
        e.preventDefault();
        if (entries.length > 0) {
          this.selectedIndex = 0;
          this.scrollSelectedIntoView();
        }
        break;
      case 'End':
        e.preventDefault();
        if (entries.length > 0) {
          this.selectedIndex = entries.length - 1;
          this.scrollSelectedIntoView();
        }
        break;
      case 'Enter': {
        e.preventDefault();
        if (entries.length > 0) {
          const activeIdx = Math.min(this.selectedIndex, entries.length - 1);
          const selected = entries[activeIdx];
          if (selected) {
            this.selectEntry(selected);
          }
        }
        break;
      }
      case 'Escape':
        if (!isTopOverlay(this)) return;
        e.preventDefault();
        e.stopPropagation();
        this.close();
        break;
    }
  }

  private scrollSelectedIntoView(): void {
    this.updateComplete.then(() => {
      const selected = this.shadowRoot?.querySelector('.workspace-item.selected');
      selected?.scrollIntoView({ block: 'nearest' });
    });
  }

  private selectEntry(entry: SwitcherEntry): void {
    if (!entry.workspace) {
      workspaceStore.getState().setActiveWorkspaceId(null);
      this.close();
      return;
    }

    const target = entry.workspace;
    this.close();
    void this.activateWorkspace(target);
  }

  private async activateWorkspace(workspace: Workspace): Promise<void> {
    try {
      await switchToWorkspace(workspace);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to switch workspace';
      showToast(message, 'error');
    }
  }

  private handleItemHover(index: number): void {
    if (!this.pointerMovedSinceOpen) return;
    this.selectedIndex = index;
  }

  private handleItemMove(index: number): void {
    this.pointerMovedSinceOpen = true;
    this.selectedIndex = index;
  }

  private handleItemClick(entry: SwitcherEntry, index: number): void {
    this.selectedIndex = index;
    this.selectEntry(entry);
  }

  private handleOverlayClick(e: MouseEvent): void {
    if (e.target === e.currentTarget) {
      this.close();
    }
  }

  private handleManageWorkspaces(): void {
    const activeWorkspaceId = this.activeWorkspaceId;
    this.close();
    this.dispatchEvent(
      new CustomEvent('open-workspace-manager', {
        detail: { workspaceId: activeWorkspaceId },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderResults() {
    const entries = this.getFilteredEntries();
    if (entries.length === 0) {
      return html`<div class="empty">No matching workspaces</div>`;
    }

    const activeIdx = Math.min(this.selectedIndex, entries.length - 1);
    const query = this.searchQuery.trim();

    return entries.map((entry, index) => {
      const isSelected = index === activeIdx;
      const highlightedName = highlightMatch(entry.name, query);
      const highlightedDesc = entry.description ? highlightMatch(entry.description, query) : '';
      const repoLabel = entry.repoCount === 1 ? '1 repo' : `${entry.repoCount} repos`;

      // SAFETY: innerHTML is safe here — highlightMatch() calls escapeHtml() on all text
      // segments before wrapping matched characters in <mark> tags. See fuzzy-search.ts.
      return html`
        <div
          class="workspace-item ${isSelected ? 'selected' : ''}"
          role="option"
          aria-selected=${isSelected}
          @click=${() => this.handleItemClick(entry, index)}
          @mouseenter=${() => this.handleItemHover(index)}
          @mousemove=${() => this.handleItemMove(index)}
        >
          <span class="workspace-leading">
            ${entry.workspace === null
              ? renderAllWorkspacesIcon('workspace-all-icon')
              : html`<span class="workspace-color-dot" style="background: ${entry.color}"></span>`}
          </span>
          <div class="workspace-info">
            <span class="workspace-name" .innerHTML=${highlightedName}></span>
            ${entry.description
              ? html`<span class="workspace-description" .innerHTML=${highlightedDesc}></span>`
              : nothing}
          </div>
          <div class="workspace-meta">
            <span class="workspace-count">${repoLabel}</span>
            ${entry.isActive
              ? html`<span class="workspace-active-check" title="Active workspace" aria-label="Active"
                  >${renderCheckIcon('check-icon')}</span
                >`
              : nothing}
            ${entry.shortcut
              ? html`<span class="workspace-shortcut">${entry.shortcut}</span>`
              : nothing}
          </div>
        </div>
      `;
    });
  }

  render() {
    return html`
      <div class="overlay" @click=${this.handleOverlayClick}></div>
      <div class="palette" role="dialog" aria-modal="true" aria-label="Switch Workspace">
        <div class="search-container">
          <svg
            class="search-icon"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="1.75"
            stroke-linecap="round"
            stroke-linejoin="round"
            aria-hidden="true"
          >
            <circle cx="11" cy="11" r="8"></circle>
            <line x1="21" y1="21" x2="16.65" y2="16.65"></line>
          </svg>
          <input
            class="search-input"
            type="text"
            placeholder="Switch workspace..."
            .value=${this.searchQuery}
            @input=${this.handleInput}
            @keydown=${this.handleKeyDown}
            role="combobox"
            aria-expanded="true"
            aria-controls="workspace-switcher-results"
            aria-autocomplete="list"
            aria-label="Search workspaces"
          />
        </div>
        <div class="results" id="workspace-switcher-results" role="listbox">
          ${this.renderResults()}
        </div>
        <div class="footer">
          <div class="footer-hints">
            <span class="footer-hint"><kbd>↑↓</kbd> navigate</span>
            <span class="footer-hint"><kbd>↵</kbd> switch</span>
            <span class="footer-hint"><kbd>esc</kbd> close</span>
          </div>
          <button
            type="button"
            class="manage-btn"
            @click=${this.handleManageWorkspaces}
          >
            ${renderManageWorkspacesIcon('manage-icon')}
            <span>Manage Workspaces…</span>
            <kbd>Ctrl+Shift+W</kbd>
          </button>
        </div>
      </div>
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gn-workspace-switcher': GnWorkspaceSwitcher;
  }
}
