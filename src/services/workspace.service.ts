/**
 * Workspace Service
 * Manages multi-repository workspaces via Tauri commands
 */

import { invokeCommand } from './tauri-api.ts';
import { showToast } from './notification.service.ts';
import * as gitService from './git.service.ts';
import { repositoryStore } from '../stores/repository.store.ts';
import { workspaceStore } from '../stores/workspace.store.ts';
import { normalizeRepoPathKey } from '../stores/repository-manager.store.ts';
import { hasConfiguredRemote } from '../utils/remote-availability.ts';
import { tryAcquireRefOp, releaseRefOp } from '../utils/ref-lock.ts';
import type {
  Repository,
  Workspace,
  WorkspaceRepoStatus,
  WorkspaceSearchResponse,
} from '../types/git.types.ts';
import type { CommandResult } from '../types/api.types.ts';

export interface BatchRepoTarget {
  path: string;
  name: string;
}

export interface BatchSyncOptions {
  workspaceId?: string;
  repoStatuses?: Map<string, WorkspaceRepoStatus>;
}

export interface BatchSyncSummary {
  kind: 'fetch' | 'pull';
  succeeded: number;
  failed: string[];
  conflicted: string[];
  noRemote: string[];
  skipped: number;
  busy: string[];
  unavailable: number;
  attemptedPaths: string[];
}

export const WORKSPACE_COLORS = [
  '#0d9488',
  '#38bdf8',
  '#ef5350',
  '#f59e0b',
  '#a78bfa',
  '#10b981',
  '#fb923c',
  '#2dd4bf',
] as const;

export const DEFAULT_WORKSPACE_COLOR = WORKSPACE_COLORS[0];

let latestSwitchRequestId = 0;

export async function getWorkspaces(): Promise<CommandResult<Workspace[]>> {
  return invokeCommand<Workspace[]>('get_workspaces');
}

export async function getWorkspace(workspaceId: string): Promise<CommandResult<Workspace>> {
  return invokeCommand<Workspace>('get_workspace', { workspaceId });
}

export async function saveWorkspace(
  workspace: Workspace,
  options?: { silent?: boolean },
): Promise<CommandResult<Workspace>> {
  const result = await invokeCommand<Workspace>('save_workspace', { workspace });
  if (result.success && !options?.silent) {
    showToast('Workspace saved', 'success');
  }
  return result;
}

/**
 * Switch the active workspace and replace open repository tabs with that
 * workspace's repositories. Guarded against overlapping async calls so a slow
 * previous switch can never overwrite a newer selection.
 */
export async function switchToWorkspace(workspace: Workspace): Promise<boolean> {
  const requestId = ++latestSwitchRequestId;
  workspaceStore.getState().setLoading(true);

  try {
    // Snapshot the "All" workspace's open tabs before leaving it so switching
    // back to "All" can restore them after a named workspace replaces the strip.
    if (workspaceStore.getState().activeWorkspaceId === null) {
      const currentAllPaths = repositoryStore
        .getState()
        .openRepositories.map((r) => r.repository.path);
      workspaceStore.getState().setAllWorkspacePaths(currentAllPaths);
    }

    if (workspace.repositories.length === 0) {
      repositoryStore.getState().replaceOpenRepositories([]);
      workspaceStore.getState().setActiveWorkspaceId(workspace.id);
      await updateWorkspaceLastOpened(workspace.id);
      return requestId === latestSwitchRequestId;
    }

    const existingRepos = new Map(
      repositoryStore.getState().openRepositories.map((r) => [r.repository.path, r.repository]),
    );
    const openedRepos: Repository[] = [];
    let failedCount = 0;

    for (const entry of workspace.repositories) {
      const existing = existingRepos.get(entry.path);
      if (existing) {
        openedRepos.push(existing);
        continue;
      }

      const result = await gitService.openRepository({ path: entry.path });
      if (requestId !== latestSwitchRequestId) {
        return false;
      }

      if (result.success && result.data) {
        openedRepos.push(result.data);
      } else {
        failedCount++;
      }
    }

    if (requestId !== latestSwitchRequestId) {
      return false;
    }

    if (openedRepos.length === 0) {
      showToast(
        `Could not open workspace: ${workspace.name} — no repository could be opened`,
        'error',
      );
      return false;
    }

    const currentActivePath = repositoryStore.getState().getActiveRepository()?.repository.path;
    const preferredActivePath =
      currentActivePath && openedRepos.some((r) => r.path === currentActivePath)
        ? currentActivePath
        : openedRepos[0].path;

    repositoryStore.getState().replaceOpenRepositories(openedRepos, preferredActivePath);
    workspaceStore.getState().setActiveWorkspaceId(workspace.id);

    try {
      await updateWorkspaceLastOpened(workspace.id);
    } catch {
      // Non-fatal metadata update
    }

    if (requestId !== latestSwitchRequestId) {
      return false;
    }

    if (failedCount > 0) {
      showToast(
        `Opened workspace: ${workspace.name} (${failedCount} of ${workspace.repositories.length} repositories failed to open)`,
        'warning',
      );
    }

    return true;
  } finally {
    if (requestId === latestSwitchRequestId) {
      workspaceStore.getState().setLoading(false);
    }
  }
}

