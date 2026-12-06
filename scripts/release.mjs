#!/usr/bin/env node

import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rootPackagePath = join(rootDir, 'package.json');
const rootPackage = readJson(rootPackagePath);
const dryRun = process.argv.includes('--dry-run');
const version = process.argv.find((arg) => !arg.startsWith('--'));

if (!version || !/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)) {
  fail('Usage: npm run release -- <version> [--dry-run]\nExample: npm run release -- 4.1.0');
}

if (process.env.NODE_ENV === 'production' && dryRun) {
  fail('Do not use --dry-run in NODE_ENV=production.');
}

const packagePaths = [rootPackagePath, ...findWorkspacePackagePaths(rootPackage.workspaces)];
const packages = packagePaths.map((packagePath) => ({
  path: packagePath,
  data: readJson(packagePath),
  original: readFileSync(packagePath, 'utf8'),
}));
const packageNames = new Set(packages.map(({ data }) => data.name));
const lockPath = join(rootDir, 'package-lock.json');
const originalLock = existsSync(lockPath) ? readFileSync(lockPath, 'utf8') : null;

run('git', ['diff', '--quiet', '--', '.'], {
  error: 'The working tree has unstaged changes. Commit or stash them before releasing.',
});
run('git', ['diff', '--cached', '--quiet', '--', '.'], {
  error: 'The index has staged changes. Commit or stash them before releasing.',
});

try {
  for (const pkg of packages) {
    pkg.data.version = version;
    syncInternalDependencies(pkg.data, packageNames, version);
    writeJson(pkg.path, pkg.data);
  }

  runNpm(['install', '--package-lock-only', '--ignore-scripts']);
  runNpm(['run', 'build:all']);
  runNpm(['run', 'test:all']);

  for (const pkg of packages) {
    runNpm(['pack', '--dry-run', '--workspace', pkg.data.name]);
  }

  if (dryRun) {
    console.log(`Dry run succeeded for ${packages.map(({ data }) => `${data.name}@${version}`).join(', ')}.`);
    return;
  }

  for (const pkg of packages) {
    runNpm(['publish', '--workspace', pkg.data.name]);
  }

  console.log(`Published ${packages.map(({ data }) => `${data.name}@${version}`).join(', ')}.`);
  console.log(`Create the release commit and tag v${version} when ready.`);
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

function runNpm(args) {
  run(process.platform === 'win32' ? 'npm.cmd' : 'npm', args);
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: rootDir,
    stdio: 'inherit',
    shell: false,
  });

  if (result.error) fail(`${options.error ?? `${command} failed`}: ${result.error.message}`);
  if (result.status !== 0) fail(options.error ?? `${command} ${args.join(' ')} failed with exit code ${result.status}.`);
}

function fail(message) {
  console.error(`Release failed: ${message}`);
  process.exitCode = 1;
  throw new Error(message);
}
