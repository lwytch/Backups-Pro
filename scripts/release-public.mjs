#!/usr/bin/env node
/**
 * Clean Open-Source Release Exporter (`npm run release:public`).
 *
 * Exports a clean, squashed, hygiene-verified copy of Backups Pro into a temporary
 * staging directory (or pushes a squashed release tag to a configured `public` git remote)
 * with ZERO WIP commit history and ZERO personal data.
 *
 * Usage:
 *   node scripts/release-public.mjs --version v1.0.0 [--out ./release/public-export]
 *   node scripts/release-public.mjs --version v1.0.0 --push-remote public
 */

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');

function parseArgs(argv) {
  const opts = { version: 'v1.0.0', out: '', pushRemote: '' };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--version' && argv[i + 1]) opts.version = argv[++i];
    else if (argv[i] === '--out' && argv[i + 1]) opts.out = path.resolve(argv[++i]);
    else if (argv[i] === '--push-remote' && argv[i + 1]) opts.pushRemote = argv[++i];
  }
  return opts;
}

const EXCLUDE_TOP = new Set([
  '.git',
  '.agents',
  '.claude',
  '.cursor',
  '.codex',
  '.gemini',
  '.continue',
  'node_modules',
  'dist',
  'dist-electron',
  'release',
  'coverage',
  'private',
  'outbox',
  'staging',
  'local-exports',
  'analysis',
  'MIGRATION-LOCAL.md',
  'HANDOFF.md',
  'PLAN.md',
  '_cv_project_export.json',
]);

const EXCLUDE_REL_PATHS = new Set([
  'docs/status.md',
]);

function copyCleanTree(src, dst, relPrefix = '') {
  fs.mkdirSync(dst, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    if (EXCLUDE_TOP.has(entry.name)) continue;
    const relPath = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    if (EXCLUDE_REL_PATHS.has(relPath.toLowerCase())) continue;
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyCleanTree(s, d, relPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(s, d);
    }
  }
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  console.log('[release:public] Running full repository hygiene & PII audit first...');
  execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'check-repo-hygiene.mjs')], {
    cwd: ROOT,
    stdio: 'inherit',
  });

  const exportDir = opts.out || fs.mkdtempSync(path.join(os.tmpdir(), 'backups-pro-public-'));
  copyCleanTree(ROOT, exportDir);
  console.log(`[release:public] Exported clean zero-PII snapshot to: ${exportDir}`);

  if (opts.pushRemote) {
    const remoteUrl = execFileSync('git', ['remote', 'get-url', opts.pushRemote], {
      cwd: ROOT,
      encoding: 'utf8',
    }).trim();
    execFileSync('git', ['init', '-b', 'main'], { cwd: exportDir, stdio: 'inherit' });
    execFileSync('git', ['add', '-A'], { cwd: exportDir, stdio: 'inherit' });
    execFileSync('git', ['commit', '-m', `chore(release): Backups Pro ${opts.version}`], {
      cwd: exportDir,
      stdio: 'inherit',
    });
    execFileSync('git', ['tag', '-a', opts.version, '-m', `Release ${opts.version}`], {
      cwd: exportDir,
      stdio: 'inherit',
    });
    execFileSync('git', ['remote', 'add', 'public', remoteUrl], { cwd: exportDir, stdio: 'inherit' });
    execFileSync('git', ['push', 'public', 'main', '--tags'], { cwd: exportDir, stdio: 'inherit' });
    console.log(`[release:public] Pushed clean squashed release ${opts.version} to ${remoteUrl}`);
  } else {
    console.log('[release:public] Dry export complete (pass --push-remote <remote> to publish).');
  }
}

main();
