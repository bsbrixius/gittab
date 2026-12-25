import { createStore } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
import type { Repository, Branch, Remote, Tag, Stash, StatusEntry } from '../types/git.types.ts';
import { commitsStore } from './commits.store.ts';
import { workspaceStore } from './workspace.store.ts';

export const ALL_WORKSPACE_SCOPE = '__all__';

export interface ClosedTabEntry {
  path: string;
  name: string;
}

export interface RecentRepository {
  path: string;
  name: string;
  lastOpened: number;
}

export interface OpenRepository {
  repository: Repository;
  branches: Branch[];
  currentBranch: Branch | null;
  remotes: Remote[];
  /**
   * Whether `remotes` above is an ANSWER or just the empty seed.
   *
   * A newly opened tab starts with `remotes: []` before anything has asked
   * git, which is the same value a repository with no remote at all ends up
   * with — so "no remote configured", the rule that greys out Fetch/Pull/Push
   * and refuses the shortcut, could not tell the two apart and briefly
   * asserted it about every repository the app had only just opened.
   *
   * Set by `updateRepoData` for any write that carries a real `remotes` list,
   * so a reader cannot mistake "not read yet" for "read, and empty" and no
   * writer has to remember to set it.
   */
  remotesLoaded?: boolean;
  tags: Tag[];
  stashes: Stash[];
  status: StatusEntry[];
  stagedFiles: StatusEntry[];
  unstagedFiles: StatusEntry[];
}

// Persisted state for open repositories (just paths, not full data)
export interface PersistedOpenRepo {
  path: string;
  name: string;
}

export interface RepositoryState {
  // Open repositories (tabs)
  openRepositories: OpenRepository[];
  activeIndex: number;

  // Persisted open repos (restored on startup)
  persistedOpenRepos: PersistedOpenRepo[];
  // Path of the tab that was active when the app last persisted — restored
  // by restorePersistedRepositories so a restart lands on the same tab
  persistedActivePath: string | null;

  // Loading state
  isLoading: boolean;
  error: string | null;

  // Recent repositories (persisted)
  recentRepositories: RecentRepository[];

  // In-memory per-workspace closed-tab history (NOT persisted)
  closedTabsByScope: Record<string, ClosedTabEntry[]>;

  // Actions - Repository management
  /**
   * Open a repo as a tab. By default it becomes the active tab; pass
   * `{ activate: false }` when opening several repos in a batch (workspace
   * open) so each add doesn't fire the activation side effects (index
   * builds, integration checks) — activate the final one explicitly.
   */
  addRepository: (repo: Repository, options?: { activate?: boolean }) => void;
  removeRepository: (path: string) => void;
  /**
   * Pop the most recently closed tab for `scopeKey` (LIFO), skipping any path
   * that is currently open in `openRepositories`. Returns `null` if none remain.
   */
  popClosedTab: (scopeKey: string) => ClosedTabEntry | null;
  /** Remove a repo from the persisted list only (e.g. it failed to restore) */
  prunePersistedRepo: (path: string) => void;
  /**
   * Replace the open repository tabs with `repos` atomically (e.g. when
   * switching workspaces). Existing `OpenRepository` entries for paths that
   * remain open keep their loaded state (branches, remotes, status, etc.);
   * removed paths are evicted from `commitsStore`.
   */
  replaceOpenRepositories: (repos: Repository[], activePath?: string | null) => void;
  setActiveIndex: (index: number) => void;
  setActiveByPath: (path: string) => void;

  // Actions - Update repo data
  setLoading: (loading: boolean) => void;
  setError: (error: string | null) => void;
  /** Update any open repo's data by path — works for background tabs too */
  updateRepoData: (path: string, data: Partial<Omit<OpenRepository, 'repository'>>) => void;
  // Convenience setters for the ACTIVE repo
  setBranches: (branches: Branch[]) => void;
  setCurrentBranch: (branch: Branch | null) => void;
  setRemotes: (remotes: Remote[]) => void;
  setTags: (tags: Tag[]) => void;
  setStashes: (stashes: Stash[]) => void;
  setStatus: (status: StatusEntry[]) => void;
  updateActiveRepository: (repo: Repository) => void;

