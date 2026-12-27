/**
 * Tests for the Fork-style Repository Manager Dialog (`gn-repository-manager-dialog`):
 * empty state, instant cached open, fuzzy filtering & keyboard navigation,
 * overlay stack & focus restoration, active-workspace persistence on selection,
 * sequential multi-root scanning with cancel/close race guards, deduplication, and badges.
 */

// ── Tauri mock (must be set before any imports) ────────────────────────────
const invokeCallArgs: Array<{ command: string; args: Record<string, unknown> }> = [];
const mockResponses: Record<string, (args: Record<string, unknown>) => unknown> = {};
const eventListeners: Map<string, Array<(event: { payload: unknown }) => void>> = new Map();

let cbId = 0;
const callbacks = new Map<number, (payload: unknown) => void>();

(globalThis as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke: (command: string, args?: Record<string, unknown>) => {
    invokeCallArgs.push({ command, args: args || {} });
    if (command === 'plugin:event|listen' && args) {
      const eventName = args.event as string;
      const handlerId = args.handler as number;
      const cb = callbacks.get(handlerId);
      if (cb) {
        const list = eventListeners.get(eventName) ?? [];
        list.push(cb as (event: { payload: unknown }) => void);
        eventListeners.set(eventName, list);
      }
      return Promise.resolve(handlerId);
    }
    const handler = mockResponses[command];
    try {
      return Promise.resolve(handler ? handler(args || {}) : null);
    } catch (err) {
      return Promise.reject(err);
    }
  },
  transformCallback: (callback?: (payload: unknown) => void) => {
    const id = ++cbId;
    if (callback) callbacks.set(id, callback);
    return id;
  },
};
(globalThis as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  unregisterListener: () => {},
};

// ── Imports (after Tauri mock) ─────────────────────────────────────────────
import { aTimeout, expect, fixture, html, waitUntil } from '@open-wc/testing';
import '../gn-repository-manager-dialog.ts';
import type { GnRepositoryManagerDialog } from '../gn-repository-manager-dialog.ts';
import {
  repositoryManagerStore,
  normalizeRepoPathKey,
} from '../../../stores/repository-manager.store.ts';
import {
  repositoryStore,
  workspaceStore,
  settingsStore,
  uiStore,
} from '../../../stores/index.ts';
import { pushOverlay, removeOverlay, resetOverlayStack } from '../../../utils/overlay-stack.ts';
import type { Repository, Workspace } from '../../../types/git.types.ts';
import type { RepositoryScanResult } from '../../../services/repo-scan.service.ts';

function emitTauriEvent(name: string, payload: unknown): void {
  const listeners = eventListeners.get(name) ?? [];
  for (const listener of listeners) {
    listener({ payload });
  }
}

function mockRepoPayload(path: string, isBare = false): Repository {
  const normalized = path.replace(/\\/g, '/').replace(/\/+$/, '');
  return {
    path,
    name: normalized.split('/').pop() || path,
    isValid: true,
    isBare,
    headRef: 'main',
    detachedHeadOid: null,
    state: 'clean',
    isShallow: false,
    isPartialClone: false,
    cloneFilter: null,
  };
}

function makeWorkspace(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: 'ws-work',
    name: 'Work',
    description: 'Work repos',
    color: '#4fc3f7',
    repositories: [],
    createdAt: '2026-01-01T00:00:00Z',
    lastOpened: null,
    ...overrides,
  };
}

function makeScanResult(overrides: Partial<RepositoryScanResult> = {}): RepositoryScanResult {
  return {
    root: '/code',
    repositories: [
      { path: '/code/alpha', name: 'alpha', isBare: false },
      { path: '/code/clients/acme-web', name: 'acme-web', isBare: false },
    ],
    scannedDirectories: 10,
    truncated: false,
    cancelled: false,
    ...overrides,
  };
}

function query<T extends Element>(el: GnRepositoryManagerDialog, selector: string): T | null {
  return el.shadowRoot!.querySelector<T>(selector);
}

function queryAll<T extends Element>(el: GnRepositoryManagerDialog, selector: string): T[] {
  return Array.from(el.shadowRoot!.querySelectorAll<T>(selector));
}

function allText(el: GnRepositoryManagerDialog): string {
  return (el.shadowRoot?.textContent ?? '').replace(/\s+/g, ' ').trim();
}

function buttonWithText(el: GnRepositoryManagerDialog, label: string): HTMLButtonElement {
  const match = queryAll<HTMLButtonElement>(el, 'button').find((b) =>
    (b.textContent ?? '').replace(/\s+/g, ' ').trim().includes(label),
  );
  if (!match) throw new Error(`No button containing "${label}"`);
  return match;
}

