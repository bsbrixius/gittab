/**
 * Integration tests for Task 6: App Shell wiring of Repository Manager,
 * Quick Workspace Switcher, workspace/tab navigation hotkeys, closed-tab
 * reopening, batch-sync refresh/hydration, and Command Palette parity.
 */

// ── Tauri mock (must be set before any imports) ────────────────────────────
const invokeCalls: Array<{ command: string; args: Record<string, unknown> }> = [];
const mockResponses: Record<string, (args: Record<string, unknown>) => unknown> = {};

let cbId = 0;
(globalThis as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke: (command: string, args?: Record<string, unknown>) => {
    invokeCalls.push({ command, args: args || {} });
    const handler = mockResponses[command];
    return Promise.resolve(handler ? handler(args || {}) : null);
  },
  transformCallback: () => cbId++,
};
(globalThis as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  convertCallback: () => 0,
  unregisterListener: () => {},
};

// ── Imports (after Tauri mock) ─────────────────────────────────────────────
import { expect, waitUntil } from '@open-wc/testing';
import type { AppShell } from '../app-shell.ts';
import '../app-shell.ts';
import { dialogs } from '../stores/dialog.store.ts';
import {
  repositoryStore,
  workspaceStore,
  uiStore,
  repositoryManagerStore,
  ALL_WORKSPACE_SCOPE,
} from '../stores/index.ts';
import { keyboardService } from '../services/keyboard.service.ts';
import { pushOverlay, removeOverlay, resetOverlayStack } from '../utils/overlay-stack.ts';
import type { GnRepositoryManagerDialog } from '../components/dialogs/gn-repository-manager-dialog.ts';
import type { GnWorkspaceSwitcher } from '../components/dialogs/gn-workspace-switcher.ts';
import type { PaletteCommand } from '../components/dialogs/gn-command-palette.ts';
import type { Repository, Workspace } from '../types/git.types.ts';

