# Changelog

All notable changes to **Backups Pro** are documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Conventional Commits](https://www.conventionalcommits.org/).

## [Unreleased]

## [v1.1.3] - 2026-12-14

### Fixed

- **Windows Taskbar, Start Menu `B` Icon & Notification Binding (`packages/desktop`, `packages/core` & `scripts/install-start-menu.ps1`)**:
  - Updated `packages/desktop/electron/main.ts` to use `assets/backups-pro.ico` on Windows (`BrowserWindow` icon, `setIcon()`, `Tray`), call `app.setName('Backups Pro')`, and call `mainWindow.setAppDetails(...)` with `appId: 'BackupsPro.Desktop'`, `appIconPath: backups-pro.ico`, and relaunch details so Windows Taskbar no longer reverts to `electron.exe`'s embedded icon on startup or tray restore.
  - Replaced Electron's built-in `new Notification(...)` on unpackaged Windows with a registry-backed WinRT toast (`HKCU\Software\Classes\AppUserModelId\BackupsPro.Desktop`, with `tray.displayBalloon` fallback) and startup self-healing cleanup, permanently preventing Electron's WinToast handler from auto-creating `%APPDATA%\Microsoft\Windows\Start Menu\Programs\Electron.lnk` with `BackupsPro.Desktop` and hiding `Backups Pro` in Windows 11 Start Menu; updated `packages/core/src/notifications.ts` to also use `BackupsPro.Desktop` when registered.
  - Updated `scripts/install-start-menu.ps1` to stamp `System.AppUserModel.ID = BackupsPro.Desktop` onto `Backups Pro.lnk`, register `HKCU\Software\Classes\AppUserModelId\BackupsPro.Desktop`, remove any conflicting stale `Electron.lnk` shortcut, and notify Windows Shell so Start Menu and Taskbar icons bind cleanly, plus added an inline `B` favicon in `packages/desktop/index.html`.

### Security

- **Vite `CVE-2026-140097` Floor & Electron Dev-Server Hardening (`@backups-pro/desktop`)**:
  - Raised `packages/desktop/package.json` minimum Vite range from `^6.3.5` to `^6.4.6` (matching the locked patched `vite@6.4.6` baseline with zero peer/transitive drift), pinned `dev:renderer` to `vite --host 127.0.0.1`, and explicitly enforced `server.fs.strict: true` and loopback `allowedHosts` in `packages/desktop/vite.config.ts`.
  - Added `packages/desktop/electron/dev-server-guard.ts` (with offline unit tests wired into `npm test`) so `VITE_DEV_SERVER_URL` accepts only unauthenticated `http:` loopback origins (`127.0.0.1`, `localhost`, `[::1]`), `will-navigate` enforces strict origin equality instead of prefix matching, and non-dev launches fail explicitly rather than falling back to a dev server if `dist/index.html` is absent.
- **Repository Supply-Chain & Hygiene Standard Alignment**:
  - Added `.github/dependabot.yml` (weekly `github-actions` and `npm` workspace updates), `.github/workflows/hygiene-and-gitleaks.yml` (full-history Gitleaks secret scan + repo hygiene gate), and upgraded `.github/workflows/ci.yml` to a dual-OS matrix (`ubuntu-latest` + `windows-latest`) with least-privilege permissions, PR concurrency, and GitHub Dependency Review.
  - Expanded `scripts/check-repo-hygiene.mjs` (additional API/OAuth token patterns, macOS `/Users/<real>` path checks, credential filename rules, and local-only `PLAN.md`/`docs/STATUS.md`/`HANDOFF.md` staging/tracking blocks), added graceful local `gitleaks` staged scanning to `.githooks/pre-commit`, added Git author identity check to `scripts/setup-hooks.mjs`, updated `scripts/release-public.mjs` path exclusions, and added `REPO_MAP.md`, `docs/PUBLIC-OSS-FIREWALL.md`, `.github/copilot-instructions.md`, PR template, and YAML issue forms.

## [v1.1.2] - 2026-12-08

### Added

- **Dedicated Support Project Tab (`SupportPage.tsx`)**:
  - Added a dedicated **Support Project** sidebar tab (also reachable via Command Palette `Ctrl+K`) with a themed **Support Backups Pro** / **Buy Me a Coffee** card (`buymeacoffee.com/lwytch`) matching Notifications Pro's wording and styling, backed by an allowlisted `https:` external-link IPC handler (`bb:open-external`).

### Changed

- **Optional External Tools (`rclone`/`restic`/`7-Zip`), Linux Cloud Docs & Desktop Layout Consistency**:
  - Added per-card **Enable / Lock OFF** toggle buttons for `rclone` and `restic`, **Custom binary path** overrides (with Browse/Reset) on all 4 tool cards in `SoftwarePage.tsx`, an inline **Enable in Software & Security** prompt in `SourcesPage.tsx` when `restic` is chosen while locked OFF, and a clear **Optional External Tools** + **GNOME Online Accounts** guide in `README.md` and `HelpPage.tsx`.
  - Removed the redundant `Software & security` link from the sidebar `SoftwareStatusPane.tsx` (already available in the sidebar nav above it), expanded `SupportPage.tsx` cards to full content width (removing `max-w-3xl`), added an empty-state card on `DestinationsPage.tsx`, styled the `plain-copy`/`restic` folder button consistently in `BackupsPage.tsx`, and standardized root/header spacing (`space-y-5`, `items-start`, `mt-0.5`) across tabs.
- **Updating After `git pull` Documentation (`README.md` & `HelpPage.tsx`)**:
  - Added clear Windows and Linux update instructions and a Troubleshooting entry explaining how to quit hidden tray instances (`B` tray icon → **Quit Backups Pro**, or `pkill -f "Backups-Pro/packages/desktop"` on Linux GNOME), rebuild (`npm run build`), refresh the desktop shortcut, and relaunch so updates appear immediately.

### Fixed

- **Linux Tool Path Resolution, Version Detection & GNOME Online Accounts (GVFS) Cloud Support**:
  - Fixed `findGitExecutable`, `findSevenZipExecutable`, `findRcloneExecutable`, and `findResticExecutable` to resolve concrete absolute binary paths across `PATH` plus `~/.local/bin`, `/usr/local/bin`, `/usr/bin`, and `/snap/bin` (fixing Linux `isFileWritable` self-update detection, showing exact resolved paths, and including `~/.local/bin:/snap/bin` in `scripts/install-linux-desktop.sh`, Linux tray autostart, and `systemd --user` `PATH`).
  - Fixed `readSoftwareVersion()` (`parseSoftwareVersionOutput`) to parse Linux `p7zip-full` banners (`7-Zip [64] 16.02`) as well as `7-Zip (a)/(z)`, `rclone`, `restic`, and `git`, and fixed Linux `git/git` upstream tag selection (`pickHighestSemverTag`) to sort semver tags semantically instead of lexicographically.
  - Enhanced Linux cloud auto-detection (`destinations.ts`) for GNOME Online Accounts GVFS mounts (`onedrive:`, `dav:`, and safety-guarded detection for `google-drive:` Drive-ID mounts), `/proc/mounts` `fuse.rclone` / `fuse.google-drive-ocamlfuse`, Insync, `~/OneDrive - *`, Nextcloud, pCloud, and MEGA, plus FUSE-safe verified destination writes (`EOPNOTSUPP`/`ENOSYS` handling in `atomicMoveWithRetry` and GVFS direct-verify writes).
- **Linux Dock & Applications Menu `B` Logo Support + Icon Cache Clearing**:
  - Fixed Linux Wayland (`app_id`) and X11 (`WM_CLASS`) window-to-launcher matching by setting `"productName": "Backups Pro"` and `"desktopName": "backups-pro.desktop"` in `packages/desktop/package.json`, exporting `CHROME_DESKTOP=backups-pro.desktop` and `--class=backups-pro` in `packages/desktop/launch.mjs`, `packages/desktop/electron/main.ts` (including Linux tray autostart), and `scripts/install-linux-desktop.sh` (`StartupWMClass=backups-pro`).
  - Updated `scripts/install-linux-desktop.sh` to install the 256×256 `B` logo into the standard XDG hicolor icon theme (`~/.local/share/icons/hicolor/256x256/apps/backups-pro.png`, `Icon=backups-pro`), added `--clear-icon-cache` to clear and rebuild GTK/XDG/KDE icon caches, and documented cache-clearing and GNOME Wayland/X11 refresh steps in `README.md` and `Help & Guide`.
- **Blank Fresh-Install Defaults (Zero Pre-Created Source Groups, Schedules, or Folder Paths)**:
  - Updated `createDefaultProfileConfig()` and `createDefaultMachineConfig()` (`packages/core/src/config.ts`) so brand-new installs start completely blank (`sourceGroups: []`, `destinations: []`, `schedules: []`, `sourceBindings: {}`, `destinationBindings: {}`) — removing the pre-seeded `Git Projects` source group, `Nightly Encrypted Backup` schedule, and OS starter folder paths while leaving existing saved `profile.json` and `machine.json` configs completely untouched.
  - Added clean empty-state cards across `DashboardPage.tsx`, `SourcesPage.tsx`, and `SchedulesPage.tsx` (and allowed deleting the last source group in `SourcesPage.tsx`), cleared the pre-filled parent explorer input in `SourcesPage.tsx`, and replaced remaining path examples in `SourcesPage.tsx`, `ConfigSyncPage.tsx`, `HelpPage.tsx`, `README.md`, `docs/screenshots/config-sync.png`, and tests with generic placeholders (`C:\Path\To\Projects`, `~/projects`).
- **Automatic Ubuntu 24.04+ & Linux Electron Sandbox Configuration**:
  - Updated `scripts/setup-linux.sh` (plus standalone `--fix-sandbox` and `--remove-sandbox-profile` flags) to detect Linux kernels restricting unprivileged user namespaces (`kernel.apparmor_restrict_unprivileged_userns=1` / `kernel.unprivileged_userns_clone=0`) and automatically install a targeted `/etc/apparmor.d/backups-pro` AppArmor 4.0 profile for the canonical Electron binary path (preserving Chromium's native sandbox and surviving future `npm ci` reinstalls), with an automatic SUID `chrome-sandbox` (`root:root 4755`) fallback on non-AppArmor hardened kernels.
  - Upgraded `packages/desktop/launch.mjs` to detect Linux user-namespace sandbox launch failures without false positives and print the exact one-command remediation (`bash scripts/setup-linux.sh --fix-sandbox` or `chrome-sandbox` permissions), and updated `scripts/install-linux-desktop.sh` to resolve canonical paths and hint cleanup on `--uninstall`.

### Security

- **Zero-Vulnerability Dependency Upgrade & Electron / Tar / CLI Hardening**:
  - Upgraded `electron` (`packages/desktop/package.json` & `package-lock.json`) to `^45.6.1`, resolving all `npm audit` findings (**0 critical, 0 high, 0 moderate, 0 low** across all production and development dependencies).
  - Hardened Electron IPC & navigation in `packages/desktop/electron/main.ts`: restricted `bb:open-path` to invoke `shell.openPath()` strictly on verified directories (using `shell.showItemInFolder()` for files so executables are never launched), and added `setWindowOpenHandler(() => ({ action: 'deny' }))` + `will-navigate` local-renderer origin guard.
  - Hardened `extractPaxTarFile()` (`packages/core/src/tar.ts`) with symlink-ancestor verification (`assertNoSymlinkAncestors`) and out-of-root symlink target blocking (`isSymlinkTargetInsideRoot`) to prevent tar symlink-slip attacks during restore.
  - Added CLI argument-injection guards in `packages/core/src/cloud-pull.ts` (`validateCloudPullJobInputs` rejecting leading `-` in `rcloneRemote`/`remoteSubpath`, validating `bandwidthLimit`, and adding `--` before positional paths), added `--` before source paths in `runResticBackup()` (`archive.ts`), and validated OS scheduler binary paths against quote/newline characters (`scheduler.ts`).

## [v1.1.1] - 2026-12-07

### Added

- **Cross-Platform Custom Desktop Title Bar (Windows & Linux)**:
  - Replaced the duplicate OS window frame and default Electron menu bar (`File | Edit | View | Window | Help`) with a unified frameless custom title bar (`packages/desktop/src/components/TitleBar.tsx`, `frame: false`, `thickFrame: true`, `Menu.setApplicationMenu(null)`).
  - Features a single **`B`** brand header with active section indicator, draggable window region, live job trace pill, Command Palette (`Ctrl+K`), Dark/Light theme toggle with native window background sync, and synchronized Minimize, Maximize/Restore, and Close-to-tray controls across Windows and Linux (X11 & Wayland).

### Fixed

- **README Top Status Badges & Release Notes Anchor**:
  - Replaced external `img.shields.io` badge URLs (which broke intermittently on GitHub due to percent-encoded path characters and Camo proxy caching) with crisp self-hosted SVG badges under `docs/badges/`, and added an explicit `<a id="release-notes"></a>` anchor so the Release badge jumps directly to Release Notes.

## [v1.1.0] - 2026-12-06

### Added

- **Backups Pro Rebrand, Single-`B` Brand Identity & GNU GPLv3 Governance**:
  - Rebranded the monorepo, CLI (`backups-pro`), desktop UI (`window.backupsPro`), OS paths (`%APPDATA%\BackupsPro`, `~/.config/backups-pro`), scheduled task prefixes (`BackupsPro-*`, `backups-pro-*.timer`), and application shortcuts to **Backups Pro** with a crisp white rounded-square **`B`** icon (`backups-pro.png`, `backups-pro.ico`, `BackupsProLogo`) while preserving backward-compatible reading of existing `.bbx`/`.bbcfg` archives, Windows DPAPI / Linux Secret Service passphrases, legacy drive markers, and legacy schedule cleanup.
  - Switched license to **GNU General Public License v3.0 (GPLv3)** (`LICENSE`), added `SECURITY.md`, and documented third-party dependency licenses, separate external CLI tool boundaries, and trademark non-affiliation in `README.md`.
- **End-to-End Linux Compatibility & Automatic Node 22 Bootstrap**:
  - Added `scripts/setup-linux.sh` to automatically detect `apt`/`dnf`/`pacman`/`zypper`, install Node.js 22 LTS per-user via `nvm` when a Linux distro ships older Node/npm (`EBADENGINE`), install workspace packages, build, and register `~/.local/share/applications/backups-pro.desktop` with the active Node 22 directory pinned in `PATH`.
  - Added `scripts/check-node-version.mjs` preflight guard (`prebuild` / `prestart`) so outdated Node.js installations display clear upgrade instructions instead of cryptic runtime failures.
  - Upgraded `packages/core/src/software.ts` to detect Linux package managers dynamically (`apt` with `7zip || p7zip-full`, `dnf`, `pacman`, `zypper`) and only invoke `rclone selfupdate` / `restic self-update` when the target binary is user-writable, plus added `/usr/bin/7zz` and `/usr/local/bin/7zz` detection in `archive.ts`.
  - Fixed Linux `lsblk` external USB detection (`drives.ts`) to propagate parent disk transport (`usb`) and removable flags onto child partitions, and pinned the Node binary directory into Linux `systemd --user` service `Environment="PATH=..."` entries (`scheduler.ts`).
- **Reorganized Desktop Navigation (`Restore`, `Config Sync`, `Setup`) & Multi-Group 3-2-1 Stats**:
  - Split `Restore & Vault` into three single-purpose tabs: **Restore** (`RestorePage.tsx`), **Config Sync** (`ConfigSyncPage.tsx` with Channel A Drive/Cloud Vault, Channel B Private Config & Fleet Git Repo, granular auto-sync controls, architecture guide, and 4-step Windows + Linux walkthrough), and **Setup** (`SetupPage.tsx` housing Master Encryption Key + Offline Recovery Kit, local **This Machine** identity/staging/tray autostart, **OS Job Notifications**, and **Global Backup Safety Defaults**).
  - Upgraded 3-2-1 compliance (`evaluate321ComplianceForProfile`) to evaluate every enabled Source Group independently and added the **Source Group Protection & 3-2-1 Breakdown** matrix plus live stored volume stats on the **Dashboard**.
  - Added per-user Linux Applications menu shortcut installer (`scripts/install-linux-desktop.sh`, with `--uninstall`), matching `scripts/install-start-menu.ps1` on Windows.
- **Customizable Retention Policies & Attached-Drive Catalog Sync**:
  - Expanded retention rules (`Keep last N`, editable `Smart GFS`, `Keep for N days`, `Keep forever`, optional `Max GB`) across **Destinations** (with **Preview Retention Cleanup** & **Prune Now**), **Sources & Git**, and **Automatic jobs** (precedence: Job → Source Group → Destination) for both encrypted archives and Plain File Copy folders, always protecting ≥1 newest backup and Base Full baselines needed by kept Differentials, with safe pre-backup excess pruning when disk space is tight.
  - Added **Sync with Drives** (`reconcileCatalogWithAttachedDrives`, CLI `backups sync [--purge]`, `backups prune [--dest <id>] [--dry-run]`, Command Palette action), **Hide removed (N)** toggle, and **Purge Removed (N)** in **Backups** — reconciling manually deleted backups on attached drives while preserving detached USB drive history and never hydrating cloud placeholders.
- **Differential Backups, Weekly Full + Daily Differential Scheduling & Silent Windows Execution**:
  - Added Differential (`_diff`) backup engine (`packages/core/src/diff.ts`) for encrypted archives and plain-copy folders, automatic Base Full fallback/refresh, retention Base Full protection, and automatic Base Full + Differential merged restore with `git fsck` verification.
  - Added `weekly-full-daily-diff` automatic job strategy with selectable weekly Full day, 7-day calendar preview, live OS scheduler drift inspection, decoded Windows Task Scheduler exit codes, and hidden `wscript.exe` background launcher (`state/run-scheduled-hidden.vbs`) for zero Command Prompt popups + live Top Bar tracing.
- **Shared File Selection, Backup Coverage Reports, Live-Change Approvals & Staging Cleanup**:
  - Added unified **File selection** controls (`All files`, `Development exclusions`, `Custom exclusions`) shared across manual groups and automatic jobs with engine-backed draft previews and local **Backup coverage** reports in `catalog.db`.
  - Added `liveChangePolicy` (`ask-approval` | `reconcile` | `strict`), Dashboard **Pending Approvals** (re-verify & publish in seconds or discard), and **Staging Data & Failed-Job Cleanup** (CLI `approvals` and `staging` subcommands).
- **Dedicated Cloud Pull, One-Click Tool Updates, Searchable Help & Theme/Log Upgrades**:
  - Gave opt-in audited `rclone` **Cloud Pull** its own sidebar tab with per-machine `rclone`/`restic` kill-switches (locked OFF by default), exact command previews, and `logs/rclone-audit.jsonl`.
  - Added one-click official `winget` install/update on Windows (distro-aware commands & writable self-updates on Linux) in **Software & Security** and searchable offline **Help & Guide** (`HelpPage.tsx`) covering Windows & Linux setup, shortcuts, multi-group 3-2-1, and Config Sync.
  - Added full Light/Dark theme token parity across every surface, standardized lower-left Software Status, byte-cursor retained-log history paging (`Load earlier entries` without losing scroll on live appends), **Dropbox** support on Windows & Linux, unlimited **Multi-Machine Fleet Status** with per-machine scheduled-job health, and resumable pending archive deliveries (`backups-pro resume`).

### Changed

- Reordered and numbered **Automatic jobs** sections cleanly (`1. Schedule & Backup Strategy` → `2. Source Groups Included` → `3. File Selection Override` → `4. Retention Limit Override`), collapsed advanced per-job destination overrides, and linked moved notifications/tray/safety defaults to **Setup**.
- Unified **File selection** card styling on **Sources & Git** to match Backup Method and Retention cards, replaced `<select multiple>` destination pickers with multi-select checkboxes, added `InfoTip` tooltips and non-wrapping `StatusBadge` pills, and added toast telemetry across all mutations.
- Rebuilt `README.md` with a hero banner (`docs/screenshots/00-hero-banner.png`), Mermaid architecture & workflow diagrams, sanitized blank-config desktop screenshots, side-by-side Windows/Linux installation & parity guide, troubleshooting matrix, third-party dependency/trademark disclaimers, and structured collapsible Release Notes.

### Fixed

- Fixed Windows junctions and exFAT/FAT32 symlinks during Plain File Copy and 7-Zip thorough verification (`EISDIR`/`EPERM`), keeping 100% SHA-256 verification on all regular files with clear symlink warnings and read-only-safe cleanup.
- Fixed format selection overwrites during Channel B config sync timestamp ties (`saveProfileConfig` fresh timestamps + local-edit preference + `bb:save-config` persisted return), and allowed standard `.gitattributes`/`LICENSE` files in Channel B while blocking unexpected plaintext files.
- Fixed plain-copy default selection (complete files unless exclusions are explicitly saved), daily skip invalidation on path/exclusion edits, unsaved job-editor dirty state after Save & apply, 7-Zip excluded descendants, multi-root tar wrapping, Windows `core.longpaths=true` + 5-minute `git fsck` timeouts, and Windows/Linux tray sign-in persistence.
- Surfaced run warnings explicitly on Dashboard and Backups alongside human-readable Backup Method labels, and kept desktop UI responsive by running backups in an isolated Node background worker.

### Security

- Hardened `scripts/check-repo-hygiene.mjs` to enforce `LICENSE` & `SECURITY.md`, reject local `file://` URLs, enforce workspace package version parity, and block any tracked files inside gitignored local AI tooling folders (`.agents/`, `.claude/`, `.cursor/`, `.codex/`, `.gemini/`) or local migration guides (`MIGRATION-LOCAL.md`).
- Excluded local AI tooling folders and local migration guides in `.gitignore` and `scripts/release-public.mjs` so public pushes and release exports never expose local maintainer files.

## [v1.0.0] - 2026-12-01

### Added

- Unified cross-platform TypeScript monorepo (`packages/core`, `packages/cli`, `packages/desktop`) built on Node.js built-ins (`node:crypto`, `node:sqlite`, `node:zlib`) with zero native C++ build dependencies.
- Native AEAD streaming encryption (`.tar.zst.bbx`, `.7z.bbx`, `.bbcfg`) using memory-hard `scrypt`/`argon2id` + `AES-256-GCM` with zero CLI password exposure, `keyId` fingerprinting, split-volume support, and standalone offline decryptor (`scripts/decrypt-bbx.mjs`).
- Multi-format backup engine supporting Native AEAD PAX `tar+zstd`, 7-Zip AES-256, verified Plain File Copy, opt-in External-Drive `restic` (with strict cloud-sync guardrails), and legacy `.7z`/`.tar.aes` (`GPBK`) restore compatibility.
- Split local configuration (`profile.json` + `machine.json`) stored strictly outside Git in OS AppData / XDG, backed by Channel A (Destination `.bbcfg` Config Vault) and Channel B (optional Private Config & Fleet Git Repo).
- Embedded SQLite provenance catalog (`catalog.db`), 3-tier External USB Drive identity registry (immune to drive-letter changes), Zero-OAuth cloud sync adapters (Google Drive, OneDrive Personal/Business, iCloud Drive, NordLocker, Custom/NAS), pre-flight read-only Git health & lock detector, OS scheduler manager (Windows Task Scheduler + Linux `systemd --user` / `cron`), native OS toast notifications, Windows Start Menu installer (`scripts/install-start-menu.ps1`), and Electron + React developer GUI with Command Palette (`Ctrl+K`).
