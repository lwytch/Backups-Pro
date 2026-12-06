<p align="center"><img src="docs/screenshots/00-hero-banner.png" alt="Backup Bridge — Zero-trust encrypted backups for Git repositories, local folders, cloud drives & USB storage on Windows and Linux" width="100%"></p>

<div align="center">

  [![Platform](https://img.shields.io/badge/Platform-Windows%20%7C%20Linux-0ea5e9)](#installation--shortcuts-windows-vs-linux)
  [![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22.15.0-22c55e)](#requirements)
  [![Encryption](https://img.shields.io/badge/Encryption-scrypt%20%2B%20AES--256--GCM-10b981)](#backup-formats--encryption)
  [![Zero Native Addons](https://img.shields.io/badge/Native_C%2B%2B_Deps-None-8b5cf6)](#architecture)
  [![License](https://img.shields.io/badge/License-MIT-blue)](#disclaimer-of-liability)
  [![Release](https://img.shields.io/badge/Release-v1.1.0-f59e0b)](#release-notes)

</div>

**Backup Bridge** is a cross-platform (**Windows & Linux**) encrypted backup engine, headless CLI, and developer desktop application for Git repositories, local folders, cloud sync drives, and external USB drives. It encrypts archives locally before they ever reach cloud folders, stays **strictly read-only** on your Git repositories, tracks USB drives across drive-letter changes, evaluates **3-2-1 compliance per backup group**, and syncs settings conflict-free across unlimited Windows and Linux machines — using pure Node.js built-ins (`node:crypto`, `node:sqlite`, `node:zlib`) with zero native C++ build toolchains.

> **Privacy & Repo Hygiene by Design:** All runtime settings, SQLite history, logs, and OS keyring credentials live strictly outside the repository in OS AppData (`%APPDATA%\BackupBridge`, `%LOCALAPPDATA%\BackupBridge`) or XDG (`~/.config/backup-bridge`, `~/.local/state/backup-bridge`). Zero passphrases, OAuth tokens, personal paths, or live filenames ever enter destination manifests or Git.

---

## Why Backup Bridge Instead of Manual Copying or Basic Cloud Sync?

| Manual copying / basic desktop cloud sync | Backup Bridge |
| :--- | :--- |
| Cloud folders sync deletions and ransomware instantly (sync is not a backup) | Immutable, timestamped, AEAD-encrypted snapshots with customizable retention (`Keep N`, `Smart GFS`, `Days`, `Max GB`) |
| Unencrypted files sitting in cloud providers or lost USB drives | Client-side `scrypt` + `AES-256-GCM` authenticated encryption with zero CLI password leaks and offline recovery (`scripts/decrypt-bbx.mjs`) |
| Drive-letter changes (`D:` → `E:` → `P:`) break backup scripts | 3-tier USB drive identity (Volume GUID/Serial + `.backup-bridge-drive.json` marker) recognizes drives on any letter or Linux mount |
| Backing up live `.git` folders corrupts repos or breaks on IDE locks | Strictly read-only Git health inspection, lock detection/retry, live-change approval gate, and post-backup `git fsck` verification |
| Copying 25 GB every night is slow and fills drives quickly | **Full + Differential** and **Weekly Full + Daily Diff** with Base Full retention protection and automatic merged restore |
| Separate scripts and blind cron jobs per machine | Unified desktop GUI + silent headless CLI (`Task Scheduler` / `systemd --user`) + conflict-free multi-machine Config Sync & Fleet status |

## Who Is This For?

| Role | How Backup Bridge Helps |
| :--- | :--- |
| **Developers & Engineers** | Protect local Git repositories (including uncommitted edits and unpushed commits) read-only, verify with `git fsck`, and optionally skip rebuildable `node_modules`/`dist`/`target` trees with full Backup Coverage reports. |
| **Multi-Machine Windows + Linux Users** | Share backup groups, schedules, and retention rules conflict-free across desktops and laptops via Channel A (`.bbcfg` drive vault) or Channel B (separate private Git repo) while keeping local paths (`C:\Path\To\Projects` vs `~/projects`) independent. |
| **3-2-1 Backup Planners** | Combine external USB drives + cloud sync drives (OneDrive, Google Drive, Dropbox, iCloud, NordLocker) and track per-group 3-2-1 compliance, detached USB drives, and customizable retention from one Dashboard. |
| **Offline Disaster-Recovery Focused** | Decrypt any `.bbx` archive or `.bbcfg` bundle years later on any OS using only Node.js and `scripts/decrypt-bbx.mjs` — zero proprietary cloud account or running server required. |

---

## Installation & Shortcuts (Windows vs Linux)

Backup Bridge runs directly from Node.js + Electron on **Windows 10/11** and **Linux (Ubuntu, Debian, Fedora, Arch, etc.)**. Both the desktop app and headless CLI share the exact same configuration and SQLite catalog.

> **No Windows `.cer` Certificate or MSIX Required:** Because Backup Bridge is a Node.js + Electron desktop/CLI app (not a packaged Windows Store/MSIX app requiring UWP package identity), you do **not** need to install or trust a self-signed `.cer` certificate to run or update it. Pull/update the checkout, run `npm run build` (or `npm start`), and refresh your menu shortcut when needed.

### Windows (PowerShell)

```powershell
git clone https://github.com/<owner>/backup-bridge.git
cd backup-bridge

npm ci
npm run setup:hooks
npm start

# Add Backup Bridge to your per-user Windows Start Menu
.\scripts\install-start-menu.ps1
```

> Re-run `.\scripts\install-start-menu.ps1` if you move the repository checkout. Enable **Start Backup Bridge in the tray when I sign in to Windows** under **Setup → This Machine** to start minimized in the tray automatically.

### Linux (Bash)

```bash
# Optional: install native desktop keyring & toast notification helpers (Debian/Ubuntu)
sudo apt install -y libsecret-tools libnotify-bin
# Fedora: sudo dnf install -y libsecret libnotify
# Arch:   sudo pacman -S libsecret libnotify

git clone https://github.com/<owner>/backup-bridge.git
cd backup-bridge

npm ci
npm run setup:hooks
npm start

# Add Backup Bridge to your Linux Applications menu (~/.local/share/applications/)
bash scripts/install-linux-desktop.sh
# Remove later: bash scripts/install-linux-desktop.sh --uninstall
```

> Enable **Start Backup Bridge in the tray when I sign in to Linux** under **Setup → This Machine** to register `~/.config/autostart/backup-bridge.desktop`. Headless scheduled backups run independently via `systemd --user` timers (`Persistent=true`) or `cron`.

### Windows vs Linux Parity Matrix

| Capability | Windows | Linux |
| :--- | :--- | :--- |
| **Config & State Paths** | `%APPDATA%\BackupBridge` & `%LOCALAPPDATA%\BackupBridge` | `~/.config/backup-bridge` & `~/.local/state/backup-bridge` |
| **Master Key Storage** | Windows DPAPI (`CryptProtectData`) | Secret Service (`secret-tool` / `libsecret`) + `chmod 600` fallback |
| **USB Drive Identity** | Volume GUID/Serial + `.backup-bridge-drive.json` | `lsblk -J -b` + `statfs` + `.backup-bridge-drive.json` |
| **Background Scheduler** | Task Scheduler + hidden `wscript.exe` (zero console popup) | `systemd --user` timers (`Persistent=true`) or `crontab` |
| **Desktop Notifications** | Native Windows Toast Popups | Native `notify-send` / Electron desktop notifications |
| **App Menu Shortcut** | `.\scripts\install-start-menu.ps1` | `bash scripts/install-linux-desktop.sh` |
| **Tray Sign-In Auto-Start** | `HKCU\...\Run` (toggle in **Setup**) | `~/.config/autostart/backup-bridge.desktop` (toggle in **Setup**) |
| **Cloud Sync Folders** | Google Drive, OneDrive, Dropbox, iCloud, NordLocker, NAS | Dropbox (`~/.dropbox/info.json`), custom mounts (`abraunegg/onedrive`, Insync, SMB/SSHFS) |

---

## Requirements

- **Node.js `>= 22.15.0`** (uses built-in `node:sqlite`, `node:crypto`, `node:zlib` — zero native C++ `node-gyp` build dependencies)
- **Git** (read-only repository health, `git fsck` verification, and optional Channel B Private Config Git Repo sync)
- **Optional external tools** (auto-detected and updatable in **Software & Security**):
  - **7-Zip (`7z`)** — only required for `.7z.bbx` or `.7z` formats
  - **Rclone (`rclone`)** — locked OFF by default; only required for opt-in **Cloud Pull**
  - **Restic (`restic`)** — locked OFF by default; only required for opt-in Local/USB/NAS deduplicated repositories

---

## Desktop Tour (Fresh Blank Configuration)

<details open>
<summary><strong>Click to expand / collapse desktop screenshots (rendered with sanitized blank config — zero personal data)</strong></summary>

<table>
<tr>
<td width="50%"><img src="docs/screenshots/dashboard.png" alt="Dashboard: health hero, multi-group 3-2-1 breakdown, snapshots, staging, fleet, and destinations" width="100%"><br><sub><strong>Dashboard</strong> — Multi-group 3-2-1 breakdown, live stats, staging &amp; fleet</sub></td>
<td width="50%"><img src="docs/screenshots/sources.png" alt="Sources and Git: backup method, Full/Diff mode, file selection card, retention, and read-only Git health" width="100%"><br><sub><strong>Sources &amp; Git</strong> — Backup method, mode, File Selection &amp; Git health</sub></td>
</tr>
<tr>
<td width="50%"><img src="docs/screenshots/schedules.png" alt="Automatic jobs: Weekly Full + Daily Diff 7-day preview, group selection, and overrides" width="100%"><br><sub><strong>Automatic jobs</strong> — Weekly Full + Daily Diff 7-day plan &amp; OS tasks</sub></td>
<td width="50%"><img src="docs/screenshots/config-sync.png" alt="Config Sync: Channel A Drive/Cloud Vault, Channel B Private Config Git Repo, and Architecture Guide" width="100%"><br><sub><strong>Config Sync</strong> — Channel A (.bbcfg vault) &amp; Channel B (Private Git)</sub></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="docs/screenshots/setup.png" alt="Setup: Master Encryption Key, This Machine local settings, OS Job Notifications, and Global Backup Safety Defaults" width="70%"><br><sub><strong>Setup</strong> — Master Key, This Machine (Staging &amp; Tray), OS Notifications &amp; Global Safety Defaults</sub></td>
</tr>
</table>

</details>

### Desktop Navigation Guide

| Tab | Purpose |
| :--- | :--- |
| **Dashboard** | Top health hero, multi-group **3-2-1 Compliance & Protection Breakdown**, Full/Diff snapshot & stored size totals, Pending Approvals, Staging cleanup, Multi-Machine Fleet Status, Destinations overview, and Recent Runs. |
| **Backups** | Complete provenance ledger (Origin Machine → Source Group → Stored Destinations), local **Backup coverage** reports, **Sync with Drives**, **Hide removed**, and **Purge Removed**. |
| **Restore** | Dedicated **Safe Verified Restore Wizard** — never overwrites live sources, supports TOC content browsing, single-repo selective restore, and automatic Base Full + Differential merge with `git fsck`. |
| **Sources & Git** | Manage Source Groups (method, mode, file selection, group retention override, multi-select destinations, per-machine folder bindings) + **Read-Only Git Repository Health & Lock Inspector**. |
| **Destinations** | Configure outbound cloud sync drives, register/anchor external USB drives, and set per-destination **Retention Policies** with **Preview Retention Cleanup** & **Prune Now**. |
| **Cloud Pull** | Opt-in, pull-only `rclone` Cloud → External Drive transfers with `--backup-dir` versioning, zero `C:` mirroring, command preview, and `rclone-audit.jsonl` trail. |
| **Automatic jobs** | Configure silent OS schedules (Weekly Full + Daily Diff 7-day plan, group/file/retention overrides) and verify live OS Task Scheduler / `systemd` / `cron` registrations. |
| **Config Sync** | **Channel A** (Drive/Cloud `.bbcfg` Config Vault) & **Channel B** (separate Private Config & Fleet Git Repo) with granular auto-sync controls and architecture guide. |
| **Setup** | **Master Encryption Key** + Offline Recovery Kit, **This Machine** (Friendly Name, Staging Folder, Tray Sign-In Auto-Start), **OS Job Notifications**, and **Global Backup Safety Defaults**. |
| **Software & Security** | Per-machine `rclone`/`restic` security kill-switches, local version diagnostics, allowlisted upstream update checks, and one-click updates (`winget` on Windows; self-update/CLI commands on Linux). |
| **Help & Guide** | Searchable offline reference synchronized with every feature, Windows/Linux setup guide, and CLI command. |

> Press **`Ctrl+K`** anywhere to open the **Command Palette** for instant navigation, Full/Diff/Forced backups, Dry Run, **Sync Backups with Attached Drives**, pending delivery resume, retained log history, and Dark/Light theme switching.

---

## Core Capabilities

### Backup Formats & Encryption
- **Native AEAD `.tar.zst.bbx` (Default)**: Pure Node.js PAX `tar` + Zstd compression + memory-hard `scrypt`/`argon2id` + `AES-256-GCM` authenticated 64 KB chunks. Preserves POSIX permissions and symlinks even on exFAT drives, supports split volumes (e.g., 500 MB for iCloud Drive), and passes zero passphrases on CLI arguments.
- **7-Zip AEAD (`.7z.bbx`) & Classic 7-Zip (`.7z`)**: Optional 7-Zip compression wrapped in AEAD outer encryption (zero CLI password leak) or universal `.7z -mhe=on`.
- **Plain File Copy (Unencrypted)**: Writes a dated, readable folder (`files-*` or `diff-*`) directly onto Local, USB, or NAS drives (blocked on cloud sync folders), 100% SHA-256 verified before atomic publication, with resumable `.bb-resume-*` staging.
- **Restic (Opt-In)**: Encrypted deduplicated snapshots strictly for Local/USB/NAS (hard-blocked on desktop cloud sync folders and locked OFF by default).

### Full, Differential & Multi-Group 3-2-1 Compliance
- **Differential Mode**: Compares live scans against local Base Full baselines (`state/baselines/`), packs only added/modified files plus a `.backup-bridge-diff.json` deletion record, protects referenced Base Full snapshots from retention pruning, and automatically merges Base Full + Differential + deletions during **Restore**.
- **Weekly Full + Daily Differential**: Configure a single daily job in **Automatic jobs**, choose your Full day (e.g., Sunday), and Backup Bridge automatically runs a Base Full on that day and fast Differentials on the other 6 days (promoting automatically to Full if the PC was offline on the Full day).
- **Multi-Group 3-2-1**: Evaluates ≥3 copies, ≥2 media types, and ≥1 offsite copy independently for every enabled Source Group in the Dashboard's **Source Group Protection & 3-2-1 Breakdown** matrix.

### File Selection, Backup Coverage, Retention & Drive Sync
- **Shared File Selection**: Choose **All files**, **Development exclusions**, or **Custom exclusions** on Source Groups and Automatic Jobs and inspect exact counts via **Preview selected files**. Every snapshot records a local **Backup coverage** report in `catalog.db` (never leaked into destination manifests).
- **Live-Change Policy**: Under **Setup → Global Backup Safety Defaults**, choose **Ask my approval before publishing** (inspect live IDE/Git edits on Dashboard and click **Approve, Re-verify & Publish** in seconds), **Auto-reconcile up to limit**, or **Strict**. Genuine storage corruption always fails hard.
- **Customizable Retention**: Configure **Keep last N**, **Smart GFS**, **Keep for N days**, **Keep forever**, and optional **Max GB** per Destination, Source Group, or Automatic Job (precedence: Job → Source Group → Destination) for both encrypted archives and plain copies, with safe pre-backup excess pruning when disk space is tight.
- **Sync with Drives**: Manually deleted old backups on an external drive? Click **Sync with Drives** in **Backups** (`backup-bridge backups sync`) to reconcile attached drives without touching detached USB history or hydrating cloud placeholders, then hide or purge dead catalog rows anytime.

### Multi-Machine Config Sync (Channel A & Channel B)
- **Shared (`profile.json`)**: Source Group names, backup formats & modes, exclusions, retention rules, automatic schedules, registered USB drive IDs, notifications, and safety defaults.
- **Local Only (`machine.json`)**: Machine-local folder paths (`C:\Path\To\Projects` on Windows vs `~/projects` on Linux), local cloud mount roots, staging drive, friendly machine name, and `rclone`/`restic` security gates.
- **Channel A — Drive & Cloud Config Vault (`.bbcfg`, on by default)**: Automatically writes AEAD-encrypted `_config/*.bbcfg` revisions alongside encrypted backups for 100% offline bare-metal recovery.
- **Channel B — Private Config & Fleet Git Repo (optional, off by default)**: Point to a **separate empty Private Git repo** (e.g., `backup-bridge-config`). Auto-encrypts to `.bbcfg` on push with a hard `BBCF` pre-push guard blocking plaintext files, merges concurrent edits conflict-free by stable ID + timestamp + tombstones, and publishes per-machine Fleet backup & scheduled-job heartbeats to your Dashboard.

---

## Headless CLI Reference

Run commands directly from terminals, Windows Task Scheduler, Linux `systemd`, or `cron`:

```bash
npm run cli -- <command>
```

| Command | Description |
| :--- | :--- |
| `run [--group <id>] [--format <fmt>] [--mode full\|differential] [--destinations <ids>] [--force] [--scheduled]` | Run verified backup (Full or Differential) and distribute to destinations |
| `dry-run [--group <id>] [--format <fmt>] [--mode full\|differential] [--destinations <ids>]` | Preview files, differential delta counts, exclusions, Git locks, sizes, and targets |
| `backups list [--machine <name>] \| sync [--purge] \| prune [--dest <id>] [--dry-run]` | List snapshots, reconcile catalog against attached drives, or preview/apply retention pruning |
| `restore --archive <path> --dest <newDir> [--only <subpath>]` | Safely decrypt, verify hashes + `git fsck`, auto-merge Differentials, and restore into an empty folder |
| `verify --archive <path>` | Cryptographically verify an encrypted `.bbx` or `.7z` snapshot |
| `resume [--id <checkpointId>]` | Resume delivering an already-verified pending encrypted archive |
| `approvals list \| approve <id> \| discard <id>` | Review, re-verify & publish, or discard jobs paused for live-changed file approval |
| `staging list [--sizes] \| clear [--all \| --path <p>]` | Inspect and safely clear leftover local staging or destination `.bb-resume-*` folders |
| `status` | Show last run health, 3-2-1 compliance, and overdue alerts |
| `passphrase set \| status \| recovery-kit` | Manage OS-stored master passphrase and export printable offline recovery instructions |
| `drives list \| register <root> --name <label>` | Manage 3-tier USB drive identity registry |
| `destinations detect \| test` | Auto-detect and test cloud sync folders & mounted drives |
| `repos health` | Read-only Git repo status (branch, dirty, unpushed, active locks, `git fsck`) |
| `schedule inspect \| sync \| test \| remove-legacy` | Inspect, sync, or test Windows Task Scheduler or Linux `systemd`/`cron` jobs |
| `config sync --push \| --pull \| restore --from <path>` | Sync or restore encrypted `.bbcfg` setup (Channel A Vault or Channel B Private Git Repo) |
| `fleet` | Display multi-machine fleet & per-machine scheduled job status across Windows & Linux |
| `cloud-pull run [--job <id>] \| remotes \| audit` | Opt-in audited one-way `rclone` cloud pull with `--backup-dir` versioning |
| `doctor` | Check Node.js runtime, Git, optional tools, passphrase, staging free space, and config integrity |

### Standalone Offline Recovery (Zero App Required)

Decrypt any `.tar.zst.bbx`, `.7z.bbx`, or `.bbcfg` file on any Windows, Linux, or macOS machine using only Node.js (`>= 22.15.0`):

```bash
node scripts/decrypt-bbx.mjs path/to/backup.tar.zst.bbx restored.tar.zst
```

---

## Troubleshooting

| Symptom | Fix |
| :--- | :--- |
| Backup paused with "Awaiting Live-Change Approval" | An open IDE, dev server, or GitHub Desktop modified file(s) mid-backup while 0 files were missing or corrupted. Inspect the changed file list on **Dashboard → Pending Approvals** and click **Approve, Re-verify & Publish** (finishes in seconds), or adjust the policy under **Setup → Global Backup Safety Defaults**. |
| Automatic job shows `Ready (Attention)` in orange | Hover the badge or read the inline yellow **Why this scheduled task needs attention** box on **Automatic jobs** (common causes: unsaved schedule drift or legacy console task), then click **Save & apply jobs**. |
| Deleted old backups manually on a USB drive still appear in Backups | Plug in the drive, open **Backups**, and click **Sync with Drives** (or `npm run cli -- backups sync`). Detached USB drives are safely skipped. Keep **Hide removed** checked or click **Purge Removed** to clear dead catalog rows. |
| Staging drive ran low on space during verification | Point **Setup → This Machine → Staging Folder** to a drive with more free space, clear leftover workspaces via **Dashboard → Staging Data**, or configure a tighter **Retention Policy** on **Destinations**. |
| Backup file count looks smaller than Windows Explorer folder count | Open **Backups → Backup coverage** to inspect whether **Development exclusions** (`node_modules`, `dist`, `build`, etc.) omitted dependency trees. Switch **File selection** to **All files** on **Sources & Git** or **Automatic jobs** if you want every dependency and build file included. |
| Channel B `Encrypt & Push` failed with pre-push guard error | Confirm your Channel B remote is a **separate empty Private Git repo** (not your app checkout) and contains no stray plaintext files outside `.bbcfg` bundles and standard GitHub boilerplate. |
| Linux notifications or keyring unavailable | Install `libsecret-tools` and `libnotify-bin` (or equivalent for your distro). Without `secret-tool`, Backup Bridge automatically falls back to a `chmod 600` keyfile in `~/.config/backup-bridge`. |

---

## Architecture

```text
backup-bridge/
├── packages/
│   ├── core/          # Shared TypeScript engine: AEAD/7z/plain-copy/restic drivers, diff engine,
│   │                  # SQLite catalog, multi-group 3-2-1 compliance, retention, drive registry,
│   │                  # cloud adapters, config vault, fleet sync, OS scheduler, notifications
│   ├── cli/           # Headless Node.js CLI for terminals, Task Scheduler, systemd & cron
│   └── desktop/       # Electron + React + TypeScript + Tailwind GUI & system tray app
├── docs/screenshots/  # Hero banner & sanitized blank-config desktop screenshots
├── scripts/
│   ├── check-repo-hygiene.mjs   # Zero-dependency secret, PII, file:// URL & version parity gate
│   ├── decrypt-bbx.mjs          # Standalone zero-dependency offline AEAD decryptor
│   ├── install-start-menu.ps1   # Per-user Windows Start Menu shortcut installer
│   ├── install-linux-desktop.sh # Per-user Linux Applications menu (.desktop) installer
│   ├── release-public.mjs       # Audited clean squashed release exporter
│   └── setup-hooks.mjs          # Installs `.githooks/pre-commit`
├── AGENTS.md          # Canonical contributor & agent instructions
├── CHANGELOG.md       # Full Keep a Changelog history
└── config.example.json
```

## Development & Verification

```bash
npm run verify:hygiene   # Scan for secrets, PII, file:// URLs, hidden folders & version parity
npm run typecheck        # Strict TypeScript check across core, cli, and desktop
npm run test             # Run unit & integration test suites (isolated in os.tmpdir())
npm run build            # Build core, cli, and desktop bundles
npm run verify:all       # Full gate: hygiene + typecheck + build + test
npm run dev:desktop      # Launch Electron + Vite with hot reload
npm run release:public -- --version v1.1.0   # Export clean squashed public snapshot
```

---

## Disclaimer of Liability

**Backup Bridge is provided "AS IS", without warranty of any kind (MIT License).**
Always test restoring a critical archive into an empty verification folder using **Restore** or `scripts/decrypt-bbx.mjs` and store an offline copy of your Master Encryption Key before relying exclusively on any backup copy. The authors and contributors are not liable for data loss, hardware failure, or damages arising from the use of this software.

---

<details>
<summary><strong>Release Notes</strong></summary>

### Release v1.1.0 (2026-12-06)

- **Dedicated Restore, Config Sync & Setup tabs:** Split the combined Restore & Vault page into three single-purpose tabs (**Restore**, **Config Sync** with full Channel A/B architecture guide and 4-step Windows + Linux walkthrough, and **Setup** housing Master Encryption Key, local Machine/Staging/Tray Auto-Start, OS Job Notifications, and Global Backup Safety Defaults).
- **Multi-Group 3-2-1 Compliance & Dashboard stats overhaul:** Evaluates 3-2-1 compliance independently for every enabled Source Group, displays the **Source Group Protection & 3-2-1 Breakdown** matrix and live stored backup volume on Dashboard, and surfaces explicit warning summaries and Backup Method badges across Dashboard and Backups.
- **Customizable Retention Policies & Attached-Drive Catalog Sync:** Added editable `Keep last N`, `Smart GFS`, `Keep for N days`, `Keep forever`, and `Max GB` retention rules across Destinations (with live Preview & Prune Now), Sources, and Automatic jobs for both encrypted archives and plain copies, plus **Sync with Drives**, **Hide removed**, and **Purge Removed** in Backups.
- **Differential Backups & Weekly Full + Daily Differential scheduling:** Added Differential (`_diff`) archives and plain folders with automatic Base Full protection and merged restore (`git fsck`), Weekly Full + Daily Diff schedules with a 7-day calendar strip, live OS drift detection, and silent Windows background runs (zero Command Prompt popups) traceable live in-app.
- **Shared File Selection, Backup Coverage & Live-Change Approvals:** Unified `All files` / `Development exclusions` / `Custom exclusions` controls with engine-backed previews, local Backup Coverage reports, Dashboard Pending Approvals for mid-run IDE/Git edits, and Staging Data cleanup.
- **Dedicated Cloud Pull, One-Click Tool Updates, Theme/Log Upgrades & Linux Shortcut:** Added dedicated **Cloud Pull** tab with per-machine `rclone`/`restic` kill-switches and `rclone-audit.jsonl`, one-click tool updates in **Software & Security**, full Light/Dark theme parity, byte-cursor retained log history, **Dropbox** support on Windows & Linux, per-user Linux desktop menu shortcut installer (`scripts/install-linux-desktop.sh`), and strengthened repo hygiene checks.

### Release v1.0.0 (2026-12-01)

- Initial cross-platform Windows & Linux release of **Backup Bridge** (`packages/core`, `packages/cli`, `packages/desktop`).
- Native AEAD `.tar.zst.bbx` streaming encryption (`scrypt` + `AES-256-GCM`, zero CLI password leaks, split volumes, standalone `scripts/decrypt-bbx.mjs`), 7-Zip AES-256, Plain File Copy, and opt-in External-Drive `restic`.
- Embedded SQLite provenance catalog, 3-tier USB drive identity registry, zero-OAuth multi-cloud sync adapters, Channel A/B encrypted `.bbcfg` config vault, read-only Git health & lock inspector, OS scheduler integration (Windows Task Scheduler + Linux `systemd --user` / `cron`), native OS toast notifications, Windows Start Menu shortcut installer, and Electron + React developer GUI.

</details>
