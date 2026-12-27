import { expect } from '@open-wc/testing';

// Mock Tauri API
type MockInvoke = (command: string, args?: unknown) => Promise<unknown>;
let mockInvoke: MockInvoke = () => Promise.resolve(null);
let lastInvokedCommand: string | null = null;
let lastInvokedArgs: unknown = null;

(globalThis as unknown as { __TAURI_INTERNALS__: { invoke: MockInvoke } }).__TAURI_INTERNALS__ = {
  invoke: (command: string, args?: unknown) => {
    lastInvokedCommand = command;
    lastInvokedArgs = args;
    return mockInvoke(command, args);
  },
};

import {
  getWorkspaces,
  getWorkspace,
  saveWorkspace,
  deleteWorkspace,
  addRepositoryToWorkspace,
  removeRepositoryFromWorkspace,
  updateWorkspaceLastOpened,
  validateWorkspaceRepositories,
  switchToAllWorkspace,
  switchToWorkspace,
  fetchWorkspaceRepositories,
  pullWorkspaceRepositories,
  WORKSPACE_COLORS,
  DEFAULT_WORKSPACE_COLOR,
} from '../workspace.service.ts';
import { repositoryStore } from '../../stores/repository.store.ts';
import { workspaceStore } from '../../stores/workspace.store.ts';
import { settingsStore } from '../../stores/settings.store.ts';
import { uiStore } from '../../stores/ui.store.ts';
import { tryAcquireRefOp, releaseRefOp, isRefOpRunning, resetRefOpLocks } from '../../utils/ref-lock.ts';
import type { Repository, Workspace, WorkspaceRepoStatus } from '../../types/git.types.ts';

const mockWorkspace: Workspace = {
  id: 'ws-1',
  name: 'Test Workspace',
  description: 'A test workspace',
  color: '#4fc3f7',
  repositories: [
    { path: '/repo/one', name: 'one' },
    { path: '/repo/two', name: 'two' },
  ],
  createdAt: '2025-01-01T00:00:00Z',
  lastOpened: null,
};

