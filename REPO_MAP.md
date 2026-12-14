# Repository Map — Backups Pro

> **Quick Orientation (Read First):** Update this file whenever you add, rename, move, or retire top-level directories, packages, scripts, or workflows. Keep private workspace IDs, secrets, and personal OS paths strictly out of this file.

## 1. Project Identity
- **Repository:** `Backups-Pro`
- **License:** GNU GPLv3 ([`LICENSE`](./LICENSE))
- **Visibility:** Public Open Source
- **Primary Stack:** TypeScript / Node.js `>= 22.15.0` (ESM `NodeNext`, built-in `node:crypto` / `node:sqlite` / `node:zlib`) + Electron + React 19 + Tailwind CSS v4 + Vite 6
- **Platforms:** Windows 10/11 & Linux (Ubuntu, Debian, Mint, Fedora, Arch, openSUSE)
- **Commit Identity:** Owner-only Git author identity (zero AI co-author trailers)

## 2. Directory & File Map

| Path | Role | Purpose |
| :--- | :--- | :--- |
| [`packages/core/`](./packages/core) | Core Engine | Shared TypeScript backup engine (`@backups-pro/core`): Full & Differential AEAD/7-Zip/opt-in Restic/Plain Copy drivers, `node:sqlite` provenance catalog, `.bbcfg` encrypted config vault & conflict-free merge, 3-tier USB identity, cloud sync adapters, opt-in pull-only `rclone`, OS schedulers, and unit/integration tests |
| [`packages/cli/`](./packages/cli) | Headless CLI | Standalone Node.js CLI (`@backups-pro/cli`, binary `backups-pro`) used by terminals and OS schedulers (`Task Scheduler`, `systemd --user`, `cron`) with zero GUI dependency |
| [`packages/desktop/`](./packages/desktop) | Desktop GUI | Electron + React + Tailwind developer desktop app (`@backups-pro/desktop`) and system tray app; loopback-pinned Vite dev server (`127.0.0.1:5173`), hardened Electron navigation/dev-server guards (`electron/dev-server-guard.ts`), and custom cross-platform title bar |
| [`scripts/check-node-version.mjs`](./scripts/check-node-version.mjs) | Preflight | Friendly Node.js `>= 22.15.0` version guard |
| [`scripts/check-repo-hygiene.mjs`](./scripts/check-repo-hygiene.mjs) | Security Gate | Zero-dependency secret, PII, path, forbidden-file, version-sync, and multi-agent parity scanner |
| [`scripts/setup-hooks.mjs`](./scripts/setup-hooks.mjs) | Tooling | Wires `.githooks/pre-commit`, sets executable bit on POSIX, and checks Git author identity |
| [`scripts/decrypt-bbx.mjs`](./scripts/decrypt-bbx.mjs) | Recovery | Standalone offline zero-dependency Node.js decryptor for `.bbx` archives and `.bbcfg` bundles |
| [`scripts/install-start-menu.ps1`](./scripts/install-start-menu.ps1) | Windows Setup | Installs per-user Windows Start Menu shortcut for the built desktop app |
| [`scripts/setup-linux.sh`](./scripts/setup-linux.sh) | Linux Setup | Cross-distro bootstrapper (Node 22 via `nvm`, build, Ubuntu 24.04+ AppArmor / `chrome-sandbox` setup, menu launcher) |
| [`scripts/install-linux-desktop.sh`](./scripts/install-linux-desktop.sh) | Linux Setup | Installs/refreshes Linux Applications menu `.desktop` entry, XDG hicolor `B` icon, and `--clear-icon-cache` |
| [`scripts/release-public.mjs`](./scripts/release-public.mjs) | Release Export | Hygiene-verified clean open-source snapshot exporter excluding all gitignored/local files |
| [`README.md`](./README.md) | Docs | Overview, architecture diagrams, Windows & Linux setup, CLI/UI reference, troubleshooting, and collapsible Release Notes |
| [`CHANGELOG.md`](./CHANGELOG.md) | Releases | Keep-a-Changelog version history (`## [Unreleased]` + released tags) |
| [`SECURITY.md`](./SECURITY.md) | Security | Encryption guarantees, threat model, vulnerability reporting, and repo supply-chain security baseline |
| [`AGENTS.md`](./AGENTS.md) | Governance | Canonical single-source-of-truth contract for all AI coding agents |
| [`CLAUDE.md`](./CLAUDE.md), [`GEMINI.md`](./GEMINI.md), [`.github/copilot-instructions.md`](./.github/copilot-instructions.md) | Agent Pointers | Thin pointers delegating to `AGENTS.md` and `REPO_MAP.md` |
| [`docs/PUBLIC-OSS-FIREWALL.md`](./docs/PUBLIC-OSS-FIREWALL.md) | Security Gate | 10-step sanitisation & public-release verification checklist |
| [`docs/badges/`](./docs/badges) & [`docs/screenshots/`](./docs/screenshots) | Assets | Self-hosted SVG status badges and sanitized blank-state UI screenshots |
| [`config.example.json`](./config.example.json) | Config Schema | Sanitized example `profile` + `machine` config using placeholder paths only |
| [`.githooks/pre-commit`](./.githooks/pre-commit) | Local Gate | Runs staged hygiene check + optional `gitleaks protect --staged` before every commit |
| [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) | CI | Dual-OS (`ubuntu-latest` + `windows-latest`) `npm ci` + `npm run verify:all` and PR dependency review |
| [`.github/workflows/hygiene-and-gitleaks.yml`](./.github/workflows/hygiene-and-gitleaks.yml) | CI Security | Automated repo hygiene scan + Gitleaks full-history secret scan |
| [`.github/dependabot.yml`](./.github/dependabot.yml) | Supply Chain | Weekly Monday GitHub Actions and npm workspace dependency update PRs |
| [`.github/PULL_REQUEST_TEMPLATE.md`](./.github/PULL_REQUEST_TEMPLATE.md) & [`.github/ISSUE_TEMPLATE/`](./.github/ISSUE_TEMPLATE) | Collaboration | Standardized PR verification checklist and YAML Bug/Feature issue forms |

