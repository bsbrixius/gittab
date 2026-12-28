/**
 * Workspace Tab Bar Component
 * Top row above the repository tabs for fast workspace switching,
 * inline color selection, and opening the Workspace Manager.
 */

import { LitElement, html, css, nothing } from 'lit';
import { customElement, state } from 'lit/decorators.js';
import { sharedStyles } from '../../styles/shared-styles.ts';
import { workspaceStore } from '../../stores/workspace.store.ts';
import { repositoryStore } from '../../stores/repository.store.ts';
import {
  WORKSPACE_COLORS,
  DEFAULT_WORKSPACE_COLOR,
  saveWorkspace,
  switchToAllWorkspace,
  switchToWorkspace,
  fetchWorkspaceRepositories,
  pullWorkspaceRepositories,
  type BatchRepoTarget,
} from '../../services/workspace.service.ts';
import { showToast } from '../../services/notification.service.ts';
import { isTopOverlay } from '../../utils/overlay-stack.ts';
import type { Workspace } from '../../types/git.types.ts';
import {
  renderAllWorkspacesIcon,
  renderFetchIcon,
  renderGitTabMark,
  renderManageWorkspacesIcon,
  renderNewWorkspaceIcon,
  renderPullIcon,
} from '../common/gittab-icons.ts';

const BATCH_SHORTCUT_KEYS: Record<'fetch' | 'pull', string> = {
  fetch: 'F',
  pull: 'P',
};

