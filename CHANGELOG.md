# Changelog

All notable changes to **Backup Bridge** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Conventional Commits](https://www.conventionalcommits.org/).

## [Unreleased]

### Fixed

- Fixed source group format selections (such as `7-Zip AEAD`) being reverted during Private Config Git Repo auto-push when item `updatedAt` timestamps tied: `saveProfileConfig` now automatically stamps fresh `updatedAt` timestamps on modified items, `pushConfigToPrivateGitRepo` prefers local edits on timestamp ties, and `bb:save-config` returns the persisted config to keep UI state in sync with disk.
- Replaced the `<select multiple>` destination list in **Sources & Git** with clickable multi-select destination checkboxes plus **Select all** and **Auto (all enabled)** controls so selecting multiple external drives or deselecting them works in a single click.
- Surfaced exact run warning explanations on both the **Dashboard** (Top Health Hero + Recent Backup Runs rows) and the **Backups & Provenance Ledger** (Warning status badge + Warnings box in the Snapshot Inspector), and added explicit human-readable **Backup Method** badges/rows on Backups and Dashboard.
- Fixed Plain File Copy and encrypted archive verification failing with `EISDIR`/`EPERM` on symlinks and Windows npm workspace directory junctions when copying to exFAT/FAT32 drives (or non-admin Windows environments): prefers Windows `'junction'` where supported, gracefully skips filesystem-unsupported symlinks with a clear warning while keeping 100% SHA-256 verification on all regular files, normalizes Windows junction targets, and handles read-only files + 2-second FAT/exFAT timestamp granularity during resume.
- Fixed Private Config Git Repo pre-push guard rejecting standard GitHub repository boilerplate files (`.gitattributes`, `LICENSE`) while keeping strict ciphertext enforcement; surfaced auto-sync toast errors, prevented per-keystroke remote saves, and added inline sync status/feedback badges in Restore & Vault.
- Upgraded `git fsck` and content-verification telemetry to report exact failing repository paths, exit codes, timeouts, live-modified file hints, and accurate multi-root live-source comparisons; added `-c core.longpaths=true`, compact staging folder names, 5-minute per-repo `fsck` timeouts, GitHub Desktop detection, external worktree handling, and guaranteed zero exclusions inside `.git/` folders.
- Fixed Windows & Linux tray sign-in auto-start persistence (`HKCU\...\Run` on Windows, `~/.config/autostart/backup-bridge.desktop` on Linux), checkbox styling/state sync in Automatic jobs, and native Windows/Linux OS toast popups when jobs start, complete, warn, or fail while minimized to the tray.
- Fixed 7-Zip including excluded descendants and wrapping multiple source roots in an extra tar. Verification reports tree differences and checks available staging space. Background tool probes run with hidden Windows consoles.

- Moved desktop backups into a background process so packing large archives keeps the window and tray responsive. Added scan and packing counters, interrupted-run reporting, a tray icon and a Windows Start menu shortcut installer.

- Added `npm start` to build and open the desktop app from a fresh checkout. Fixed incomplete Electron installs on newer Node versions, the preload script that connects the window to the engine, and development startup after a previous build.
- Updated verification to build shared types before checking consumers and compiled tests before running them in CI.

### Added

- **Staging Data Visibility & Failed-Job Cleanup** (`packages/core/src/staging.ts`, Dashboard Staging panel, CLI `backup-bridge staging list [--sizes] | clear [--all | --path <p>]`): inspect local staging workspaces, destination `.bb-resume-*` staging folders, pending verified archives, and pending approvals, measure exact sizes on demand, and safely clear failed staging folders (strictly guarded against active runs, live sources, and published snapshots).
- **Live-Changed File Policy & Interactive Approval Gate** (`liveChangePolicy`: `ask-approval` | `reconcile` | `strict`, `maxLiveChangedFiles` threshold, Dashboard Pending Approvals panel, CLI `backup-bridge approvals list | approve <id> | discard <id>`): mathematically distinguishes live source edits from genuine storage corruption, lets users inspect changed files and click **Approve, Re-verify & Publish** (finishing in seconds without re-copying the full tree) or auto-reconcile up to a configurable limit while always failing hard on unexplained corruption.
- Searchable in-app **Help & Architecture Guide** (`packages/desktop/src/pages/HelpPage.tsx`) maintained via the new `help-page-sync` skill across `.agents/skills/` and `.claude/skills/`.
- Opt-in Tool Security kill-switches (`toolSecurity.allowRclone`, `toolSecurity.allowRestic`, disabled by default and local per-machine) with pull-only `rclone` guardrails, exact command previews, `logs/rclone-audit.jsonl` audit log, CLI `cloud-pull audit`, and startup update notifications for installed tools.
- Full **Dropbox** destination support on Windows & Linux (auto-detected via `info.json` and home folder, quick-add template, and Cloud-to-Local Pull provider).
- **Resumable halfway jobs**: durable pending-delivery checkpoints for verified encrypted archives (`backup-bridge resume` + Dashboard Resume banner) and resumable staging for Plain File Copies (`.bb-resume-<group>` reusing matching files before full SHA-256 verification).
- Per-machine scheduled job health in **Multi-Machine Fleet Status** (renamed from 3-Machine Fleet Status to support unlimited machines) and conflict-free ID/timestamp/tombstone merging (`mergeProfileConfigs`) during Private Config Git Repo sync.
- Per-group exclusion toggle (`useDefaultExcludes`) and exclusion count telemetry in Dry Run and logs.
- Added verified plain folder copies, per-group backup presets, automatic job management and notification controls, optional Windows tray startup, and software downloads with installed-version and update checks.
- Unified cross-platform TypeScript monorepo (`packages/core`, `packages/cli`, `packages/desktop`) for Windows and Linux.
- Native AEAD streaming encryption (`.tar.zst.bbx`, `.7z.bbx`, `.bbcfg`) using memory-hard `scrypt`/`argon2id` + `AES-256-GCM` with zero CLI password exposure, `keyId` fingerprint verification, split-volume support, and standalone offline decryptor (`scripts/decrypt-bbx.mjs`).
- Multi-format backup engine supporting Native AEAD PAX `tar+zstd`, 7-Zip AES-256 (`-mhe=on` and AEAD-wrapped), External-Drive deduplicated `restic` (with strict cloud-sync guardrails), encrypted file mirror, optional Git bundle supplement, and legacy `backup-scripts` (`.7z` / `.tar.aes` GPBK) restore compatibility.
- Split local configuration (`profile.json` + `machine.json`) stored strictly outside the repository in OS AppData / XDG, backed by dual config portability channels: Destination Encrypted Config Vault (`.bbcfg`, 5 revisions) and Optional Private Config & Fleet Git Repo with automatic encrypt-on-push / decrypt-on-pull.
- Embedded SQLite (`node:sqlite`) provenance catalog (`catalog.db`) tracking Origin Machine, Origin Drive, Source Group, Destination copies, verification proofs, and conflict-free 3-Machine Fleet status (`_fleet/`).
- Cloud sync adapters with auto-detection for Google Drive, OneDrive Personal, OneDrive for Business, iCloud Drive (split volumes), NordLocker (lock detection), and Custom/NAS folders — plus `rclone` Cloud-to-Local Pull straight to external drives with `--backup-dir` versioning and zero `C:` mirroring.
- 3-tier External USB Drive identity registry (Volume GUID/Serial + `.backup-bridge-drive.json` anchor + dynamic mount resolution) with detached drive visibility, FAT32 check, and USB attach catch-up.
- Pre-flight Git-in-use & active lock detector (`.git/index.lock`, rebase/merge/cherry-pick, open IDE check) + read-only Repository Health inspector + `git fsck` verifier.
- 5-layer miss-proof OS scheduler manager & Live External Schedule Inspector (Windows Task Scheduler Daily + Logon + Workstation Unlock + Legacy `GitProjectsSnapshotBackup` detector; Linux `systemd --user` + `cron`) with native OS toast notifications.
- Developer-first dark/light Electron + React + Tailwind GUI with Command Palette (`Ctrl+K`), SVG cloud/drive logos, system tray, real-time terminal log drawer, and live headless run viewer.
- Multi-agent repository foundation (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `.cursor/rules/backup-bridge.mdc`, shared `.agents/skills/` & `.claude/skills/`, `.githooks/pre-commit`, `scripts/check-repo-hygiene.mjs`, `scripts/release-public.mjs`).