/**
 * Switch back to the "All" workspace (`activeWorkspaceId === null`), restoring
 * any repository tabs that were open when the user last left "All" and keeping
 * any tabs currently open as well.
 */
export async function switchToAllWorkspace(): Promise<boolean> {
  const requestId = ++latestSwitchRequestId;
  const savedPaths = workspaceStore.getState().allWorkspacePaths;
  workspaceStore.getState().setActiveWorkspaceId(null);

  if (savedPaths.length === 0) {
    return true;
  }

  workspaceStore.getState().setLoading(true);
  try {
    const currentOpen = repositoryStore.getState().openRepositories;
    const openByKey = new Map(
      currentOpen.map((r) => [normalizeRepoPathKey(r.repository.path), r.repository]),
    );
    const restoredRepos: Repository[] = [];
    const seen = new Set<string>();

    for (const path of savedPaths) {
      const key = normalizeRepoPathKey(path);
      if (!key || seen.has(key)) continue;

      const existing = openByKey.get(key);
      if (existing) {
        seen.add(key);
        restoredRepos.push(existing);
        continue;
      }

      const result = await gitService.openRepository({ path });
      if (requestId !== latestSwitchRequestId) {
        return false;
      }
      if (result.success && result.data) {
        seen.add(key);
        restoredRepos.push(result.data);
      }
    }

    for (const entry of currentOpen) {
      const key = normalizeRepoPathKey(entry.repository.path);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      restoredRepos.push(entry.repository);
    }

    if (requestId !== latestSwitchRequestId) {
      return false;
    }

    const currentActivePath = repositoryStore.getState().getActiveRepository()?.repository.path;
    const preferredActivePath =
      currentActivePath && restoredRepos.some((r) => r.path === currentActivePath)
        ? currentActivePath
        : restoredRepos[0]?.path;

    repositoryStore.getState().replaceOpenRepositories(restoredRepos, preferredActivePath);
    workspaceStore.getState().setAllWorkspacePaths([]);
    return true;
  } finally {
    if (requestId === latestSwitchRequestId) {
      workspaceStore.getState().setLoading(false);
    }
  }
}

export async function deleteWorkspace(workspaceId: string): Promise<CommandResult<void>> {
  // Deliberately silent: the sole caller (gn-workspace-manager-dialog) names
  // which workspace went, and toasting here too stacked two success messages
  // for one click.
  return invokeCommand<void>('delete_workspace', { workspaceId });
}

export async function addRepositoryToWorkspace(
  workspaceId: string,
  path: string,
  name: string,
): Promise<CommandResult<Workspace>> {
  return invokeCommand<Workspace>('add_repository_to_workspace', {
    workspaceId,
    path,
    name,
  });
}

export async function removeRepositoryFromWorkspace(
  workspaceId: string,
  path: string,
): Promise<CommandResult<Workspace>> {
  return invokeCommand<Workspace>('remove_repository_from_workspace', {
    workspaceId,
    path,
  });
}

