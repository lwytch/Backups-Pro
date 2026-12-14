# Backups Pro — Canonical Agent Instructions

This file is the **single source of truth** for all AI coding agents working in this repository (**Claude**, **OpenAI Codex**, **GitHub Copilot**, **Cursor / Grok Build**, and **Gemini / Antigravity**). Read [`REPO_MAP.md`](./REPO_MAP.md) alongside this file for a fast directory, script, and workflow overview.

## 1. Project Overview

**Backups Pro** (GNU GPLv3, see [`LICENSE`](./LICENSE) and [`SECURITY.md`](./SECURITY.md)) is a cross-platform (Windows & Linux) encrypted backup engine, headless CLI, and developer-styled Electron/React desktop application for Git repositories, local folders, cloud sync drives, and external USB drives.

### Monorepo Structure
- `packages/core` (`@backups-pro/core`): Shared TypeScript backup engine, Full & Differential (auto-merged restore + retention-protected Base Full) AEAD/7-Zip/opt-in Restic/Bundle format drivers, opt-in verified resumable plain folder copies for local/USB/NAS destinations, OS keyring/DPAPI credential store, SQLite provenance catalog (`node:sqlite`), encrypted config vault (`.bbcfg`) with conflict-free multi-machine profile merging, 3-tier USB drive identity registry (with Linux `lsblk` parent-transport inheritance), cloud sync adapters (including Dropbox on Windows & Linux), opt-in audited pull-only `rclone` cloud-to-local engine, unlimited multi-machine fleet & per-machine schedule status, resumable pending deliveries, silent OS scheduler inspector/manager (with per-schedule format/mode/destination overrides and Linux `PATH`-pinned `systemd --user` services), distro-aware Linux software commands, and cross-platform notification dispatcher.
- `packages/cli` (`@backups-pro/cli`, binary `backups-pro`): Lightweight headless Node.js CLI invoked by terminals, Windows Task Scheduler, Linux `systemd --user` timers, or `cron` (never requires Electron/GUI).
- `packages/desktop` (`@backups-pro/desktop`): Electron + React + TypeScript + Tailwind CSS developer GUI (`Dashboard`, `Backups`, `Restore`, `Sources & Git`, `Destinations`, `Cloud Pull`, `Automatic jobs`, `Config Sync`, `Setup`, `Software & Security`, `Help & Guide`, `Support Project`), and system tray app (`B` icon). It starts manual backups in a separate Node process and reads the same OS AppData/XDG state and SQLite catalog as the CLI. The Automatic jobs page registers the standalone Node CLI with the OS scheduler. Setup controls the master passphrase, local machine identity/staging, Windows & Linux tray autostart, OS job notifications, and global backup safety defaults independently. Software update checks use allowlisted upstream releases and opt-in kill-switches gate `rclone`/`restic`.
- `scripts/`: Zero-dependency utilities — `check-node-version.mjs` (friendly Node >= 22.15.0 preflight guard preventing cryptic `EBADENGINE` failures), `setup-linux.sh` (cross-distro Linux bootstrapper that auto-installs Node 22 LTS via per-user `nvm` when needed and configures Ubuntu 24.04+ AppArmor / `chrome-sandbox` permissions via `--fix-sandbox`), `check-repo-hygiene.mjs` (secret/PII/`file://`/doc-parity gate), `decrypt-bbx.mjs` (standalone offline AEAD decryptor), `install-start-menu.ps1` (Windows Start Menu shortcut), `install-linux-desktop.sh` (Linux Application Menu `.desktop` shortcut with Node 22 `PATH` pinning), `release-public.mjs` (clean squashed public release exporter), `setup-hooks.mjs` (installs `.githooks/pre-commit`).

## 2. Non-Negotiable Security & Privacy Invariants

