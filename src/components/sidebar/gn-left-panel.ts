import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { repeat } from 'lit/directives/repeat.js';
import { sharedStyles } from '../../styles/shared-styles.ts';
import { repositoryStore } from '../../stores/index.ts';
import { isTopOverlay } from '../../utils/overlay-stack.ts';
import './gn-branch-list.ts';
import './gn-worktree-list.ts';
import './gn-stash-list.ts';
import './gn-tag-list.ts';
import './gn-pull-request-list.ts';
import './gn-gitflow-panel.ts';
import type { GnPullRequestList } from './gn-pull-request-list.ts';
import {
  renderChevronRightIcon,
  renderPlusIcon,
  renderRefreshIcon,
} from '../common/gittab-icons.ts';

export const DEFAULT_LEFT_PANEL_ORDER = [
  'branches',
  'worktrees',
  'stashes',
  'tags',
  'pull-requests',
  'gitflow',
] as const;

export type LeftPanelSectionId = (typeof DEFAULT_LEFT_PANEL_ORDER)[number];

export const LEFT_PANEL_ORDER_STORAGE_KEY = 'gittab-left-panel-order';

const SECTION_LABELS: Record<LeftPanelSectionId, string> = {
  branches: 'Branches',
  worktrees: 'Worktrees',
  stashes: 'Stashes',
  tags: 'Tags',
  'pull-requests': 'Pull Requests',
  gitflow: 'Git Flow',
};

const VALID_SECTION_IDS = new Set<string>(DEFAULT_LEFT_PANEL_ORDER);

/**
 * Sanitize a persisted section order: keep valid unique IDs in their stored
 * order and append any missing default IDs.
 */
export function sanitizeSectionOrder(raw: unknown): LeftPanelSectionId[] {
  const result: LeftPanelSectionId[] = [];
  const seen = new Set<string>();

  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (typeof item === 'string' && VALID_SECTION_IDS.has(item) && !seen.has(item)) {
        seen.add(item);
        result.push(item as LeftPanelSectionId);
      }
    }
  }

  for (const id of DEFAULT_LEFT_PANEL_ORDER) {
    if (!seen.has(id)) {
      result.push(id);
    }
  }

  return result;
}

function loadSectionOrder(): LeftPanelSectionId[] {
  try {
    const raw = localStorage.getItem(LEFT_PANEL_ORDER_STORAGE_KEY);
    if (!raw) return [...DEFAULT_LEFT_PANEL_ORDER];
    return sanitizeSectionOrder(JSON.parse(raw));
  } catch {
    return [...DEFAULT_LEFT_PANEL_ORDER];
  }
}

function saveSectionOrder(order: LeftPanelSectionId[]): void {
  try {
    localStorage.setItem(LEFT_PANEL_ORDER_STORAGE_KEY, JSON.stringify(order));
  } catch {
    // Ignore storage errors (e.g. private browsing or quota limits)
  }
}

/**
 * Left panel container component
 * Contains branch list, worktrees, stashes, tags, pull requests, and git flow.
 * Sections can be reordered via right-click context menu (Move Up / Move Down / Reset Order).
 */