export async function updateWorkspaceLastOpened(workspaceId: string): Promise<CommandResult<void>> {
  return invokeCommand<void>('update_workspace_last_opened', { workspaceId });
}

export async function validateWorkspaceRepositories(
  workspaceId: string,
): Promise<CommandResult<WorkspaceRepoStatus[]>> {
  return invokeCommand<WorkspaceRepoStatus[]>('validate_workspace_repositories', {
    workspaceId,
  });
}

export async function searchWorkspace(
  workspaceId: string,
  query: string,
  caseSensitive?: boolean,
  regex?: boolean,
  filePattern?: string,
  maxResults?: number,
): Promise<CommandResult<WorkspaceSearchResponse>> {
  return invokeCommand<WorkspaceSearchResponse>('search_workspace', {
    workspaceId,
    query,
    caseSensitive,
    regex,
    filePattern,
    maxResults,
  });
}

export async function exportWorkspace(
  workspaceId: string,
): Promise<CommandResult<string>> {
  return invokeCommand<string>('export_workspace', { workspaceId });
}

export async function importWorkspace(
  jsonData: string,
): Promise<CommandResult<Workspace>> {
  return invokeCommand<Workspace>('import_workspace', { jsonData });
}

/**
 * Whether this repository has anywhere to fetch or pull FROM.
 *
 * Batch Fetch All / Pull All call `git.service` per repository directly rather
 * than going through remote-operations.service's runner, so they check remote
 * availability via the shared `hasConfiguredRemote` predicate before starting a
 * network call. A read that fails is not treated as "no remote": the operation
 * goes ahead and reports git's own error.
 */
async function workspaceRepoHasRemote(path: string): Promise<boolean> {
  const result = await gitService.getRemotes(path);
  if (!result.success || !result.data) return true;
  return hasConfiguredRemote({ remotes: result.data });
}

async function resolveBatchRepoStatuses(
  options?: BatchSyncOptions,
): Promise<Map<string, WorkspaceRepoStatus>> {
  if (options?.repoStatuses) {
    return options.repoStatuses;
  }
  const statusMap = new Map<string, WorkspaceRepoStatus>();
  if (!options?.workspaceId) {
    return statusMap;
  }
  try {
    const result = await validateWorkspaceRepositories(options.workspaceId);
    if (result.success && result.data) {
      for (const status of result.data) {
        statusMap.set(status.path, status);
      }
    }
  } catch {
    // Non-fatal: continue and let individual git operations report errors.
  }
  return statusMap;
}

/**
 * Run a batch fetch over the given repositories, guarded by `workspaceStore.batchOperation`.
 * Returns `null` if another batch operation is already in flight.
 */
export async function fetchWorkspaceRepositories(
  targets: BatchRepoTarget[],
  options?: BatchSyncOptions,
): Promise<BatchSyncSummary | null> {
  if (workspaceStore.getState().batchOperation !== null) {
    return null;
  }

  workspaceStore.getState().setBatchOperation('fetch');
  try {
    const repoStatuses = await resolveBatchRepoStatuses(options);
    let succeeded = 0;
    const failed: string[] = [];
    let skipped = 0;
    let unavailable = 0;
    const noRemote: string[] = [];
    const attemptedPaths: string[] = [];

    for (const repo of targets) {
      const status = repoStatuses.get(repo.path);
      if (status && (!status.exists || !status.isValidRepo)) {
        unavailable++;
        continue;
      }

      if (!(await workspaceRepoHasRemote(repo.path))) {
        noRemote.push(repo.name);
        continue;
      }

      const result = await gitService.fetch({ path: repo.path, silent: true });
      if (result.success) {
        succeeded++;
        attemptedPaths.push(repo.path);
      } else if (gitService.isNetworkGateRefusal(result.error)) {
        skipped++;
      } else {
        failed.push(repo.name);
        attemptedPaths.push(repo.path);
      }
    }

    showToast(
      `Fetch all: ${succeeded} succeeded` +
        (failed.length > 0 ? `, ${failed.length} failed (${failed.join(', ')})` : '') +
        (noRemote.length > 0
          ? `, ${noRemote.length} with no remote configured (${noRemote.join(', ')})`
          : '') +
        (skipped > 0 ? `, ${skipped} skipped by security settings` : '') +
        (unavailable > 0 ? `, ${unavailable} unavailable` : ''),
      failed.length > 0 || unavailable > 0 || noRemote.length > 0
        ? 'warning'
        : skipped > 0
          ? 'info'
          : 'success',
    );

    return {
      kind: 'fetch',
      succeeded,
      failed,
      conflicted: [],
      noRemote,
      skipped,
      busy: [],
      unavailable,
      attemptedPaths,
    };
  } finally {
    workspaceStore.getState().setBatchOperation(null);
  }
}