1. **Zero Personal Data in Git**: NEVER commit `config.json`, `profile.json`, `machine.json`, `MIGRATION-LOCAL.md`, `PLAN.md`, `docs/STATUS.md`, `HANDOFF.md`, `local-exports/`, `analysis/`, `.bbcfg`, `.bbx`, `.7z`, `.db`, `.log`, `.env*`, real user paths (`C:\Users\<real>`, `/Users/<real>`, `/home/<real>`), `file://` URIs, personal emails, drive serials, cloud tenant IDs, or OAuth tokens. All runtime state lives strictly outside this repo in OS AppData (`%APPDATA%\BackupsPro`, `%LOCALAPPDATA%\BackupsPro`) or XDG (`~/.config/backups-pro`, `~/.local/state/backups-pro`). Complete [`docs/PUBLIC-OSS-FIREWALL.md`](./docs/PUBLIC-OSS-FIREWALL.md) before public pushes or releases.
2. **Owner-Only Git Identity**: Commit strictly under the repository owner's Git author identity with **zero AI co-author trailers**, using atomic Conventional Commits (`feat:`, `fix:`, `security:`, `chore:`, `docs:`, `ci:`). Never push, force-push, or rewrite history on `main` unless explicitly asked.
3. **Never Pass Passphrases on CLI Arguments**: Prefer native AEAD `.tar.zst.bbx` / `.7z.bbx` (memory-hard `scrypt` / `argon2id` + `AES-256-GCM`). Never log passphrases or write plaintext secrets into temp files inside cloud/sync folders. NEVER modify the BBX1/BBCF v1 HKDF wire-format constants in `packages/core/src/crypto.ts` or `scripts/decrypt-bbx.mjs` so all existing encrypted archives remain permanently decryptable.
4. **Never Hydrate Cloud Placeholders**: Never read/hash historical archive files residing in OneDrive Files On-Demand or iCloud Drive; read history from local `catalog.db` and tiny `.manifest.json` files.
5. **Cloud-Sync Format Guardrail**: NEVER allow mutable chunk repositories (`restic`) or live `.git` mirrors inside OneDrive, Google Drive, or iCloud desktop sync folders. Only immutable encrypted archives (`.tar.zst.bbx`, `.7z.bbx`, `.7z`) belong in desktop cloud sync folders.
6. **Read-Only on Source Repositories**: Backups Pro MUST NEVER mutate, commit, clean, reset, or push user Git repositories.
7. **Never Delete User Data on External or Cloud Drives**: Automated tests MUST run strictly inside isolated temporary directories (`os.tmpdir()`).
8. **Lightweight Public-OSS CI & Zero Paid Add-Ons**: Keep CI fast and lean across `ubuntu-latest` and `windows-latest` (`ci.yml`, `hygiene-and-gitleaks.yml`, `dependabot.yml`) while keeping `npm run verify:all` 100% deterministic and offline-safe with zero paid third-party services required.

## 3. Standard Commands

```bash
bash scripts/setup-linux.sh          # Linux one-command bootstrap (Node 22 via nvm, build, Electron sandbox, app menu)
bash scripts/setup-linux.sh --fix-sandbox # Configure/refresh Ubuntu 24.04+ AppArmor or chrome-sandbox permissions only
npm ci                               # Install workspace dependencies (requires Node.js >= 22.15.0)
npm run setup:hooks                  # Configure local git pre-commit hygiene hook
npm run verify:hygiene               # Secret, PII, binary & agent-doc parity audit
npm run typecheck                    # TypeScript check across core, cli, desktop
npm run test                         # Run unit & integration test suites
npm run build                        # Build core, cli, and desktop bundles
npm run verify:all                   # Run hygiene + typecheck + build + test
npm start                            # Build the workspaces and launch the desktop app
.\scripts\install-start-menu.ps1     # Add the built app to the Windows user Start menu (PowerShell)
bash scripts/install-linux-desktop.sh # Add the built app to the Linux Applications menu (.desktop)
npm run dev:desktop                  # Launch desktop GUI in development mode
npm run cli -- --help                # Run headless CLI directly
npm run release:public               # Audit & export clean open-source release snapshot
```

## 4. Change → Follow-Up Sync Matrix & Local Tooling