@customElement('gn-left-panel')
export class GnLeftPanel extends LitElement {
  static styles = [
    sharedStyles,
    css`
      :host {
        display: flex;
        flex-direction: column;
        height: 100%;
        overflow: hidden;
      }

      .section {
        display: flex;
        flex-direction: column;
        min-height: 0;
      }

      .section + .section {
        border-top: 1px solid var(--color-border);
      }

      .section-header {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 30px;
        padding: 0 10px;
        font-size: 11px;
        font-weight: var(--font-weight-semibold);
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--color-text-secondary);
        background: var(--color-bg-secondary);
        border-bottom: 1px solid var(--color-border);
        user-select: none;
        cursor: pointer;
        flex-shrink: 0;
      }

      .section-header:hover {
        background: var(--color-bg-hover);
        color: var(--color-text-primary);
      }

      .section-header .chevron {
        width: 12px;
        height: 12px;
        transition: transform var(--transition-fast);
        flex-shrink: 0;
      }

      .section-header .chevron.expanded {
        transform: rotate(90deg);
      }

      .section-header .title {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .section-header .count {
        font-family: var(--font-family-mono);
        font-size: 10px;
        color: var(--color-text-muted);
        background: var(--color-bg-tertiary);
        padding: 1px 6px;
        border-radius: var(--radius-full);
        font-weight: var(--font-weight-normal);
      }

      .section-action {
        width: 20px;
        height: 20px;
        padding: 0;
        border: 1px solid transparent;
        background: transparent;
        display: flex;
        align-items: center;
        justify-content: center;
        border-radius: var(--btn-icon-radius, 6px);
        color: var(--color-text-muted);
        cursor: pointer;
        flex-shrink: 0;
        opacity: 0.72;
        transition:
          background var(--transition-fast),
          border-color var(--transition-fast),
          color var(--transition-fast),
          opacity var(--transition-fast),
          transform var(--transition-fast);
      }

      .section-action svg {
        width: 12px;
        height: 12px;
      }

      .section-header:hover .section-action {
        opacity: 1;
      }

      .section-action:hover {
        background: var(--btn-surface-hover, var(--color-bg-hover));
        border-color: var(--btn-border-hover, var(--color-border));
        color: var(--color-text-primary);
      }

      .section-action:active:not(:disabled) {
        background: var(--btn-surface-active, var(--color-bg-tertiary));
        transform: translateY(0.5px);
      }

      .section-content {
        flex: 1;
        overflow-y: auto;
        overflow-x: hidden;
      }

      .branches-section {
        flex: 1;
        min-height: 120px;
      }

      .refs-section {
        flex: 0 0 auto;
        max-height: 42%;
      }

      .refs-section.expand-full {
        flex: 1 1 auto;
        max-height: none;
      }

      .section.collapsed .section-content {
        display: none;
      }

      .section.collapsed {
        flex: 0 0 auto;
        min-height: 0;
        max-height: none;
      }

      .placeholder {
        display: flex;
        align-items: center;
        justify-content: center;
        height: 100%;
        padding: var(--spacing-md);
        color: var(--color-text-muted);
        font-size: var(--font-size-sm);
        text-align: center;
      }

      .menu-backdrop {
        position: fixed;
        inset: 0;
        z-index: 999;
      }

      .section-context-menu {
        position: fixed;
        z-index: 1000;
        min-width: 160px;
        padding: var(--spacing-xs);
        background: var(--color-bg-secondary);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        box-shadow: var(--shadow-lg);
      }

      .context-menu-item {
        display: block;
        width: 100%;
        padding: var(--spacing-xs) var(--spacing-sm);
        border: none;
        border-radius: var(--radius-sm);
        background: transparent;
        color: var(--color-text-primary);
        font-size: var(--font-size-sm);
        cursor: pointer;
        text-align: left;
      }

      .context-menu-item:hover:not(:disabled) {
        background: var(--color-bg-hover);
      }

      .context-menu-item:disabled {
        opacity: 0.45;
        cursor: not-allowed;
      }

      .context-menu-separator {
        height: 1px;
        margin: var(--spacing-xs) 0;
        background: var(--color-border);
      }
    `,
  ];

  @state() private repositoryPath: string | null = null;
  @state() private worktreeCount: number = 0;
  @state() private stashCount: number = 0;
  @state() private tagCount: number = 0;
  @state() private pullRequestCount: number = 0;
  @state() private expandedSections = new Set<string>(['branches']);
  @state() private sectionOrder: LeftPanelSectionId[] = loadSectionOrder();
  @state() private contextMenu: { sectionId: LeftPanelSectionId; x: number; y: number } | null =
    null;

  private unsubscribe?: () => void;
  private escapeListenerAttached = false;

  connectedCallback(): void {
    super.connectedCallback();
    // Get initial state
    const initialState = repositoryStore.getState();
    this.repositoryPath = initialState.getActiveRepository()?.repository.path ?? null;

    // Subscribe to changes
    this.unsubscribe = repositoryStore.subscribe((state) => {
      const activeRepo = state.getActiveRepository();
      const nextPath = activeRepo?.repository.path ?? null;
      if (nextPath !== this.repositoryPath) {
        this.worktreeCount = 0;
        this.stashCount = 0;
        this.tagCount = 0;
        this.pullRequestCount = 0;
      }
      this.repositoryPath = nextPath;
    });
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    if (this.escapeListenerAttached) {
      document.removeEventListener('keydown', this.handleOverlayEscape, { capture: true });
      this.escapeListenerAttached = false;
    }
  }