@customElement('gn-workspace-bar')
export class GnWorkspaceBar extends LitElement {
  static styles = [
    sharedStyles,
    css`
      :host {
        display: flex;
        align-items: center;
        height: 40px;
        min-width: 0;
        background: var(--color-bg-primary);
        border-bottom: 1px solid var(--color-border);
        -webkit-app-region: drag;
      }

      :host(.has-active-workspace) {
        border-bottom: 1px solid
          color-mix(in srgb, var(--workspace-accent, var(--color-primary)) 55%, var(--color-border));
      }

      .workspace-brand {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 24px;
        padding: 0 10px 0 12px;
        margin-right: 4px;
        border-right: 1px solid var(--color-border);
        flex-shrink: 0;
        user-select: none;
      }

      .workspace-brand-icon {
        width: 20px;
        height: 20px;
        flex-shrink: 0;
      }

      .workspace-brand-text {
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-semibold);
        letter-spacing: -0.015em;
        color: var(--color-text-primary);
      }

      .workspace-tabs {
        display: flex;
        align-items: center;
        flex: 1;
        min-width: 0;
        height: 100%;
        overflow-x: auto;
        overflow-y: hidden;
        padding: 0 var(--spacing-sm);
        gap: var(--spacing-xs);
        scrollbar-width: none;
        -webkit-app-region: no-drag;
      }

      .workspace-tabs::-webkit-scrollbar {
        display: none;
      }

      .workspace-tab {
        display: flex;
        align-items: center;
        gap: 6px;
        height: 32px;
        padding: 0 var(--spacing-sm);
        border: 1px solid transparent;
        border-radius: var(--radius-md);
        background: transparent;
        color: var(--color-text-secondary);
        font-size: var(--font-size-sm);
        font-weight: var(--font-weight-medium);
        cursor: pointer;
        white-space: nowrap;
        flex: 0 0 auto;
        transition:
          background var(--transition-fast),
          border-color var(--transition-fast),
          color var(--transition-fast);
        --gn-focus-ring-offset: -2px;
      }

      .workspace-tab:hover {
        background: var(--color-bg-tertiary);
        border-color: var(--color-border);
        color: var(--color-text-primary);
      }

      .workspace-tab.active {
        background: color-mix(in srgb, var(--ws-color, var(--color-primary)) 16%, var(--color-bg-secondary));
        border-color: color-mix(in srgb, var(--ws-color, var(--color-primary)) 48%, var(--color-border));
        color: var(--color-text-primary);
        font-weight: var(--font-weight-semibold);
      }

      .workspace-tab-all.active {
        background: var(--color-accent-bg);
        border-color: color-mix(in srgb, var(--color-accent) 45%, var(--color-border));
        color: var(--color-accent);
      }

      .workspace-tab.active .workspace-tab-count {
        color: var(--color-accent);
        font-weight: var(--font-weight-semibold);
      }

      .workspace-all-icon {
        width: 15px;
        height: 15px;
        flex-shrink: 0;
      }

      .workspace-color-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        padding: 0;
        border: none;
        border-radius: var(--radius-full);
        background: transparent;
        cursor: pointer;
        flex-shrink: 0;
        --gn-focus-ring-offset: -1px;
      }

      .workspace-color-btn:hover {
        background: rgba(128, 128, 128, 0.22);
      }

      .workspace-color-dot {
        width: 10px;
        height: 10px;
        border-radius: 50%;
        flex-shrink: 0;
        box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.18);
      }

      .workspace-tab-name {
        max-width: 140px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }

      .workspace-tab-count {
        font-size: var(--font-size-xs);
        color: var(--color-text-muted);
        font-weight: var(--font-weight-normal);
        flex-shrink: 0;
      }

      .workspace-actions {
        display: flex;
        align-items: center;
        gap: var(--spacing-xs);
        padding: 0 var(--spacing-sm);
        border-left: 1px solid var(--color-border);
        flex-shrink: 0;
        -webkit-app-region: no-drag;
      }

      .workspace-action-btn {
        display: flex;
        align-items: center;
        justify-content: center;
        width: 32px;
        height: 32px;
        border: 1px solid transparent;
        border-radius: var(--btn-icon-radius, 6px);
        background: transparent;
        color: var(--color-text-secondary);
        cursor: pointer;
        transition:
          background var(--transition-fast),
          border-color var(--transition-fast),
          color var(--transition-fast),
          transform var(--transition-fast);
      }

      .workspace-action-btn:hover {
        background: var(--btn-surface-hover, var(--color-bg-hover));
        border-color: var(--btn-border-hover, var(--color-border));
        color: var(--color-text-primary);
      }

      .workspace-action-btn:active:not(:disabled) {
        background: var(--btn-surface-active, var(--color-bg-tertiary));
        transform: translateY(0.5px);
      }

      .workspace-action-btn svg {
        width: 18px;
        height: 18px;
      }

      .workspace-action-btn:disabled {
        opacity: 0.35;
        cursor: default;
      }

      .workspace-action-btn:disabled:hover {
        background: transparent;
        border-color: transparent;
        color: var(--color-text-secondary);
      }

      .workspace-action-btn.running {
        color: var(--color-primary);
        opacity: 0.9;
      }

      .workspace-action-spinner {
        width: 15px;
        height: 15px;
        border: 1.75px solid currentColor;
        border-top-color: transparent;
        border-radius: 50%;
        animation: workspace-action-spin 0.8s linear infinite;
      }

      @keyframes workspace-action-spin {
        to {
          transform: rotate(360deg);
        }
      }

      .workspace-actions-divider {
        width: 1px;
        height: 18px;
        margin: 0 2px;
        background: var(--color-border);
        flex-shrink: 0;
      }

      .menu-backdrop {
        position: fixed;
        inset: 0;
        z-index: 999;
        -webkit-app-region: no-drag;
      }

      .workspace-color-popover {
        position: fixed;
        z-index: 1000;
        display: flex;
        align-items: center;
        gap: 6px;
        padding: 8px 10px;
        background: var(--color-bg-secondary);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        box-shadow: var(--shadow-lg);
        -webkit-app-region: no-drag;
      }

      .workspace-color-swatch {
        width: 18px;
        height: 18px;
        border-radius: 50%;
        border: 2px solid transparent;
        padding: 0;
        cursor: pointer;
        transition: transform var(--transition-fast);
        flex-shrink: 0;
      }

      .workspace-color-swatch:hover {
        transform: scale(1.15);
      }

      .workspace-color-swatch.selected {
        border-color: var(--color-text-primary);
        box-shadow: 0 0 0 1px var(--color-bg-secondary);
      }

      .workspace-context-menu {
        position: fixed;
        z-index: 1000;
        min-width: 168px;
        padding: var(--spacing-xs);
        background: var(--color-bg-secondary);
        border: 1px solid var(--color-border);
        border-radius: var(--radius-md);
        box-shadow: var(--shadow-lg);
        -webkit-app-region: no-drag;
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

      .context-menu-item:hover {
        background: var(--color-bg-hover);
      }
    `,
  ];

