import { execSync } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const jsonMode = process.argv.includes('--json');

async function walkFiles(dir) {
  const out = [];
  const entries = await readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await walkFiles(full)));
    else if (entry.isFile()) out.push(full);
  }
  return out;
}

const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const report = {
  version: pkg.version,
  entrypoints: Object.keys(pkg.exports || {}).length,
  dependencies: Object.keys(pkg.dependencies || {}).length,
  peerDependencies: Object.keys(pkg.peerDependencies || {}).length,
  bundle: null,
  typecheckMs: null,
};

try {
  const files = await walkFiles(path.join(root, 'dist'));
  let totalBytes = 0;
  let jsBytes = 0;
  let dtsBytes = 0;
  for (const file of files) {
    const s = await stat(file);
    totalBytes += s.size;
    if (file.endsWith('.js')) jsBytes += s.size;
    else if (file.endsWith('.d.ts')) dtsBytes += s.size;
  }
  report.bundle = {
    files: files.length,
    totalKb: Math.round(totalBytes / 1024),
    jsKb: Math.round(jsBytes / 1024),
    dtsKb: Math.round(dtsBytes / 1024),
  };
} catch {
  report.bundle = { error: 'dist/ not built yet (run npm run build)' };
}

const t0 = performance.now();
execSync('npx tsc --noEmit', { cwd: root, stdio: 'ignore' });
report.typecheckMs = Math.round(performance.now() - t0);

if (jsonMode) {
  console.log(JSON.stringify(report, null, 2));
} else {
  console.log(`local-lite v${report.version}`);
  console.log(`  Entrypoints:  ${report.entrypoints}`);
  console.log(`  Runtime deps: ${report.dependencies} (${report.peerDependencies} optional peers)`);
  if (report.bundle.error) {
    console.log(`  Dist size:    ${report.bundle.error}`);
  } else {
    console.log(
      `  Dist size:    ${report.bundle.totalKb} KB (${report.bundle.jsKb} KB JS, ${report.bundle.dtsKb} KB .d.ts across ${report.bundle.files} files)`,
    );
  }
  console.log(`  Typecheck:    ${report.typecheckMs} ms`);
}