describe('gn-repository-manager-dialog', () => {
  beforeEach(() => {
    invokeCallArgs.length = 0;
    eventListeners.clear();
    callbacks.clear();
    for (const key of Object.keys(mockResponses)) {
      delete mockResponses[key];
    }
    resetOverlayStack();
    localStorage.removeItem('gittab-repository-manager');
    repositoryManagerStore.getState().reset();
    repositoryStore.getState().reset();
    workspaceStore.getState().reset();
    settingsStore.getState().resetToDefaults();
    uiStore.setState({ toasts: [] });

    mockResponses['open_repository'] = (args) => mockRepoPayload(args.path as string);
  });

  afterEach(() => {
    resetOverlayStack();
  });

  describe('empty state', () => {
    it('shows Add Root Folder button when no roots are configured', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      expect(buttonWithText(el, 'Add Root Folder')).to.exist;
      expect(allText(el)).to.not.contain('Use default clone folder');
      expect(invokeCallArgs.some((c) => c.command === 'scan_for_repositories')).to.equal(false);
    });

    it('offers one-click default clone folder button without auto-scanning before click', async () => {
      settingsStore.getState().setDefaultClonePath('C:\\Development');
      mockResponses['scan_for_repositories'] = (args) =>
        makeScanResult({
          root: args.path as string,
          repositories: [
            { path: 'C:\\Development\\app', name: 'app', isBare: false },
          ],
        });

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const useDefaultBtn = buttonWithText(el, 'Use default clone folder');
      expect(useDefaultBtn.textContent).to.contain('C:\\Development');
      expect(
        invokeCallArgs.some((c) => c.command === 'scan_for_repositories'),
        'must not scan unasked before clicking button',
      ).to.equal(false);

      useDefaultBtn.click();
      await waitUntil(() => queryAll(el, '.repo-item').length === 1, 'scanned repo to render');

      expect(repositoryManagerStore.getState().rootFolders).to.deep.equal(['C:\\Development']);
      const scanCall = invokeCallArgs.find((c) => c.command === 'scan_for_repositories');
      expect(scanCall?.args.path).to.equal('C:\\Development');
    });
  });

  describe('instant cached open & Fork-style collapsible folder tree', () => {
    it('renders subfolders collapsed alphabetically before direct repos without scanning', async () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/code/Development');
      store.setRootScanResult(
        '/code/Development',
        makeScanResult({
          root: '/code/Development',
          repositories: [
            { path: '/code/Development/alpha', name: 'alpha', isBare: false },
            { path: '/code/Development/clients/acme-web', name: 'acme-web', isBare: false },
            { path: '/code/Development/clients/beta-api', name: 'beta-api', isBare: false },
            { path: '/code/Development/_AI/toolkit', name: 'toolkit', isBare: false },
          ],
        }),
      );

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      expect(
        invokeCallArgs.some((c) => c.command === 'scan_for_repositories'),
        'must not rescan when cache exists',
      ).to.equal(false);

      // Subfolders start collapsed and appear alphabetically before direct root repos.
      const folders = queryAll<HTMLElement>(el, '.folder-row');
      expect(folders.map((f) => f.querySelector('.folder-name')?.textContent?.trim())).to.deep.equal([
        '_AI',
        'clients',
      ]);
      expect(folders[0].getAttribute('aria-expanded')).to.equal('false');
      expect(queryAll(el, '.repo-item')).to.have.lengthOf(1);
      expect(query(el, '.repo-item .repo-name')?.textContent?.trim()).to.equal('alpha');

      // Clicking a folder expands it and shows its nested repos.
      folders[1].click();
      await el.updateComplete;
      expect(queryAll(el, '.folder-row')[1].getAttribute('aria-expanded')).to.equal('true');
      expect(queryAll(el, '.repo-item .repo-name').map((n) => n.textContent?.trim())).to.deep.equal([
        'acme-web',
        'beta-api',
        'alpha',
      ]);

      // Clicking again collapses it.
      queryAll<HTMLElement>(el, '.folder-row')[1].click();
      await el.updateComplete;
      expect(queryAll(el, '.repo-item')).to.have.lengthOf(1);
    });

    it('groups nested repositories cleanly under a Windows drive root (e.g. D:\\)', async () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('D:\\');
      store.setRootScanResult(
        'D:\\',
        makeScanResult({
          root: 'D:\\',
          repositories: [
            { path: 'D:\\direct-repo', name: 'direct-repo', isBare: false },
            { path: 'D:\\clients\\acme', name: 'acme', isBare: false },
          ],
        }),
      );

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const folderNames = queryAll(el, '.folder-row .folder-name').map((f) =>
        f.textContent?.trim(),
      );
      expect(folderNames).to.deep.equal(['clients']);

      query<HTMLElement>(el, '.folder-row')!.click();
      await el.updateComplete;

      const paths = queryAll(el, '.repo-item .repo-path').map((p) => p.textContent?.trim());
      expect(paths).to.deep.equal(['clients/acme', 'direct-repo']);
    });

    it('renders a collapsible Recent section above Repositories when recent repos exist', async () => {
      repositoryStore.getState().addRecentRepository('/code/recent-app', 'recent-app');
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/code/Development');
      store.setRootScanResult(
        '/code/Development',
        makeScanResult({
          root: '/code/Development',
          repositories: [{ path: '/code/Development/alpha', name: 'alpha', isBare: false }],
        }),
      );

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const sections = queryAll(el, '.section-header').map((s) => s.textContent?.trim());
      expect(sections[0]).to.contain('Recent');
      expect(sections[1]).to.contain('Repositories');
      expect(queryAll(el, '.recent-item')).to.have.lengthOf(1);

      // Collapse Recent section
      query<HTMLButtonElement>(el, '.section-recent')!.click();
      await el.updateComplete;
      expect(queryAll(el, '.recent-item')).to.have.lengthOf(0);
      expect(queryAll(el, '.repo-item')).to.have.lengthOf(1);
    });

    it('surfaces a truncation warning notice when any cached root is truncated', async () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/code');
      store.setRootScanResult('/code', makeScanResult({ root: '/code', truncated: true }));

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const notice = query(el, '.notice.warning');
      expect(notice).to.exist;
      expect(notice!.textContent).to.contain('stopped early');
    });
  });

  describe('fuzzy search, keyboard navigation, hover guard & overlay stack', () => {
    beforeEach(() => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/code/Development');
      store.setRootScanResult(
        '/code/Development',
        makeScanResult({
          root: '/code/Development',
          repositories: [
            { path: '/code/Development/alpha', name: 'alpha', isBare: false },
            { path: '/code/Development/clients/acme-web', name: 'acme-web', isBare: false },
            { path: '/code/Development/tools/zeta-cli', name: 'zeta-cli', isBare: false },
          ],
        }),
      );
    });

    it('filters by repo name and relative subfolder path, auto-expanding matching folders', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      // Collapsed initially: only direct root repo "alpha" is visible.
      expect(queryAll(el, '.repo-item')).to.have.lengthOf(1);

      const input = query<HTMLInputElement>(el, '.search-input')!;
      input.value = 'clients';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      const items = queryAll(el, '.repo-item');
      expect(items).to.have.lengthOf(1);
      expect(items[0].textContent).to.contain('acme-web');
      expect(query(el, '.folder-name mark')).to.exist;

      input.value = 'zeta';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      const zetaItems = queryAll(el, '.repo-item');
      expect(zetaItems).to.have.lengthOf(1);
      expect(zetaItems[0].textContent).to.contain('zeta-cli');
      expect(zetaItems[0].querySelector('.repo-name mark')).to.exist;

      // Clearing search restores collapsed subfolder state.
      input.value = '';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;
      expect(queryAll(el, '.repo-item')).to.have.lengthOf(1);
    });

    it('supports ArrowDown, ArrowUp, ArrowRight, ArrowLeft, Home, End, and Enter on tree rows', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const input = query<HTMLInputElement>(el, '.search-input')!;
      const selectedLabel = () => {
        const row = query(el, '.tree-row.selected');
        return (
          row?.querySelector('.folder-name')?.textContent?.trim() ??
          row?.querySelector('.repo-name')?.textContent?.trim()
        );
      };

      // Visible order (collapsed): [clients, tools, alpha]
      expect(selectedLabel()).to.equal('clients');

      // ArrowRight expands "clients"
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
      await el.updateComplete;
      expect(queryAll(el, '.folder-row')[0].getAttribute('aria-expanded')).to.equal('true');

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await el.updateComplete;
      expect(selectedLabel()).to.equal('acme-web');

      // ArrowLeft on child repo jumps back to parent folder "clients"
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      await el.updateComplete;
      expect(selectedLabel()).to.equal('clients');

      // ArrowLeft on expanded folder collapses it
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
      await el.updateComplete;
      expect(queryAll(el, '.folder-row')[0].getAttribute('aria-expanded')).to.equal('false');

      // Enter toggles folder expand/collapse
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await el.updateComplete;
      expect(queryAll(el, '.folder-row')[0].getAttribute('aria-expanded')).to.equal('true');

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      await el.updateComplete;
      expect(selectedLabel()).to.equal('alpha');

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      await el.updateComplete;
      expect(selectedLabel()).to.equal('tools');

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      await el.updateComplete;
      expect(selectedLabel()).to.equal('clients');
    });

    it('guards against parked-cursor hover hijacking until mousemove', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const rows = queryAll<HTMLElement>(el, '.tree-row');
      expect(rows[0].classList.contains('selected')).to.equal(true);

      // Parked cursor mouseenter before any mousemove must not hijack selection
      rows[2].dispatchEvent(new MouseEvent('mouseenter'));
      await el.updateComplete;
      expect(rows[0].classList.contains('selected')).to.equal(true);
      expect(rows[2].classList.contains('selected')).to.equal(false);

      // Real pointer movement arms hover selection
      rows[2].dispatchEvent(new MouseEvent('mousemove'));
      await el.updateComplete;
      expect(rows[2].classList.contains('selected')).to.equal(true);

      // Subsequent mouseenter now tracks normally
      rows[1].dispatchEvent(new MouseEvent('mouseenter'));
      await el.updateComplete;
      expect(rows[1].classList.contains('selected')).to.equal(true);
    });

    it('only closes on Escape when top overlay and restores focus on close', async () => {
      const trigger = await fixture<HTMLButtonElement>(html`<button>Open</button>`);
      trigger.focus();

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      let closeCount = 0;
      el.addEventListener('close', () => {
        closeCount++;
      });

      el.open = true;
      await el.updateComplete;
      el.focusSearch();
      expect(el.shadowRoot!.activeElement).to.equal(query(el, '.search-input'));

      // Push another overlay on top: Escape must NOT close this dialog
      const topOverlay = {};
      pushOverlay(topOverlay);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await el.updateComplete;
      expect(el.open).to.equal(true);
      expect(closeCount).to.equal(0);

      // Removing the top overlay restores Escape ownership to this dialog
      removeOverlay(topOverlay);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await el.updateComplete;
      expect(el.open).to.equal(false);
      expect(closeCount).to.equal(1);
      expect(document.activeElement).to.equal(trigger);
    });
  });

  describe('repository selection & workspace persistence', () => {
    beforeEach(() => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('C:\\Development');
      store.setRootScanResult(
        'C:\\Development',
        makeScanResult({
          root: 'C:\\Development',
          repositories: [
            { path: 'C:\\Development\\app', name: 'app', isBare: false },
            { path: 'C:\\Development\\existing', name: 'existing', isBare: false },
          ],
        }),
      );
    });

    it('opens tab and persists repo to active named workspace when not already present', async () => {
      const ws = makeWorkspace({
        id: 'ws-1',
        name: 'Work',
        repositories: [{ path: 'c:/development/existing/', name: 'existing' }],
      });
      workspaceStore.getState().setWorkspaces([ws]);
      workspaceStore.getState().setActiveWorkspaceId('ws-1');

      mockResponses['add_repository_to_workspace'] = (args) => ({
        ...ws,
        repositories: [
          ...ws.repositories,
          { path: args.path as string, name: args.name as string },
        ],
      });

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      let closed = false;
      el.addEventListener('close', () => {
        closed = true;
      });

      el.open = true;
      await el.updateComplete;

      // Select "app" via Enter
      const input = query<HTMLInputElement>(el, '.search-input')!;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await waitUntil(() => closed, 'dialog to close after selection');

      expect(
        repositoryStore.getState().openRepositories.map((r) => r.repository.path),
      ).to.deep.equal(['C:\\Development\\app']);

      const addCall = invokeCallArgs.find((c) => c.command === 'add_repository_to_workspace');
      expect(addCall).to.exist;
      expect(addCall!.args).to.deep.equal({
        workspaceId: 'ws-1',
        path: 'C:\\Development\\app',
        name: 'app',
      });

      const updatedWs = workspaceStore.getState().workspaces.find((w) => w.id === 'ws-1');
      expect(updatedWs?.repositories).to.have.lengthOf(2);
    });

    it('skips add_repository_to_workspace when repo is already in workspace under normalized path', async () => {
      const ws = makeWorkspace({
        id: 'ws-1',
        name: 'Work',
        repositories: [{ path: 'c:/development/existing/', name: 'existing' }],
      });
      workspaceStore.getState().setWorkspaces([ws]);
      workspaceStore.getState().setActiveWorkspaceId('ws-1');

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      let closed = false;
      el.addEventListener('close', () => {
        closed = true;
      });

      el.open = true;
      await el.updateComplete;

      const rows = queryAll<HTMLElement>(el, '.repo-item');
      const existingRow = rows.find((r) => r.textContent?.includes('existing'))!;
      existingRow.click();

      await waitUntil(() => closed, 'dialog to close');
      expect(
        invokeCallArgs.some((c) => c.command === 'add_repository_to_workspace'),
        'must not re-add repo already in workspace',
      ).to.equal(false);
    });

    it('only opens tab when All workspace (activeWorkspaceId === null) is active', async () => {
      workspaceStore.getState().setActiveWorkspaceId(null);

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      let closed = false;
      el.addEventListener('close', () => {
        closed = true;
      });

      el.open = true;
      await el.updateComplete;

      queryAll<HTMLElement>(el, '.repo-item')[0].click();
      await waitUntil(() => closed, 'dialog to close');

      expect(repositoryStore.getState().openRepositories).to.have.lengthOf(1);
      expect(invokeCallArgs.some((c) => c.command === 'add_repository_to_workspace')).to.equal(
        false,
      );
    });

    it('surfaces error toast and stays open when opening repository fails', async () => {
      mockResponses['open_repository'] = () => {
        throw new Error('repository corrupted');
      };

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      queryAll<HTMLElement>(el, '.repo-item')[0].click();
      await waitUntil(() => uiStore.getState().toasts.length > 0, 'error toast');

      expect(el.open).to.equal(true);
      expect(uiStore.getState().toasts[0].type).to.equal('error');
      expect(uiStore.getState().toasts[0].message).to.contain('repository corrupted');
    });

    it('shows warning toast and keeps tab open if adding to workspace fails', async () => {
      const ws = makeWorkspace({ id: 'ws-1', name: 'Work', repositories: [] });
      workspaceStore.getState().setWorkspaces([ws]);
      workspaceStore.getState().setActiveWorkspaceId('ws-1');
      mockResponses['add_repository_to_workspace'] = () => {
        throw new Error('disk full');
      };

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      let closed = false;
      el.addEventListener('close', () => {
        closed = true;
      });

      el.open = true;
      await el.updateComplete;

      queryAll<HTMLElement>(el, '.repo-item')[0].click();
      await waitUntil(() => closed, 'dialog closes after opening tab');

      expect(repositoryStore.getState().openRepositories).to.have.lengthOf(1);
      const warningToast = uiStore.getState().toasts.find((t) => t.type === 'warning');
      expect(warningToast).to.exist;
      expect(warningToast!.message).to.contain('disk full');
    });
  });

  describe('sequential multi-root scanning, depth selector & cancel/close races', () => {
    it('scans multiple uncached roots strictly sequentially and updates cache after each root', async () => {
      repositoryManagerStore.getState().addRootFolder('/root-one');
      repositoryManagerStore.getState().addRootFolder('/root-two');

      let resolveFirst: (value: unknown) => void = () => {};
      let resolveSecond: (value: unknown) => void = () => {};
      const startedRoots: string[] = [];

      mockResponses['scan_for_repositories'] = (args) => {
        const path = args.path as string;
        startedRoots.push(path);
        if (path === '/root-one') {
          return new Promise((resolve) => {
            resolveFirst = resolve;
          });
        }
        return new Promise((resolve) => {
          resolveSecond = resolve;
        });
      };

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      await waitUntil(() => startedRoots.length === 1, 'root-one scan to start');
      await aTimeout(15);
      expect(startedRoots, 'root-two must NOT start while root-one is running').to.deep.equal([
        '/root-one',
      ]);

      // Emit progress and verify live display
      emitTauriEvent('repository-scan-progress', {
        scannedDirectories: 7,
        found: 2,
        currentPath: '/root-one/sub',
      });
      await el.updateComplete;
      expect(allText(el)).to.contain('7 folders');

      resolveFirst(
        makeScanResult({
          root: '/root-one',
          repositories: [{ path: '/root-one/repo-a', name: 'repo-a', isBare: false }],
        }),
      );

      await waitUntil(() => startedRoots.length === 2, 'root-two scan to start after root-one');
      expect(
        repositoryManagerStore.getState().scanCache[normalizeRepoPathKey('/root-one')],
      ).to.exist;

      resolveSecond(
        makeScanResult({
          root: '/root-two',
          repositories: [{ path: '/root-two/repo-b', name: 'repo-b', isBare: false }],
        }),
      );

      await waitUntil(() => queryAll(el, '.repo-item').length === 2, 'both roots rendered');
      expect(startedRoots).to.deep.equal(['/root-one', '/root-two']);
    });

    it('triggers rescan with updated maxDepth when Depth selector changes', async () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/code');
      store.setRootScanResult('/code', makeScanResult({ root: '/code' }));

      mockResponses['scan_for_repositories'] = (args) =>
        makeScanResult({ root: args.path as string });

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const select = query<HTMLSelectElement>(el, '.depth-select')!;
      expect(select.value).to.equal('4');

      select.value = '7';
      select.dispatchEvent(new Event('change'));

      await waitUntil(
        () => invokeCallArgs.some((c) => c.command === 'scan_for_repositories'),
        'rescan to be triggered on depth change',
      );
      expect(repositoryManagerStore.getState().maxDepth).to.equal(7);
      const scanCall = invokeCallArgs.find((c) => c.command === 'scan_for_repositories')!;
      expect(scanCall.args).to.deep.equal({ path: '/code', maxDepth: 7 });
    });

    it('awaits pendingCancel before starting next scan and drops late results from superseded scanToken', async () => {
      repositoryManagerStore.getState().addRootFolder('/code');

      let finishOldScan: (value: unknown) => void = () => {};
      let releaseCancel: () => void = () => {};
      let cancelResolved = false;
      let secondScanSawCancelResolved = false;
      let scanCount = 0;

      mockResponses['cancel_repository_scan'] = () =>
        new Promise((resolve) => {
          releaseCancel = () => {
            cancelResolved = true;
            resolve(null);
          };
        });

      mockResponses['scan_for_repositories'] = () => {
        scanCount++;
        if (scanCount === 1) {
          return new Promise((resolve) => {
            finishOldScan = resolve;
          });
        }
        secondScanSawCancelResolved = cancelResolved;
        return makeScanResult({
          root: '/code',
          repositories: [{ path: '/code/fresh-repo', name: 'fresh-repo', isBare: false }],
        });
      };

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      await waitUntil(() => scanCount === 1, 'first scan to reach backend');

      // Close mid-scan: must issue cancel_repository_scan
      el.open = false;
      await el.updateComplete;
      await waitUntil(
        () => invokeCallArgs.some((c) => c.command === 'cancel_repository_scan'),
        'cancel_repository_scan on close',
      );

      // Reopen before cancel finishes: second scan must WAIT for pendingCancel
      el.open = true;
      await el.updateComplete;
      await aTimeout(15);
      expect(scanCount, 'second scan must not start while cancel is pending').to.equal(1);

      // Late result from old scan arrives: must be dropped by scanToken
      finishOldScan(
        makeScanResult({
          root: '/code',
          repositories: [{ path: '/code/stale-repo', name: 'stale-repo', isBare: false }],
        }),
      );
      await aTimeout(10);
      expect(
        repositoryManagerStore.getState().scanCache[normalizeRepoPathKey('/code')],
        'stale result must not populate cache',
      ).to.equal(undefined);

      // Release cancel: now second scan runs and populates fresh-repo
      releaseCancel();
      await waitUntil(() => queryAll(el, '.repo-item').length === 1, 'fresh scan result');
      expect(secondScanSawCancelResolved).to.equal(true);
      expect(allText(el)).to.contain('fresh-repo');
      expect(allText(el)).to.not.contain('stale-repo');
    });

    it('cancels a running multi-root scan without advancing to the second root', async () => {
      repositoryManagerStore.getState().addRootFolder('/root-one');
      repositoryManagerStore.getState().addRootFolder('/root-two');

      let finishFirst: (value: unknown) => void = () => {};
      const scannedRoots: string[] = [];
      mockResponses['scan_for_repositories'] = (args) => {
        scannedRoots.push(args.path as string);
        return new Promise((resolve) => {
          finishFirst = resolve;
        });
      };
      mockResponses['cancel_repository_scan'] = () => null;

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      await waitUntil(() => scannedRoots.length === 1, 'root-one scan started');

      buttonWithText(el, 'Cancel').click();
      await waitUntil(
        () => invokeCallArgs.some((c) => c.command === 'cancel_repository_scan'),
        'cancel_repository_scan sent',
      );

      finishFirst(makeScanResult({ root: '/root-one', repositories: [], cancelled: true }));
      await aTimeout(15);
      await el.updateComplete;

      expect(scannedRoots, 'root-two must not start after cancellation').to.deep.equal([
        '/root-one',
      ]);
      expect(query(el, '.scan-progress')).to.equal(null);
    });

    it('removes a root chip and its cached repositories when × is clicked', async () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/root-a');
      store.addRootFolder('/root-b');
      store.setRootScanResult(
        '/root-a',
        makeScanResult({
          root: '/root-a',
          repositories: [{ path: '/root-a/alpha', name: 'alpha', isBare: false }],
        }),
      );
      store.setRootScanResult(
        '/root-b',
        makeScanResult({
          root: '/root-b',
          repositories: [{ path: '/root-b/beta', name: 'beta', isBare: false }],
        }),
      );

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      expect(queryAll(el, '.repo-item')).to.have.lengthOf(2);

      const removeBtn = query<HTMLButtonElement>(el, 'button[aria-label="Remove root-a"]')!;
      removeBtn.click();
      await el.updateComplete;

      expect(repositoryManagerStore.getState().rootFolders).to.deep.equal(['/root-b']);
      expect(queryAll(el, '.repo-item')).to.have.lengthOf(1);
      expect(allText(el)).to.not.contain('alpha');
      expect(allText(el)).to.contain('beta');
    });
  });

  describe('deduplication & badges', () => {
    it('deduplicates overlapping roots and renders bare, open, and in workspace badges across path variants', async () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('C:\\Development');
      store.addRootFolder('C:\\Development\\clients');

      store.setRootScanResult(
        'C:\\Development',
        makeScanResult({
          root: 'C:\\Development',
          repositories: [
            { path: 'C:\\Development\\clients\\shared-app', name: 'shared-app', isBare: false },
            { path: 'C:\\Development\\bare-mirror.git', name: 'bare-mirror.git', isBare: true },
          ],
        }),
      );
      store.setRootScanResult(
        'C:\\Development\\clients',
        makeScanResult({
          root: 'C:\\Development\\clients',
          repositories: [
            // Same repository with different casing & separator
            { path: 'c:/development/clients/shared-app/', name: 'shared-app', isBare: false },
          ],
        }),
      );

      // Mark shared-app as open (different slash/case variant) and in active workspace
      repositoryStore.getState().addRepository(mockRepoPayload('c:/development/clients/shared-app'));
      const ws = makeWorkspace({
        id: 'ws-work',
        name: 'Work',
        repositories: [{ path: 'C:/DEVELOPMENT/CLIENTS/SHARED-APP/', name: 'shared-app' }],
      });
      workspaceStore.getState().setWorkspaces([ws]);
      workspaceStore.getState().setActiveWorkspaceId('ws-work');

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      // Expand the top-level Development folder's "clients" subfolder to inspect badges.
      const clientsFolder = queryAll<HTMLElement>(el, '.folder-row').find((f) =>
        f.querySelector('.folder-name')?.textContent?.trim() === 'clients',
      )!;
      clientsFolder.click();
      await el.updateComplete;

      const rows = queryAll<HTMLElement>(el, '.repo-item');
      expect(rows, 'overlapping repo deduplicated to 2 total').to.have.lengthOf(2);

      const sharedRow = rows.find((r) => r.textContent?.includes('shared-app'))!;
      const sharedBadges = Array.from(sharedRow.querySelectorAll('.badge')).map((b) =>
        b.textContent?.trim(),
      );
      expect(sharedBadges).to.include('open');
      expect(sharedBadges).to.include('in workspace');

      const bareRow = rows.find((r) => r.textContent?.includes('bare-mirror.git'))!;
      const bareBadges = Array.from(bareRow.querySelectorAll('.badge')).map((b) =>
        b.textContent?.trim(),
      );
      expect(bareBadges).to.deep.equal(['bare']);
    });
  });

  describe('tri-state folder checkboxes & bulk add', () => {
    beforeEach(() => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('C:\\Development');
      store.setRootScanResult(
        'C:\\Development',
        makeScanResult({
          root: 'C:\\Development',
          repositories: [
            { path: 'C:\\Development\\clients\\web', name: 'web', isBare: false },
            { path: 'C:\\Development\\clients\\mobile\\ios', name: 'ios', isBare: false },
            { path: 'C:\\Development\\clients\\mobile\\android', name: 'android', isBare: false },
            { path: 'C:\\Development\\standalone', name: 'standalone', isBare: false },
          ],
        }),
      );
    });

    it('checks/unchecks all recursive descendants and sets indeterminate when partially selected', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const clientsCheckbox = query<HTMLInputElement>(
        el,
        'input[aria-label="Select all repositories in clients"]',
      )!;
      expect(clientsCheckbox.checked).to.equal(false);
      expect(clientsCheckbox.indeterminate).to.equal(false);

      // Checking collapsed folder selects all 3 nested descendants (web, ios, android).
      clientsCheckbox.click();
      await el.updateComplete;
      expect(clientsCheckbox.checked).to.equal(true);
      expect(clientsCheckbox.indeterminate).to.equal(false);
      expect(query(el, '.bulk-open-btn')?.textContent?.trim()).to.equal('Open Selected (3)');

      // Expand clients -> uncheck "web" -> folder becomes indeterminate (2 of 3).
      query<HTMLElement>(el, '.folder-row')!.click();
      await el.updateComplete;
      const webCheckbox = query<HTMLInputElement>(el, 'input[aria-label="Select web"]')!;
      expect(webCheckbox.checked).to.equal(true);
      webCheckbox.click();
      await el.updateComplete;

      expect(clientsCheckbox.checked).to.equal(false);
      expect(clientsCheckbox.indeterminate).to.equal(true);
      expect(query(el, '.bulk-open-btn')?.textContent?.trim()).to.equal('Open Selected (2)');

      // Clicking folder again from indeterminate selects all 3 again; next click clears all 3.
      clientsCheckbox.click();
      await el.updateComplete;
      expect(clientsCheckbox.checked).to.equal(true);
      expect(clientsCheckbox.indeterminate).to.equal(false);
      clientsCheckbox.click();
      await el.updateComplete;
      expect(clientsCheckbox.checked).to.equal(false);
      expect(query(el, '.bulk-open-btn')).to.equal(null);
    });

    it('bulk opens checked repos in All mode without calling add_repository_to_workspace', async () => {
      workspaceStore.getState().setActiveWorkspaceId(null);

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      let closed = false;
      el.addEventListener('close', () => {
        closed = true;
      });
      el.open = true;
      await el.updateComplete;

      query<HTMLInputElement>(el, 'input[aria-label="Select all repositories in clients"]')!.click();
      await el.updateComplete;

      const bulkBtn = query<HTMLButtonElement>(el, '.bulk-open-btn')!;
      expect(bulkBtn.textContent?.trim()).to.equal('Open Selected (3)');
      bulkBtn.click();

      await waitUntil(() => closed, 'dialog closes after bulk open');
      expect(repositoryStore.getState().openRepositories).to.have.lengthOf(3);
      expect(invokeCallArgs.some((c) => c.command === 'add_repository_to_workspace')).to.equal(
        false,
      );
      expect(uiStore.getState().toasts.at(-1)?.type).to.equal('success');
      expect(uiStore.getState().toasts.at(-1)?.message).to.contain('Opened 3 repositories');
    });

    it('bulk opens and persists checked repos into the active named workspace (skipping duplicates)', async () => {
      const ws = makeWorkspace({
        id: 'ws-clients',
        name: 'Clients',
        repositories: [{ path: 'c:/development/clients/web/', name: 'web' }],
      });
      workspaceStore.getState().setWorkspaces([ws]);
      workspaceStore.getState().setActiveWorkspaceId('ws-clients');

      mockResponses['add_repository_to_workspace'] = (args) => {
        const current = workspaceStore.getState().workspaces.find((w) => w.id === 'ws-clients')!;
        return {
          ...current,
          repositories: [
            ...current.repositories,
            { path: args.path as string, name: args.name as string },
          ],
        };
      };

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      let closed = false;
      el.addEventListener('close', () => {
        closed = true;
      });
      el.open = true;
      await el.updateComplete;

      query<HTMLInputElement>(el, 'input[aria-label="Select all repositories in clients"]')!.click();
      await el.updateComplete;

      const bulkBtn = query<HTMLButtonElement>(el, '.bulk-open-btn')!;
      expect(bulkBtn.textContent?.trim()).to.equal('Add 3 to "Clients"');
      bulkBtn.click();

      await waitUntil(() => closed, 'dialog closes after bulk add');
      expect(repositoryStore.getState().openRepositories).to.have.lengthOf(3);
      const addCalls = invokeCallArgs.filter((c) => c.command === 'add_repository_to_workspace');
      expect(
        addCalls.map((c) => c.args.name),
        'skips web which is already in workspace',
      ).to.deep.equal(['android', 'ios']);
      expect(
        workspaceStore.getState().workspaces.find((w) => w.id === 'ws-clients')?.repositories,
      ).to.have.lengthOf(3);
    });
  });

  describe('nested repositories inside parent repositories (_base pattern)', () => {
    beforeEach(() => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('C:\\Development');
      store.setRootScanResult(
        'C:\\Development',
        makeScanResult({
          root: 'C:\\Development',
          repositories: [
            { path: 'C:\\Development\\PraQuando\\_base', name: '_base', isBare: false },
            {
              path: 'C:\\Development\\PraQuando\\_base\\pra-quando-api',
              name: 'pra-quando-api',
              isBare: false,
            },
            {
              path: 'C:\\Development\\PraQuando\\_base\\pra-quando-app',
              name: 'pra-quando-app',
              isBare: false,
            },
            {
              path: 'C:\\Development\\PraQuando\\_base\\references\\cal-diy',
              name: 'cal-diy',
              isBare: false,
            },
          ],
        }),
      );
    });

    it('renders _base once as an expandable repo-folder, includes selfRepo on check, and lists root at top when expanded', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      // Expand PraQuando
      const praQuandoFolder = queryAll<HTMLElement>(el, '.folder-row').find(
        (f) => f.querySelector('.folder-name')?.textContent?.trim() === 'PraQuando',
      )!;
      praQuandoFolder.click();
      await el.updateComplete;

      // _base appears ONCE as a folder-row with "repo" badge and count 4, NOT as a sibling repo-item.
      expect(queryAll(el, '.repo-item')).to.have.lengthOf(0);
      const baseFolder = queryAll<HTMLElement>(el, '.folder-row').find(
        (f) => f.querySelector('.folder-name')?.textContent?.trim() === '_base',
      )!;
      expect(baseFolder).to.exist;
      expect(baseFolder.querySelector('.badge-parent-repo')?.textContent?.trim()).to.equal('repo');
      expect(baseFolder.querySelector('.folder-count')?.textContent?.trim()).to.equal('4');

      // Checking _base while collapsed selects all 4 repos (_base + 3 nested).
      const baseCheckbox = query<HTMLInputElement>(
        el,
        'input[aria-label="Select all repositories in _base"]',
      )!;
      baseCheckbox.click();
      await el.updateComplete;
      expect(baseCheckbox.checked).to.equal(true);
      expect(baseCheckbox.indeterminate).to.equal(false);
      expect(query(el, '.bulk-open-btn')?.textContent?.trim()).to.equal('Open Selected (4)');

      // Expand _base -> lists _base itself at top with "root" badge, then "references", then direct nested repos.
      baseFolder.click();
      await el.updateComplete;

      const repoItems = queryAll<HTMLElement>(el, '.repo-item');
      expect(repoItems.map((r) => r.querySelector('.repo-name')?.textContent?.trim())).to.deep.equal(
        ['_base', 'pra-quando-api', 'pra-quando-app'],
      );
      expect(repoItems[0].querySelector('.badge-root-repo')?.textContent?.trim()).to.equal('root');

      // Unchecking "references" folder sets _base to indeterminate with 3 selected.
      const refsCheckbox = query<HTMLInputElement>(
        el,
        'input[aria-label="Select all repositories in references"]',
      )!;
      refsCheckbox.click();
      await el.updateComplete;

      expect(baseCheckbox.checked).to.equal(false);
      expect(baseCheckbox.indeterminate).to.equal(true);
      expect(query(el, '.bulk-open-btn')?.textContent?.trim()).to.equal('Open Selected (3)');

      let closed = false;
      el.addEventListener('close', () => {
        closed = true;
      });
      query<HTMLButtonElement>(el, '.bulk-open-btn')!.click();
      await waitUntil(() => closed, 'dialog closes after bulk open');

      expect(
        repositoryStore
          .getState()
          .openRepositories.map((r) => r.repository.name)
          .sort(),
      ).to.deep.equal(['_base', 'pra-quando-api', 'pra-quando-app']);
    });

    it('auto-expands PraQuando and _base when fuzzy searching a nested repo', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      const input = query<HTMLInputElement>(el, '.search-input')!;
      input.value = 'pra-quando-api';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      const folderNames = queryAll(el, '.folder-row .folder-name').map((n) =>
        n.textContent?.trim(),
      );
      expect(folderNames).to.deep.equal(['PraQuando', '_base']);

      const repoNames = queryAll(el, '.repo-item .repo-name').map((n) => n.textContent?.trim());
      expect(repoNames).to.deep.equal(['pra-quando-api']);
    });

    it('ignores stray .git entries so leaf repos never turn into [repo] 2 folders', async () => {
      const store = repositoryManagerStore.getState();
      store.reset();
      store.addRootFolder('C:\\Development');
      // Simulate a stale unmigrated cache payload directly via setState (bypassing setRootScanResult filter).
      repositoryManagerStore.setState({
        scanCache: {
          'c:/development': {
            root: 'C:\\Development',
            repositories: [
              { path: 'C:\\Development\\PraQuando\\_base', name: '_base', isBare: false },
              { path: 'C:\\Development\\PraQuando\\_base\\.git', name: '.git', isBare: true },
              {
                path: 'C:\\Development\\PraQuando\\_base\\pra-quando-api',
                name: 'pra-quando-api',
                isBare: false,
              },
              {
                path: 'C:\\Development\\PraQuando\\_base\\pra-quando-api\\.git',
                name: '.git',
                isBare: true,
              },
              {
                path: 'C:\\Development\\PraQuando\\_base\\pra-quando-app',
                name: 'pra-quando-app',
                isBare: false,
              },
              {
                path: 'C:\\Development\\PraQuando\\_base\\pra-quando-app\\.git',
                name: '.git',
                isBare: true,
              },
            ],
            scannedAt: Date.now(),
            scannedDirectories: 50,
            truncated: false,
          },
        },
      });

      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.open = true;
      await el.updateComplete;

      queryAll<HTMLElement>(el, '.folder-row')
        .find((f) => f.querySelector('.folder-name')?.textContent?.trim() === 'PraQuando')!
        .click();
      await el.updateComplete;

      const baseFolder = queryAll<HTMLElement>(el, '.folder-row').find(
        (f) => f.querySelector('.folder-name')?.textContent?.trim() === '_base',
      )!;
      expect(baseFolder.querySelector('.badge-parent-repo')?.textContent?.trim()).to.equal('repo');
      expect(baseFolder.querySelector('.folder-count')?.textContent?.trim()).to.equal('3');

      baseFolder.click();
      await el.updateComplete;

      // No nested folder rows for pra-quando-api / pra-quando-app — they stay plain leaf repo items.
      const subFolders = queryAll(el, '.folder-row .folder-name').map((n) => n.textContent?.trim());
      expect(subFolders).to.deep.equal(['PraQuando', '_base']);

      const repoNames = queryAll(el, '.repo-item .repo-name').map((n) => n.textContent?.trim());
      expect(repoNames).to.deep.equal(['_base', 'pra-quando-api', 'pra-quando-app']);
      expect(allText(el)).to.not.contain('.git');
    });
  });

  describe('targetWorkspaceId picker mode (opened from Workspace Manager)', () => {
    beforeEach(() => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('C:\\Development');
      store.setRootScanResult(
        'C:\\Development',
        makeScanResult({
          root: 'C:\\Development',
          repositories: [
            { path: 'C:\\Development\\PraQuando\\_base', name: '_base', isBare: false },
            {
              path: 'C:\\Development\\PraQuando\\_base\\pra-quando-api',
              name: 'pra-quando-api',
              isBare: false,
            },
            {
              path: 'C:\\Development\\PraQuando\\_base\\pra-quando-app',
              name: 'pra-quando-app',
              isBare: false,
            },
          ],
        }),
      );

      const targetWs = makeWorkspace({
        id: 'ws-target',
        name: 'Target WS',
        repositories: [
          { path: 'c:/development/praquando/_base/pra-quando-api', name: 'pra-quando-api' },
        ],
      });
      workspaceStore.getState().setWorkspaces([targetWs]);
      workspaceStore.getState().setActiveWorkspaceId(null);

      mockResponses['add_repository_to_workspace'] = (args) => {
        const current = workspaceStore.getState().workspaces.find((w) => w.id === args.workspaceId)!;
        return {
          ...current,
          repositories: [
            ...current.repositories,
            { path: args.path as string, name: args.name as string },
          ],
        };
      };
    });

    it('adds a single clicked repo to targetWorkspaceId without opening a tab and emits workspace-repos-added', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.targetWorkspaceId = 'ws-target';

      let addedEvent: { workspaceId: string; addedCount: number } | null = null;
      let closed = false;
      el.addEventListener('workspace-repos-added', ((e: CustomEvent<{ workspaceId: string; addedCount: number }>) => {
        addedEvent = e.detail;
      }) as EventListener);
      el.addEventListener('close', () => {
        closed = true;
      });

      el.open = true;
      await el.updateComplete;

      expect(query(el, '.modal-title')?.textContent?.trim()).to.equal(
        'Add Repositories to Target WS',
      );
      expect(query(el, '.header-kbd')).to.equal(null);

      // Expand PraQuando -> _base -> click _base root item
      queryAll<HTMLElement>(el, '.folder-row')
        .find((f) => f.querySelector('.folder-name')?.textContent?.trim() === 'PraQuando')!
        .click();
      await el.updateComplete;
      queryAll<HTMLElement>(el, '.folder-row')
        .find((f) => f.querySelector('.folder-name')?.textContent?.trim() === '_base')!
        .click();
      await el.updateComplete;

      queryAll<HTMLElement>(el, '.repo-item')
        .find((r) => r.querySelector('.repo-name')?.textContent?.trim() === '_base')!
        .click();

      await waitUntil(() => closed, 'dialog closes after adding');
      expect(addedEvent).to.deep.equal({ workspaceId: 'ws-target', addedCount: 1 });
      expect(repositoryStore.getState().openRepositories).to.have.lengthOf(0);
      expect(
        invokeCallArgs.some((c) => c.command === 'open_repository'),
        'picker mode must not open repository tabs',
      ).to.equal(false);
      expect(
        workspaceStore.getState().workspaces.find((w) => w.id === 'ws-target')?.repositories,
      ).to.have.lengthOf(2);
    });

    it('bulk adds checked folder repos to targetWorkspaceId skipping duplicates and without opening tabs', async () => {
      const el = await fixture<GnRepositoryManagerDialog>(
        html`<gn-repository-manager-dialog></gn-repository-manager-dialog>`,
      );
      el.targetWorkspaceId = 'ws-target';

      let addedEvent: { workspaceId: string; addedCount: number } | null = null;
      let closed = false;
      el.addEventListener('workspace-repos-added', ((e: CustomEvent<{ workspaceId: string; addedCount: number }>) => {
        addedEvent = e.detail;
      }) as EventListener);
      el.addEventListener('close', () => {
        closed = true;
      });

      el.open = true;
      await el.updateComplete;

      query<HTMLInputElement>(
        el,
        'input[aria-label="Select all repositories in PraQuando"]',
      )!.click();
      await el.updateComplete;

      const bulkBtn = query<HTMLButtonElement>(el, '.bulk-open-btn')!;
      expect(bulkBtn.textContent?.trim()).to.equal('Add 3 to "Target WS"');
      bulkBtn.click();

      await waitUntil(() => closed, 'dialog closes after bulk add');
      expect(addedEvent).to.deep.equal({ workspaceId: 'ws-target', addedCount: 2 });
      expect(repositoryStore.getState().openRepositories).to.have.lengthOf(0);
      const addCalls = invokeCallArgs.filter((c) => c.command === 'add_repository_to_workspace');
      expect(addCalls.map((c) => c.args.name).sort()).to.deep.equal(['_base', 'pra-quando-app']);
    });
  });
});
