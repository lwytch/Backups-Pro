## Summary
- Briefly describe what changed and why.

## Verification Checklist
- [ ] `npm run verify:all` passes locally (`verify:hygiene`, `typecheck`, `build`, and all `core`/`cli`/`desktop` tests — **0 violations**)
- [ ] `CHANGELOG.md` (`## [Unreleased]`), `README.md` (`### Unreleased`), `REPO_MAP.md`, `packages/desktop/src/pages/HelpPage.tsx`, and `AGENTS.md` updated per the Sync Matrix if applicable
- [ ] Zero secrets, personal paths, personal emails, runtime state files, `file://` URIs, or local AI folders (`.agents/`, `.claude/`, `.cursor/`, `PLAN.md`, `docs/STATUS.md`, `HANDOFF.md`) staged or committed
- [ ] Commits use owner-only Git author identity (zero AI co-author trailers) and Conventional Commits
