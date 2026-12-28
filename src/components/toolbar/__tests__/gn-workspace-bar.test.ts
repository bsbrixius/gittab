/**
 * Tests for the workspace tab bar row: tab rendering, switching workspaces,
 * "All" tab behavior, inline color swatch popover, Escape handling with
 * overlay stack, Add (+) and Manage actions, and context menu.
 */

// ── Tauri mock (must be set before any imports) ────────────────────────────
let cbId = 0;
let mockInvoke: (command: string, args?: unknown) => Promise<unknown> = () => Promise.resolve(null);
(globalThis as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke: (command: string, args?: unknown) => mockInvoke(command, args),
  transformCallback: () => cbId++,
};
(globalThis as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  convertCallback: () => 0,
  unregisterListener: () => {},
};

// ── Imports (after Tauri mock) ─────────────────────────────────────────────
import { expect, fixture, html, waitUntil } from '@open-wc/testing';
import type { GnWorkspaceBar } from '../gn-workspace-bar.ts';
import '../gn-workspace-bar.ts';
import { workspaceStore } from '../../../stores/workspace.store.ts';
import { repositoryStore } from '../../../stores/repository.store.ts';
import { settingsStore } from '../../../stores/settings.store.ts';
import { uiStore } from '../../../stores/ui.store.ts';
import { pushOverlay, removeOverlay, resetOverlayStack } from '../../../utils/overlay-stack.ts';
import type { Repository, Workspace, WorkspaceRepoStatus } from '../../../types/git.types.ts';

function mockRepo(path: string, name = path.split('/').pop() ?? path): Repository {
  return {
    path,
    name,
    isValid: true,
    isBare: false,
    headRef: 'main',
    detachedHeadOid: null,
    state: 'clean',
    isShallow: false,
    isPartialClone: false,
    cloneFilter: null,
  };
}

function makeWorkspace(id: string, name: string, color: string, paths: string[]): Workspace {
  return {
    id,
    name,
    description: `${name} description`,
    color,
    repositories: paths.map((p) => ({ path: p, name: p.split('/').pop() ?? p })),
    createdAt: '2025-01-01T00:00:00Z',
    lastOpened: null,
  };
}

async function createBar(): Promise<GnWorkspaceBar> {
  return fixture<GnWorkspaceBar>(html`<gn-workspace-bar></gn-workspace-bar>`);
}

