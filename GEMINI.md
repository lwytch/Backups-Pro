# Gemini / Antigravity Instructions — Backups Pro

Read and follow [`AGENTS.md`](./AGENTS.md) and [`REPO_MAP.md`](./REPO_MAP.md) as the canonical source of truth for architecture, commands, coding standards, Change → Follow-Up Sync Matrix, and non-negotiable security invariants.

## Local Skills (Gitignored)
When local `.agents/skills/` is present in a maintainer checkout, follow the applicable local skills (including `end-of-task-handoff`, `public-repo-guard`, `sanitise-for-publish`, `config-and-ui-sync`, `help-page-sync`, `security-audit`, `feature-commit`, and `update-release-notes`). Never commit `.agents/`, `.claude/`, `.cursor/`, `PLAN.md`, `docs/STATUS.md`, `HANDOFF.md`, or `MIGRATION-LOCAL.md`.

## Quick Checklist Before Finishing
1. Never touch or delete data on real external drives or cloud drives during testing — always use isolated temp directories (`os.tmpdir()`).
2. Run `npm run verify:all`.
3. Sync `README.md` (including `### Unreleased` inside Release Notes), `packages/desktop/src/pages/HelpPage.tsx`, `CHANGELOG.md` (`## [Unreleased]`), and `AGENTS.md` when behavior or structure changes.
4. Commit completed work atomically using Conventional Commits (never `git push` unless explicitly asked).