  // Actions - Recent repositories
  addRecentRepository: (path: string, name: string) => void;
  removeRecentRepository: (path: string) => void;
  clearRecentRepositories: () => void;

  // Getters
  getActiveRepository: () => OpenRepository | null;
  getPersistedOpenRepos: () => PersistedOpenRepo[];
  reset: () => void;
}

const MAX_RECENT = 10;
const MAX_CLOSED_TABS_PER_SCOPE = 20;

const initialState = {
  openRepositories: [] as OpenRepository[],
  activeIndex: -1,
  persistedOpenRepos: [] as PersistedOpenRepo[],
  persistedActivePath: null as string | null,
  isLoading: false,
  error: null,
  recentRepositories: [] as RecentRepository[],
  closedTabsByScope: {} as Record<string, ClosedTabEntry[]>,
};

const createEmptyRepoData = (repo: Repository): OpenRepository => ({
  repository: repo,
  branches: [],
  currentBranch: null,
  // Seeded, NOT read: see `remotesLoaded`.
  remotes: [],
  remotesLoaded: false,
  tags: [],
  stashes: [],
  status: [],
  stagedFiles: [],
  unstagedFiles: [],
});

/** Checks if activeIndex is valid for the openRepositories array */
function isActiveIndexValid(state: Pick<RepositoryState, 'activeIndex' | 'openRepositories'>): boolean {
  return state.activeIndex >= 0 && state.activeIndex < state.openRepositories.length;
}

