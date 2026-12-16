#!/usr/bin/env node
/**
 * Zero-dependency Living Runbooks & Help Drift Gate (dev-living-docs-and-runbooks / SKL-52).
 * Enforces:
 *   1. Every runbook in docs/runbooks/*.md <= max_runbook_bytes (6 KB default) with YAML frontmatter.
 *   2. Every guide referenced in docs/help/manifest.json exists on disk.
 *   3. Staged code changes matching docs/docs-watch.json warn (or fail under --strict) if mapped docs were not touched.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const staged = process.argv.includes('--staged');
const strict = process.argv.includes('--strict');

const watchPath = path.resolve('docs/docs-watch.json');
if (!fs.existsSync(watchPath)) {
  console.log('[docs-drift] No docs/docs-watch.json found — skipped.');
  process.exit(0);
}
const watch = JSON.parse(fs.readFileSync(watchPath, 'utf8'));
const maxBytes = watch.max_runbook_bytes || 6144;
const errors = [];
const warnings = [];

// 1. Check runbooks size & YAML frontmatter
const runbooksDir = path.resolve('docs/runbooks');
if (fs.existsSync(runbooksDir)) {
  for (const name of fs.readdirSync(runbooksDir)) {
    if (!name.endsWith('.md')) continue;
    const fp = path.join(runbooksDir, name);
    const buf = fs.readFileSync(fp);
    if (buf.length > maxBytes) {
      errors.push(`docs/runbooks/${name} is ${buf.length} bytes (> ${maxBytes} B cap — split topic!)`);
    }
    const text = buf.toString('utf8');
    if (name !== 'INDEX.md' && !text.startsWith('---')) {
      errors.push(`docs/runbooks/${name} is missing required YAML frontmatter (id, title, owner, last_verified)`);
    }
  }
}

// 2. Check docs/help/manifest.json integrity
const helpManifestPath = path.resolve('docs/help/manifest.json');
if (fs.existsSync(helpManifestPath)) {
  const manifest = JSON.parse(fs.readFileSync(helpManifestPath, 'utf8'));
  for (const entry of manifest.pages || []) {
    const fp = path.resolve('docs/help', entry.file);
    if (!fs.existsSync(fp)) {
      errors.push(`docs/help/manifest.json references missing file: docs/help/${entry.file}`);
    }
  }
}

// 3. Check staged code -> mapped docs drift
if (staged) {
  let changed = [];
  try {
    changed = execFileSync('git', ['diff', '--cached', '--name-only'], { encoding: 'utf8' })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
  } catch { /* ignore */ }
  for (const rule of watch.rules || []) {
    const prefixes = (rule.code_globs || []).map((g) => g.replace(/\*.*$/, ''));
    const codeTouched = changed.some((f) => prefixes.some((p) => p && f.startsWith(p)));
    if (!codeTouched) continue;
    const docTouched = changed.some((f) => (rule.required_docs || []).some((d) => f === d || f.startsWith(d)));
    if (!docTouched) {
      const msg = `Code changed under [${rule.code_globs.join(', ')}] without updating mapped docs [${rule.required_docs.join(', ')}].`;
      if (strict) errors.push(msg);
      else warnings.push(msg);
    }
  }
}

for (const w of warnings) console.warn(`[docs-drift WARN] ${w}`);
if (errors.length > 0) {
  console.error('[docs-drift FAILED]:');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`[docs-drift] PASSED (${warnings.length} warning(s), 0 errors).`);
