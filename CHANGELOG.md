# Changelog

All notable changes to **Backup Bridge** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Conventional Commits](https://www.conventionalcommits.org/).

## [Unreleased]

### Fixed

- Fixed 7-Zip including excluded descendants and wrapping multiple source roots in an extra tar. Verification reports tree differences and checks available staging space. Background tool probes run with hidden Windows consoles.

- Moved desktop backups into a background process so packing large archives keeps the window and tray responsive. Added scan and packing counters, interrupted-run reporting, a tray icon and a Windows Start menu shortcut installer.

- Added `npm start` to build and open the desktop app from a fresh checkout. Fixed incomplete Electron installs on newer Node versions, the preload script that connects the window to the engine, and development startup after a previous build.
- Updated verification to build shared types before checking consumers and compiled tests before running them in CI.

### Added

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