export const repositoryStore = createStore<RepositoryState>()(
  persist(
    (set, get) => ({
      ...initialState,

      // Repository management
      addRepository: (repo, options) => {
        const name = repo.name || repo.path.split('/').pop() || repo.path;
        const activate = options?.activate ?? true;

        set((state) => {
          const existingIndex = state.openRepositories.findIndex(
            (r) => r.repository.path === repo.path
          );

          if (existingIndex >= 0) {
            return activate ? { activeIndex: existingIndex } : state;
          }

          const newRepos = [...state.openRepositories, createEmptyRepoData(repo)];
          const newPersistedRepos = state.persistedOpenRepos.some((r) => r.path === repo.path)
            ? state.persistedOpenRepos
            : [...state.persistedOpenRepos, { path: repo.path, name }];

          return {
            openRepositories: newRepos,
            activeIndex: activate ? newRepos.length - 1 : state.activeIndex,
            persistedOpenRepos: newPersistedRepos,
            error: null,
          };
        });

        if (activate) {
          commitsStore.getState().setActiveRepo(repo.path);
        }

        // Add to recent
        get().addRecentRepository(repo.path, name);
      },

      removeRepository: (path) => {
        set((state) => {
          const index = state.openRepositories.findIndex(
            (r) => r.repository.path === path
          );
          if (index < 0) return state;

          const closedRepo = state.openRepositories[index].repository;
          const closedName =
            closedRepo.name || closedRepo.path.split(/[\\/]/).pop() || closedRepo.path;
          const scopeKey = workspaceStore.getState().activeWorkspaceId ?? ALL_WORKSPACE_SCOPE;
          const prevStack = state.closedTabsByScope[scopeKey] ?? [];
          const dedupedStack = prevStack.filter((entry) => entry.path !== closedRepo.path);
          const nextStack = [...dedupedStack, { path: closedRepo.path, name: closedName }].slice(
            -MAX_CLOSED_TABS_PER_SCOPE
          );

          const newRepos = state.openRepositories.filter(
            (r) => r.repository.path !== path
          );
          const newPersistedRepos = state.persistedOpenRepos.filter(
            (r) => r.path !== path
          );
          let newActiveIndex = state.activeIndex;

          if (newRepos.length === 0) {
            newActiveIndex = -1;
          } else if (state.activeIndex === index) {
            // The active tab was closed. Prefer the tab that "shifted in" from
            // the right (matches browser/VS Code behaviour); fall back to the
            // tab on the left when the closed tab was the last one.
            newActiveIndex = Math.min(state.activeIndex, newRepos.length - 1);
          } else if (state.activeIndex > index) {
            // A tab to the left of active was closed; everything shifts down.
            newActiveIndex = state.activeIndex - 1;
          }

          return {
            openRepositories: newRepos,
            persistedOpenRepos: newPersistedRepos,
            activeIndex: newActiveIndex,
            closedTabsByScope: {
              ...state.closedTabsByScope,
              [scopeKey]: nextStack,
            },
          };
        });

        commitsStore.getState().evictRepo(path);
        const nextActive = get().getActiveRepository();
        commitsStore.getState().setActiveRepo(nextActive?.repository.path ?? null);
      },

      popClosedTab: (scopeKey) => {
        let popped: ClosedTabEntry | null = null;
        set((state) => {
          const stack = state.closedTabsByScope[scopeKey];
          if (!stack || stack.length === 0) return state;

          const openPaths = new Set(state.openRepositories.map((r) => r.repository.path));
          const remaining = [...stack];

          while (remaining.length > 0) {
            const candidate = remaining.pop()!;
            if (!openPaths.has(candidate.path)) {
              popped = candidate;
              break;
            }
          }

          const nextByScope = { ...state.closedTabsByScope };
          if (remaining.length === 0) {
            delete nextByScope[scopeKey];
          } else {
            nextByScope[scopeKey] = remaining;
          }

          return { closedTabsByScope: nextByScope };
        });
        return popped;
      },

      prunePersistedRepo: (path) => {
        set((state) => ({
          persistedOpenRepos: state.persistedOpenRepos.filter((r) => r.path !== path),
        }));
      },

      replaceOpenRepositories: (repos, activePath) => {
        const previousState = get();
        const previousActivePath =
          previousState.openRepositories[previousState.activeIndex]?.repository.path ?? null;
        const existingByPath = new Map(
          previousState.openRepositories.map((r) => [r.repository.path, r])
        );

        const seen = new Set<string>();
        const newRepos: OpenRepository[] = [];
        const newlyAdded: Array<{ path: string; name: string }> = [];

        for (const repo of repos) {
          if (seen.has(repo.path)) continue;
          seen.add(repo.path);
          const existing = existingByPath.get(repo.path);
          if (existing) {
            newRepos.push(existing);
          } else {
            newRepos.push(createEmptyRepoData(repo));
            const name = repo.name || repo.path.split(/[\\/]/).pop() || repo.path;
            newlyAdded.push({ path: repo.path, name });
          }
        }

        const removedPaths = previousState.openRepositories
          .map((r) => r.repository.path)
          .filter((path) => !seen.has(path));

        let nextActiveIndex = -1;
        if (newRepos.length > 0) {
          const preferredIdx = activePath
            ? newRepos.findIndex((r) => r.repository.path === activePath)
            : -1;
          if (preferredIdx >= 0) {
            nextActiveIndex = preferredIdx;
          } else {
            const preservedIdx = previousActivePath
              ? newRepos.findIndex((r) => r.repository.path === previousActivePath)
              : -1;
            nextActiveIndex = preservedIdx >= 0 ? preservedIdx : 0;
          }
        }

        set({
          openRepositories: newRepos,
          activeIndex: nextActiveIndex,
          persistedOpenRepos: newRepos.map((r) => ({
            path: r.repository.path,
            name: r.repository.name || r.repository.path.split(/[\\/]/).pop() || r.repository.path,
          })),
          error: null,
        });

        const commits = commitsStore.getState();
        for (const path of removedPaths) {
          commits.evictRepo(path);
        }
        const nextActive = get().getActiveRepository();
        commits.setActiveRepo(nextActive?.repository.path ?? null);

        for (const entry of newlyAdded) {
          get().addRecentRepository(entry.path, entry.name);
        }
      },

      setActiveIndex: (index) => {
        set((state) => {
          if (index < 0 || index >= state.openRepositories.length) {
            return state;
          }
          return { activeIndex: index };
        });
        const active = get().getActiveRepository();
        commitsStore.getState().setActiveRepo(active?.repository.path ?? null);
      },

      setActiveByPath: (path) => {
        set((state) => {
          const index = state.openRepositories.findIndex(
            (r) => r.repository.path === path
          );
          if (index < 0) return state;
          return { activeIndex: index };
        });
        const active = get().getActiveRepository();
        commitsStore.getState().setActiveRepo(active?.repository.path ?? null);
      },

      // Loading/error state
      setLoading: (isLoading) => set({ isLoading }),

      setError: (error) => set({ error, isLoading: false }),

      // Update repo data. All setters funnel through updateRepoData so any
      // open repo (active or background) can be updated by path without
      // touching activeIndex.
      updateRepoData: (path, data) => {
        set((state) => {
          const index = state.openRepositories.findIndex(
            (r) => r.repository.path === path
          );
          if (index < 0) return state;
          const newRepos = [...state.openRepositories];
          // A write that carries a real `remotes` list is an answer from git,
          // so it also settles "have this repository's remotes been read?" —
          // marked here rather than at each writer, because a writer that
          // forgot would leave the value indistinguishable from the empty seed
          // and the no-remote rule would go on refusing a repository that has
          // one.
          newRepos[index] = {
            ...newRepos[index],
            ...data,
            ...(data.remotes != null ? { remotesLoaded: true } : {}),
          };
          return { openRepositories: newRepos };
        });
      },

      setBranches: (branches) => {
        const path = get().getActiveRepository()?.repository.path;
        if (path) get().updateRepoData(path, { branches });
      },

      setCurrentBranch: (currentBranch) => {
        const path = get().getActiveRepository()?.repository.path;
        if (path) get().updateRepoData(path, { currentBranch });
      },

      setRemotes: (remotes) => {
        const path = get().getActiveRepository()?.repository.path;
        if (path) get().updateRepoData(path, { remotes });
      },

      setTags: (tags) => {
        const path = get().getActiveRepository()?.repository.path;
        if (path) get().updateRepoData(path, { tags });
      },

      setStashes: (stashes) => {
        const path = get().getActiveRepository()?.repository.path;
        if (path) get().updateRepoData(path, { stashes });
      },

      setStatus: (status) => {
        const path = get().getActiveRepository()?.repository.path;
        if (path) {
          get().updateRepoData(path, {
            status,
            stagedFiles: status.filter((s) => s.isStaged),
            unstagedFiles: status.filter((s) => !s.isStaged),
          });
        }
      },

      updateActiveRepository: (repo) => {
        set((state) => {
          if (!isActiveIndexValid(state)) return state;
          const newRepos = [...state.openRepositories];
          newRepos[state.activeIndex] = {
            ...newRepos[state.activeIndex],
            repository: repo,
          };
          return { openRepositories: newRepos };
        });
      },

      // Recent repositories
      addRecentRepository: (path, name) => {
        set((state) => {
          const filtered = state.recentRepositories.filter((r) => r.path !== path);
          const newRecent: RecentRepository = {
            path,
            name,
            lastOpened: Date.now(),
          };
          return {
            recentRepositories: [newRecent, ...filtered].slice(0, MAX_RECENT),
          };
        });
      },

      removeRecentRepository: (path) => {
        set((state) => ({
          recentRepositories: state.recentRepositories.filter((r) => r.path !== path),
        }));
      },

      clearRecentRepositories: () => {
        set({ recentRepositories: [] });
      },

      // Getters
      getActiveRepository: () => {
        const state = get();
        if (state.activeIndex < 0 || state.activeIndex >= state.openRepositories.length) {
          return null;
        }
        return state.openRepositories[state.activeIndex];
      },

      getPersistedOpenRepos: () => {
        return get().persistedOpenRepos;
      },

      reset: () => {
        set(initialState);
        commitsStore.getState().reset();
      },
    }),
    {
      name: 'gittab-repositories',
      partialize: (state) => ({
        recentRepositories: state.recentRepositories,
        persistedOpenRepos: state.persistedOpenRepos,
        activeIndex: state.activeIndex,
        // Derive the active PATH at persist time: activeIndex alone can't be
        // restored (openRepositories is rebuilt async at startup, so the
        // rehydrate hook clamps the index). Keep the previous value while no
        // repo is active (e.g. during the startup window before restore).
        persistedActivePath:
          state.openRepositories[state.activeIndex]?.repository.path ??
          state.persistedActivePath,
      }),
      onRehydrateStorage: () => (state) => {
        // Clamp activeIndex to valid range — openRepositories starts empty
        // and is rebuilt async by restorePersistedRepositories()
        if (state && state.activeIndex >= state.openRepositories.length) {
          state.activeIndex = state.openRepositories.length > 0 ? 0 : -1;
        }
      },
    }
  )
);
