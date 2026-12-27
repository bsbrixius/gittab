import { expect } from '@open-wc/testing';
import {
  DEFAULT_SCAN_MAX_DEPTH,
  MIN_SCAN_MAX_DEPTH,
  MAX_SCAN_MAX_DEPTH,
  normalizeRepoPathKey,
  clampScanMaxDepth,
  repositoryManagerStore,
} from '../repository-manager.store.ts';
import type { RepositoryScanResult } from '../../services/repo-scan.service.ts';

function makeScanResult(overrides: Partial<RepositoryScanResult> = {}): RepositoryScanResult {
  return {
    root: '/code',
    repositories: [
      { path: '/code/alpha', name: 'alpha', isBare: false },
      { path: '/code/clients/beta', name: 'beta', isBare: true },
    ],
    scannedDirectories: 14,
    truncated: false,
    cancelled: false,
    ...overrides,
  };
}

describe('repository-manager.store', () => {
  beforeEach(() => {
    localStorage.removeItem('gittab-repository-manager');
    repositoryManagerStore.getState().reset();
  });

  describe('constants', () => {
    it('exports expected depth bounds', () => {
      expect(DEFAULT_SCAN_MAX_DEPTH).to.equal(4);
      expect(MIN_SCAN_MAX_DEPTH).to.equal(1);
      expect(MAX_SCAN_MAX_DEPTH).to.equal(8);
    });
  });

  describe('normalizeRepoPathKey', () => {
    it('trims whitespace, converts backslashes, and strips trailing slashes', () => {
      expect(normalizeRepoPathKey('  /code/projects/  ')).to.equal('/code/projects');
      expect(normalizeRepoPathKey('/code/projects///')).to.equal('/code/projects');
      expect(normalizeRepoPathKey('  C:\\Development\\App\\  ')).to.equal('c:/development/app');
    });

    it('lowercases Windows drive-letter paths across separator variants', () => {
      expect(normalizeRepoPathKey('C:\\Development\\Repo\\')).to.equal(
        normalizeRepoPathKey('c:/development/repo'),
      );
      expect(normalizeRepoPathKey('D:/Work/MyApp/')).to.equal('d:/work/myapp');
    });

    it('preserves POSIX casing and root paths', () => {
      expect(normalizeRepoPathKey('/Users/Dev/MyApp/')).to.equal('/Users/Dev/MyApp');
      expect(normalizeRepoPathKey('/')).to.equal('/');
      expect(normalizeRepoPathKey('///')).to.equal('/');
      expect(normalizeRepoPathKey('C:\\')).to.equal('c:/');
      expect(normalizeRepoPathKey('c:/')).to.equal('c:/');
    });

    it('returns empty string for blank inputs', () => {
      expect(normalizeRepoPathKey('')).to.equal('');
      expect(normalizeRepoPathKey('   ')).to.equal('');
    });
  });

  describe('clampScanMaxDepth', () => {
    it('keeps in-range integers untouched and truncates floats', () => {
      expect(clampScanMaxDepth(1)).to.equal(1);
      expect(clampScanMaxDepth(4)).to.equal(4);
      expect(clampScanMaxDepth(8)).to.equal(8);
      expect(clampScanMaxDepth(5.9)).to.equal(5);
    });

    it('clamps out-of-range values to 1..8', () => {
      expect(clampScanMaxDepth(0)).to.equal(MIN_SCAN_MAX_DEPTH);
      expect(clampScanMaxDepth(-3)).to.equal(MIN_SCAN_MAX_DEPTH);
      expect(clampScanMaxDepth(99)).to.equal(MAX_SCAN_MAX_DEPTH);
    });

    it('falls back to default depth for NaN and Infinity', () => {
      expect(clampScanMaxDepth(Number.NaN)).to.equal(DEFAULT_SCAN_MAX_DEPTH);
      expect(clampScanMaxDepth(Number.POSITIVE_INFINITY)).to.equal(DEFAULT_SCAN_MAX_DEPTH);
      expect(clampScanMaxDepth(Number.NEGATIVE_INFINITY)).to.equal(DEFAULT_SCAN_MAX_DEPTH);
    });
  });

  describe('rootFolders', () => {
    it('adds trimmed root folders and rejects empty or duplicate variants', () => {
      const store = repositoryManagerStore.getState();

      expect(store.addRootFolder('')).to.equal(false);
      expect(store.addRootFolder('   ')).to.equal(false);

      expect(store.addRootFolder('  C:\\Development\\  ')).to.equal(true);
      expect(repositoryManagerStore.getState().rootFolders).to.deep.equal(['C:\\Development']);

      // Same path in lowercase / POSIX separators is a duplicate
      expect(store.addRootFolder('c:/development')).to.equal(false);
      expect(store.addRootFolder('c:/development/')).to.equal(false);
      expect(repositoryManagerStore.getState().rootFolders).to.deep.equal(['C:\\Development']);

      // Distinct POSIX root
      expect(store.addRootFolder('/home/user/repos/')).to.equal(true);
      expect(repositoryManagerStore.getState().rootFolders).to.deep.equal([
        'C:\\Development',
        '/home/user/repos',
      ]);
    });

    it('removes a root folder and its matching scanCache entry regardless of path variant', () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('C:\\Development\\');
      store.addRootFolder('/other/root');
      store.setRootScanResult(
        'C:\\Development',
        makeScanResult({ root: 'C:\\Development' }),
      );
      store.setRootScanResult('/other/root', makeScanResult({ root: '/other/root' }));

      store.removeRootFolder('c:/development/');

      const next = repositoryManagerStore.getState();
      expect(next.rootFolders).to.deep.equal(['/other/root']);
      expect(next.scanCache[normalizeRepoPathKey('C:\\Development')]).to.equal(undefined);
      expect(next.scanCache[normalizeRepoPathKey('/other/root')]).to.exist;
    });
  });

  describe('scanCache', () => {
    it('stores cached scan results keyed by normalized root path with numeric scannedAt', () => {
      const before = Date.now();
      repositoryManagerStore.getState().setRootScanResult(
        'C:\\Development\\',
        makeScanResult({
          root: 'C:\\Development\\',
          scannedDirectories: 42,
          truncated: true,
        }),
      );
      const after = Date.now();

      const cached =
        repositoryManagerStore.getState().scanCache[normalizeRepoPathKey('c:/development')];
      expect(cached).to.exist;
      expect(cached.root).to.equal('C:\\Development');
      expect(cached.repositories).to.have.lengthOf(2);
      expect(cached.scannedDirectories).to.equal(42);
      expect(cached.truncated).to.equal(true);
      expect(cached.scannedAt).to.be.a('number');
      expect(cached.scannedAt).to.be.at.least(before);
      expect(cached.scannedAt).to.be.at.most(after);
    });

    it('clears only the specified root cache entry', () => {
      const store = repositoryManagerStore.getState();
      store.setRootScanResult('/code/a', makeScanResult({ root: '/code/a' }));
      store.setRootScanResult('/code/b', makeScanResult({ root: '/code/b' }));

      store.clearRootScan('/code/a/');

      const cache = repositoryManagerStore.getState().scanCache;
      expect(cache[normalizeRepoPathKey('/code/a')]).to.equal(undefined);
      expect(cache[normalizeRepoPathKey('/code/b')]).to.exist;
    });
  });

  describe('maxDepth & reset & persistence', () => {
    it('clamps maxDepth via setMaxDepth', () => {
      const store = repositoryManagerStore.getState();
      expect(store.maxDepth).to.equal(4);

      store.setMaxDepth(7);
      expect(repositoryManagerStore.getState().maxDepth).to.equal(7);

      store.setMaxDepth(0);
      expect(repositoryManagerStore.getState().maxDepth).to.equal(1);

      store.setMaxDepth(12);
      expect(repositoryManagerStore.getState().maxDepth).to.equal(8);

      store.setMaxDepth(Number.NaN);
      expect(repositoryManagerStore.getState().maxDepth).to.equal(4);
    });

    it('resets rootFolders, scanCache, and maxDepth to defaults', () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/code');
      store.setRootScanResult('/code', makeScanResult());
      store.setMaxDepth(7);

      store.reset();

      const next = repositoryManagerStore.getState();
      expect(next.rootFolders).to.deep.equal([]);
      expect(next.scanCache).to.deep.equal({});
      expect(next.maxDepth).to.equal(4);
    });

    it('strips stray internal .git entries from cached scan results', () => {
      repositoryManagerStore.getState().setRootScanResult(
        'C:\\Development',
        makeScanResult({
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
          ],
        }),
      );

      const cached =
        repositoryManagerStore.getState().scanCache[normalizeRepoPathKey('C:\\Development')];
      expect(cached.repositories.map((r) => r.name)).to.deep.equal(['_base', 'pra-quando-api']);
    });

    it('persists state under gittab-repository-manager v3', () => {
      const store = repositoryManagerStore.getState();
      store.addRootFolder('/code');
      store.setMaxDepth(6);

      const raw = localStorage.getItem('gittab-repository-manager');
      expect(raw).to.be.a('string');
      const parsed = JSON.parse(raw!);
      expect(parsed.version).to.equal(3);
      expect(parsed.state.rootFolders).to.deep.equal(['/code']);
      expect(parsed.state.maxDepth).to.equal(6);
    });

    it('migrates v2 persisted state by preserving rootFolders/maxDepth and clearing scanCache', async () => {
      localStorage.setItem(
        'gittab-repository-manager',
        JSON.stringify({
          version: 2,
          state: {
            rootFolders: ['C:\\Development'],
            maxDepth: 5,
            scanCache: {
              'c:/development': {
                root: 'C:\\Development',
                repositories: [
                  { path: 'C:\\Development\\app', name: 'app', isBare: false },
                  { path: 'C:\\Development\\app\\.git', name: '.git', isBare: true },
                ],
                scannedAt: 123,
                scannedDirectories: 10,
                truncated: false,
              },
            },
          },
        }),
      );

      await repositoryManagerStore.persist.rehydrate();

      const next = repositoryManagerStore.getState();
      expect(next.rootFolders).to.deep.equal(['C:\\Development']);
      expect(next.maxDepth).to.equal(5);
      expect(next.scanCache).to.deep.equal({});
    });
  });
});