`.agents/`, `.claude/`, `.cursor/`, `.codex/`, `PLAN.md`, `docs/STATUS.md`, `HANDOFF.md`, `MIGRATION-LOCAL.md`, `local-exports/`, and `analysis/` are intentionally **gitignored** local-only maintainer paths (blocked from Git staging/tracking in `scripts/check-repo-hygiene.mjs` and excluded from `scripts/release-public.mjs`). When local skills are present, follow the matching skills (including `end-of-task-handoff`, `public-repo-guard`, `sanitise-for-publish`, `config-and-ui-sync`, and `update-release-notes`). On fresh clones or CI runs where local skills are absent, follow this matrix directly:

| What Changed | Must Also Update |
| :--- | :--- |
| Top-level directories, packages, scripts, or CI workflows | `REPO_MAP.md`, `AGENTS.md`, `scripts/check-repo-hygiene.mjs` (if parity/ignore changed) |
| `packages/core/src/types.ts` (`ProfileConfig` / `MachineConfig`) | `packages/core/src/config.ts`, `packages/core/src/config-vault.ts` (`mergeProfileConfigs`), `config.example.json`, and core unit tests |
| Electron IPC handlers or bootstrap payload | `packages/desktop/electron/main.ts`, `packages/desktop/electron/preload.cts`, `packages/desktop/src/types/bridge.ts` |
| Desktop tabs, controls, shortcuts, or workflows | `packages/desktop/src/pages/HelpPage.tsx`, `README.md`, Command Palette (`App.tsx`), toast feedback, and `InfoTip` hover tooltips |
| Crypto, credentials, paths, `rclone`/`restic`, CI, or hygiene gates | Security & privacy invariants check, `SECURITY.md`, `docs/PUBLIC-OSS-FIREWALL.md`, `scripts/check-repo-hygiene.mjs`, `scripts/release-public.mjs`, and isolated temp-dir tests |
| Any user-visible feature or bug fix | `CHANGELOG.md` (under `## [Unreleased]`), `README.md` Release Notes (under `### Unreleased`), and atomic Conventional Commit (never `git push` unless asked) |
| Cutting a release (ONLY after explicit user sign-off) | Synchronize version in all 4 `package.json` manifests (`package-lock.json`, `docs/badges/release.svg`), promote `CHANGELOG.md` `## [Unreleased]` and `README.md` Release Notes `### Unreleased` into `vX.Y.Z`, run `npm run verify:all` |

## 5. Coding Conventions

- Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), ESM (`NodeNext`) in `core`/`cli`.
- Windows & Linux cross-platform parity: always use `path.join` / `path.resolve`, handle Windows `\\?\` long paths where appropriate, avoid OS-specific shell assumptions without platform guards, and detect Linux package managers (`apt`/`dnf`/`pacman`/`zypper`) dynamically.
- Atomic file writes (`write temp -> verify -> rename with EBUSY/EPERM retry`) for all config, state, and archive copies.
- Plain file copies default to complete selection when no exclusion preference is stored. Preserve explicit exclusions and record applied omissions in run warnings and local snapshot coverage. Coverage paths remain in the local catalog and never enter privacy-safe destination manifests.
- Manual source groups and automatic jobs share File selection controls and the same engine resolver. Job selection overrides may inherit, include all files, use development exclusions, or use custom exclusions. Unsaved schedule drafts are preview-only and must never execute a real backup or register OS tasks.
- Desktop appearance uses shared theme colors across every surface and a unified frameless custom title bar (`frame: false`, `thickFrame: true`, `Menu.setApplicationMenu(null)`, `TitleBar.tsx`) across Windows and Linux with IPC-synced window controls and zero duplicate Electron menus. The command palette derives panel shortcuts from sidebar navigation. Log history uses byte cursors to page through retained local logs and preserve earlier pages while new records arrive.
- Prefer Node built-ins (`node:crypto`, `node:sqlite`, `node:zlib`, `node:fs/promises`) to avoid fragile native C++ build dependencies across Windows and Linux.