  @state() private workspaces: Workspace[] = [];
  @state() private activeWorkspaceId: string | null = null;
  @state() private batchOperation: 'fetch' | 'pull' | null = null;
  @state() private openRepositories: BatchRepoTarget[] = [];
  @state() private switchingWorkspaceId: string | null = null;
  @state() private colorPicker: { workspaceId: string; x: number; y: number } | null = null;
  @state() private workspaceContextMenu: { workspaceId: string; x: number; y: number } | null = null;

  private unsubscribe?: () => void;
  private unsubscribeRepos?: () => void;
  private escapeListenerAttached = false;

  connectedCallback(): void {
    super.connectedCallback();
    const initial = workspaceStore.getState();
    this.workspaces = initial.workspaces;
    this.activeWorkspaceId = initial.activeWorkspaceId;
    this.batchOperation = initial.batchOperation;
    this.openRepositories = repositoryStore
      .getState()
      .openRepositories.map((r) => ({ path: r.repository.path, name: r.repository.name }));
    this.syncHostAccent();
    this.unsubscribe = workspaceStore.subscribe((state) => {
      this.workspaces = state.workspaces;
      this.activeWorkspaceId = state.activeWorkspaceId;
      this.batchOperation = state.batchOperation;
      this.syncHostAccent();
    });
    this.unsubscribeRepos = repositoryStore.subscribe((state) => {
      this.openRepositories = state.openRepositories.map((r) => ({
        path: r.repository.path,
        name: r.repository.name,
      }));
    });
  }

  disconnectedCallback(): void {
    super.disconnectedCallback();
    this.unsubscribe?.();
    this.unsubscribeRepos?.();
    if (this.escapeListenerAttached) {
      document.removeEventListener('keydown', this.handleOverlayEscape, { capture: true });
      this.escapeListenerAttached = false;
    }
  }

  private get activeWorkspace(): Workspace | null {
    if (!this.activeWorkspaceId) return null;
    return this.workspaces.find((w) => w.id === this.activeWorkspaceId) ?? null;
  }

  private get batchTargets(): BatchRepoTarget[] {
    const active = this.activeWorkspace;
    if (active) {
      return active.repositories.map((r) => ({ path: r.path, name: r.name }));
    }
    return this.openRepositories;
  }

  private get isMacPlatform(): boolean {
    return navigator.platform.toLowerCase().includes('mac');
  }

  private batchShortcut(kind: 'fetch' | 'pull'): string {
    const key = BATCH_SHORTCUT_KEYS[kind];
    return this.isMacPlatform ? `⌘⌥${key}` : `Ctrl+Alt+${key}`;
  }

  private batchAriaShortcut(kind: 'fetch' | 'pull'): string {
    return `${this.isMacPlatform ? 'Meta' : 'Control'}+Alt+${BATCH_SHORTCUT_KEYS[kind]}`;
  }

  private getBatchActionLabel(kind: 'fetch' | 'pull'): string {
    const verb = kind === 'fetch' ? 'Fetch' : 'Pull';
    const active = this.activeWorkspace;
    const count = this.batchTargets.length;
    const noun = count === 1 ? 'repository' : 'repositories';

    if (active) {
      if (count === 0) {
        return `${verb} all — no repositories in "${active.name}"`;
      }
      return `${verb} all ${count} ${noun} in "${active.name}" (${this.batchShortcut(kind)})`;
    }

    if (count === 0) {
      return `${verb} all — no open repositories`;
    }
    return `${verb} all ${count} open ${noun} (${this.batchShortcut(kind)})`;
  }