## 3. Strictly Local / Gitignored Directories & Files (Never Tracked)

| Path | Purpose |
| :--- | :--- |
| `config.json`, `profile.json`, `machine.json`, `*.bbcfg`, `*.bbx`, `*.7z`, `*.db`, `*.log` | Runtime state & archives (belong strictly in OS AppData/XDG, never in repo) |
| `.env`, `.env.*`, `secrets.*`, `*.key`, `*.pem`, `*.p12`, `*.pfx`, `*.token`, `*.credentials`, `credentials*.json`, `client_secret*.json`, `service-account*.json`, `id_rsa*`, `id_ed25519*` | Local secrets, keys, and credentials (blocked in `.gitignore` and hygiene gate) |
| `.agents/`, `.claude/`, `.cursor/`, `.codex/`, `.gemini/`, `.continue/` | Local maintainer AI skills and tooling |
| `PLAN.md`, `docs/STATUS.md`, `HANDOFF.md`, `MIGRATION-LOCAL.md` | Local-only maintainer planning, session handoff, and migration notes (hard-blocked from staging/tracking and excluded from `release:public`) |
| `local-exports/`, `analysis/`, `private/`, `outbox/`, `staging/`, `_cv_project_export.json` | Scratch exports, diagnostics, and temporary local data |

## 4. Standard Commands

```bash
npm ci                               # Install dependencies (Node.js >= 22.15.0)
npm run setup:hooks                  # Wire local .githooks/pre-commit & verify Git identity
npm run verify:hygiene               # Zero-dependency secret, PII, path & parity scan
npm run verify:all                   # Run verify:hygiene + typecheck + build + core/cli/desktop tests
npm start                            # Build all workspaces and launch desktop app
npm run dev:desktop                  # Launch desktop app with loopback-only Vite HMR (127.0.0.1:5173)
npm run cli -- --help                # Run headless CLI directly
npm run release:public               # Hygiene-checked clean public snapshot dry export
```