describe('workspace.service', () => {
  beforeEach(() => {
    lastInvokedCommand = null;
    lastInvokedArgs = null;
  });

  describe('getWorkspaces', () => {
    it('invokes get_workspaces command', async () => {
      mockInvoke = () => Promise.resolve([mockWorkspace]);

      const result = await getWorkspaces();
      expect(lastInvokedCommand).to.equal('get_workspaces');
      expect(result.success).to.be.true;
      expect(result.data?.length).to.equal(1);
    });

    it('returns empty array when no workspaces', async () => {
      mockInvoke = () => Promise.resolve([]);

      const result = await getWorkspaces();
      expect(result.success).to.be.true;
      expect(result.data).to.deep.equal([]);
    });
  });

  describe('getWorkspace', () => {
    it('invokes get_workspace with workspaceId', async () => {
      mockInvoke = () => Promise.resolve(mockWorkspace);

      const result = await getWorkspace('ws-1');
      expect(lastInvokedCommand).to.equal('get_workspace');
      expect((lastInvokedArgs as Record<string, unknown>).workspaceId).to.equal('ws-1');
      expect(result.success).to.be.true;
      expect(result.data?.name).to.equal('Test Workspace');
    });

    it('handles workspace not found', async () => {
      mockInvoke = () => Promise.reject({ code: 'OPERATION_FAILED', message: 'Workspace not found' });

      const result = await getWorkspace('nonexistent');
      expect(result.success).to.be.false;
    });
  });

  describe('saveWorkspace', () => {
    it('invokes save_workspace with workspace object', async () => {
      mockInvoke = () => Promise.resolve(mockWorkspace);

      const result = await saveWorkspace(mockWorkspace);
      expect(lastInvokedCommand).to.equal('save_workspace');
      expect((lastInvokedArgs as Record<string, unknown>).workspace).to.deep.equal(mockWorkspace);
      expect(result.success).to.be.true;
    });

    it('handles save error', async () => {
      mockInvoke = () => Promise.reject({ code: 'OPERATION_FAILED', message: 'Failed to save' });

      const result = await saveWorkspace(mockWorkspace);
      expect(result.success).to.be.false;
    });

    it('suppresses the success toast when silent is true', async () => {
      uiStore.setState({ toasts: [] });
      mockInvoke = () => Promise.resolve(mockWorkspace);

      const result = await saveWorkspace(mockWorkspace, { silent: true });
      expect(result.success).to.be.true;
      expect(uiStore.getState().toasts).to.have.length(0);
    });
  });

  describe('switchToWorkspace', () => {
    function repoPayload(path: string): Repository {
      return {
        path,
        name: path.split('/').pop() ?? path,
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

    beforeEach(() => {
      repositoryStore.getState().reset();
      workspaceStore.getState().reset();
      uiStore.setState({ toasts: [] });
    });

    it('exports shared workspace color palette constants', () => {
      expect(WORKSPACE_COLORS.length).to.be.greaterThan(0);
      expect(DEFAULT_WORKSPACE_COLOR).to.equal(WORKSPACE_COLORS[0]);
    });

    it('opens workspace repos and replaces open tabs', async () => {
      repositoryStore.getState().addRepository(repoPayload('/other/repo'));
      const invokedPaths: string[] = [];
      mockInvoke = (command: string, args?: unknown) => {
        if (command === 'open_repository') {
          const path = (args as { path: string }).path;
          invokedPaths.push(path);
          return Promise.resolve(repoPayload(path));
        }
        return Promise.resolve(null);
      };

      const ok = await switchToWorkspace(mockWorkspace);
      expect(ok).to.be.true;
      expect(invokedPaths).to.deep.equal(['/repo/one', '/repo/two']);
      expect(repositoryStore.getState().openRepositories.map((r) => r.repository.path)).to.deep.equal([
        '/repo/one',
        '/repo/two',
      ]);
      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-1');
    });

    it('switches cleanly to an empty workspace', async () => {
      repositoryStore.getState().addRepository(repoPayload('/other/repo'));
      mockInvoke = () => Promise.resolve(null);

      const emptyWs: Workspace = { ...mockWorkspace, id: 'ws-empty', repositories: [] };
      const ok = await switchToWorkspace(emptyWs);

      expect(ok).to.be.true;
      expect(repositoryStore.getState().openRepositories).to.have.length(0);
      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-empty');
    });

    it('warns on partial open failures while switching to reachable repos', async () => {
      mockInvoke = (command: string, args?: unknown) => {
        if (command === 'open_repository') {
          const path = (args as { path: string }).path;
          if (path === '/repo/two') {
            return Promise.reject(new Error('missing repo'));
          }
          return Promise.resolve(repoPayload(path));
        }
        return Promise.resolve(null);
      };

      const ok = await switchToWorkspace(mockWorkspace);
      expect(ok).to.be.true;
      expect(repositoryStore.getState().openRepositories.map((r) => r.repository.path)).to.deep.equal([
        '/repo/one',
      ]);
      const toast = uiStore.getState().toasts.at(-1);
      expect(toast?.type).to.equal('warning');
      expect(toast?.message).to.contain('1 of 2');
    });

    it('keeps existing tabs untouched and shows error toast when every repo fails to open', async () => {
      repositoryStore.getState().addRepository(repoPayload('/existing/repo'));
      workspaceStore.getState().setActiveWorkspaceId('ws-existing');
      mockInvoke = (command: string) => {
        if (command === 'open_repository') {
          return Promise.reject(new Error('not found'));
        }
        return Promise.resolve(null);
      };

      const ok = await switchToWorkspace(mockWorkspace);
      expect(ok).to.be.false;
      expect(repositoryStore.getState().openRepositories.map((r) => r.repository.path)).to.deep.equal([
        '/existing/repo',
      ]);
      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-existing');
      const toast = uiStore.getState().toasts.at(-1);
      expect(toast?.type).to.equal('error');
    });

    it('ignores stale concurrent switches when a newer switch completes first', async () => {
      let resolveSlow!: (value: unknown) => void;
      mockInvoke = (command: string, args?: unknown) => {
        if (command === 'open_repository') {
          const path = (args as { path: string }).path;
          if (path === '/slow/repo') {
            return new Promise((resolve) => {
              resolveSlow = resolve;
            });
          }
          return Promise.resolve(repoPayload(path));
        }
        return Promise.resolve(null);
      };

      const slowWs: Workspace = {
        ...mockWorkspace,
        id: 'ws-slow',
        name: 'Slow',
        repositories: [{ path: '/slow/repo', name: 'slow' }],
      };
      const fastWs: Workspace = {
        ...mockWorkspace,
        id: 'ws-fast',
        name: 'Fast',
        repositories: [{ path: '/fast/repo', name: 'fast' }],
      };

      const slowPromise = switchToWorkspace(slowWs);
      const fastPromise = switchToWorkspace(fastWs);
      expect(await fastPromise).to.be.true;

      resolveSlow(repoPayload('/slow/repo'));
      expect(await slowPromise).to.be.false;

      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-fast');
      expect(repositoryStore.getState().openRepositories.map((r) => r.repository.path)).to.deep.equal([
        '/fast/repo',
      ]);
    });

    it('snapshots All workspace tabs when leaving All and restores them via switchToAllWorkspace', async () => {
      workspaceStore.getState().reset();
      repositoryStore.getState().reset();
      repositoryStore.getState().addRepository(repoPayload('/all/one'));
      repositoryStore.getState().addRepository(repoPayload('/all/two'));

      mockInvoke = (command: string, args?: unknown) => {
        if (command === 'open_repository') {
          return Promise.resolve(repoPayload((args as { path: string }).path));
        }
        return Promise.resolve(null);
      };

      const emptyWs: Workspace = {
        ...mockWorkspace,
        id: 'ws-empty',
        name: 'Empty',
        repositories: [],
      };
      expect(await switchToWorkspace(emptyWs)).to.be.true;
      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-empty');
      expect(workspaceStore.getState().allWorkspacePaths).to.deep.equal(['/all/one', '/all/two']);
      expect(repositoryStore.getState().openRepositories).to.have.lengthOf(0);

      expect(await switchToAllWorkspace()).to.be.true;
      expect(workspaceStore.getState().activeWorkspaceId).to.be.null;
      expect(workspaceStore.getState().allWorkspacePaths).to.deep.equal([]);
      expect(
        repositoryStore.getState().openRepositories.map((r) => r.repository.path),
      ).to.deep.equal(['/all/one', '/all/two']);
    });
  });

  describe('deleteWorkspace', () => {
    it('invokes delete_workspace with workspaceId', async () => {
      mockInvoke = () => Promise.resolve(null);

      const result = await deleteWorkspace('ws-1');
      expect(lastInvokedCommand).to.equal('delete_workspace');
      expect((lastInvokedArgs as Record<string, unknown>).workspaceId).to.equal('ws-1');
      expect(result.success).to.be.true;
    });
  });

  describe('addRepositoryToWorkspace', () => {
    it('invokes add_repository_to_workspace with camelCase args', async () => {
      mockInvoke = () => Promise.resolve(mockWorkspace);

      const result = await addRepositoryToWorkspace('ws-1', '/new/repo', 'repo');
      expect(lastInvokedCommand).to.equal('add_repository_to_workspace');
      const args = lastInvokedArgs as Record<string, unknown>;
      expect(args.workspaceId).to.equal('ws-1');
      expect(args.path).to.equal('/new/repo');
      expect(args.name).to.equal('repo');
      expect(result.success).to.be.true;
    });
  });

  describe('removeRepositoryFromWorkspace', () => {
    it('invokes remove_repository_from_workspace with camelCase args', async () => {
      mockInvoke = () => Promise.resolve(mockWorkspace);

      const result = await removeRepositoryFromWorkspace('ws-1', '/repo/one');
      expect(lastInvokedCommand).to.equal('remove_repository_from_workspace');
      const args = lastInvokedArgs as Record<string, unknown>;
      expect(args.workspaceId).to.equal('ws-1');
      expect(args.path).to.equal('/repo/one');
      expect(result.success).to.be.true;
    });
  });

  describe('updateWorkspaceLastOpened', () => {
    it('invokes update_workspace_last_opened with workspaceId', async () => {
      mockInvoke = () => Promise.resolve(null);

      const result = await updateWorkspaceLastOpened('ws-1');
      expect(lastInvokedCommand).to.equal('update_workspace_last_opened');
      expect((lastInvokedArgs as Record<string, unknown>).workspaceId).to.equal('ws-1');
      expect(result.success).to.be.true;
    });
  });

  describe('validateWorkspaceRepositories', () => {
    it('invokes validate_workspace_repositories with workspaceId', async () => {
      const mockStatuses: WorkspaceRepoStatus[] = [
        {
          path: '/repo/one',
          name: 'one',
          exists: true,
          isValidRepo: true,
          changedFilesCount: 3,
          currentBranch: 'main',
          isDetached: false,
          ahead: 1,
          behind: 0,
        },
        {
          path: '/repo/two',
          name: 'two',
          exists: false,
          isValidRepo: false,
          changedFilesCount: 0,
          currentBranch: null,
          isDetached: false,
          ahead: 0,
          behind: 0,
        },
        {
          path: '/repo/three',
          name: 'three',
          exists: true,
          isValidRepo: true,
          changedFilesCount: 0,
          currentBranch: null,
          isDetached: true,
          ahead: 0,
          behind: 0,
        },
      ];
      mockInvoke = () => Promise.resolve(mockStatuses);

      const result = await validateWorkspaceRepositories('ws-1');
      expect(lastInvokedCommand).to.equal('validate_workspace_repositories');
      expect((lastInvokedArgs as Record<string, unknown>).workspaceId).to.equal('ws-1');
      expect(result.success).to.be.true;
      expect(result.data?.length).to.equal(3);
      expect(result.data?.[0].changedFilesCount).to.equal(3);
      expect(result.data?.[1].exists).to.be.false;
      // isDetached crosses the IPC boundary in camelCase, as Tauri renames it
      expect(result.data?.[0].isDetached).to.be.false;
      expect(result.data?.[2].isDetached).to.be.true;
      expect(result.data?.[2].currentBranch).to.be.null;
    });
  });

  describe('workspaceStore.batchOperation', () => {
    beforeEach(() => {
      workspaceStore.getState().reset();
      localStorage.removeItem('gittab-workspaces');
    });

    it('tracks in-flight batch operation without persisting it to localStorage', () => {
      expect(workspaceStore.getState().batchOperation).to.be.null;

      workspaceStore.getState().setActiveWorkspaceId('ws-1');
      workspaceStore.getState().setBatchOperation('fetch');
      expect(workspaceStore.getState().batchOperation).to.equal('fetch');

      const raw = localStorage.getItem('gittab-workspaces');
      expect(raw).to.not.be.null;
      const parsed = JSON.parse(raw!) as { state: Record<string, unknown> };
      expect(parsed.state).to.deep.equal({
        activeWorkspaceId: 'ws-1',
        allWorkspacePaths: [],
      });
      expect('batchOperation' in parsed.state).to.be.false;

      workspaceStore.getState().reset();
      expect(workspaceStore.getState().batchOperation).to.be.null;
    });
  });

  describe('fetchWorkspaceRepositories', () => {
    const ONE_REMOTE = [{ name: 'origin', url: 'https://example.test/o/r.git', pushUrl: null }];

    beforeEach(() => {
      workspaceStore.getState().reset();
      uiStore.setState({ toasts: [] });
      settingsStore.setState({ offlineMode: false, confirmNetworkOps: false, remoteAllowlist: [] });
      resetRefOpLocks();
    });

    afterEach(() => {
      workspaceStore.getState().reset();
      settingsStore.setState({ offlineMode: false, confirmNetworkOps: false, remoteAllowlist: [] });
      resetRefOpLocks();
    });

    it('validates via workspaceId when repoStatuses is omitted, accounts for unavailable/no-remote/skipped/failed, and emits one summary toast', async () => {
      const invokedCommands: Array<{ command: string; args?: unknown }> = [];
      mockInvoke = (command: string, args?: unknown) => {
        invokedCommands.push({ command, args });
        if (command === 'validate_workspace_repositories') {
          return Promise.resolve([
            { path: '/repo/ok', name: 'ok', exists: true, isValidRepo: true, changedFilesCount: 0, currentBranch: 'main', isDetached: false, ahead: 0, behind: 0 },
            { path: '/repo/missing', name: 'missing', exists: false, isValidRepo: false, changedFilesCount: 0, currentBranch: null, isDetached: false, ahead: 0, behind: 0 },
            { path: '/repo/noremote', name: 'noremote', exists: true, isValidRepo: true, changedFilesCount: 0, currentBranch: 'main', isDetached: false, ahead: 0, behind: 0 },
            { path: '/repo/bad', name: 'bad', exists: true, isValidRepo: true, changedFilesCount: 0, currentBranch: 'main', isDetached: false, ahead: 0, behind: 0 },
          ] satisfies WorkspaceRepoStatus[]);
        }
        if (command === 'get_remotes') {
          const path = (args as { path: string }).path;
          return Promise.resolve(path === '/repo/noremote' ? [] : ONE_REMOTE);
        }
        if (command === 'fetch') {
          const path = (args as { path: string }).path;
          if (path === '/repo/bad') {
            return Promise.reject({ code: 'COMMAND_ERROR', message: 'network timeout' });
          }
          return Promise.resolve(null);
        }
        return Promise.resolve(null);
      };

      const targets = [
        { path: '/repo/ok', name: 'ok' },
        { path: '/repo/missing', name: 'missing' },
        { path: '/repo/noremote', name: 'noremote' },
        { path: '/repo/bad', name: 'bad' },
      ];

      const summary = await fetchWorkspaceRepositories(targets, { workspaceId: 'ws-1' });
      expect(summary).to.not.be.null;
      expect(summary!.kind).to.equal('fetch');
      expect(summary!.succeeded).to.equal(1);
      expect(summary!.unavailable).to.equal(1);
      expect(summary!.noRemote).to.deep.equal(['noremote']);
      expect(summary!.failed).to.deep.equal(['bad']);
      expect(summary!.skipped).to.equal(0);
      expect(summary!.attemptedPaths).to.deep.equal(['/repo/ok', '/repo/bad']);

      expect(invokedCommands.some((c) => c.command === 'validate_workspace_repositories')).to.be.true;
      const fetchedPaths = invokedCommands
        .filter((c) => c.command === 'fetch')
        .map((c) => (c.args as { path: string }).path);
      expect(fetchedPaths).to.deep.equal(['/repo/ok', '/repo/bad']);

      expect(uiStore.getState().toasts).to.have.length(1);
      const toast = uiStore.getState().toasts[0];
      expect(toast.type).to.equal('warning');
      expect(toast.message).to.contain('1 succeeded');
      expect(toast.message).to.contain('1 failed');
      expect(toast.message).to.contain('no remote configured (noremote)');
      expect(toast.message).to.contain('1 unavailable');
      expect(workspaceStore.getState().batchOperation).to.be.null;
    });

    it('counts network gate refusals as skipped with info severity', async () => {
      settingsStore.setState({ offlineMode: true });
      mockInvoke = (command: string) => {
        if (command === 'get_remotes') return Promise.resolve(ONE_REMOTE);
        return Promise.resolve(null);
      };

      const summary = await fetchWorkspaceRepositories([{ path: '/repo/one', name: 'one' }]);
      expect(summary).to.not.be.null;
      expect(summary!.skipped).to.equal(1);
      expect(summary!.failed).to.deep.equal([]);
      expect(summary!.attemptedPaths).to.deep.equal([]);
      const summaryToast = uiStore.getState().toasts.at(-1);
      expect(summaryToast?.type).to.equal('info');
      expect(summaryToast?.message).to.equal('Fetch all: 0 succeeded, 1 skipped by security settings');
    });

    it('always resets batchOperation in finally even if invoke throws synchronously', async () => {
      mockInvoke = () => {
        throw new Error('unexpected synchronous IPC blowup');
      };

      let threw = false;
      try {
        await fetchWorkspaceRepositories([{ path: '/repo/one', name: 'one' }], {
          workspaceId: 'ws-1',
        });
      } catch {
        threw = true;
      }

      expect(workspaceStore.getState().batchOperation).to.be.null;
      // Even if validate fails or fetch fails, batchOperation must be cleared
      expect(typeof threw).to.equal('boolean');
    });

    it('returns null without running when another batch operation is already active', async () => {
      workspaceStore.getState().setBatchOperation('pull');
      let called = false;
      mockInvoke = () => {
        called = true;
        return Promise.resolve(null);
      };

      const summary = await fetchWorkspaceRepositories([{ path: '/repo/one', name: 'one' }]);
      expect(summary).to.be.null;
      expect(called).to.be.false;
      expect(workspaceStore.getState().batchOperation).to.equal('pull');
    });
  });

  describe('pullWorkspaceRepositories', () => {
    const ONE_REMOTE = [{ name: 'origin', url: 'https://example.test/o/r.git', pushUrl: null }];

    beforeEach(() => {
      workspaceStore.getState().reset();
      uiStore.setState({ toasts: [] });
      settingsStore.setState({ offlineMode: false, confirmNetworkOps: false, remoteAllowlist: [] });
      resetRefOpLocks();
    });

    afterEach(() => {
      workspaceStore.getState().reset();
      settingsStore.setState({ offlineMode: false, confirmNetworkOps: false, remoteAllowlist: [] });
      resetRefOpLocks();
    });

    it('acquires/releases ref locks and reports busy, conflicted, noRemote, failed, and unavailable in one summary toast', async () => {
      tryAcquireRefOp('/repo/busy');
      let lockHeldDuringPull = false;

      mockInvoke = (command: string, args?: unknown) => {
        const path = (args as { path?: string })?.path ?? '';
        if (command === 'get_remotes') {
          return Promise.resolve(path === '/repo/noremote' ? [] : ONE_REMOTE);
        }
        if (command === 'pull') {
          if (path === '/repo/ok') {
            lockHeldDuringPull = isRefOpRunning('/repo/ok');
            return Promise.resolve(null);
          }
          if (path === '/repo/merge') {
            return Promise.reject({ code: 'MERGE_CONFLICT', message: 'merge conflict' });
          }
          if (path === '/repo/rebase') {
            return Promise.reject({ code: 'REBASE_CONFLICT', message: 'rebase conflict' });
          }
          if (path === '/repo/fail') {
            return Promise.reject({ code: 'COMMAND_ERROR', message: 'fatal' });
          }
        }
        return Promise.resolve(null);
      };

      const repoStatuses = new Map<string, WorkspaceRepoStatus>([
        ['/repo/gone', { path: '/repo/gone', name: 'gone', exists: false, isValidRepo: false, changedFilesCount: 0, currentBranch: null, isDetached: false, ahead: 0, behind: 0 }],
      ]);

      const summary = await pullWorkspaceRepositories(
        [
          { path: '/repo/ok', name: 'ok' },
          { path: '/repo/busy', name: 'busy' },
          { path: '/repo/merge', name: 'merge' },
          { path: '/repo/rebase', name: 'rebase' },
          { path: '/repo/noremote', name: 'noremote' },
          { path: '/repo/fail', name: 'fail' },
          { path: '/repo/gone', name: 'gone' },
        ],
        { repoStatuses },
      );

      expect(lockHeldDuringPull).to.be.true;
      expect(isRefOpRunning('/repo/ok')).to.be.false;
      expect(isRefOpRunning('/repo/fail')).to.be.false;
      expect(isRefOpRunning('/repo/busy')).to.be.true;
      releaseRefOp('/repo/busy');

      expect(summary).to.not.be.null;
      expect(summary!.kind).to.equal('pull');
      expect(summary!.succeeded).to.equal(1);
      expect(summary!.busy).to.deep.equal(['busy']);
      expect(summary!.conflicted).to.deep.equal(['merge', 'rebase']);
      expect(summary!.noRemote).to.deep.equal(['noremote']);
      expect(summary!.failed).to.deep.equal(['fail']);
      expect(summary!.unavailable).to.equal(1);
      expect(summary!.skipped).to.equal(0);
      expect(summary!.attemptedPaths).to.deep.equal([
        '/repo/ok',
        '/repo/merge',
        '/repo/rebase',
        '/repo/fail',
      ]);

      expect(uiStore.getState().toasts).to.have.length(1);
      const toast = uiStore.getState().toasts[0];
      expect(toast.type).to.equal('warning');
      expect(toast.message).to.contain('1 succeeded');
      expect(toast.message).to.contain('2 need conflict resolution (merge, rebase)');
      expect(toast.message).to.contain('1 failed (fail)');
      expect(toast.message).to.contain('1 with no remote configured (noremote)');
      expect(toast.message).to.contain('1 busy with another operation (busy)');
      expect(toast.message).to.contain('1 unavailable');
      expect(workspaceStore.getState().batchOperation).to.be.null;
    });

    it('returns null without running when another batch operation is already active', async () => {
      workspaceStore.getState().setBatchOperation('fetch');
      let called = false;
      mockInvoke = () => {
        called = true;
        return Promise.resolve(null);
      };

      const summary = await pullWorkspaceRepositories([{ path: '/repo/one', name: 'one' }]);
      expect(summary).to.be.null;
      expect(called).to.be.false;
      expect(workspaceStore.getState().batchOperation).to.equal('fetch');
    });
  });
});
