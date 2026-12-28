#!/usr/bin/env node
/**
 * Local zero-dependency SemVer bumper for GitTab.
 *
 * Updates version in sync across:
 *   - package.json
 *   - package-lock.json (root + packages[""])
 *   - src-tauri/Cargo.toml ([package] section only)
 *   - src-tauri/tauri.conf.json
 *
 * Usage:
 *   node scripts/bump-version.mjs                 # auto-detect from commits
 *   node scripts/bump-version.mjs patch|minor|major|X.Y.Z
 *   node scripts/bump-version.mjs --dry-run
 */

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;
const BREAKING_SUBJECT_RE = /^[a-z]+(\([^)]+\))?!:/i;
const FEAT_SUBJECT_RE = /^feat(\([^)]+\))?:/i;
const BREAKING_BODY_RE = /^(BREAKING CHANGE|BREAKING-CHANGE):/m;

/**
 * Parse a strict MAJOR.MINOR.PATCH string.
 */
export function parseSemver(version) {
  const match = SEMVER_RE.exec(String(version).trim());
  if (!match) {
    throw new Error(`Invalid SemVer version: "${version}"`);
  }
  return {
    major: Number.parseInt(match[1], 10),
    minor: Number.parseInt(match[2], 10),
    patch: Number.parseInt(match[3], 10),
  };
}

/**
 * Bump a SemVer version by 'major' | 'minor' | 'patch' or set an explicit X.Y.Z string.
 */
export function bumpSemver(current, kindOrVersion) {
  const parsed = parseSemver(current);
  switch (kindOrVersion) {
    case 'major':
      return `${parsed.major + 1}.0.0`;
    case 'minor':
      return `${parsed.major}.${parsed.minor + 1}.0`;
    case 'patch':
      return `${parsed.major}.${parsed.minor}.${parsed.patch + 1}`;
    default: {
      const explicit = parseSemver(kindOrVersion);
      return `${explicit.major}.${explicit.minor}.${explicit.patch}`;
    }
  }
}

/**
 * Determine the SemVer bump level from a list of { subject, body } commit records.
 */
export function detectBumpFromCommits(commits) {
  let hasFeat = false;
  for (const commit of commits) {
    const subject = commit?.subject ?? '';
    const body = commit?.body ?? '';
    if (BREAKING_SUBJECT_RE.test(subject) || BREAKING_BODY_RE.test(body)) {
      return 'major';
    }
    if (FEAT_SUBJECT_RE.test(subject)) {
      hasFeat = true;
    }
  }
  return hasFeat ? 'minor' : 'patch';
}

/**
 * Replace the top-level "version": "..." field in package.json or tauri.conf.json,
 * preserving indentation and line endings.
 */
export function replaceJsonVersion(text, nextVersion) {
  parseSemver(nextVersion);
  let replaced = false;
  const updated = text.replace(
    /^( {2}"version"\s*:\s*")([^"]+)(")/m,
    (match, prefix, _oldVersion, suffix) => {
      replaced = true;
      return `${prefix}${nextVersion}${suffix}`;
    },
  );
  if (!replaced) {
    throw new Error('Could not find top-level "version" field to update');
  }
  return updated;
}

/**
 * Replace both root "version" and packages[""].version in package-lock.json,
 * preserving indentation, line endings, and all other package entries.
 */
export function replacePackageLockVersion(text, nextVersion) {
  parseSemver(nextVersion);
  let rootReplaced = false;
  let afterRoot = text.replace(
    /^( {2}"version"\s*:\s*")([^"]+)(")/m,
    (_match, prefix, _oldVersion, suffix) => {
      rootReplaced = true;
      return `${prefix}${nextVersion}${suffix}`;
    },
  );
  if (!rootReplaced) {
    throw new Error('Could not find root "version" field in package-lock.json');
  }

  let emptyPkgReplaced = false;
  const packagesMatch = /^( {2}"packages"\s*:\s*\{)/m.exec(afterRoot);
  if (packagesMatch) {
    const startIdx = packagesMatch.index;
    const before = afterRoot.slice(0, startIdx);
    const tail = afterRoot.slice(startIdx);
    const updatedTail = tail.replace(
      /( {4}""\s*:\s*\{(?:\r?\n)(?:(?! {4}\})[\s\S])*? {6}"version"\s*:\s*")([^"]+)(")/,
      (_match, prefix, _oldVersion, suffix) => {
        emptyPkgReplaced = true;
        return `${prefix}${nextVersion}${suffix}`;
      },
    );
    afterRoot = before + updatedTail;
  }
  if (!emptyPkgReplaced) {
    throw new Error('Could not find packages[""].version field in package-lock.json');
  }
  return afterRoot;
}

/**
 * Replace only the version = "..." line inside the [package] section of Cargo.toml,
 * stopping before the next [section] header and preserving line endings.
 */
export function replaceCargoPackageVersion(text, nextVersion) {
  parseSemver(nextVersion);
  const lines = text.split(/(\r?\n)/);
  let inPackage = false;
  let replaced = false;

  for (let i = 0; i < lines.length; i += 2) {
    const line = lines[i];
    const trimmed = line.trim();
    if (/^\[.*\]$/.test(trimmed)) {
      if (inPackage) break;
      inPackage = trimmed === '[package]';
      continue;
    }
    if (inPackage && /^version\s*=\s*"[^"]+"/.test(trimmed)) {
      lines[i] = line.replace(/^(version\s*=\s*")([^"]+)(")/, `$1${nextVersion}$3`);
      replaced = true;
      break;
    }
  }

  if (!replaced) {
    throw new Error('Could not find version field inside [package] in Cargo.toml');
  }
  return lines.join('');
}

function runGit(args, cwd) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
}

