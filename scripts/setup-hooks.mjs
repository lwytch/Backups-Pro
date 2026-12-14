#!/usr/bin/env node
/**
 * Configures Git to use the repository's `.githooks` directory for local pre-commit checks.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const hookPath = path.join(root, '.githooks', 'pre-commit');

if (process.platform !== 'win32' && fs.existsSync(hookPath)) {
  fs.chmodSync(hookPath, 0o755);
}

execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: root, stdio: 'inherit' });
console.log('[backups-pro] Git core.hooksPath configured to .githooks');

try {
  const name = execFileSync('git', ['config', 'user.name'], { cwd: root, encoding: 'utf8' }).trim();
  const email = execFileSync('git', ['config', 'user.email'], { cwd: root, encoding: 'utf8' }).trim();
  console.log(`[backups-pro] Active Git author: ${name} <${email}>`);
  if (!email.includes('noreply.github.com')) {
    console.warn('[backups-pro] Note: Consider using your GitHub noreply email for public repositories.');
  }
} catch {
  console.warn('[backups-pro] Warning: git user.name / user.email not configured yet.');
}