describe('gn-workspace-bar', () => {
  const wsAlpha = makeWorkspace('ws-alpha', 'Alpha', '#81c784', ['/work/a1', '/work/a2']);
  const wsBeta = makeWorkspace('ws-beta', 'Beta', '#ef5350', ['/work/b1']);

  beforeEach(() => {
    resetOverlayStack();
    workspaceStore.getState().reset();
    repositoryStore.getState().reset();
    uiStore.setState({ toasts: [] });
    mockInvoke = () => Promise.resolve(null);
  });

  it('renders All tab plus one tab per workspace with color dot and repo count', async () => {
    workspaceStore.getState().setWorkspaces([wsAlpha, wsBeta]);
    const el = await createBar();

    const wsTabs = Array.from(el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.workspace-tab'));
    expect(wsTabs).to.have.length(3);
    expect(wsTabs[0].textContent?.trim()).to.equal('All');
    expect(wsTabs[0].classList.contains('active')).to.be.true;
    expect(wsTabs[0].getAttribute('aria-selected')).to.equal('true');

    expect(wsTabs[1].querySelector('.workspace-tab-name')?.textContent?.trim()).to.equal('Alpha');
    expect(wsTabs[1].querySelector('.workspace-tab-count')?.textContent?.trim()).to.equal('2');
    expect(wsTabs[1].querySelector('.workspace-color-dot')).to.exist;

    expect(wsTabs[2].querySelector('.workspace-tab-name')?.textContent?.trim()).to.equal('Beta');
    expect(wsTabs[2].querySelector('.workspace-tab-count')?.textContent?.trim()).to.equal('1');
  });

  it('switches repositoryStore to the clicked workspace repositories and applies accent', async () => {
    workspaceStore.getState().setWorkspaces([wsAlpha, wsBeta]);
    mockInvoke = (command: string, args?: unknown) => {
      if (command === 'open_repository') {
        return Promise.resolve(mockRepo((args as { path: string }).path));
      }
      return Promise.resolve(null);
    };
    const el = await createBar();

    const wsTabs = el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.workspace-tab');
    wsTabs[1].click();

    await waitUntil(
      () => workspaceStore.getState().activeWorkspaceId === 'ws-alpha',
      'workspace Alpha to become active',
    );
    await el.updateComplete;

    expect(repositoryStore.getState().openRepositories.map((r) => r.repository.path)).to.deep.equal([
      '/work/a1',
      '/work/a2',
    ]);
    expect(el.classList.contains('has-active-workspace')).to.be.true;
    expect(el.style.getPropertyValue('--workspace-accent')).to.equal('#81c784');
  });

  it('clicking All clears activeWorkspaceId and restores saved All tabs', async () => {
    workspaceStore.getState().setWorkspaces([wsAlpha]);
    workspaceStore.getState().setActiveWorkspaceId('ws-alpha');
    workspaceStore.getState().setAllWorkspacePaths(['/all/first', '/all/second']);
    repositoryStore.getState().addRepository(mockRepo('/work/a1'));
    mockInvoke = (command: string, args?: unknown) => {
      if (command === 'open_repository') {
        return Promise.resolve(mockRepo((args as { path: string }).path));
      }
      return Promise.resolve(null);
    };
    const el = await createBar();

    const allTab = el.shadowRoot!.querySelector('.workspace-tab-all') as HTMLButtonElement;
    allTab.click();
    await waitUntil(
      () => repositoryStore.getState().openRepositories.length === 3,
      'restored All tabs plus previously open tab',
    );
    await el.updateComplete;

    expect(workspaceStore.getState().activeWorkspaceId).to.be.null;
    expect(workspaceStore.getState().allWorkspacePaths).to.deep.equal([]);
    expect(repositoryStore.getState().openRepositories.map((r) => r.repository.path)).to.deep.equal([
      '/all/first',
      '/all/second',
      '/work/a1',
    ]);
    expect(el.classList.contains('has-active-workspace')).to.be.false;
  });

  it('opens color swatch popover, saves selected color silently, and updates store', async () => {
    let savedWorkspace: Workspace | null = null;
    workspaceStore.getState().setWorkspaces([wsAlpha]);
    mockInvoke = (command: string, args?: unknown) => {
      if (command === 'save_workspace') {
        savedWorkspace = (args as { workspace: Workspace }).workspace;
        return Promise.resolve(savedWorkspace);
      }
      return Promise.resolve(null);
    };
    const el = await createBar();

    const colorBtn = el.shadowRoot!.querySelector('.workspace-color-btn') as HTMLElement;
    colorBtn.click();
    await el.updateComplete;

    const popover = el.shadowRoot!.querySelector('.workspace-color-popover');
    expect(popover).to.exist;

    const redSwatch = el.shadowRoot!.querySelector(
      'button[aria-label="Set workspace color #ef5350"]',
    ) as HTMLButtonElement;
    redSwatch.click();

    await waitUntil(
      () => workspaceStore.getState().workspaces[0].color === '#ef5350',
      'workspaceStore to update color',
    );
    await el.updateComplete;

    expect(savedWorkspace!.color).to.equal('#ef5350');
    expect(workspaceStore.getState().workspaces[0].color).to.equal('#ef5350');
    expect(el.shadowRoot!.querySelector('.workspace-color-popover')).to.be.null;
    expect(uiStore.getState().toasts).to.have.length(0);
  });

  it('closes color popover on Escape only when no higher overlay owns Escape', async () => {
    workspaceStore.getState().setWorkspaces([wsAlpha]);
    const el = await createBar();

    const colorBtn = el.shadowRoot!.querySelector('.workspace-color-btn') as HTMLElement;
    colorBtn.click();
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('.workspace-color-popover')).to.exist;

    const topModal = {};
    pushOverlay(topModal);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('.workspace-color-popover')).to.exist;

    removeOverlay(topModal);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('.workspace-color-popover')).to.be.null;
  });

  it('dispatches open-workspace-manager with createNew when + is clicked', async () => {
    const el = await createBar();
    let detail: unknown = null;
    el.addEventListener('open-workspace-manager', (e: Event) => {
      detail = (e as CustomEvent).detail;
    });

    const addBtn = el.shadowRoot!.querySelector('.workspace-add-btn') as HTMLButtonElement;
    addBtn.click();

    expect(detail).to.deep.equal({ createNew: true });
  });

  it('dispatches open-workspace-manager with workspaceId from manage button and context menu', async () => {
    workspaceStore.getState().setWorkspaces([wsAlpha, wsBeta]);
    workspaceStore.getState().setActiveWorkspaceId('ws-alpha');
    const el = await createBar();

    const details: unknown[] = [];
    el.addEventListener('open-workspace-manager', (e: Event) => {
      details.push((e as CustomEvent).detail);
    });

    const manageBtn = el.shadowRoot!.querySelector('.workspace-manage-btn') as HTMLButtonElement;
    manageBtn.click();
    expect(details[0]).to.deep.equal({ workspaceId: 'ws-alpha' });

    const betaTab = el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.workspace-tab')[2];
    betaTab.dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 20 }),
    );
    await el.updateComplete;

    const items = el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.context-menu-item');
    const manageItem = Array.from(items).find((i) => i.textContent?.includes('Manage Workspace'));
    expect(manageItem).to.exist;
    manageItem!.click();
    expect(details[1]).to.deep.equal({ workspaceId: 'ws-beta' });
  });

  describe('batch Fetch All / Pull All controls', () => {
    const ONE_REMOTE = [{ name: 'origin', url: 'https://example.test/o/r.git', pushUrl: null }];

    beforeEach(() => {
      settingsStore.setState({ offlineMode: false, confirmNetworkOps: false, remoteAllowlist: [] });
    });

    it('renders Fetch All and Pull All buttons before +/Manage, disabled when scope is empty, with scope-specific labels', async () => {
      const emptyWs = makeWorkspace('ws-empty', 'Empty', '#4fc3f7', []);
      workspaceStore.getState().setWorkspaces([wsAlpha, emptyWs]);
      const el = await createBar();

      const actions = el.shadowRoot!.querySelector('.workspace-actions')!;
      const buttons = Array.from(actions.querySelectorAll<HTMLButtonElement>('button'));
      expect(buttons[0].classList.contains('workspace-fetch-all-btn')).to.be.true;
      expect(buttons[1].classList.contains('workspace-pull-all-btn')).to.be.true;
      expect(buttons[2].classList.contains('workspace-add-btn')).to.be.true;
      expect(buttons[3].classList.contains('workspace-manage-btn')).to.be.true;
      expect(actions.querySelector('.workspace-actions-divider')).to.exist;

      // In "All" mode with 0 open tabs: disabled
      expect(buttons[0].disabled).to.be.true;
      expect(buttons[1].disabled).to.be.true;
      expect(buttons[0].getAttribute('title')).to.contain('no open repositories');
      expect(buttons[0].getAttribute('aria-label')).to.equal(buttons[0].getAttribute('title'));

      // Add 2 open tabs in "All" mode: enabled with open repo count
      repositoryStore.getState().addRepository(mockRepo('/open/one', 'one'));
      repositoryStore.getState().addRepository(mockRepo('/open/two', 'two'));
      await el.updateComplete;

      const isMac = navigator.platform.toLowerCase().includes('mac');
      const fetchShortcut = isMac ? '⌘⌥F' : 'Ctrl+Alt+F';
      const pullShortcut = isMac ? '⌘⌥P' : 'Ctrl+Alt+P';
      const fetchAria = isMac ? 'Meta+Alt+F' : 'Control+Alt+F';
      const pullAria = isMac ? 'Meta+Alt+P' : 'Control+Alt+P';

      expect(buttons[0].disabled).to.be.false;
      expect(buttons[1].disabled).to.be.false;
      expect(buttons[0].getAttribute('title')).to.equal(
        `Fetch all 2 open repositories (${fetchShortcut})`,
      );
      expect(buttons[1].getAttribute('title')).to.equal(
        `Pull all 2 open repositories (${pullShortcut})`,
      );
      expect(buttons[0].getAttribute('aria-keyshortcuts')).to.equal(fetchAria);
      expect(buttons[1].getAttribute('aria-keyshortcuts')).to.equal(pullAria);

      // Switch to empty named workspace: disabled again
      workspaceStore.getState().setActiveWorkspaceId('ws-empty');
      await el.updateComplete;
      expect(buttons[0].disabled).to.be.true;
      expect(buttons[1].disabled).to.be.true;
      expect(buttons[0].getAttribute('title')).to.contain('Empty');

      // Switch to named workspace with 2 repos: enabled with workspace name
      workspaceStore.getState().setActiveWorkspaceId('ws-alpha');
      await el.updateComplete;
      expect(buttons[0].disabled).to.be.false;
      expect(buttons[0].getAttribute('title')).to.equal(
        `Fetch all 2 repositories in "Alpha" (${fetchShortcut})`,
      );
      expect(buttons[1].getAttribute('title')).to.equal(
        `Pull all 2 repositories in "Alpha" (${pullShortcut})`,
      );
    });

    it('fetches active named workspace repos with aria-busy + spinner while running and dispatches workspace-batch-complete', async () => {
      workspaceStore.getState().setWorkspaces([wsAlpha]);
      workspaceStore.getState().setActiveWorkspaceId('ws-alpha');

      let releaseFetch!: () => void;
      const fetchedPaths: string[] = [];
      let validatedWorkspaceId: string | null = null;
      mockInvoke = (command: string, args?: unknown) => {
        if (command === 'validate_workspace_repositories') {
          validatedWorkspaceId = (args as { workspaceId: string }).workspaceId;
          return Promise.resolve([
            { path: '/work/a1', name: 'a1', exists: true, isValidRepo: true, changedFilesCount: 0, currentBranch: 'main', isDetached: false, ahead: 0, behind: 0 },
            { path: '/work/a2', name: 'a2', exists: true, isValidRepo: true, changedFilesCount: 0, currentBranch: 'main', isDetached: false, ahead: 0, behind: 0 },
          ] satisfies WorkspaceRepoStatus[]);
        }
        if (command === 'get_remotes') return Promise.resolve(ONE_REMOTE);
        if (command === 'fetch') {
          const path = (args as { path: string }).path;
          fetchedPaths.push(path);
          if (path === '/work/a1') {
            return new Promise((resolve) => {
              releaseFetch = () => resolve(null);
            });
          }
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      };

      const el = await createBar();
      let completedDetail: { paths: string[]; operation: string } | null = null;
      el.addEventListener('workspace-batch-complete', (e: Event) => {
        completedDetail = (e as CustomEvent).detail;
      });

      const fetchBtn = el.shadowRoot!.querySelector('.workspace-fetch-all-btn') as HTMLButtonElement;
      const pullBtn = el.shadowRoot!.querySelector('.workspace-pull-all-btn') as HTMLButtonElement;
      fetchBtn.click();

      await waitUntil(() => fetchedPaths.length === 1, 'first fetch to start');
      await el.updateComplete;

      expect(fetchBtn.disabled).to.be.true;
      expect(pullBtn.disabled).to.be.true;
      expect(fetchBtn.getAttribute('aria-busy')).to.equal('true');
      expect(pullBtn.getAttribute('aria-busy')).to.equal('false');
      expect(fetchBtn.querySelector('.workspace-action-spinner')).to.exist;
      expect(pullBtn.querySelector('.workspace-action-spinner')).to.be.null;

      releaseFetch();
      await waitUntil(() => completedDetail !== null, 'workspace-batch-complete event');
      await el.updateComplete;

      expect(validatedWorkspaceId).to.equal('ws-alpha');
      expect(fetchedPaths).to.deep.equal(['/work/a1', '/work/a2']);
      expect(completedDetail).to.deep.equal({
        paths: ['/work/a1', '/work/a2'],
        operation: 'fetch',
      });
      expect(fetchBtn.disabled).to.be.false;
      expect(fetchBtn.getAttribute('aria-busy')).to.equal('false');
      expect(workspaceStore.getState().batchOperation).to.be.null;
    });

    it('pulls all currently open tabs in All mode and dispatches workspace-batch-complete', async () => {
      repositoryStore.getState().addRepository(mockRepo('/open/one', 'one'));
      repositoryStore.getState().addRepository(mockRepo('/open/two', 'two'));

      const pulledPaths: string[] = [];
      let validateCalled = false;
      mockInvoke = (command: string, args?: unknown) => {
        if (command === 'validate_workspace_repositories') {
          validateCalled = true;
          return Promise.resolve([]);
        }
        if (command === 'get_remotes') return Promise.resolve(ONE_REMOTE);
        if (command === 'pull') {
          pulledPaths.push((args as { path: string }).path);
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      };

      const el = await createBar();
      let completedDetail: { paths: string[]; operation: string } | null = null;
      el.addEventListener('workspace-batch-complete', (e: Event) => {
        completedDetail = (e as CustomEvent).detail;
      });

      const pullBtn = el.shadowRoot!.querySelector('.workspace-pull-all-btn') as HTMLButtonElement;
      pullBtn.click();

      await waitUntil(() => completedDetail !== null, 'workspace-batch-complete event for pull');
      await el.updateComplete;

      expect(validateCalled).to.be.false;
      expect(pulledPaths).to.deep.equal(['/open/one', '/open/two']);
      expect(completedDetail).to.deep.equal({
        paths: ['/open/one', '/open/two'],
        operation: 'pull',
      });
      expect(workspaceStore.getState().batchOperation).to.be.null;
    });

    it('reports missing named-workspace repos as unavailable and resets batchOperation', async () => {
      workspaceStore.getState().setWorkspaces([wsAlpha]);
      workspaceStore.getState().setActiveWorkspaceId('ws-alpha');

      mockInvoke = (command: string) => {
        if (command === 'validate_workspace_repositories') {
          return Promise.resolve([
            { path: '/work/a1', name: 'a1', exists: true, isValidRepo: true, changedFilesCount: 0, currentBranch: 'main', isDetached: false, ahead: 0, behind: 0 },
            { path: '/work/a2', name: 'a2', exists: false, isValidRepo: false, changedFilesCount: 0, currentBranch: null, isDetached: false, ahead: 0, behind: 0 },
          ] satisfies WorkspaceRepoStatus[]);
        }
        if (command === 'get_remotes') return Promise.resolve(ONE_REMOTE);
        return Promise.resolve(null);
      };

      const el = await createBar();
      let completedDetail: { paths: string[]; operation: string } | null = null;
      el.addEventListener('workspace-batch-complete', (e: Event) => {
        completedDetail = (e as CustomEvent).detail;
      });

      const fetchBtn = el.shadowRoot!.querySelector('.workspace-fetch-all-btn') as HTMLButtonElement;
      fetchBtn.click();

      await waitUntil(() => completedDetail !== null, 'batch completion with unavailable repo');

      expect(completedDetail).to.deep.equal({ paths: ['/work/a1'], operation: 'fetch' });
      expect(uiStore.getState().toasts).to.have.length(1);
      expect(uiStore.getState().toasts[0].message).to.contain('1 succeeded');
      expect(uiStore.getState().toasts[0].message).to.contain('1 unavailable');
      expect(workspaceStore.getState().batchOperation).to.be.null;
    });
  });
});
