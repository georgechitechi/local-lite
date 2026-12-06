#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootPackagePath = join(rootDir, 'package.json');
const rootPackage = readJson(rootPackagePath);
const dryRun = process.argv.includes('--dry-run');
const bump = process.argv.slice(2).find((arg) => !arg.startsWith('--'));

if (!bump || !['patch', 'minor', 'major'].includes(bump)) {
  fail('Usage: npm run release -- <patch|minor|major> [--dry-run]\nExample: npm run release -- minor');
}

if (process.env.NODE_ENV === 'production' && dryRun) {
  fail('Do not use --dry-run in NODE_ENV=production.');
}

const packagePaths = [rootPackagePath, ...findWorkspacePackagePaths(rootPackage.workspaces)];
const packages = packagePaths.map((packagePath) => ({
  path: packagePath,
  isRoot: packagePath === rootPackagePath,
  original: readFileSync(packagePath, 'utf8'),
}));
const lockPath = join(rootDir, 'package-lock.json');
const originalLock = existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : null;

const gitStatus = spawnSync('git', ['status', '--porcelain'], {
  cwd: rootDir,
  encoding: 'utf8',
});
if (gitStatus.error) fail(`Could not inspect Git status: ${gitStatus.error.message}`);
if (gitStatus.status !== 0) fail('Could not inspect Git status.');
if (gitStatus.stdout.trim()) {
  if (dryRun) {
    console.warn('Warning: the working tree is not clean; dry-run changes will be restored.');
  } else {
    fail('The working tree is not clean. Commit or stash all changes before releasing.');
  }
}

try {
  runNpm(['version', bump, '--no-git-tag-version', '--ignore-scripts'], `Bump root version (${bump})`);

  const version = readJson(rootPackagePath).version;
  for (const pkg of packages) pkg.data = readJson(pkg.path);
  const packageNames = new Set(packages.map(({ data }) => data.name));

  for (const pkg of packages) {
    pkg.data.version = version;
    syncInternalDependencies(pkg.data, packageNames, version);
    writeJson(pkg.path, pkg.data);
  }

  runNpm(['run', 'build:all'], 'Build all packages');
  runNpm(['run', 'test:all'], 'Test all packages');

  for (const pkg of packages) {
    runNpm(
      pkg.isRoot ? ['pack', '--dry-run'] : ['pack', '--dry-run', '--workspace', pkg.data.name],
      `Pack ${pkg.data.name}@${version}`,
    );
  }

  if (dryRun) {
    console.log(`Dry run succeeded for ${packages.map(({ data }) => `${data.name}@${version}`).join(', ')}.`);
  } else {
    for (const pkg of packages) {
      runNpm(
        pkg.isRoot ? ['publish'] : ['publish', '--workspace', pkg.data.name],
        `Publish ${pkg.data.name}@${version}`,
      );
    }

    // The new root version is not available from npm until publishing finishes.
    // Regenerate the lockfile afterward so npm can resolve the newly published version.
    runNpm(['install', '--package-lock-only', '--ignore-scripts'], 'Update package-lock.json');

    console.log(`Published ${packages.map(({ data }) => `${data.name}@${version}`).join(', ')}.`);
    console.log(`Create the release commit and tag v${version} when ready.`);
  }
} catch (error) {
  restoreFiles(packages, lockPath, originalLock);
  throw error;
} finally {
  if (dryRun) restoreFiles(packages, lockPath, originalLock);
}

function findWorkspacePackagePaths(workspaces) {
  const patterns = Array.isArray(workspaces) ? workspaces : [workspaces];
  const paths = [];

  for (const pattern of patterns.filter(Boolean)) {
    if (pattern.endsWith('/*')) {
      const parent = join(rootDir, pattern.slice(0, -2));
      for (const entry of readdirSync(parent, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          const packagePath = join(parent, entry.name, 'package.json');
          if (existsSync(packagePath)) paths.push(packagePath);
        }
      }
      continue;
    }

    const packagePath = join(rootDir, pattern, 'package.json');
    if (existsSync(packagePath)) paths.push(packagePath);
  }

  return paths.sort();
}

function syncInternalDependencies(pkg, packageNames, nextVersion) {
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const name of packageNames) {
      if (pkg[field]?.[name]) pkg[field][name] = nextVersion;
    }
  }
}

function readJson(path) {
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    fail(`Could not read JSON file: ${path}\n${error.message}`);
  }
}

function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

function restoreFiles(packagesToRestore, lockFilePath, lockContents) {
  for (const pkg of packagesToRestore) writeFileSync(pkg.path, pkg.original);
  if (lockContents === null) return;
  writeFileSync(lockFilePath, lockContents);
}

function runNpm(args, label) {
  console.log(`→ ${label}`);
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args, { label });
}

function run(command, args, options = {}) {
  const windows = process.platform === 'win32';
  const spawnCommand = windows ? process.env.ComSpec ?? 'cmd.exe' : command;
  const spawnArgs = windows
    ? ['/d', '/s', '/c', [command, ...args].map(quoteWindowsArg).join(' ')]
    : args;
  const result = spawnSync(spawnCommand, spawnArgs, {
    cwd: rootDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell: false,
  });

  if (result.error) fail(`${options.label ?? `${command} failed`}: ${result.error.message}`);
  if (result.status !== 0) {
    const output = `${result.stdout ?? ''}${result.stderr ?? ''}`.trim();
    if (output) console.error(output);
    fail(options.label ?? `${command} ${args.join(' ')} failed with exit code ${result.status}.`);
  }
}

function quoteWindowsArg(value) {
  if (/^[A-Za-z0-9_./\\:@%+=,-]+$/.test(value)) return value;
  return `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/g, '$1$1')}"`;
}

function fail(message) {
  console.error(`Release failed: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}
