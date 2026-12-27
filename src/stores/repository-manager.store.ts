/**
 * Repository Manager Store
 *
 * Persists saved scan root folders, scan depth, and per-root cached scan
 * results independently from `settingsStore` so `settingsStore` schema stays
 * untouched and `resetToDefaults()` never wipes saved roots.
 */

import { createStore } from 'zustand/vanilla';
import { persist } from 'zustand/middleware';
import type {
  DiscoveredRepository,
  RepositoryScanResult,
} from '../services/repo-scan.service.ts';

export const DEFAULT_SCAN_MAX_DEPTH = 4;
export const MIN_SCAN_MAX_DEPTH = 1;
export const MAX_SCAN_MAX_DEPTH = 8;

const WINDOWS_DRIVE_ROOT_RE = /^[a-z]:\/$/i;
const WINDOWS_DRIVE_PATH_RE = /^[a-z]:(?:\/|$)/i;
const WINDOWS_DRIVE_RAW_ROOT_RE = /^[a-z]:[\\/]$/i;

/**
 * Strip redundant whitespace and trailing slashes from a display path without
 * altering POSIX/Windows separators or removing root separators (`/` or `C:\`).
 */
function cleanRootPath(path: string): string {
  let cleaned = path.trim();
  if (!cleaned) return '';

  while (
    cleaned.length > 1 &&
    (cleaned.endsWith('/') || cleaned.endsWith('\\')) &&
    !WINDOWS_DRIVE_RAW_ROOT_RE.test(cleaned)
  ) {
    cleaned = cleaned.slice(0, -1);
  }
  return cleaned;
}

/**
 * Normalize a repository or folder path for deduplication and cross-store
 * matching: trims whitespace, converts `\` to `/`, strips trailing `/` unless
 * it is a root (`/` or `C:/`), and lowercases Windows drive-letter paths.
 */
export function normalizeRepoPathKey(path: string): string {
  let normalized = path.trim().replace(/\\/g, '/');
  if (!normalized) return '';

  while (
    normalized.length > 1 &&
    normalized.endsWith('/') &&
    !WINDOWS_DRIVE_ROOT_RE.test(normalized)
  ) {
    normalized = normalized.slice(0, -1);
  }

  if (WINDOWS_DRIVE_PATH_RE.test(normalized)) {
    normalized = normalized.toLowerCase();
  }
  return normalized;
}

/** Clamp scan depth into `[MIN_SCAN_MAX_DEPTH, MAX_SCAN_MAX_DEPTH]`. */
export function clampScanMaxDepth(depth: number): number {
  if (!Number.isFinite(depth)) return DEFAULT_SCAN_MAX_DEPTH;
  return Math.min(MAX_SCAN_MAX_DEPTH, Math.max(MIN_SCAN_MAX_DEPTH, Math.trunc(depth)));
}

export interface CachedRootScan {
  root: string;
  repositories: DiscoveredRepository[];
  scannedAt: number;
  scannedDirectories: number;
  truncated: boolean;
}

export interface RepositoryManagerState {
  rootFolders: string[];
  scanCache: Record<string, CachedRootScan>;
  maxDepth: number;
  addRootFolder: (path: string) => boolean;
  removeRootFolder: (path: string) => void;
  setRootScanResult: (root: string, result: RepositoryScanResult) => void;
  clearRootScan: (root: string) => void;
  setMaxDepth: (depth: number) => void;
  reset: () => void;
}

const initialState = {
  rootFolders: [] as string[],
  scanCache: {} as Record<string, CachedRootScan>,
  maxDepth: DEFAULT_SCAN_MAX_DEPTH,
};

export const repositoryManagerStore = createStore<RepositoryManagerState>()(
  persist(
    (set, get) => ({
      ...initialState,

      addRootFolder: (path) => {
        const cleaned = cleanRootPath(path);
        const key = normalizeRepoPathKey(cleaned);
        if (!key) return false;

        const exists = get().rootFolders.some(
          (existing) => normalizeRepoPathKey(existing) === key,
        );
        if (exists) return false;

        set((state) => ({
          rootFolders: [...state.rootFolders, cleaned],
        }));
        return true;
      },

      removeRootFolder: (path) => {
        const key = normalizeRepoPathKey(path);
        if (!key) return;

        set((state) => {
          const nextRoots = state.rootFolders.filter(
            (existing) => normalizeRepoPathKey(existing) !== key,
          );
          const nextCache: Record<string, CachedRootScan> = {};
          for (const [cacheKey, entry] of Object.entries(state.scanCache)) {
            if (cacheKey !== key && normalizeRepoPathKey(cacheKey) !== key) {
              nextCache[cacheKey] = entry;
            }
          }
          return {
            rootFolders: nextRoots,
            scanCache: nextCache,
          };
        });
      },

      setRootScanResult: (root, result) => {
        const key = normalizeRepoPathKey(root);
        if (!key) return;

        const cleanedRoot = cleanRootPath(result.root || root);
        const repositories = result.repositories.filter((repo) => {
          const name = repo.name.trim().toLowerCase();
          const key = normalizeRepoPathKey(repo.path);
          return name !== '.git' && key !== '.git' && !key.endsWith('/.git');
        });
        set((state) => ({
          scanCache: {
            ...state.scanCache,
            [key]: {
              root: cleanedRoot,
              repositories,
              scannedAt: Date.now(),
              scannedDirectories: result.scannedDirectories,
              truncated: result.truncated,
            },
          },
        }));
      },

      clearRootScan: (root) => {
        const key = normalizeRepoPathKey(root);
        if (!key) return;

        set((state) => {
          if (!(key in state.scanCache)) return state;
          const nextCache = { ...state.scanCache };
          delete nextCache[key];
          return { scanCache: nextCache };
        });
      },

      setMaxDepth: (depth) => {
        set({ maxDepth: clampScanMaxDepth(depth) });
      },

      reset: () => {
        set({
          rootFolders: [],
          scanCache: {},
          maxDepth: DEFAULT_SCAN_MAX_DEPTH,
        });
      },
    }),
    {
      name: 'gittab-repository-manager',
      version: 3,
      migrate: (persistedState: unknown, version: number) => {
        const prev = (persistedState ?? {}) as Partial<RepositoryManagerState>;
        return {
          rootFolders: Array.isArray(prev.rootFolders) ? prev.rootFolders : [],
          // Clear v1/v2 scanCache once so roots rescan without stray `.git` entries.
          scanCache: version < 3 ? {} : (prev.scanCache ?? {}),
          maxDepth: clampScanMaxDepth(prev.maxDepth ?? DEFAULT_SCAN_MAX_DEPTH),
        } as RepositoryManagerState;
      },
      onRehydrateStorage: () => (state) => {
        if (state) {
          state.maxDepth = clampScanMaxDepth(state.maxDepth);
        }
      },
    },
  ),
);
