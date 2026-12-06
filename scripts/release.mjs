#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ROOT_PACKAGE_PATH = join(ROOT_DIR, 'package.json');
const LOCKFILE_PATH = join(ROOT_DIR, 'package-lock.json');
const VERSION_BUMPS = new Set(['patch', 'minor', 'major']);
const INTERNAL_DEPENDENCY_FIELDS = [
  'dependencies',
  'devDependencies',
  'optionalDependencies',
  'peerDependencies',
];

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------

try {
  release(parseArguments(process.argv.slice(2)));
} catch (error) {
  console.error(`Release failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
}

function release(options) {
  const rootPackage = readJson(ROOT_PACKAGE_PATH);
  const packages = loadPackages(rootPackage.workspaces);
  const snapshots = createSnapshots(packages);
  const lockSnapshot = snapshotFile(LOCKFILE_PATH);

  assertGitWorkingTree(options.dryRun);

  let restored = false;
  const restore = () => {
    if (restored) return;
    restoreSnapshots(snapshots, lockSnapshot);
    restored = true;
  };

  try {
    bumpRootVersion(options.bump);

    const version = readJson(ROOT_PACKAGE_PATH).version;
    synchronizePackageVersions(packages, version);
    validateRelease(packages, version);

    runNpm(['run', 'build:all'], 'Build all packages');
    runNpm(['run', 'test:all'], 'Test all packages');
    packPackages(packages, version);

    if (options.dryRun) {
      console.log(`Dry run succeeded for ${formatPackages(packages, version)}.`);
      return;
    }

    publishPackages(packages, version);

    // The new root version is not available from npm until publishing finishes.
    // Regenerate the lockfile afterward so npm can resolve the newly published version.
    runNpm(['install', '--package-lock-only', '--ignore-scripts'], 'Update package-lock.json');

    console.log(`Published ${formatPackages(packages, version)}.`);
    console.log(`Create the release commit and tag v${version} when ready.`);
  } catch (error) {
    restore();
    throw error;
  } finally {
    if (options.dryRun) restore();
  }
}

// ---------------------------------------------------------------------------
// Arguments and package discovery
// ---------------------------------------------------------------------------

function parseArguments(args) {
  const dryRun = args.includes('--dry-run');
  const unknownFlags = args.filter((arg) => arg.startsWith('--') && arg !== '--dry-run');
  const bump = args.find((arg) => !arg.startsWith('--'));

  if (unknownFlags.length > 0 || !VERSION_BUMPS.has(bump)) {
    throw new Error(
      'Usage: npm run release -- <patch|minor|major> [--dry-run]\nExample: npm run release -- minor',
    );
  }

  if (process.env.NODE_ENV === 'production' && dryRun) {
    throw new Error('Do not use --dry-run in NODE_ENV=production.');
  }

  return { bump, dryRun };
}

function loadPackages(workspaces) {
  const rootPath = ROOT_PACKAGE_PATH;
  const workspacePaths = findWorkspacePackagePaths(workspaces);

  return [rootPath, ...workspacePaths].map((path) => ({
    path,
    isRoot: path === rootPath,
  }));
}

function findWorkspacePackagePaths(workspaces) {
  const patterns = Array.isArray(workspaces) ? workspaces : [workspaces];
  const paths = [];

  for (const pattern of patterns.filter(Boolean)) {
    if (pattern.endsWith('/*')) {
      const parent = join(ROOT_DIR, pattern.slice(0, -2));
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const packagePath = join(parent, entry.name, 'package.json');
          if (existsSync(packagePath)) paths.push(packagePath);
        }
      }
      continue;
    }

    const packagePath = join(ROOT_DIR, pattern, 'package.json');
    if (existsSync(packagePath)) paths.push(packagePath);
  }

  return paths.sort();
}

// ---------------------------------------------------------------------------
// Versioning and validation
// ---------------------------------------------------------------------------

function bumpRootVersion(bump) {
  runNpm(['version', bump, '--no-git-tag-version', '--ignore-scripts'], `Bump root version (${bump})`);
}

function synchronizePackageVersions(packages, version) {
  for (const pkg of packages) {
    pkg.data = readJson(pkg.path);
    pkg.data.version = version;
  }

  const packageNames = new Set(packages.map(({ data }) => data.name));
  for (const pkg of packages) {
    syncInternalDependencies(pkg.data, packageNames, version);
    writeJson(pkg.path, pkg.data);
  }
}

function syncInternalDependencies(pkg, packageNames, version) {
  for (const field of INTERNAL_DEPENDENCY_FIELDS) {
    for (const packageName of packageNames) {
      if (pkg[field]?.[packageName]) pkg[field][packageName] = version;
    }
  }
}

function validateRelease(packages, version) {
  const mismatches = packages
    .filter(({ data }) => data.version !== version)
    .map(({ data }) => `${data.name}@${data.version}`);

  if (mismatches.length > 0) {
    throw new Error(`Package versions are not synchronized: ${mismatches.join(', ')}`);
  }
}

function assertGitWorkingTree(dryRun) {
  const result = spawnSync('git', ['status', '--porcelain'], {
    cwd: ROOT_DIR,
    encoding: 'utf8',
  });

  if (result.error) throw new Error(`Could not inspect Git status: ${result.error.message}`);
  if (result.status !== 0) throw new Error('Could not inspect Git status.');

  if (result.stdout.trim()) {
    if (dryRun) {
      console.warn('Warning: the working tree is not clean; dry-run changes will be restored.');
    } else {
      throw new Error('The working tree is not clean. Commit or stash all changes before releasing.');
    }
  }
}

// ---------------------------------------------------------------------------
// Build, test, pack, and publish
// ---------------------------------------------------------------------------

function packPackages(packages, version) {
  for (const pkg of packages) {
    const args = pkg.isRoot
      ? ['pack', '--dry-run']
      : ['pack', '--dry-run', '--workspace', pkg.data.name];
    runNpm(args, `Pack ${pkg.data.name}@${version}`);
  }
}

function publishPackages(packages, version) {
  for (const pkg of packages) {
    const args = pkg.isRoot ? ['publish'] : ['publish', '--workspace', pkg.data.name];
    runNpm(args, `Publish ${pkg.data.name}@${version}`);
  }
}

function formatPackages(packages, version) {
  return packages.map(({ data }) => `${data.name}@${version}`).join(', ');
}

// ---------------------------------------------------------------------------
// Filesystem snapshots and JSON
// ---------------------------------------------------------------------------

function createSnapshots(packages) {
  return packages.map((pkg) => ({
    ...pkg,
    original: readFileSync(pkg.path, 'utf8'),
  }));
}

function snapshotFile(path) {
  return {
    path,
    exists: existsSync(path),
    contents: existsSync(path) ? readFileSync(path, 'utf8') : null,
  };
}

function restoreSnapshots(packages, lockSnapshot) {
  for (const pkg of packages) writeFileSync(pkg.path, pkg.original);
  if (lockSnapshot.exists) writeFileSync(lockSnapshot.path, lockSnapshot.contents);
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new Error(`Could not read JSON file: ${path}\n${error.message}`);
  }
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

// ---------------------------------------------------------------------------
// Process execution
// ---------------------------------------------------------------------------

function runNpm(args, label) {
  console.log(` ${label}`);
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, label);
}

function run(command, args, label) {
  const windows = process.platform === 'win32';
  const spawnCommand = windows ? process.env.ComSpec ?? 'cmd.exe' : command;
  const spawnArgs = windows
    ? ['/d', '/s', '/c', [command, ...args].map(quoteWindowsArg).join(' ')]
    : args;
  const result = spawnSync(spawnCommand, spawnArgs, {
    cwd: ROOT_DIR,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });

  if (result.error) throw new Error(`${label}: ${result.error.message}`);
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    if (output) console.error(output);
    throw new Error(`${label} failed with exit code ${result.status}.`);
  }
}

function quoteWindowsArg(value) {
  if (/^[A-Za-z0-9_./\\:@%+=,-]+$/.test(value)) return value;
  return `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1')}"`;
}
