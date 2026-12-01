# Gemini / Antigravity Instructions — Backup Bridge

Read and follow [`AGENTS.md`](./AGENTS.md) as the canonical source of truth for architecture, commands, coding standards, and non-negotiable security invariants.

## Required Skills
Project skills are registered in `.agents/skills/`:
- **`feature-commit`** (`.agents/skills/feature-commit/SKILL.md`): Mandatory end-of-task verification (`npm run verify:all`), documentation sync, and Conventional Commit.
- **`docs-and-agents-sync`** (`.agents/skills/docs-and-agents-sync/SKILL.md`): Keeps `README.md`, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/backup-bridge.mdc`, `CHANGELOG.md`, and `config.example.json` consistent.
- **`help-page-sync`** (`.agents/skills/help-page-sync/SKILL.md`): Keeps the in-app Help & Guide (`packages/desktop/src/pages/HelpPage.tsx`) accurate whenever user-facing behavior changes.
- **`security-audit`** (`.agents/skills/security-audit/SKILL.md`): Verifies zero secrets/PII, zero CLI password exposure, read-only Git source handling, and cloud-sync format guardrails.

## Quick Checklist Before Finishing
1. Never touch or delete data on real external drives or cloud drives during testing — always use isolated temp directories.
2. Run `npm run verify:all`.
3. Sync `README.md`, `CHANGELOG.md`, and agent docs when behavior or structure changes.
4. Commit completed features atomically using Conventional Commits.