function findBaselineRef(cwd) {
  try {
    const tags = runGit(['tag', '--list', 'gittab-v*', '--sort=-creatordate'], cwd);
    const latestTag = tags.split(/\r?\n/).find(Boolean);
    if (latestTag) return latestTag;
  } catch {
    // ignore and try commit fallback
  }

  try {
    const releaseCommit = runGit(
      ['log', '-n', '1', '--grep=^chore(release):', '--format=%H'],
      cwd,
    );
    if (releaseCommit) return releaseCommit;
  } catch {
    // ignore and try package.json version fallback
  }

  try {
    const versionCommit = runGit(
      ['log', '-n', '1', '-G', '^  "version":', '--format=%H', '--', 'package.json'],
      cwd,
    );
    if (versionCommit) return versionCommit;
  } catch {
    // ignore and fall back to recent history
  }

  return null;
}

function readCommitsSinceBaseline(cwd) {
  const baseline = findBaselineRef(cwd);
  const args = baseline
    ? ['log', `${baseline}..HEAD`, '--format=%s%x1f%b%x1e']
    : ['log', '-n', '20', '--format=%s%x1f%b%x1e'];
  const raw = runGit(args, cwd);
  if (!raw) return { baseline, commits: [] };

  const commits = raw
    .split('\x1e')
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const sep = entry.indexOf('\x1f');
      if (sep === -1) return { subject: entry, body: '' };
      return {
        subject: entry.slice(0, sep).trim(),
        body: entry.slice(sep + 1).trim(),
      };
    });
  return { baseline, commits };
}

function readCurrentVersion(pkgPath) {
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return pkg.version;
}

function main(argv = process.argv.slice(2)) {
  const dryRun = argv.includes('--dry-run');
  const positional = argv.filter((arg) => !arg.startsWith('--'));
  if (positional.length > 1) {
    throw new Error(`Expected at most 1 positional argument, got: ${positional.join(' ')}`);
  }

  const cwd = process.cwd();
  const pkgPath = resolve(cwd, 'package.json');
  const lockPath = resolve(cwd, 'package-lock.json');
  const cargoPath = resolve(cwd, 'src-tauri/Cargo.toml');
  const tauriConfPath = resolve(cwd, 'src-tauri/tauri.conf.json');

  const currentVersion = readCurrentVersion(pkgPath);
  let reason = positional[0];
  let baselineInfo = '';

  if (!reason) {
    const { baseline, commits } = readCommitsSinceBaseline(cwd);
    reason = detectBumpFromCommits(commits);
    baselineInfo = baseline
      ? ` from ${commits.length} commit(s) since ${baseline}`
      : ` from recent ${commits.length} commit(s)`;
  }

  const nextVersion = bumpSemver(currentVersion, reason);

  const updates = [
    { path: pkgPath, label: 'package.json', transform: replaceJsonVersion },
    ...(existsSync(lockPath)
      ? [
          {
            path: lockPath,
            label: 'package-lock.json',
            transform: replacePackageLockVersion,
          },
        ]
      : []),
    { path: cargoPath, label: 'src-tauri/Cargo.toml', transform: replaceCargoPackageVersion },
    { path: tauriConfPath, label: 'src-tauri/tauri.conf.json', transform: replaceJsonVersion },
  ];

  const changedLabels = [];
  for (const target of updates) {
    const before = readFileSync(target.path, 'utf8');
    const after = target.transform(before, nextVersion);
    if (after !== before) {
      changedLabels.push(target.label);
      if (!dryRun) {
        writeFileSync(target.path, after, 'utf8');
      }
    }
  }

  const prefix = dryRun ? '[dry-run] ' : '';
  console.log(`${prefix}${currentVersion} -> ${nextVersion} (${reason})${baselineInfo}`);
  if (changedLabels.length > 0) {
    console.log(`${prefix}Updated: ${changedLabels.join(', ')}`);
  } else {
    console.log(`${prefix}No files needed updating.`);
  }
}

const isEntrypoint =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isEntrypoint) {
  main();
}