  private handleOverlayEscape = (e: KeyboardEvent): void => {
    if (!isTopOverlay(this)) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      this.contextMenu = null;
    }
  };

  private syncEscapeListener(): void {
    const open = this.contextMenu !== null;
    if (open && !this.escapeListenerAttached) {
      document.addEventListener('keydown', this.handleOverlayEscape, { capture: true });
      this.escapeListenerAttached = true;
    } else if (!open && this.escapeListenerAttached) {
      document.removeEventListener('keydown', this.handleOverlayEscape, { capture: true });
      this.escapeListenerAttached = false;
    }
  }

  protected updated(): void {
    this.syncEscapeListener();
  }

  private clampMenuPosition(x: number, y: number): { x: number; y: number } {
    const menuWidth = 176;
    const menuHeight = 116;
    const maxX = Math.max(8, window.innerWidth - menuWidth - 8);
    const maxY = Math.max(8, window.innerHeight - menuHeight - 8);
    return {
      x: Math.max(8, Math.min(x, maxX)),
      y: Math.max(8, Math.min(y, maxY)),
    };
  }

  private handleHeaderContextMenu(e: MouseEvent, sectionId: LeftPanelSectionId): void {
    e.preventDefault();
    e.stopPropagation();
    const { x, y } = this.clampMenuPosition(e.clientX, e.clientY);
    this.contextMenu = { sectionId, x, y };
  }

  private moveSection(sectionId: LeftPanelSectionId, delta: -1 | 1): void {
    const idx = this.sectionOrder.indexOf(sectionId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= this.sectionOrder.length) {
      this.contextMenu = null;
      return;
    }

    const next = [...this.sectionOrder];
    [next[idx], next[targetIdx]] = [next[targetIdx], next[idx]];
    this.sectionOrder = next;
    saveSectionOrder(next);
    this.contextMenu = null;
  }

  private resetSectionOrder(): void {
    const next = [...DEFAULT_LEFT_PANEL_ORDER];
    this.sectionOrder = next;
    saveSectionOrder(next);
    this.contextMenu = null;
  }

  private isDefaultOrder(): boolean {
    return this.sectionOrder.every((id, index) => id === DEFAULT_LEFT_PANEL_ORDER[index]);
  }

  private renderSection(id: LeftPanelSectionId) {
    const branchesExpanded = this.expandedSections.has('branches');

    switch (id) {
      case 'branches': {
        return html`
          <section
            class="section branches-section ${branchesExpanded ? '' : 'collapsed'}"
            data-section-id="branches"
          >
            <header
              class="section-header"
              @click=${() => this.toggleSection('branches')}
              @contextmenu=${(e: MouseEvent) => this.handleHeaderContextMenu(e, 'branches')}
            >
              ${this.renderChevron(branchesExpanded)}
              <span class="title">Branches</span>
            </header>
            <div class="section-content">
              <gn-branch-list
                .repositoryPath=${this.repositoryPath}
                @branch-checkout=${this.handleBranchCheckout}
                @branches-changed=${this.handleBranchesChanged}
              ></gn-branch-list>
            </div>
          </section>
        `;
      }

      case 'worktrees': {
        const expanded = this.expandedSections.has('worktrees');
        const expandFull = !branchesExpanded && expanded;
        return html`
          <section
            class="section refs-section ${expanded ? '' : 'collapsed'} ${expandFull ? 'expand-full' : ''}"
            data-section-id="worktrees"
          >
            <header
              class="section-header"
              @click=${() => this.toggleSection('worktrees')}
              @contextmenu=${(e: MouseEvent) => this.handleHeaderContextMenu(e, 'worktrees')}
            >
              ${this.renderChevron(expanded)}
              <span class="title">Worktrees</span>
              ${this.worktreeCount > 0 ? html`<span class="count">${this.worktreeCount}</span>` : ''}
              <button
                class="section-action"
                title="Manage worktrees"
                @click=${this.handleManageWorktrees}
              >
                ${renderPlusIcon()}
              </button>
            </header>
            <div class="section-content">
              <gn-worktree-list
                .repositoryPath=${this.repositoryPath}
                @worktrees-changed=${this.handleWorktreesChanged}
                @worktree-count-changed=${this.handleWorktreeCountChanged}
              ></gn-worktree-list>
            </div>
          </section>
        `;
      }

      case 'stashes': {
        // Header always visible, like Tags: hiding the section at count 0 hid
        // gn-stash-list's "Stash Changes" button and empty state.
        const expanded = this.expandedSections.has('stashes');
        const expandFull = !branchesExpanded && expanded;
        return html`
          <section
            class="section refs-section ${expanded ? '' : 'collapsed'} ${expandFull ? 'expand-full' : ''}"
            data-section-id="stashes"
          >
            <header
              class="section-header"
              @click=${() => this.toggleSection('stashes')}
              @contextmenu=${(e: MouseEvent) => this.handleHeaderContextMenu(e, 'stashes')}
            >
              ${this.renderChevron(expanded)}
              <span class="title">Stashes</span>
              ${this.stashCount > 0 ? html`<span class="count">${this.stashCount}</span>` : ''}
            </header>
            <div class="section-content">
              <gn-stash-list
                .repositoryPath=${this.repositoryPath}
                @stash-applied=${this.handleStashApplied}
                @stash-created=${this.handleStashCreated}
                @stash-dropped=${this.handleStashDropped}
                @stash-count-changed=${this.handleStashCountChanged}
              ></gn-stash-list>
            </div>
          </section>
        `;
      }

      case 'tags': {
        const expanded = this.expandedSections.has('tags');
        const expandFull = !branchesExpanded && expanded;
        return html`
          <section
            class="section refs-section ${expanded ? '' : 'collapsed'} ${expandFull ? 'expand-full' : ''}"
            data-section-id="tags"
          >
            <header
              class="section-header"
              @click=${() => this.toggleSection('tags')}
              @contextmenu=${(e: MouseEvent) => this.handleHeaderContextMenu(e, 'tags')}
            >
              ${this.renderChevron(expanded)}
              <span class="title">Tags</span>
              ${this.tagCount > 0 ? html`<span class="count">${this.tagCount}</span>` : ''}
              <button
                class="section-action"
                title="Create tag"
                @click=${this.handleCreateTag}
              >
                ${renderPlusIcon()}
              </button>
            </header>
            <div
              class="section-content"
              style=${this.tagCount > 0 ? '' : 'display: none;'}
            >
              <gn-tag-list
                .repositoryPath=${this.repositoryPath}
                @tags-changed=${this.handleTagsChanged}
                @tag-checkout=${this.handleTagCheckout}
                @tag-count-changed=${this.handleTagCountChanged}
              ></gn-tag-list>
            </div>
          </section>
        `;
      }

      case 'pull-requests': {
        // Collapsed by default: its content is the only sidebar section backed
        // by a remote API, so it lazy-loads only when expanded.
        const expanded = this.expandedSections.has('pull-requests');
        const expandFull = !branchesExpanded && expanded;
        return html`
          <section
            class="section refs-section ${expanded ? '' : 'collapsed'} ${expandFull ? 'expand-full' : ''}"
            data-section-id="pull-requests"
          >
            <header
              class="section-header"
              @click=${() => this.toggleSection('pull-requests')}
              @contextmenu=${(e: MouseEvent) => this.handleHeaderContextMenu(e, 'pull-requests')}
            >
              ${this.renderChevron(expanded)}
              <span class="title">Pull Requests</span>
              ${this.pullRequestCount > 0 ? html`<span class="count">${this.pullRequestCount}</span>` : ''}
              ${expanded ? html`
                <button
                  class="section-action"
                  title="Refresh pull requests"
                  aria-label="Refresh pull requests"
                  @click=${this.handleRefreshPullRequests}
                >
                  ${renderRefreshIcon()}
                </button>
              ` : ''}
            </header>
            <div class="section-content">
              <gn-pull-request-list
                .repositoryPath=${this.repositoryPath}
                .expanded=${expanded}
                @pull-request-count-changed=${this.handlePullRequestCountChanged}
              ></gn-pull-request-list>
            </div>
          </section>
        `;
      }

      case 'gitflow': {
        const expanded = this.expandedSections.has('gitflow');
        const expandFull = !branchesExpanded && expanded;
        return html`
          <section
            class="section refs-section ${expanded ? '' : 'collapsed'} ${expandFull ? 'expand-full' : ''}"
            data-section-id="gitflow"
          >
            <header
              class="section-header"
              @click=${() => this.toggleSection('gitflow')}
              @contextmenu=${(e: MouseEvent) => this.handleHeaderContextMenu(e, 'gitflow')}
            >
              ${this.renderChevron(expanded)}
              <span class="title">Git Flow</span>
            </header>
            <div class="section-content">
              <gn-gitflow-panel
                .repositoryPath=${this.repositoryPath}
              ></gn-gitflow-panel>
            </div>
          </section>
        `;
      }
    }
  }

  private renderContextMenu() {
    if (!this.contextMenu) return nothing;
    const { sectionId, x, y } = this.contextMenu;
    const index = this.sectionOrder.indexOf(sectionId);
    const isFirst = index <= 0;
    const isLast = index >= this.sectionOrder.length - 1;
    const label = SECTION_LABELS[sectionId];

    return html`
      <div class="menu-backdrop" @click=${() => { this.contextMenu = null; }}></div>
      <div
        class="section-context-menu"
        role="menu"
        aria-label="Section actions for ${label}"
        style="top: ${y}px; left: ${x}px;"
      >
        <button
          class="context-menu-item"
          role="menuitem"
          ?disabled=${isFirst}
          @click=${() => this.moveSection(sectionId, -1)}
        >
          Move Up
        </button>
        <button
          class="context-menu-item"
          role="menuitem"
          ?disabled=${isLast}
          @click=${() => this.moveSection(sectionId, 1)}
        >
          Move Down
        </button>
        <div class="context-menu-separator"></div>
        <button
          class="context-menu-item"
          role="menuitem"
          ?disabled=${this.isDefaultOrder()}
          @click=${() => this.resetSectionOrder()}
        >
          Reset Order
        </button>
      </div>
    `;
  }

  render() {
    if (!this.repositoryPath) {
      return html`<div class="placeholder">No repository open</div>`;
    }

    return html`
      ${repeat(this.sectionOrder, (id) => id, (id) => this.renderSection(id))}
      ${this.renderContextMenu()}
    `;
  }

  /** Forward the originating repo path (captured pre-await by the sidebar
   * handler) so the host pins the refresh to the repo the operation ran on,
   * not whichever tab is active if the user switched mid-operation. */
  private forwardRefresh(e?: Event): void {
    const repoPath = (e as CustomEvent<{ repositoryPath?: string }> | undefined)?.detail
      ?.repositoryPath;
    this.dispatchEvent(
      new CustomEvent('repository-changed', {
        detail: repoPath ? { repositoryPath: repoPath } : undefined,
        bubbles: true,
        composed: true,
      })
    );
    window.dispatchEvent(
      new CustomEvent('repository-refresh', {
        detail: { ...(repoPath ? { repoPath } : {}), source: 'sidebar-panel' },
      })
    );
  }

  private handleStashApplied(e?: Event): void {
    this.forwardRefresh(e);
  }

  private handleStashCreated(e?: Event): void {
    this.forwardRefresh(e);
  }

  private handleStashDropped(e?: Event): void {
    this.forwardRefresh(e);
  }

  private handleTagCheckout(e?: Event): void {
    this.forwardRefresh(e);
  }

  private handleBranchCheckout(e?: Event): void {
    this.forwardRefresh(e);
  }

  private handleBranchesChanged(e?: Event): void {
    this.forwardRefresh(e);
  }

  private handleWorktreesChanged(e?: Event): void {
    this.forwardRefresh(e);
  }

  private handleWorktreeCountChanged(e: CustomEvent<{ count: number }>): void {
    this.worktreeCount = e.detail.count;
  }

  private handleManageWorktrees(e: Event): void {
    e.stopPropagation();
    this.dispatchEvent(new CustomEvent('manage-worktrees', {
      bubbles: true,
      composed: true,
    }));
  }

  private handleTagsChanged(e?: Event): void {
    this.forwardRefresh(e);
  }

  private static readonly SECONDARY_SECTIONS = [
    'worktrees',
    'stashes',
    'tags',
    'pull-requests',
    'gitflow',
  ] as const;

  private toggleSection(section: string): void {
    const newExpanded = new Set(this.expandedSections);
    if (newExpanded.has(section)) {
      newExpanded.delete(section);
    } else {
      if (section !== 'branches') {
        for (const secondary of GnLeftPanel.SECONDARY_SECTIONS) {
          newExpanded.delete(secondary);
        }
      }
      newExpanded.add(section);
    }
    this.expandedSections = newExpanded;
  }

  private handleStashCountChanged(e: CustomEvent<{ count: number }>): void {
    this.stashCount = e.detail.count;
  }

  private handleTagCountChanged(e: CustomEvent<{ count: number }>): void {
    this.tagCount = e.detail.count;
  }

  private handlePullRequestCountChanged(e: CustomEvent<{ count: number }>): void {
    this.pullRequestCount = e.detail.count;
  }

  /**
   * Explicit refresh of the pull request list. Called directly on the child
   * rather than dispatched as an event, because this element would be the only
   * possible listener - an event would just be a longer way to reach the same
   * instance.
   */
  private handleRefreshPullRequests(e: Event): void {
    // The button sits inside the header that toggles the section.
    e.stopPropagation();
    const list = this.renderRoot.querySelector('gn-pull-request-list') as GnPullRequestList | null;
    void list?.refresh();
  }

  private handleCreateTag(e: Event): void {
    e.stopPropagation();
    // Dispatch event for app-shell to handle (since the dialog in gn-tag-list may be hidden)
    this.dispatchEvent(new CustomEvent('create-tag', {
      bubbles: true,
      composed: true,
    }));
  }

  private renderChevron(expanded: boolean) {
    return renderChevronRightIcon(`chevron ${expanded ? 'expanded' : ''}`);
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gn-left-panel': GnLeftPanel;
  }
}
