#!/usr/bin/env node
/**
 * Backups Pro Repository Hygiene & Security Gate.
 * Zero external dependencies. Runs locally via `npm run verify:hygiene` and `.githooks/pre-commit`.
 *
 * Checks:
 *  1. Forbidden runtime/secret/archive files are never tracked or staged.
 *  2. Zero secrets, private keys, personal OS user paths, or personal email addresses.
 *  3. Multi-agent documentation & skill parity across AGENTS.md, CLAUDE.md, GEMINI.md,
 *     LICENSE, SECURITY.md, .agents/skills/, and .claude/skills/.
 *  4. config.example.json is valid JSON.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = path.resolve(import.meta.dirname, '..');
const STAGED_ONLY = process.argv.includes('--staged');

const errors = [];
const warnings = [];

const FORBIDDEN_BASENAMES = new Set([
  'config.json',
  'profile.json',
  'machine.json',
  'catalog.db',
  'run-state.json',
  '.env',
  '.env.local',
]);

const FORBIDDEN_EXTENSIONS = [
  '.bbx',
  '.bbcfg',
  '.7z',
  '.tar.aes',
  '.tar.gpg',
  '.tar.age',
  '.bundle',
  '.db',
  '.sqlite',
  '.dpapi',
  '.pem',
  '.key',
  '.p12',
  '.pfx',
  '.token',
  '.credentials',
];

const FORBIDDEN_FILE_PATTERNS = [
  { name: 'Environment Secret File', regex: /(^|\/)\.env(\..+)?$/i, allow: (f) => f.toLowerCase().endsWith('.env.example') },
  { name: 'Credential JSON File', regex: /(^|\/)(?:credentials|client_secret|service-account).*\.json$/i },
  { name: 'SSH Private Key File', regex: /(^|\/)id_(?:rsa|ed25519)(?:\.[^/]+)?$/i },
];

const FORBIDDEN_TRACKED_BASENAMES = new Set([
  'migration-local.md',
  'handoff.md',
  'plan.md',
  '_cv_project_export.json',
]);

const FORBIDDEN_TRACKED_REL_PATHS = new Set([
  'docs/status.md',
]);

const IGNORE_LOCAL_FILES = new Set([
  'MIGRATION-LOCAL.md',
  'HANDOFF.md',
  'PLAN.md',
  '_cv_project_export.json',
]);

const IGNORE_LOCAL_REL_PATHS = new Set([
  'docs/status.md',
]);

const IGNORE_DIRS = new Set([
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
]);

const FORBIDDEN_TRACKED_PREFIXES = [
  '.agents/',
  '.claude/',
  '.cursor/',
  '.codex/',
  '.gemini/',
  '.continue/',
  'local-exports/',
  'analysis/',
  'private/',
  'outbox/',
  'staging/',
];

const ALLOWED_PATH_PLACEHOLDERS = new Set([
  'user',
  'username',
  'name',
  'yourname',
  'example',
  'dev',
  'alice',
  'bob',
  'runner',
  'box',
  'real',
  '<user>',
  '<name>',
  '<real>',
]);

const SECRET_PATTERNS = [
  { name: 'Private Key Block', regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/g },
  { name: 'GitHub Personal Access Token', regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g },
  { name: 'GitHub Fine-Grained Token', regex: /\bgithub_pat_[A-Za-z0-9_]{20,}\b/g },
  { name: 'Notion Token', regex: /\b(?:ntn|secret)_[A-Za-z0-9]{20,}\b/g },
  { name: 'OpenAI/Anthropic API Key', regex: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: 'xAI/Grok API Key', regex: /\bxai-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'Google API Key', regex: /\bAIza[0-9A-Za-z_-]{30,}\b/g },
  { name: 'OAuth Client Secret', regex: /"client_secret"\s*:\s*"[^"<>]{12,}"/g },
  { name: 'AWS Access Key ID', regex: /\bAKIA[0-9A-Z]{16}\b/g },
  { name: 'Slack Token', regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g },
  { name: 'NordLocker Account Folder ID', regex: /\bNordLocker_\d{5,}\b/g },
];

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (IGNORE_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, out);
    } else if (entry.isFile()) {
      if (IGNORE_LOCAL_FILES.has(entry.name)) continue;
      const rel = path.relative(ROOT, full).replace(/\\/g, '/');
      if (IGNORE_LOCAL_REL_PATHS.has(rel.toLowerCase())) continue;
      out.push(rel);
    }
  }
  return out;
}

function getTargetFiles() {
  if (STAGED_ONLY) {
    try {
      const stdout = execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR'], {
        cwd: ROOT,
        encoding: 'utf8',
      });
      return stdout
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
    } catch {
      return walkFiles(ROOT);
    }
  }
  return walkFiles(ROOT);
}

function checkForbiddenFiles(files) {
  for (const rel of files) {
    const norm = rel.replace(/\\/g, '/');
    for (const prefix of FORBIDDEN_TRACKED_PREFIXES) {
      if (norm.startsWith(prefix)) {
        errors.push(`Local AI tooling directory must remain gitignored (untrack from Git): ${norm}`);
      }
    }
    const base = path.basename(rel).toLowerCase();
    const normLower = norm.toLowerCase();
    if (FORBIDDEN_BASENAMES.has(base)) {
      errors.push(`Forbidden runtime/config file present in repo: ${rel}`);
    }
    for (const fpat of FORBIDDEN_FILE_PATTERNS) {
      if (fpat.regex.test(norm) && !(fpat.allow && fpat.allow(norm))) {
        errors.push(`Forbidden ${fpat.name} present in repo: ${rel}`);
      }
    }
    if (STAGED_ONLY && (FORBIDDEN_TRACKED_BASENAMES.has(base) || FORBIDDEN_TRACKED_REL_PATHS.has(normLower))) {
      errors.push(`Local-only planning/handoff/migration file must never be staged or committed: ${rel}`);
    }
    for (const ext of FORBIDDEN_EXTENSIONS) {
      if (base.endsWith(ext)) {
        errors.push(`Forbidden binary/archive/key file present in repo: ${rel}`);
      }
    }
  }

  // Also ensure none of the gitignored local AI/planning/scratch paths are tracked in the Git index
  try {
    const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);
    for (const rel of tracked) {
      const relLower = rel.toLowerCase();
      if (FORBIDDEN_TRACKED_BASENAMES.has(path.basename(rel).toLowerCase()) || FORBIDDEN_TRACKED_REL_PATHS.has(relLower)) {
        errors.push(`Local-only planning/handoff/migration file must remain gitignored (untrack from Git): ${rel}`);
      }
      for (const prefix of FORBIDDEN_TRACKED_PREFIXES) {
        if (rel.startsWith(prefix)) {
          errors.push(`Tracked local AI/scratch file must be removed from Git: ${rel}`);
        }
      }
    }
  } catch {
    // Non-git export directory (e.g. release:public dry export)
  }
}

function checkContent(files) {
  for (const rel of files) {
    if (rel === 'scripts/check-repo-hygiene.mjs') continue;
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    const stat = fs.statSync(abs);
    if (stat.size > 2 * 1024 * 1024) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) continue; // skip binary assets
    const text = buf.toString('utf8');

    for (const pat of SECRET_PATTERNS) {
      pat.regex.lastIndex = 0;
      if (pat.regex.test(text)) {
        errors.push(`Potential secret (${pat.name}) detected in ${rel}`);
      }
    }

    // Detect hardcoded personal Windows user paths like C:\Users\realname
    const winUserRe = /[A-Za-z]:\\+Users\\+([A-Za-z0-9._-]+)/gi;
    for (const match of text.matchAll(winUserRe)) {
      const user = (match[1] ?? '').toLowerCase();
      if (user && !ALLOWED_PATH_PLACEHOLDERS.has(user) && !user.startsWith('%')) {
        errors.push(`Hardcoded Windows user profile path ("${match[0]}") in ${rel}`);
      }
    }

    // Detect hardcoded personal Linux /home/realname paths
    const unixHomeRe = /\/home\/([A-Za-z0-9._-]+)/g;
    for (const match of text.matchAll(unixHomeRe)) {
      const user = (match[1] ?? '').toLowerCase();
      if (user && !ALLOWED_PATH_PLACEHOLDERS.has(user)) {
        errors.push(`Hardcoded Linux home path ("${match[0]}") in ${rel}`);
      }
    }

    // Detect hardcoded personal macOS /Users/realname paths
    const macUserRe = /(?:^|[\s"'`(\[])\/Users\/([A-Za-z0-9._-]+)/g;
    for (const match of text.matchAll(macUserRe)) {
      const user = (match[1] ?? '').toLowerCase();
      if (user && !ALLOWED_PATH_PLACEHOLDERS.has(user)) {
        errors.push(`Hardcoded macOS user path ("/Users/${match[1]}") in ${rel}`);
      }
    }

    // Detect private local file:// URLs accidentally pasted into docs/code
    const fileUrlRe = /\bfile:\/\/[^\s)"'`<>]+/gi;
    for (const match of text.matchAll(fileUrlRe)) {
      errors.push(`Local file:// URL ("${match[0]}") detected in ${rel}`);
    }

    // Detect personal email addresses (allow example.com, example.org, users.noreply.github.com, git@github.com SSH URLs)
    const emailRe = /\b([A-Za-z0-9._%+-]+)@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
    for (const match of text.matchAll(emailRe)) {
      const local = (match[1] ?? '').toLowerCase();
      const domain = (match[2] ?? '').toLowerCase();
      if (
        domain !== 'example.com' &&
        domain !== 'example.org' &&
        domain !== 'users.noreply.github.com' &&
        !(local === 'git' && (domain === 'github.com' || domain === 'gitlab.com'))
      ) {
        errors.push(`Personal email address ("${match[0]}") detected in ${rel}`);
      }
    }
  }
}

function checkMultiAgentParity() {
  const requiredFiles = [
    'LICENSE',
    'SECURITY.md',
    'AGENTS.md',
    'REPO_MAP.md',
    'CLAUDE.md',
    'GEMINI.md',
    'README.md',
    'CHANGELOG.md',
    'config.example.json',
    'docs/PUBLIC-OSS-FIREWALL.md',
    '.githooks/pre-commit',
    '.github/copilot-instructions.md',
    '.github/dependabot.yml',
    '.github/PULL_REQUEST_TEMPLATE.md',
    '.github/ISSUE_TEMPLATE/bug_report.yml',
    '.github/ISSUE_TEMPLATE/feature_task.yml',
    '.github/workflows/ci.yml',
    '.github/workflows/hygiene-and-gitleaks.yml',
  ];

  for (const rel of requiredFiles) {
    if (!fs.existsSync(path.join(ROOT, rel))) {
      errors.push(`Missing required repository/agent file: ${rel}`);
    }
  }

  for (const pointer of ['CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md']) {
    const abs = path.join(ROOT, pointer);
    if (fs.existsSync(abs)) {
      const text = fs.readFileSync(abs, 'utf8');
      if (!text.includes('AGENTS.md')) {
        errors.push(`Agent pointer ${pointer} must reference AGENTS.md`);
      }
    }
  }

  // Optional local-only check: when both gitignored local skill folders exist on disk,
  // verify their SKILL.md files stay synchronized (never fails on clean clones / CI).
  const agentsSkillsDir = path.join(ROOT, '.agents', 'skills');
  const claudeSkillsDir = path.join(ROOT, '.claude', 'skills');
  if (fs.existsSync(agentsSkillsDir) && fs.existsSync(claudeSkillsDir)) {
    const agentSkills = fs.readdirSync(agentsSkillsDir).sort();
    const claudeSkills = fs.readdirSync(claudeSkillsDir).sort();
    if (JSON.stringify(agentSkills) !== JSON.stringify(claudeSkills)) {
      errors.push(
        `Local skill directories drifted (run node .agents/sync-local-skills.mjs): .agents/skills=${agentSkills.join(',')} vs .claude/skills=${claudeSkills.join(',')}`
      );
    }
    for (const skill of agentSkills) {
      const aPath = path.join(agentsSkillsDir, skill, 'SKILL.md');
      const cPath = path.join(claudeSkillsDir, skill, 'SKILL.md');
      if (!fs.existsSync(aPath) || !fs.existsSync(cPath)) {
        errors.push(`Missing SKILL.md for local skill "${skill}"`);
        continue;
      }
      if (fs.readFileSync(aPath, 'utf8') !== fs.readFileSync(cPath, 'utf8')) {
        errors.push(`Local skill "${skill}" differs between .agents/skills and .claude/skills (run node .agents/sync-local-skills.mjs)`);
      }
    }
  }

  // Verify synchronized versions across root and workspace package.json manifests
  const pkgPaths = [
    'package.json',
    'packages/core/package.json',
    'packages/cli/package.json',
    'packages/desktop/package.json',
  ];
  const versions = new Map();
  for (const rel of pkgPaths) {
    const abs = path.join(ROOT, rel);
    if (!fs.existsSync(abs)) continue;
    try {
      const pkg = JSON.parse(fs.readFileSync(abs, 'utf8'));
      if (typeof pkg.version === 'string') versions.set(rel, pkg.version);
    } catch (err) {
      errors.push(`${rel} is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const uniqueVersions = [...new Set(versions.values())];
  if (uniqueVersions.length > 1) {
    errors.push(`Workspace package versions drifted: ${[...versions.entries()].map(([k, v]) => `${k}=${v}`).join(', ')}`);
  }

  // Validate config.example.json
  const examplePath = path.join(ROOT, 'config.example.json');
  if (fs.existsSync(examplePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(examplePath, 'utf8'));
      if (!parsed.profile || !parsed.machine) {
        errors.push('config.example.json must contain both "profile" and "machine" sections');
      }
    } catch (err) {
      errors.push(`config.example.json is not valid JSON: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

const files = getTargetFiles();
checkForbiddenFiles(files);
checkContent(files);
checkMultiAgentParity();

if (warnings.length > 0) {
  console.warn('[hygiene] Warnings:');
  for (const w of warnings) console.warn(`  - ${w}`);
}

if (errors.length > 0) {
  console.error('[hygiene] FAILED — fix these issues before committing:');
  for (const e of errors) console.error(`  x ${e}`);
  process.exit(1);
}

console.log(`[hygiene] PASSED (${files.length} files scanned, zero secrets/PII, multi-agent parity OK).`);