function mockRepo(path: string, name: string): Repository {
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

function mockWorkspace(id: string, name: string, repoPaths: string[]): Workspace {
  return {
    id,
    name,
    description: `${name} workspace`,
    color: '#4fc3f7',
    repositories: repoPaths.map((path) => ({
      path,
      name: path.split(/[\\/]/).pop() || path,
    })),
    createdAt: '2025-01-01T00:00:00Z',
    lastOpened: null,
  };
}

async function mountShell(): Promise<AppShell> {
  const el = document.createElement('gn-app-shell') as AppShell;
  document.body.appendChild(el);
  await el.updateComplete;
  return el;
}

describe('app-shell: workspace navigation, dialogs, and batch refresh wiring', () => {
  let shell: AppShell | null = null;

  beforeEach(() => {
    dialogs.reset();
    resetOverlayStack();
    keyboardService.setEnabled(true);
    repositoryStore.getState().reset();
    workspaceStore.getState().reset();
    repositoryManagerStore.getState().reset();
    uiStore.setState({ toasts: [] });
    invokeCalls.length = 0;
    for (const key of Object.keys(mockResponses)) delete mockResponses[key];
  });

  afterEach(() => {
    shell?.remove();
    shell = null;
    dialogs.reset();
    resetOverlayStack();
    repositoryStore.getState().reset();
    workspaceStore.getState().reset();
    repositoryManagerStore.getState().reset();
  });

  describe('Ctrl+T Repository Manager, Ctrl+K Switcher, and Ctrl+Shift+W Manager', () => {
    it('Ctrl+T opens gn-repository-manager-dialog with zero repos open and re-focuses search when pressed again', async () => {
      shell = await mountShell();
      expect(repositoryStore.getState().openRepositories).to.have.length(0);

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true }));
      await shell.updateComplete;

      expect(dialogs.isOpen('repositoryManager')).to.be.true;
      const dialog = shell.shadowRoot!.querySelector(
        'gn-repository-manager-dialog'
      ) as GnRepositoryManagerDialog | null;
      expect(dialog, 'mounted outside activeRepository block').to.exist;
      expect(dialog!.open).to.be.true;

      let focusCalls = 0;
      dialog!.focusSearch = () => {
        focusCalls++;
      };
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 't', ctrlKey: true }));
      expect(focusCalls, 'pressing Ctrl+T while open focuses search input').to.equal(1);

      // Closing via dialog close event updates dialog store
      dialog!.dispatchEvent(new CustomEvent('close', { bubbles: true, composed: true }));
      await shell.updateComplete;
      expect(dialogs.isOpen('repositoryManager')).to.be.false;
    });

    it('opens Repository Manager when gn-toolbar dispatches open-repository-manager', async () => {
      shell = await mountShell();
      const toolbar = shell.shadowRoot!.querySelector('gn-toolbar')!;
      toolbar.dispatchEvent(
        new CustomEvent('open-repository-manager', { bubbles: true, composed: true })
      );
      await shell.updateComplete;
      expect(dialogs.isOpen('repositoryManager')).to.be.true;
    });

    it('Ctrl+K opens gn-workspace-switcher, re-focuses search, and forwards open-workspace-manager', async () => {
      shell = await mountShell();

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      await shell.updateComplete;

      expect(dialogs.isOpen('workspaceSwitcher')).to.be.true;
      const switcher = shell.shadowRoot!.querySelector(
        'gn-workspace-switcher'
      ) as GnWorkspaceSwitcher | null;
      expect(switcher).to.exist;
      expect(switcher!.open).to.be.true;

      let focusCalls = 0;
      switcher!.focusSearch = () => {
        focusCalls++;
      };
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', ctrlKey: true }));
      expect(focusCalls, 'pressing Ctrl+K while open focuses search input').to.equal(1);

      switcher!.dispatchEvent(
        new CustomEvent('open-workspace-manager', { bubbles: true, composed: true })
      );
      await shell.updateComplete;
      expect(dialogs.isOpen('workspaceManager')).to.be.true;
    });

    it('Ctrl+Shift+W opens gn-workspace-manager-dialog', async () => {
      shell = await mountShell();

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'w', ctrlKey: true, shiftKey: true })
      );
      await shell.updateComplete;

      expect(dialogs.isOpen('workspaceManager')).to.be.true;
    });
  });

  describe('Alt+0..9 and Alt+Left/Right workspace navigation', () => {
    it('switches across [All, ...workspaces] with wrap-around and ignores out-of-bounds/empty', async () => {
      const ws1 = mockWorkspace('ws-1', 'Work', ['/repos/work-a']);
      const ws2 = mockWorkspace('ws-2', 'Personal', ['/repos/pers-a']);
      mockResponses['open_repository'] = (args) =>
        mockRepo(String(args.path), String(args.path).split('/').pop() || 'repo');
      mockResponses['update_workspace_last_opened'] = () => null;

      shell = await mountShell();

      // With 0 workspaces, Alt+Left / Alt+Right / Alt+1 are clean no-ops
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true }));
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true }));
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '1', code: 'Digit1', altKey: true })
      );
      expect(workspaceStore.getState().activeWorkspaceId).to.be.null;

      workspaceStore.getState().setWorkspaces([ws1, ws2]);

      // Start at "All" (null): Alt+Right -> ws-1
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true }));
      await waitUntil(() => workspaceStore.getState().activeWorkspaceId === 'ws-1');

      // Alt+Right -> ws-2
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true }));
      await waitUntil(() => workspaceStore.getState().activeWorkspaceId === 'ws-2');

      // Alt+Right wraps back to "All" (null)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true }));
      expect(workspaceStore.getState().activeWorkspaceId).to.be.null;

      // Alt+Left from "All" wraps to last workspace (ws-2)
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true }));
      await waitUntil(() => workspaceStore.getState().activeWorkspaceId === 'ws-2');

      // Alt+1 jumps directly to ws-1
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '1', code: 'Digit1', altKey: true })
      );
      await waitUntil(() => workspaceStore.getState().activeWorkspaceId === 'ws-1');

      // Alt+9 is out of bounds -> no-op (stays on ws-1)
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '9', code: 'Digit9', altKey: true })
      );
      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-1');

      // Alt+0 jumps directly to "All" (null)
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: '0', code: 'Digit0', altKey: true })
      );
      expect(workspaceStore.getState().activeWorkspaceId).to.be.null;
    });
  });

  describe('Ctrl+W close tab and Ctrl+Shift+T reopen closed tab', () => {
    it('Ctrl+W closes active tab when no overlay is open and refuses while an overlay is open', async () => {
      shell = await mountShell();
      repositoryStore.getState().addRepository(mockRepo('/repo/a', 'a'));
      repositoryStore.getState().addRepository(mockRepo('/repo/b', 'b'));
      await shell.updateComplete;

      // Guard: overlay open blocks Ctrl+W
      const modal = {};
      pushOverlay(modal);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true }));
      expect(
        repositoryStore.getState().openRepositories.map((r) => r.repository.path)
      ).to.deep.equal(['/repo/a', '/repo/b']);

      // Remove overlay: Ctrl+W closes active tab (/repo/b)
      removeOverlay(modal);
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true }));
      expect(
        repositoryStore.getState().openRepositories.map((r) => r.repository.path)
      ).to.deep.equal(['/repo/a']);
      expect(
        repositoryStore.getState().closedTabsByScope[ALL_WORKSPACE_SCOPE]
      ).to.deep.equal([{ path: '/repo/b', name: 'b' }]);
    });

    it('Ctrl+Shift+T reopens last closed tab in current scope, guards overlays, and toasts when empty', async () => {
      mockResponses['open_repository'] = (args) =>
        mockRepo(String(args.path), String(args.path).split('/').pop() || 'repo');

      shell = await mountShell();

      // Nothing closed yet -> info toast
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 't', ctrlKey: true, shiftKey: true })
      );
      await waitUntil(() => uiStore.getState().toasts.length === 1);
      expect(uiStore.getState().toasts[0].type).to.equal('info');

      // Open and close a repo
      repositoryStore.getState().addRepository(mockRepo('/repo/closed', 'closed'));
      repositoryStore.getState().removeRepository('/repo/closed');
      expect(repositoryStore.getState().openRepositories).to.have.length(0);

      // Guard: overlay open blocks Ctrl+Shift+T
      const modal = {};
      pushOverlay(modal);
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 't', ctrlKey: true, shiftKey: true })
      );
      await new Promise((r) => setTimeout(r, 20));
      expect(repositoryStore.getState().openRepositories).to.have.length(0);
      removeOverlay(modal);

      // Reopen via Ctrl+Shift+T
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 't', ctrlKey: true, shiftKey: true })
      );
      await waitUntil(
        () => repositoryStore.getState().openRepositories[0]?.repository.path === '/repo/closed'
      );
    });

    it('Ctrl+Shift+T surfaces an error toast if reopening the closed repository fails', async () => {
      mockResponses['open_repository'] = () => Promise.reject(new Error('Repository not found'));

      shell = await mountShell();
      repositoryStore.getState().addRepository(mockRepo('/repo/gone', 'gone'));
      repositoryStore.getState().removeRepository('/repo/gone');
      uiStore.setState({ toasts: [] });

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 't', ctrlKey: true, shiftKey: true })
      );
      await waitUntil(() => uiStore.getState().toasts.some((t) => t.type === 'error'));
      const errorToast = uiStore.getState().toasts.find((t) => t.type === 'error')!;
      expect(errorToast.message).to.contain('Repository not found');
    });
  });

  describe('workspace-batch-complete refresh and background badge hydration', () => {
    it('refreshes active repository and schedules badge hydration for other open tabs in detail.paths', async () => {
      shell = await mountShell();
      repositoryStore.getState().addRepository(mockRepo('/repo/active', 'active'));
      repositoryStore.getState().addRepository(mockRepo('/repo/bg-in-batch', 'bg-in-batch'), {
        activate: false,
      });
      repositoryStore.getState().addRepository(mockRepo('/repo/bg-other', 'bg-other'), {
        activate: false,
      });
      await shell.updateComplete;

      let refreshCalls = 0;
      const hydratedPaths: string[] = [];
      const internal = shell as unknown as {
        handleRefresh: () => Promise<void>;
        scheduleBadgeHydration: (path: string) => void;
      };
      internal.handleRefresh = async () => {
        refreshCalls++;
      };
      internal.scheduleBadgeHydration = (path: string) => {
        hydratedPaths.push(path);
      };

      const toolbar = shell.shadowRoot!.querySelector('gn-toolbar')!;
      toolbar.dispatchEvent(
        new CustomEvent('workspace-batch-complete', {
          detail: {
            paths: ['/repo/active', '/repo/bg-in-batch', '/repo/not-open'],
            operation: 'fetch',
          },
          bubbles: true,
          composed: true,
        })
      );

      expect(refreshCalls, 'active repo refreshed').to.equal(1);
      expect(
        hydratedPaths,
        'only background open tabs in batch are scheduled for badge hydration'
      ).to.deep.equal(['/repo/bg-in-batch']);

      // Also verify gn-workspace-manager-dialog triggers the same handler
      const wsDialog = shell.shadowRoot!.querySelector('gn-workspace-manager-dialog')!;
      wsDialog.dispatchEvent(
        new CustomEvent('workspace-batch-complete', {
          detail: {
            paths: ['/repo/active', '/repo/bg-other'],
            operation: 'pull',
          },
          bubbles: true,
          composed: true,
        })
      );

      expect(refreshCalls).to.equal(2);
      expect(hydratedPaths).to.deep.equal(['/repo/bg-in-batch', '/repo/bg-other']);
    });
  });

  describe('Command Palette parity', () => {
    it('includes Open Repository Manager and Switch Workspace… entries that open their dialogs', async () => {
      shell = await mountShell();
      const commands = (
        shell as unknown as { getPaletteCommands: () => PaletteCommand[] }
      ).getPaletteCommands();

      const repoMgr = commands.find((c) => c.label === 'Open Repository Manager');
      const wsSwitch = commands.find((c) => c.label === 'Switch Workspace…');

      expect(repoMgr, 'Open Repository Manager command').to.exist;
      expect(wsSwitch, 'Switch Workspace… command').to.exist;

      repoMgr!.action();
      expect(dialogs.isOpen('repositoryManager')).to.be.true;

      wsSwitch!.action();
      expect(dialogs.isOpen('workspaceSwitcher')).to.be.true;
    });
  });
});
