#!/usr/bin/env node

import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DOCS_DIR = join(ROOT_DIR, 'docs');
const VERSIONS_JSON_PATH = join(DOCS_DIR, 'versions.json');
const VERSIONS_JS_PATH = join(DOCS_DIR, 'versions.js');

function printUsage() {
  console.log(
    'Usage: npm run docs:snapshot -- <newVersion> [--tag <vX.Y.x>] [--archive-tag <vPrev>] [--dry-run]\n' +
      'Example: npm run docs:snapshot -- 5.x --tag v5.0.x --archive-tag v4.1.2',
  );
}

function readFlagValue(args, flag) {
  const eq = args.find((arg) => arg.startsWith(`${flag}=`));
  if (eq) return eq.slice(flag.length + 1);
  const idx = args.indexOf(flag);
  if (idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--')) {
    return args[idx + 1];
  }
  return undefined;
}

function parseArguments(args) {
  if (args.includes('--help') || args.includes('-h')) {
    printUsage();
    process.exit(0);
  }

  const dryRun = args.includes('--dry-run');
  const tag = readFlagValue(args, '--tag');
  const archiveTag = readFlagValue(args, '--archive-tag');

  const skipNext = new Set();
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    if (skipNext.has(i)) continue;
    const arg = args[i];
    if (arg === '--tag' || arg === '--archive-tag') {
      skipNext.add(i + 1);
      continue;
    }
    if (arg.startsWith('--')) continue;
    positional.push(arg);
  }

  const newVersion = positional[0];
  if (!newVersion || !/^\d+\.x$/.test(newVersion)) {
    throw new Error(
      `Invalid or missing version "${newVersion ?? ''}". Expected format like "5.x".`,
    );
  }

  return { newVersion, tag, archiveTag, dryRun };
}

function buildVersionsJs(manifest) {
  const entries = manifest.versions
    .map(
      (v) =>
        `    { id: ${JSON.stringify(v.id)}, label: ${JSON.stringify(v.label)}, tag: ${JSON.stringify(v.tag)}, status: ${JSON.stringify(v.status)} },`,
    )
    .join('\n');

  return (
    `window.LOCAL_LITE_DOCS_VERSIONS = {\n` +
    `  latest: ${JSON.stringify(manifest.latest)},\n` +
    `  versions: [\n${entries}\n  ],\n};\n`
  );
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (!existsSync(VERSIONS_JSON_PATH)) {
    throw new Error(`Missing versions manifest: ${VERSIONS_JSON_PATH}`);
  }

  const manifest = JSON.parse(readFileSync(VERSIONS_JSON_PATH, 'utf8'));
  const currentLatest = manifest.latest;
  const sourceDir = join(DOCS_DIR, currentLatest);
  const targetDir = join(DOCS_DIR, options.newVersion);

  if (!existsSync(sourceDir)) {
    throw new Error(`Current latest docs folder does not exist: ${sourceDir}`);
  }
  if (existsSync(targetDir) || manifest.versions.some((v) => v.id === options.newVersion)) {
    throw new Error(`Docs version "${options.newVersion}" already exists.`);
  }

  const majorNum = options.newVersion.replace(/\.x$/, '');
  const updatedVersions = [
    {
      id: options.newVersion,
      label: `${options.newVersion} (Latest)`,
      tag: options.tag || `v${majorNum}.0.x`,
      status: 'latest',
    },
    ...manifest.versions.map((v) => {
      if (v.id === currentLatest) {
        return {
          ...v,
          label: v.id,
          tag: options.archiveTag || v.tag,
          status: 'legacy',
        };
      }
      return v;
    }),
  ];

  const nextManifest = {
    latest: options.newVersion,
    versions: updatedVersions,
  };

  if (options.dryRun) {
    console.log(
      `[dry-run] Would copy docs/${currentLatest}/ -> docs/${options.newVersion}/`,
    );
    console.log('[dry-run] Next docs/versions.json:');
    console.log(JSON.stringify(nextManifest, null, 2));
    return;
  }

  mkdirSync(targetDir, { recursive: true });
  cpSync(sourceDir, targetDir, { recursive: true });
  writeFileSync(VERSIONS_JSON_PATH, `${JSON.stringify(nextManifest, null, 2)}\n`);
  writeFileSync(VERSIONS_JS_PATH, buildVersionsJs(nextManifest));

  console.log(`Created docs/${options.newVersion}/ from docs/${currentLatest}/`);
  console.log(`Updated docs/versions.json and docs/versions.js (latest: ${options.newVersion}).`);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
}