/**
 * Run a batch pull over the given repositories, guarded by `workspaceStore.batchOperation`
 * and per-repository working-tree ref locks.
 * Returns `null` if another batch operation is already in flight.
 */
export async function pullWorkspaceRepositories(
  targets: BatchRepoTarget[],
  options?: BatchSyncOptions,
): Promise<BatchSyncSummary | null> {
  if (workspaceStore.getState().batchOperation !== null) {
    return null;
  }

  workspaceStore.getState().setBatchOperation('pull');
  try {
    const repoStatuses = await resolveBatchRepoStatuses(options);
    let succeeded = 0;
    const failed: string[] = [];
    const conflicted: string[] = [];
    let skipped = 0;
    const busy: string[] = [];
    const noRemote: string[] = [];
    let unavailable = 0;
    const attemptedPaths: string[] = [];

    for (const repo of targets) {
      const status = repoStatuses.get(repo.path);
      if (status && (!status.exists || !status.isValidRepo)) {
        unavailable++;
        continue;
      }

      // Before the working-tree lock: a repository that cannot pull at all
      // must not take a lock other operations then wait behind.
      if (!(await workspaceRepoHasRemote(repo.path))) {
        noRemote.push(repo.name);
        continue;
      }

      if (!tryAcquireRefOp(repo.path)) {
        busy.push(repo.name);
        continue;
      }
      let result;
      try {
        result = await gitService.pull({ path: repo.path, silent: true });
      } finally {
        releaseRefOp(repo.path);
      }

      if (result.success) {
        succeeded++;
        attemptedPaths.push(repo.path);
      } else if (gitService.isNetworkGateRefusal(result.error)) {
        skipped++;
      } else if (
        result.error?.code === 'MERGE_CONFLICT' ||
        result.error?.code === 'REBASE_CONFLICT'
      ) {
        conflicted.push(repo.name);
        attemptedPaths.push(repo.path);
      } else {
        failed.push(repo.name);
        attemptedPaths.push(repo.path);
      }
    }

    showToast(
      `Pull all: ${succeeded} succeeded` +
        (conflicted.length > 0
          ? `, ${conflicted.length} need conflict resolution (${conflicted.join(', ')})`
          : '') +
        (failed.length > 0 ? `, ${failed.length} failed (${failed.join(', ')})` : '') +
        (noRemote.length > 0
          ? `, ${noRemote.length} with no remote configured (${noRemote.join(', ')})`
          : '') +
        (skipped > 0 ? `, ${skipped} skipped by security settings` : '') +
        (busy.length > 0
          ? `, ${busy.length} busy with another operation (${busy.join(', ')})`
          : '') +
        (unavailable > 0 ? `, ${unavailable} unavailable` : ''),
      failed.length > 0 ||
      conflicted.length > 0 ||
      unavailable > 0 ||
      busy.length > 0 ||
      noRemote.length > 0
        ? 'warning'
        : skipped > 0
          ? 'info'
          : 'success',
    );

    return {
      kind: 'pull',
      succeeded,
      failed,
      conflicted,
      noRemote,
      skipped,
      busy,
      unavailable,
      attemptedPaths,
    };
  } finally {
    workspaceStore.getState().setBatchOperation(null);
  }
}