  private async handleBatchSync(kind: 'fetch' | 'pull'): Promise<void> {
    this.colorPicker = null;
    this.workspaceContextMenu = null;
    const targets = this.batchTargets;
    if (targets.length === 0 || this.batchOperation !== null) return;

    const active = this.activeWorkspace;
    const options = active ? { workspaceId: active.id } : undefined;
    const summary =
      kind === 'fetch'
        ? await fetchWorkspaceRepositories(targets, options)
        : await pullWorkspaceRepositories(targets, options);
    if (!summary) return;

    this.dispatchEvent(
      new CustomEvent('workspace-batch-complete', {
        detail: { paths: summary.attemptedPaths, operation: kind },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private syncHostAccent(): void {
    const active = this.activeWorkspace;
    if (active) {
      this.classList.add('has-active-workspace');
      this.style.setProperty('--workspace-accent', active.color || DEFAULT_WORKSPACE_COLOR);
    } else {
      this.classList.remove('has-active-workspace');
      this.style.removeProperty('--workspace-accent');
    }
  }

  private handleOverlayEscape = (e: KeyboardEvent): void => {
    if (!isTopOverlay(this)) return;
    if (e.key === 'Escape') {
      e.stopPropagation();
      this.colorPicker = null;
      this.workspaceContextMenu = null;
    }
  };

  private syncEscapeListener(): void {
    const open = this.colorPicker !== null || this.workspaceContextMenu !== null;
    if (open && !this.escapeListenerAttached) {
      document.addEventListener('keydown', this.handleOverlayEscape, { capture: true });
      this.escapeListenerAttached = true;
    } else if (!open && this.escapeListenerAttached) {
      document.removeEventListener('keydown', this.handleOverlayEscape, { capture: true });
      this.escapeListenerAttached = false;
    }
  }

  protected updated(changedProperties: Map<string, unknown>): void {
    super.updated(changedProperties);
    this.syncEscapeListener();
    if (changedProperties.has('workspaces') || changedProperties.has('activeWorkspaceId')) {
      this.syncHostAccent();
    }
  }

  private handleSelectAll(): void {
    this.colorPicker = null;
    this.workspaceContextMenu = null;
    void switchToAllWorkspace();
  }

  private async handleWorkspaceSelect(workspace: Workspace): Promise<void> {
    this.colorPicker = null;
    this.workspaceContextMenu = null;
    if (this.switchingWorkspaceId === workspace.id) return;

    const currentPaths = repositoryStore
      .getState()
      .openRepositories.map((r) => r.repository.path);
    const workspacePaths = workspace.repositories.map((r) => r.path);
    const alreadyExactMatch =
      this.activeWorkspaceId === workspace.id &&
      currentPaths.length === workspacePaths.length &&
      currentPaths.every((path, idx) => path === workspacePaths[idx]);
    if (alreadyExactMatch) return;

    this.switchingWorkspaceId = workspace.id;
    try {
      await switchToWorkspace(workspace);
    } finally {
      if (this.switchingWorkspaceId === workspace.id) {
        this.switchingWorkspaceId = null;
      }
    }
  }

  private clampPopoverX(x: number, width: number): number {
    const maxX = Math.max(8, window.innerWidth - width - 8);
    return Math.max(8, Math.min(x, maxX));
  }

  private openColorPickerFor(workspaceId: string, anchorRect: DOMRect): void {
    this.workspaceContextMenu = null;
    this.colorPicker = {
      workspaceId,
      x: this.clampPopoverX(anchorRect.left, 222),
      y: anchorRect.bottom + 6,
    };
  }

  private handleColorDotClick(e: MouseEvent, workspace: Workspace): void {
    e.stopPropagation();
    if (this.colorPicker?.workspaceId === workspace.id) {
      this.colorPicker = null;
      return;
    }
    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    this.openColorPickerFor(workspace.id, rect);
  }

  private handleColorDotKeydown(e: KeyboardEvent, workspace: Workspace): void {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (this.colorPicker?.workspaceId === workspace.id) {
        this.colorPicker = null;
        return;
      }
      const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
      this.openColorPickerFor(workspace.id, rect);
    }
  }

  private async handleSelectColor(workspace: Workspace, color: string): Promise<void> {
    this.colorPicker = null;
    const result = await saveWorkspace({ ...workspace, color }, { silent: true });
    if (result.success && result.data) {
      workspaceStore.getState().addOrUpdateWorkspace(result.data);
    } else {
      showToast(result.error?.message || 'Failed to update workspace color', 'error');
    }
  }

  private handleWorkspaceContextMenu(e: MouseEvent, workspace: Workspace): void {
    e.preventDefault();
    e.stopPropagation();
    this.colorPicker = null;
    this.workspaceContextMenu = {
      workspaceId: workspace.id,
      x: this.clampPopoverX(e.clientX, 176),
      y: e.clientY,
    };
  }

  private handleAddWorkspace(): void {
    this.dispatchEvent(
      new CustomEvent('open-workspace-manager', {
        detail: { createNew: true },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private handleManageWorkspaces(workspaceId?: string | null): void {
    this.workspaceContextMenu = null;
    this.dispatchEvent(
      new CustomEvent('open-workspace-manager', {
        detail: { workspaceId: workspaceId ?? this.activeWorkspace?.id ?? null },
        bubbles: true,
        composed: true,
      }),
    );
  }

  private renderColorPopover() {
    if (!this.colorPicker) return nothing;
    const workspace = this.workspaces.find((w) => w.id === this.colorPicker!.workspaceId);
    if (!workspace) return nothing;
    const currentColor = workspace.color || DEFAULT_WORKSPACE_COLOR;

    return html`
      <div class="menu-backdrop" @click=${() => { this.colorPicker = null; }}></div>
      <div
        class="workspace-color-popover"
        role="dialog"
        aria-label="Color for ${workspace.name}"
        style="top: ${this.colorPicker.y}px; left: ${this.colorPicker.x}px;"
      >
        ${WORKSPACE_COLORS.map(
          (color) => html`
            <button
              class="workspace-color-swatch ${currentColor === color ? 'selected' : ''}"
              style="background: ${color}"
              title="Set color ${color}"
              aria-label="Set workspace color ${color}"
              aria-pressed=${currentColor === color}
              @click=${() => void this.handleSelectColor(workspace, color)}
            ></button>
          `,
        )}
      </div>
    `;
  }

  private renderContextMenu() {
    if (!this.workspaceContextMenu) return nothing;
    const workspace = this.workspaces.find((w) => w.id === this.workspaceContextMenu!.workspaceId);
    if (!workspace) return nothing;
    const { x, y } = this.workspaceContextMenu;

    return html`
      <div class="menu-backdrop" @click=${() => { this.workspaceContextMenu = null; }}></div>
      <div
        class="workspace-context-menu"
        role="menu"
        aria-label="Workspace actions for ${workspace.name}"
        style="top: ${y}px; left: ${x}px;"
      >
        <button
          class="context-menu-item"
          role="menuitem"
          @click=${() => {
            this.workspaceContextMenu = null;
            this.colorPicker = {
              workspaceId: workspace.id,
              x: this.clampPopoverX(x, 222),
              y: y + 4,
            };
          }}
        >
          Change Color…
        </button>
        <button
          class="context-menu-item"
          role="menuitem"
          @click=${() => this.handleManageWorkspaces(workspace.id)}
        >
          Manage Workspace…
        </button>
      </div>
    `;
  }

  render() {
    const active = this.activeWorkspace;
    const batchTargets = this.batchTargets;
    const batchDisabled = batchTargets.length === 0 || this.batchOperation !== null;
    const fetchLabel = this.getBatchActionLabel('fetch');
    const pullLabel = this.getBatchActionLabel('pull');
    const isFetching = this.batchOperation === 'fetch';
    const isPulling = this.batchOperation === 'pull';

    return html`
      <div class="workspace-brand" aria-hidden="true">
        ${renderGitTabMark('workspace-brand-icon')}
        <span class="workspace-brand-text">GitTab</span>
      </div>
      <div class="workspace-tabs" role="tablist" aria-label="Workspaces">
        <button
          class="workspace-tab workspace-tab-all ${!active ? 'active' : ''}"
          role="tab"
          aria-selected=${!active}
          title="Show all open repositories"
          @click=${this.handleSelectAll}
        >
          ${renderAllWorkspacesIcon('workspace-all-icon')}
          <span>All</span>
        </button>

        ${this.workspaces.map((ws) => {
          const color = ws.color || DEFAULT_WORKSPACE_COLOR;
          const isActive = ws.id === active?.id;
          return html`
            <button
              class="workspace-tab ${isActive ? 'active' : ''}"
              role="tab"
              aria-selected=${isActive}
              title="${ws.description ? `${ws.name} — ${ws.description}` : ws.name}"
              style="--ws-color: ${color};"
              @click=${() => void this.handleWorkspaceSelect(ws)}
              @contextmenu=${(e: MouseEvent) => this.handleWorkspaceContextMenu(e, ws)}
            >
              <span
                class="workspace-color-btn"
                role="button"
                tabindex="0"
                title="Change color for ${ws.name}"
                aria-label="Change color for ${ws.name}"
                aria-haspopup="dialog"
                aria-expanded=${this.colorPicker?.workspaceId === ws.id}
                @click=${(e: MouseEvent) => this.handleColorDotClick(e, ws)}
                @keydown=${(e: KeyboardEvent) => this.handleColorDotKeydown(e, ws)}
              >
                <span class="workspace-color-dot" style="background: ${color};"></span>
              </span>
              <span class="workspace-tab-name">${ws.name}</span>
              <span class="workspace-tab-count">${ws.repositories.length}</span>
            </button>
          `;
        })}
      </div>

      <div class="workspace-actions">
        <button
          class="workspace-action-btn workspace-fetch-all-btn ${isFetching ? 'running' : ''}"
          title=${fetchLabel}
          aria-label=${fetchLabel}
          aria-keyshortcuts=${this.batchAriaShortcut('fetch')}
          aria-busy=${isFetching ? 'true' : 'false'}
          ?disabled=${batchDisabled}
          @click=${() => void this.handleBatchSync('fetch')}
        >
          ${isFetching
            ? html`<span class="workspace-action-spinner" aria-hidden="true"></span>`
            : renderFetchIcon()}
        </button>
        <button
          class="workspace-action-btn workspace-pull-all-btn ${isPulling ? 'running' : ''}"
          title=${pullLabel}
          aria-label=${pullLabel}
          aria-keyshortcuts=${this.batchAriaShortcut('pull')}
          aria-busy=${isPulling ? 'true' : 'false'}
          ?disabled=${batchDisabled}
          @click=${() => void this.handleBatchSync('pull')}
        >
          ${isPulling
            ? html`<span class="workspace-action-spinner" aria-hidden="true"></span>`
            : renderPullIcon()}
        </button>
        <span class="workspace-actions-divider" aria-hidden="true"></span>
        <button
          class="workspace-action-btn workspace-add-btn"
          title="New Workspace"
          aria-label="New Workspace"
          @click=${this.handleAddWorkspace}
        >
          ${renderNewWorkspaceIcon()}
        </button>
        <button
          class="workspace-action-btn workspace-manage-btn"
          title="Manage Workspaces"
          aria-label="Manage Workspaces"
          @click=${() => this.handleManageWorkspaces()}
        >
          ${renderManageWorkspacesIcon()}
        </button>
      </div>

      ${this.renderColorPopover()} ${this.renderContextMenu()}
    `;
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'gn-workspace-bar': GnWorkspaceBar;
  }
}
