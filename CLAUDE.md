# Claude Code Instructions — Backup Bridge

Read and follow [`AGENTS.md`](./AGENTS.md) as the canonical source of truth for architecture, commands, coding standards, and non-negotiable security invariants.

## Required Skills
Shared project skills live in `.claude/skills/` (kept in sync with `.agents/skills/`):
- **After every feature or task**: follow `feature-commit` (`.claude/skills/feature-commit/SKILL.md`) to run `npm run verify:all`, keep `README.md` / `CHANGELOG.md` / `AGENTS.md` updated, and create a clean Conventional Commit.
- **When docs, commands, or config change**: follow `docs-and-agents-sync` (`.claude/skills/docs-and-agents-sync/SKILL.md`).
- **When user-facing features or workflows change**: follow `help-page-sync` (`.claude/skills/help-page-sync/SKILL.md`) to keep `packages/desktop/src/pages/HelpPage.tsx` updated.
- **When changing crypto, credentials, paths, or sync code**: follow `security-audit` (`.claude/skills/security-audit/SKILL.md`).

## Quick Checklist Before Finishing
1. Confirm zero personal paths, emails, secrets, or runtime data were added to the repository.
2. Run `npm run verify:all`.
3. Update `README.md` and `CHANGELOG.md` if user-facing behavior changed.
4. Commit work cleanly with a Conventional Commit message.
