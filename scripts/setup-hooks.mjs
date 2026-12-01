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
console.log('[backup-bridge] Git core.hooksPath configured to .githooks');
