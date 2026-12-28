import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  bumpSemver,
  detectBumpFromCommits,
  parseSemver,
  replaceCargoPackageVersion,
  replaceJsonVersion,
  replacePackageLockVersion,
} from './bump-version.mjs';

describe('bump-version', () => {
  describe('parseSemver', () => {
    it('parses valid major.minor.patch versions', () => {
      assert.deepEqual(parseSemver('1.0.0'), { major: 1, minor: 0, patch: 0 });
      assert.deepEqual(parseSemver('12.3.45'), { major: 12, minor: 3, patch: 45 });
    });

    it('rejects invalid versions', () => {
      assert.throws(() => parseSemver('v1.0.0'), /Invalid SemVer/);
      assert.throws(() => parseSemver('1.0'), /Invalid SemVer/);
      assert.throws(() => parseSemver('1.0.0-beta.1'), /Invalid SemVer/);
      assert.throws(() => parseSemver('abc'), /Invalid SemVer/);
    });
  });

  describe('bumpSemver', () => {
    it('increments patch, minor, and major versions', () => {
      assert.equal(bumpSemver('1.2.3', 'patch'), '1.2.4');
      assert.equal(bumpSemver('1.2.3', 'minor'), '1.3.0');
      assert.equal(bumpSemver('1.2.3', 'major'), '2.0.0');
    });

    it('accepts an explicit SemVer version', () => {
      assert.equal(bumpSemver('1.0.0', '2.5.1'), '2.5.1');
    });

    it('throws on invalid bump target', () => {
      assert.throws(() => bumpSemver('1.0.0', 'invalid'), /Invalid SemVer/);
    });
  });

  describe('detectBumpFromCommits', () => {
    it('defaults to patch for empty or non-feat commits', () => {
      assert.equal(detectBumpFromCommits([]), 'patch');
      assert.equal(
        detectBumpFromCommits([
          { subject: 'fix: handle empty list', body: '' },
          { subject: 'chore(ui): adjust spacing', body: '' },
          { subject: 'refactor: tidy helper', body: '' },
        ]),
        'patch',
      );
    });

    it('returns minor when any commit is a feat', () => {
      assert.equal(
        detectBumpFromCommits([
          { subject: 'fix: typo', body: '' },
          { subject: 'feat(hotkeys): add Ctrl+Alt+P', body: '' },
        ]),
        'minor',
      );
      assert.equal(detectBumpFromCommits([{ subject: 'feat: new panel', body: '' }]), 'minor');
    });

    it('returns major for breaking subject bang or BREAKING CHANGE footer', () => {
      assert.equal(
        detectBumpFromCommits([
          { subject: 'feat: minor feature', body: '' },
          { subject: 'feat!: drop legacy format', body: '' },
        ]),
        'major',
      );
      assert.equal(
        detectBumpFromCommits([{ subject: 'fix(ipc)!: rename command', body: '' }]),
        'major',
      );
      assert.equal(
        detectBumpFromCommits([
          { subject: 'refactor: change config shape', body: 'BREAKING CHANGE: old key removed' },
        ]),
        'major',
      );
    });
  });

  describe('replaceJsonVersion', () => {
    it('replaces top-level version and preserves CRLF line endings', () => {
      const input = '{\r\n  "name": "gittab",\r\n  "version": "1.0.0",\r\n  "other": "1.0.0"\r\n}\r\n';
      const output = replaceJsonVersion(input, '1.1.0');
      assert.equal(
        output,
        '{\r\n  "name": "gittab",\r\n  "version": "1.1.0",\r\n  "other": "1.0.0"\r\n}\r\n',
      );
    });

    it('preserves LF line endings', () => {
      const input = '{\n  "productName": "GitTab",\n  "version": "1.0.0"\n}\n';
      assert.equal(
        replaceJsonVersion(input, '1.2.0'),
        '{\n  "productName": "GitTab",\n  "version": "1.2.0"\n}\n',
      );
    });
  });

  describe('replacePackageLockVersion', () => {
    it('updates root and packages[""] version while leaving other packages untouched', () => {
      const input = [
        '{',
        '  "name": "gittab",',
        '  "version": "1.0.0",',
        '  "lockfileVersion": 3,',
        '  "packages": {',
        '    "": {',
        '      "name": "gittab",',
        '      "version": "1.0.0",',
        '      "dependencies": {}',
        '    },',
        '    "node_modules/some-pkg": {',
        '      "version": "1.0.0"',
        '    }',
        '  }',
        '}',
      ].join('\r\n');

      const expected = [
        '{',
        '  "name": "gittab",',
        '  "version": "1.1.0",',
        '  "lockfileVersion": 3,',
        '  "packages": {',
        '    "": {',
        '      "name": "gittab",',
        '      "version": "1.1.0",',
        '      "dependencies": {}',
        '    },',
        '    "node_modules/some-pkg": {',
        '      "version": "1.0.0"',
        '    }',
        '  }',
        '}',
      ].join('\r\n');

      assert.equal(replacePackageLockVersion(input, '1.1.0'), expected);
    });
  });

  describe('replaceCargoPackageVersion', () => {
    it('updates [package] version and leaves [dependencies] untouched', () => {
      const input = [
        '[package]',
        'name = "gittab"',
        'version = "1.0.0"',
        'edition = "2021"',
        '',
        '[dependencies]',
        'version = "1.0.0"',
        'serde = { version = "1", features = ["derive"] }',
      ].join('\r\n');

      const expected = [
        '[package]',
        'name = "gittab"',
        'version = "1.1.0"',
        'edition = "2021"',
        '',
        '[dependencies]',
        'version = "1.0.0"',
        'serde = { version = "1", features = ["derive"] }',
      ].join('\r\n');

      assert.equal(replaceCargoPackageVersion(input, '1.1.0'), expected);
    });
  });
});
