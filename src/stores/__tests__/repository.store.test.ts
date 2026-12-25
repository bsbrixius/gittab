import { expect } from '@open-wc/testing';
import {
  repositoryStore,
  ALL_WORKSPACE_SCOPE,
  type ClosedTabEntry,
} from '../repository.store.ts';
import { commitsStore } from '../commits.store.ts';
import { workspaceStore } from '../workspace.store.ts';
import type { Repository, Commit } from '../../types/git.types.ts';

describe('repository.store', () => {
  // Create mock repository
  function createMockRepo(path: string, name = 'test-repo'): Repository {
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

  beforeEach(() => {
    // Reset stores before each test
    repositoryStore.getState().reset();
    workspaceStore.getState().reset();
  });

  describe('initial state', () => {
    it('starts with no open repositories', () => {
      const state = repositoryStore.getState();
      expect(state.openRepositories.length).to.equal(0);
      expect(state.activeIndex).to.equal(-1);
    });

    it('starts with no loading state', () => {
      const state = repositoryStore.getState();
      expect(state.isLoading).to.be.false;
      expect(state.error).to.be.null;
    });
  });

  describe('addRepository', () => {
    it('adds a repository to open repositories', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);

      const state = repositoryStore.getState();
      expect(state.openRepositories.length).to.equal(1);
      expect(state.openRepositories[0].repository.path).to.equal('/test/path');
    });

    it('sets active index to new repository', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);

      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });

    it('does not duplicate existing repository', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);
      repositoryStore.getState().addRepository(repo);

      expect(repositoryStore.getState().openRepositories.length).to.equal(1);
    });

    it('adds repository to recent list', () => {
      const repo = createMockRepo('/test/path', 'my-repo');
      repositoryStore.getState().addRepository(repo);

      const state = repositoryStore.getState();
      expect(state.recentRepositories.length).to.be.greaterThan(0);
      expect(state.recentRepositories[0].path).to.equal('/test/path');
    });
  });

  describe('addRepository with activate: false', () => {
    it('adds the repo without changing the active tab', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/active'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/bg'), { activate: false });

      const state = repositoryStore.getState();
      expect(state.openRepositories.length).to.equal(2);
      expect(state.activeIndex).to.equal(0);
    });

    it('does not steal focus for an already-open repo either', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/two'));

      repositoryStore.getState().addRepository(createMockRepo('/repo/one'), { activate: false });

      expect(repositoryStore.getState().activeIndex).to.equal(1);
    });

    it('keeps activeIndex -1 when batch-adding into an empty store', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one'), { activate: false });
      expect(repositoryStore.getState().activeIndex).to.equal(-1);

      repositoryStore.getState().setActiveByPath('/repo/one');
      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });
  });

  describe('updateRepoData', () => {
    const branch = {
      name: 'feature/x',
      shorthand: 'feature/x',
      isHead: false,
      isRemote: false,
      upstream: null,
      targetOid: 'abc123',
      isStale: false,
    };

    it('updates a BACKGROUND repo without touching activeIndex', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/two'));
      // repo two is active; update repo one by path
      expect(repositoryStore.getState().activeIndex).to.equal(1);

      repositoryStore.getState().updateRepoData('/repo/one', { branches: [branch] });

      const state = repositoryStore.getState();
      expect(state.activeIndex).to.equal(1);
      expect(state.openRepositories[0].branches).to.deep.equal([branch]);
      expect(state.openRepositories[1].branches).to.deep.equal([]);
    });

    /**
     * "Not read yet" and "read, and there are none" are the same empty list,
     * and the rule that greys out Fetch/Pull/Push and refuses the shortcuts
     * reads it — so the store records which of the two it is holding.
     */
    describe('remotesLoaded', () => {
      it('is false for a freshly opened tab, whose empty list is only a seed', () => {
        repositoryStore.getState().addRepository(createMockRepo('/repo/one'));

        const repo = repositoryStore.getState().openRepositories[0];
        expect(repo.remotes).to.deep.equal([]);
        expect(repo.remotesLoaded, 'nothing has asked git yet').to.equal(false);
      });

      it('is set by any write that carries remotes, including an empty answer', () => {
        repositoryStore.getState().addRepository(createMockRepo('/repo/one'));

        repositoryStore.getState().updateRepoData('/repo/one', { remotes: [] });

        expect(
          repositoryStore.getState().openRepositories[0].remotesLoaded,
          'git answered: there are none',
        ).to.equal(true);
      });

      it('is set through the active-repo setter too', () => {
        repositoryStore.getState().addRepository(createMockRepo('/repo/one'));

        repositoryStore
          .getState()
          .setRemotes([{ name: 'origin', url: 'https://example.test/o/r.git', pushUrl: null }]);

        expect(repositoryStore.getState().openRepositories[0].remotesLoaded).to.equal(true);
      });

      it('is left alone by a write that says nothing about remotes', () => {
        repositoryStore.getState().addRepository(createMockRepo('/repo/one'));

        repositoryStore.getState().updateRepoData('/repo/one', { branches: [branch] });

        expect(repositoryStore.getState().openRepositories[0].remotesLoaded).to.equal(false);
      });
    });

    it('is a no-op for a path that is not open', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one'));
      const before = repositoryStore.getState().openRepositories;

      repositoryStore.getState().updateRepoData('/not/open', { branches: [branch] });

      expect(repositoryStore.getState().openRepositories).to.deep.equal(before);
    });

    it('active-repo setters delegate to the active repo only', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/two'));

      repositoryStore.getState().setBranches([branch]);

      const state = repositoryStore.getState();
      expect(state.openRepositories[1].branches).to.deep.equal([branch]);
      expect(state.openRepositories[0].branches).to.deep.equal([]);
    });

    it('setStatus computes staged/unstaged for the active repo', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one'));
      const staged = { path: 'a.txt', status: 'modified', isStaged: true } as never;
      const unstaged = { path: 'b.txt', status: 'modified', isStaged: false } as never;

      repositoryStore.getState().setStatus([staged, unstaged]);

      const repo = repositoryStore.getState().openRepositories[0];
      expect(repo.stagedFiles).to.deep.equal([staged]);
      expect(repo.unstagedFiles).to.deep.equal([unstaged]);
    });
  });

  describe('prunePersistedRepo', () => {
    it('removes a repo from the persisted list without touching open repos', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/two'));

      repositoryStore.getState().prunePersistedRepo('/repo/one');

      const state = repositoryStore.getState();
      expect(state.persistedOpenRepos.map((r) => r.path)).to.deep.equal(['/repo/two']);
      expect(state.openRepositories.length).to.equal(2);
    });
  });

  describe('removeRepository', () => {
    it('removes a repository from open repositories', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);
      repositoryStore.getState().removeRepository('/test/path');

      expect(repositoryStore.getState().openRepositories.length).to.equal(0);
    });

    it('updates active index when removing active repository', () => {
      const repo1 = createMockRepo('/test/path1');
      const repo2 = createMockRepo('/test/path2');
      repositoryStore.getState().addRepository(repo1);
      repositoryStore.getState().addRepository(repo2);

      expect(repositoryStore.getState().activeIndex).to.equal(1);

      repositoryStore.getState().removeRepository('/test/path2');
      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });

    it('sets active index to -1 when removing last repository', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);
      repositoryStore.getState().removeRepository('/test/path');

      expect(repositoryStore.getState().activeIndex).to.equal(-1);
    });
  });

  describe('setActiveIndex', () => {
    it('changes active repository', () => {
      const repo1 = createMockRepo('/test/path1');
      const repo2 = createMockRepo('/test/path2');
      repositoryStore.getState().addRepository(repo1);
      repositoryStore.getState().addRepository(repo2);

      repositoryStore.getState().setActiveIndex(0);
      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });

    it('ignores invalid index', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);

      repositoryStore.getState().setActiveIndex(99);
      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });

    it('ignores negative index', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);

      repositoryStore.getState().setActiveIndex(-1);
      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });
  });

  describe('setActiveByPath', () => {
    it('sets active repository by path', () => {
      const repo1 = createMockRepo('/test/path1');
      const repo2 = createMockRepo('/test/path2');
      repositoryStore.getState().addRepository(repo1);
      repositoryStore.getState().addRepository(repo2);

      repositoryStore.getState().setActiveByPath('/test/path1');
      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });

    it('does nothing for non-existent path', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);

      repositoryStore.getState().setActiveByPath('/non/existent');
      expect(repositoryStore.getState().activeIndex).to.equal(0);
    });
  });

  describe('setLoading and setError', () => {
    it('sets loading state', () => {
      repositoryStore.getState().setLoading(true);
      expect(repositoryStore.getState().isLoading).to.be.true;

      repositoryStore.getState().setLoading(false);
      expect(repositoryStore.getState().isLoading).to.be.false;
    });

    it('sets error and clears loading', () => {
      repositoryStore.getState().setLoading(true);
      repositoryStore.getState().setError('Test error');

      const state = repositoryStore.getState();
      expect(state.error).to.equal('Test error');
      expect(state.isLoading).to.be.false;
    });
  });

  describe('setBranches, setTags, setStashes, setRemotes', () => {
    beforeEach(() => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);
    });

    it('sets branches on active repository', () => {
      repositoryStore.getState().setBranches([{ name: 'main', shorthand: 'main', isHead: true, isRemote: false, targetOid: 'abc123', upstream: null, isStale: false }]);

      const active = repositoryStore.getState().getActiveRepository();
      expect(active?.branches.length).to.equal(1);
      expect(active?.branches[0].name).to.equal('main');
    });

    it('sets tags on active repository', () => {
      repositoryStore.getState().setTags([{ name: 'v1.0.0', targetOid: 'abc123', isAnnotated: false, message: null, tagger: null }]);

      const active = repositoryStore.getState().getActiveRepository();
      expect(active?.tags.length).to.equal(1);
      expect(active?.tags[0].name).to.equal('v1.0.0');
    });

    it('sets stashes on active repository', () => {
      repositoryStore.getState().setStashes([{ index: 0, message: 'WIP', oid: 'abc123' }]);

      const active = repositoryStore.getState().getActiveRepository();
      expect(active?.stashes.length).to.equal(1);
    });

    it('sets remotes on active repository', () => {
      repositoryStore.getState().setRemotes([{ name: 'origin', url: 'https://github.com/test/repo.git', pushUrl: null }]);

      const active = repositoryStore.getState().getActiveRepository();
      expect(active?.remotes.length).to.equal(1);
      expect(active?.remotes[0].name).to.equal('origin');
    });
  });

  describe('setStatus', () => {
    beforeEach(() => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);
    });

    it('sets status and separates staged/unstaged', () => {
      repositoryStore.getState().setStatus([
        { path: 'staged.txt', status: 'modified', isStaged: true, isConflicted: false },
        { path: 'unstaged.txt', status: 'modified', isStaged: false, isConflicted: false },
      ]);

      const active = repositoryStore.getState().getActiveRepository();
      expect(active?.status.length).to.equal(2);
      expect(active?.stagedFiles.length).to.equal(1);
      expect(active?.unstagedFiles.length).to.equal(1);
    });
  });

  describe('recent repositories', () => {
    it('adds to recent repositories', () => {
      repositoryStore.getState().addRecentRepository('/test/path', 'test-repo');

      const recent = repositoryStore.getState().recentRepositories;
      expect(recent.length).to.equal(1);
      expect(recent[0].path).to.equal('/test/path');
      expect(recent[0].name).to.equal('test-repo');
    });

    it('moves existing to front when re-added', () => {
      repositoryStore.getState().addRecentRepository('/test/path1', 'repo1');
      repositoryStore.getState().addRecentRepository('/test/path2', 'repo2');
      repositoryStore.getState().addRecentRepository('/test/path1', 'repo1');

      const recent = repositoryStore.getState().recentRepositories;
      expect(recent[0].path).to.equal('/test/path1');
    });

    it('removes from recent repositories', () => {
      repositoryStore.getState().addRecentRepository('/test/path', 'test-repo');
      repositoryStore.getState().removeRecentRepository('/test/path');

      expect(repositoryStore.getState().recentRepositories.length).to.equal(0);
    });

    it('clears all recent repositories', () => {
      repositoryStore.getState().addRecentRepository('/test/path1', 'repo1');
      repositoryStore.getState().addRecentRepository('/test/path2', 'repo2');
      repositoryStore.getState().clearRecentRepositories();

      expect(repositoryStore.getState().recentRepositories.length).to.equal(0);
    });

    it('limits recent to max 10', () => {
      for (let i = 0; i < 15; i++) {
        repositoryStore.getState().addRecentRepository(`/test/path${i}`, `repo${i}`);
      }

      expect(repositoryStore.getState().recentRepositories.length).to.equal(10);
    });
  });

  describe('getActiveRepository', () => {
    it('returns null when no repositories', () => {
      expect(repositoryStore.getState().getActiveRepository()).to.be.null;
    });

    it('returns active repository', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);

      const active = repositoryStore.getState().getActiveRepository();
      expect(active).to.not.be.null;
      expect(active?.repository.path).to.equal('/test/path');
    });
  });

  describe('replaceOpenRepositories', () => {
    it('preserves loaded state for repos shared across workspaces and deduplicates', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/shared', 'shared'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/old', 'old'));
      repositoryStore.getState().updateRepoData('/repo/shared', {
        remotes: [{ name: 'origin', url: 'https://example.com/shared.git', pushUrl: null }],
      });

      repositoryStore.getState().replaceOpenRepositories([
        createMockRepo('/repo/shared', 'shared'),
        createMockRepo('/repo/new', 'new'),
        createMockRepo('/repo/shared', 'shared'),
      ]);

      const state = repositoryStore.getState();
      expect(state.openRepositories.map((r) => r.repository.path)).to.deep.equal([
        '/repo/shared',
        '/repo/new',
      ]);
      expect(state.openRepositories[0].remotesLoaded).to.equal(true);
      expect(state.openRepositories[0].remotes).to.have.length(1);
      expect(state.openRepositories[1].remotesLoaded).to.equal(false);
      expect(state.persistedOpenRepos.map((r) => r.path)).to.deep.equal([
        '/repo/shared',
        '/repo/new',
      ]);
    });

    it('evicts removed repos from commitsStore', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/keep', 'keep'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/drop', 'drop'));
      const dummyCommit = { oid: 'abc123' } as unknown as Commit;
      commitsStore.getState().setCommits([dummyCommit], '/repo/keep');
      commitsStore.getState().setCommits([dummyCommit], '/repo/drop');

      repositoryStore.getState().replaceOpenRepositories([createMockRepo('/repo/keep', 'keep')]);

      expect(commitsStore.getState().commitsByRepo['/repo/drop']).to.be.undefined;
      expect(commitsStore.getState().activeRepoPath).to.equal('/repo/keep');
    });

    it('selects explicit activePath, preserves previous active when omitted, falls back to 0, or -1 when empty', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/a', 'a'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/b', 'b'));

      // Explicit activePath
      repositoryStore.getState().replaceOpenRepositories(
        [createMockRepo('/repo/a', 'a'), createMockRepo('/repo/c', 'c')],
        '/repo/c',
      );
      expect(repositoryStore.getState().activeIndex).to.equal(1);

      // Preserves previous active (/repo/c) when still present
      repositoryStore.getState().replaceOpenRepositories([
        createMockRepo('/repo/d', 'd'),
        createMockRepo('/repo/c', 'c'),
      ]);
      expect(repositoryStore.getState().activeIndex).to.equal(1);

      // Falls back to index 0 when previous active is gone
      repositoryStore.getState().replaceOpenRepositories([
        createMockRepo('/repo/x', 'x'),
        createMockRepo('/repo/y', 'y'),
      ]);
      expect(repositoryStore.getState().activeIndex).to.equal(0);

      // Sets -1 when list is empty
      repositoryStore.getState().replaceOpenRepositories([]);
      expect(repositoryStore.getState().activeIndex).to.equal(-1);
      expect(repositoryStore.getState().openRepositories).to.have.length(0);
    });
  });

  describe('closed-tab history (closedTabsByScope & popClosedTab)', () => {
    it('records closed tabs under the active workspace scope or ALL_WORKSPACE_SCOPE', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/all-1', 'all-1'));
      repositoryStore.getState().removeRepository('/repo/all-1');

      expect(repositoryStore.getState().closedTabsByScope[ALL_WORKSPACE_SCOPE]).to.deep.equal([
        { path: '/repo/all-1', name: 'all-1' },
      ]);

      workspaceStore.getState().setActiveWorkspaceId('ws-a');
      repositoryStore.getState().addRepository(createMockRepo('/repo/a-1', 'a-1'));
      repositoryStore.getState().removeRepository('/repo/a-1');

      expect(repositoryStore.getState().closedTabsByScope['ws-a']).to.deep.equal([
        { path: '/repo/a-1', name: 'a-1' },
      ]);
      // Other scopes remain untouched
      expect(repositoryStore.getState().closedTabsByScope[ALL_WORKSPACE_SCOPE]).to.deep.equal([
        { path: '/repo/all-1', name: 'all-1' },
      ]);
    });

    it('deduplicates older entries when the same path is closed again', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/one', 'one'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/two', 'two'));
      repositoryStore.getState().removeRepository('/repo/one');
      repositoryStore.getState().removeRepository('/repo/two');

      // Reopen and close /repo/one again — it should move to the top (most recent)
      repositoryStore.getState().addRepository(createMockRepo('/repo/one', 'one'));
      repositoryStore.getState().removeRepository('/repo/one');

      const poppedFirst: ClosedTabEntry | null = repositoryStore
        .getState()
        .popClosedTab(ALL_WORKSPACE_SCOPE);
      const poppedSecond = repositoryStore.getState().popClosedTab(ALL_WORKSPACE_SCOPE);
      const poppedThird = repositoryStore.getState().popClosedTab(ALL_WORKSPACE_SCOPE);

      expect(poppedFirst).to.deep.equal({ path: '/repo/one', name: 'one' });
      expect(poppedSecond).to.deep.equal({ path: '/repo/two', name: 'two' });
      expect(poppedThird).to.be.null;
    });

    it('caps each scope at 20 entries, dropping the oldest', () => {
      for (let i = 1; i <= 25; i++) {
        repositoryStore.getState().addRepository(createMockRepo(`/repo/${i}`, `repo-${i}`));
        repositoryStore.getState().removeRepository(`/repo/${i}`);
      }

      const stack = repositoryStore.getState().closedTabsByScope[ALL_WORKSPACE_SCOPE];
      expect(stack).to.have.length(20);
      expect(stack[0]).to.deep.equal({ path: '/repo/6', name: 'repo-6' });
      expect(stack[19]).to.deep.equal({ path: '/repo/25', name: 'repo-25' });
    });

    it('does NOT record replaced tabs during replaceOpenRepositories', () => {
      workspaceStore.getState().setActiveWorkspaceId('ws-a');
      repositoryStore.getState().addRepository(createMockRepo('/repo/old-1', 'old-1'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/old-2', 'old-2'));

      repositoryStore
        .getState()
        .replaceOpenRepositories([createMockRepo('/repo/new-1', 'new-1')]);

      expect(repositoryStore.getState().closedTabsByScope).to.deep.equal({});
      expect(repositoryStore.getState().popClosedTab('ws-a')).to.be.null;
    });

    it('pops LIFO per scope only and skips any path already open in openRepositories', () => {
      workspaceStore.getState().setActiveWorkspaceId('ws-a');
      repositoryStore.getState().addRepository(createMockRepo('/repo/a1', 'a1'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/a2', 'a2'));
      repositoryStore.getState().addRepository(createMockRepo('/repo/a3', 'a3'));
      repositoryStore.getState().removeRepository('/repo/a1');
      repositoryStore.getState().removeRepository('/repo/a2');
      repositoryStore.getState().removeRepository('/repo/a3');

      // Different workspace scope has nothing to pop
      expect(repositoryStore.getState().popClosedTab('ws-b')).to.be.null;

      // Manually reopen /repo/a3 before popping — popClosedTab must skip it and return /repo/a2
      repositoryStore.getState().addRepository(createMockRepo('/repo/a3', 'a3'));
      expect(repositoryStore.getState().popClosedTab('ws-a')).to.deep.equal({
        path: '/repo/a2',
        name: 'a2',
      });
      expect(repositoryStore.getState().popClosedTab('ws-a')).to.deep.equal({
        path: '/repo/a1',
        name: 'a1',
      });
      expect(repositoryStore.getState().popClosedTab('ws-a')).to.be.null;
    });

    it('clears closedTabsByScope on reset and does not persist it to localStorage', () => {
      repositoryStore.getState().addRepository(createMockRepo('/repo/temp', 'temp'));
      repositoryStore.getState().removeRepository('/repo/temp');

      const persistedRaw = localStorage.getItem('gittab-repositories');
      if (persistedRaw) {
        const persisted = JSON.parse(persistedRaw);
        expect(persisted.state).to.not.have.property('closedTabsByScope');
      }

      repositoryStore.getState().reset();
      expect(repositoryStore.getState().closedTabsByScope).to.deep.equal({});
      expect(repositoryStore.getState().popClosedTab(ALL_WORKSPACE_SCOPE)).to.be.null;
    });
  });

  describe('reset', () => {
    it('resets store to initial state', () => {
      const repo = createMockRepo('/test/path');
      repositoryStore.getState().addRepository(repo);
      repositoryStore.getState().setLoading(true);
      repositoryStore.getState().setError('test error');

      repositoryStore.getState().reset();

      const state = repositoryStore.getState();
      expect(state.openRepositories.length).to.equal(0);
      expect(state.activeIndex).to.equal(-1);
      expect(state.isLoading).to.be.false;
      expect(state.error).to.be.null;
    });
  });
});
