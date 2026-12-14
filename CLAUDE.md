# Claude Code Instructions — Backups Pro

Read and follow [`AGENTS.md`](./AGENTS.md) and [`REPO_MAP.md`](./REPO_MAP.md) as the canonical source of truth for architecture, commands, coding standards, Change → Follow-Up Sync Matrix, and non-negotiable security invariants.

## Local Skills (Gitignored)
When local `.claude/skills/` (mirrored from `.agents/skills/`) is present in a maintainer checkout, follow the applicable local skills (including `end-of-task-handoff`, `public-repo-guard`, `sanitise-for-publish`, `config-and-ui-sync`, `help-page-sync`, `security-audit`, `feature-commit`, and `update-release-notes`). Never commit `.agents/`, `.claude/`, `.cursor/`, `PLAN.md`, `docs/STATUS.md`, `HANDOFF.md`, or `MIGRATION-LOCAL.md`.

## Quick Checklist Before Finishing
1. Confirm zero personal paths, `file://` URLs, emails, secrets, runtime files, or local agent folders are staged.
2. Run `npm run verify:all`.
3. Update `README.md` (including `### Unreleased` inside Release Notes), `packages/desktop/src/pages/HelpPage.tsx`, and `CHANGELOG.md` (`## [Unreleased]`) if user-facing behavior changed.
4. Commit work cleanly with a Conventional Commit message (never `git push` unless explicitly asked).
