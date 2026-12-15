<p align="center"><img src="docs/screenshots/00-hero-banner.png" alt="Backups Pro — Zero-trust encrypted backups for Git repositories, local folders, cloud drives & USB storage on Windows and Linux" width="100%"></p>

<p align="center">
  <a href="#installation--shortcuts-windows-vs-linux"><img src="docs/badges/platform.svg" alt="Platform: Windows | Linux" height="20"></a>
  <a href="#requirements--optional-external-tools"><img src="docs/badges/node.svg" alt="Node.js: >=22.15.0" height="20"></a>
  <a href="#backup-formats--encryption"><img src="docs/badges/encryption.svg" alt="Encryption: scrypt + AES-256-GCM" height="20"></a>
  <a href="#architecture"><img src="docs/badges/native-deps.svg" alt="Native C++ Deps: None" height="20"></a>
  <a href="LICENSE"><img src="docs/badges/license.svg" alt="License: GPLv3" height="20"></a>
  <a href="SECURITY.md"><img src="docs/badges/security.svg" alt="Security: SECURITY.md" height="20"></a>
  <a href="#release-notes"><img src="docs/badges/release.svg" alt="Release: v1.1.3" height="20"></a>
</p>

**Backups Pro** is a cross-platform (**Windows & Linux**) encrypted backup engine, headless CLI, and developer desktop application for Git repositories, local folders, cloud sync drives, and external USB drives. It encrypts archives locally before they ever reach cloud folders, stays **strictly read-only** on your Git repositories, tracks USB drives across drive-letter and mount changes, evaluates **3-2-1 compliance per backup group**, and syncs settings conflict-free across unlimited Windows and Linux machines — using pure Node.js built-ins (`node:crypto`, `node:sqlite`, `node:zlib`) with zero native C++ build toolchains.

> **Privacy & Repo Hygiene by Design:** All runtime settings, SQLite history, logs, and OS keyring credentials live strictly outside the repository in OS AppData (`%APPDATA%\BackupsPro`, `%LOCALAPPDATA%\BackupsPro`) or XDG (`~/.config/backups-pro`, `~/.local/state/backups-pro`). Zero passphrases, OAuth tokens, personal paths, or live filenames ever enter destination manifests or Git. See [`SECURITY.md`](./SECURITY.md) for the complete security model and threat boundaries.

---

## How Backups Pro Works

### 1. End-to-End Encrypted Backup & 3-2-1 Delivery Flow

```mermaid
flowchart LR
    SRC["Source Folders & Git Repos\n(Strictly Read-Only)"] --> SEL["File Selection & Pre-Flight\n(Exclusions + Git Lock Check)"]
    SEL --> STAGE["Local Staging & Client-Side AEAD\n(scrypt / argon2id + AES-256-GCM)"]
    STAGE --> VERIFY["Integrity Verification\n(SHA-256 + git fsck + Live-Change Gate)"]
    VERIFY --> USB["External USB Drives\n(3-Tier Identity - Drive-Letter Safe)"]
    VERIFY --> CLOUD["Cloud Sync Folders\n(OneDrive, Google Drive, Dropbox, iCloud, NordLocker)"]
    VERIFY --> NAS["Local / NAS Storage\n(Encrypted Archive or Verified Plain Copy)"]
    VERIFY --> CAT["Local SQLite Catalog\n(catalog.db + Coverage + 3-2-1 Score)"]
```

### 2. Weekly Full + Daily Differential Lifecycle & Auto-Merged Restore

```mermaid
flowchart LR
    SUN["Sunday: Base Full (_full)\n(Self-Contained - Protected by Retention)"] --> MON["Mon-Sat: Fast Differentials (_diff)\n(Changed Files + Encrypted Deletion Record)"]
    MON --> RET["Retention Engine\n(Keep N / GFS / Days / Max GB)\nNever Deletes Needed Base Full"]
    SUN --> REST["Safe Verified Restore\n(New Empty Folder Only)"]
    MON --> REST
    REST --> MERGE["Auto-Merge Base Full + Diff\n+ Apply Deletions + git fsck"]
```

### 3. Multi-Machine Config Sync & Fleet Status (Windows + Linux)

```mermaid
flowchart TD
    W["Windows Machine\nLocal machine.json + Windows DPAPI Key"] <-->|"AEAD .bbcfg (Zero Plaintext)"| SYNC{"Conflict-Free Merge\n(Stable ID + Timestamp + Tombstones)"}
    L["Linux Machine\nLocal machine.json + Secret Service / libsecret"] <-->|"AEAD .bbcfg (Zero Plaintext)"| SYNC
    SYNC <--> CHA["Channel A: Drive & Cloud Vault\n(Backups-Pro/_config/*.bbcfg)"]
    SYNC <--> CHB["Channel B: Separate Private Git Repo\n(Hard BBCF Pre-Push Guard + Fleet Heartbeats)"]
```

---

## Why Backups Pro Instead of Manual Copying or Basic Cloud Sync?

| Manual copying / basic desktop cloud sync | Backups Pro |
| :--- | :--- |
| Cloud folders sync deletions and ransomware instantly (sync is not a backup) | Immutable, timestamped, AEAD-encrypted snapshots with customizable retention (`Keep N`, `Smart GFS`, `Days`, `Max GB`) |
| Unencrypted files sitting in cloud providers or lost USB drives | Client-side `scrypt` + `AES-256-GCM` authenticated encryption with zero CLI password leaks and offline recovery (`scripts/decrypt-bbx.mjs`) |
| Drive-letter changes (`D:` → `E:` → `P:`) or Linux mount shifts break scripts | 3-tier USB drive identity (Volume GUID/Serial + `.backups-pro-drive.json` marker + Linux `lsblk` parent transport detection) |
| Backing up live `.git` folders corrupts repos or breaks on IDE locks | Strictly read-only Git health inspection, lock detection/retry, live-change approval gate, and post-backup `git fsck` verification |
| Copying 25 GB every night is slow and fills drives quickly | **Full + Differential** and **Weekly Full + Daily Diff** with Base Full retention protection and automatic merged restore |
| Separate scripts and blind cron jobs per machine | Unified desktop GUI + silent headless CLI (`Task Scheduler` / `systemd --user`) + conflict-free multi-machine Config Sync & Fleet status |

## Who Is This For?

| Role | How Backups Pro Helps |
| :--- | :--- |
| **Developers & Engineers** | Protect local Git repositories (including uncommitted edits and unpushed commits) read-only, verify with `git fsck`, and optionally skip rebuildable `node_modules`/`dist`/`target` trees with full Backup Coverage reports. |
| **Multi-Machine Windows + Linux Users** | Share backup groups, schedules, and retention rules conflict-free across desktops and laptops via Channel A (`.bbcfg` drive vault) or Channel B (separate private Git repo) while keeping local paths (`C:\Path\To\Projects` vs `~/projects`) independent. |
| **3-2-1 Backup Planners** | Combine external USB drives + cloud sync drives (OneDrive, Google Drive, Dropbox, iCloud, NordLocker) and track per-group 3-2-1 compliance, detached USB drives, and customizable retention from one Dashboard. |
| **Offline Disaster-Recovery Focused** | Decrypt any `.bbx` archive or `.bbcfg` bundle years later on any OS using only Node.js and `scripts/decrypt-bbx.mjs` — zero proprietary cloud account or running server required. |

---

## Installation & Shortcuts (Windows vs Linux)

Backups Pro runs directly from Node.js + Electron on **Windows 10/11** and **Linux (Ubuntu, Debian, Linux Mint, Fedora, Arch, openSUSE, etc.)**. Both the desktop app and headless CLI share the exact same configuration and SQLite catalog.

> **No Windows `.cer` Certificate or MSIX Required:** Because Backups Pro is a Node.js + Electron desktop/CLI application (not a packaged Windows Store/MSIX app requiring UWP package identity), you do **not** need to install or trust a self-signed `.cer` certificate to run or update it. Pull updates, run `npm run build` (or `npm start`), and refresh your menu shortcut when needed.

### Windows (PowerShell)

Prerequisites: **Node.js `>= 22.15.0`** (`winget install OpenJS.NodeJS.LTS`) and **Git for Windows** (`winget install Git.Git`).

```powershell
git clone https://github.com/<owner>/Backups-Pro.git
cd Backups-Pro

npm ci
npm run setup:hooks
npm start

# Add Backups Pro to your per-user Windows Start Menu
.\scripts\install-start-menu.ps1
```

> Re-run `.\scripts\install-start-menu.ps1` if you move the repository checkout. Enable **Start Backups Pro in the tray when I sign in to Windows** under **Setup → This Machine** to launch minimized in the tray automatically.

### Linux (Bash — Automatic Node 22 Bootstrap)

Many Linux distros (Ubuntu 22.04/24.04, Debian 12, Linux Mint) ship older Node.js 18/20 in default `apt` repos, which causes `npm ci` to fail with `EBADENGINE` (Backups Pro requires Node.js `>= 22.15.0` for built-in `node:sqlite` and Zstd).

Use the included **`scripts/setup-linux.sh`** bootstrapper — it automatically checks your Node version, installs **Node.js 22 LTS per-user via `nvm` (zero `sudo` required)** if your system Node is outdated, detects your distro package manager (`apt`/`dnf`/`pacman`/`zypper`) to advise on optional desktop helpers, runs `npm ci`, `npm run setup:hooks`, `npm run build`, configures the **Ubuntu 24.04+ / Linux Electron sandbox** (installing a targeted `/etc/apparmor.d/backups-pro` profile that survives future `npm ci` runs, or falling back to `chrome-sandbox` `4755` on non-AppArmor hardened kernels), and installs your Linux Applications menu entry with your Node 22 `PATH` pinned:

```bash
git clone https://github.com/<owner>/Backups-Pro.git
cd Backups-Pro

# One-command Linux setup (Node 22 via nvm if needed, build, Electron sandbox, app launcher)
bash scripts/setup-linux.sh

# Optional: native GNOME/KDE keyring & desktop notification helpers
# Debian/Ubuntu/Mint: sudo apt install -y libsecret-tools libnotify-bin
# Fedora/RHEL:        sudo dnf install -y libsecret libnotify
# Arch/Manjaro:       sudo pacman -S libsecret libnotify
# openSUSE:           sudo zypper install libsecret-tools libnotify-tools

# Launch Backups Pro (or open "Backups Pro" from your Linux Applications menu)
npm start
```

> To remove the Linux Applications menu entry and icon later, run `bash scripts/install-linux-desktop.sh --uninstall` (and optionally `bash scripts/setup-linux.sh --remove-sandbox-profile` to remove `/etc/apparmor.d/backups-pro`). If your Linux dock/launcher still shows a cached generic gear icon after updating, run `bash scripts/install-linux-desktop.sh --clear-icon-cache`, quit any hidden tray instance (`pkill -f "Backups-Pro/packages/desktop" || true`), and relaunch. If you move the checkout or re-run `npm ci` on a non-AppArmor hardened kernel, run `bash scripts/setup-linux.sh --fix-sandbox` to refresh the Electron sandbox. Enable **Start Backups Pro in the tray when I sign in to Linux** under **Setup → This Machine** to register `~/.config/autostart/backups-pro.desktop`. Headless scheduled backups run independently via `systemd --user` timers (`Persistent=true`, with your Node 22 binary directory pinned into `PATH`) or `cron`.

### Updating Backups Pro After `git pull` (Windows & Linux)

Because `git pull` only updates source files (not the compiled `dist/` bundles) and closing the window hides Backups Pro to the system tray (where single-instance mode keeps waking up the older running process), always **quit the running tray instance** and **rebuild** after pulling updates:

**Windows (PowerShell):**
```powershell
# 1. Right-click the "B" icon in your Windows system tray → Quit Backups Pro
# 2. Pull updates, rebuild, and launch fresh
git pull
npm run build
npm start
```

**Linux (Bash):**
```bash
# 1. Quit any running/hidden Backups Pro tray instance (especially on GNOME where tray icons may be hidden)
pkill -f "Backups-Pro/packages/desktop" || true

# 2. Pull updates, rebuild, refresh the Applications menu shortcut, and launch fresh
git pull
npm run build
bash scripts/install-linux-desktop.sh
npm start
```

> If `package-lock.json` changed in an update, run `npm ci` before `npm run build` (and re-run `bash scripts/setup-linux.sh --fix-sandbox` on non-AppArmor Linux hosts if needed).

### Windows vs Linux Parity Matrix

| Capability | Windows | Linux |
| :--- | :--- | :--- |
| **Config & State Paths** | `%APPDATA%\BackupsPro` & `%LOCALAPPDATA%\BackupsPro` | `~/.config/backups-pro` & `~/.local/state/backups-pro` |
| **Master Key Storage** | Windows DPAPI (`CryptProtectData`) | Secret Service (`secret-tool` / `libsecret`) + `chmod 600` fallback |
| **USB Drive Identity** | Volume GUID/Serial + `.backups-pro-drive.json` | `lsblk -J -b` (parent transport inheritance) + `statfs` + `.backups-pro-drive.json` |
| **Background Scheduler** | Task Scheduler + hidden `wscript.exe` (zero console popup) | `systemd --user` timers (`Persistent=true`, `PATH`-pinned) or `crontab` |
| **Desktop Notifications** | Native Windows Toast Popups | Native `notify-send` / Electron desktop notifications |
| **Desktop Window Chrome** | Unified frameless custom title bar (`B` logo, drag/snap, Min/Max/Close-to-tray, zero Electron menu bar) | Unified frameless custom title bar (X11 & Wayland CSD, drag/maximize, Min/Max/Close-to-tray, zero menu bar) |
| **App Menu Shortcut** | `.\scripts\install-start-menu.ps1` | `bash scripts/install-linux-desktop.sh` |
| **Tray Sign-In Auto-Start** | `HKCU\...\Run` (toggle in **Setup**) | `~/.config/autostart/backups-pro.desktop` (toggle in **Setup**) |
| **Software Install/Update** | One-click official `winget` commands + custom binary paths | Auto-detected `apt`/`dnf`/`pacman`/`zypper` commands, writable self-updates, resolved binary paths (`~/.local/bin`, `/usr/local/bin`, `/snap/bin`) + custom binary path overrides |
| **Cloud Sync Folders** | Google Drive, OneDrive, Dropbox, iCloud, NordLocker, NAS | Dropbox (`~/.dropbox/info.json`), GNOME Online Accounts GVFS (OneDrive/WebDAV + Google Drive ID-mount safety warning), Insync, `abraunegg/onedrive`, Nextcloud, pCloud, `fuse.rclone`, SMB/SSHFS |

---

## Requirements & Optional External Tools

### Required
- **Node.js `>= 22.15.0`** — uses built-in `node:sqlite`, `node:crypto`, and `node:zlib` (zero native C++ `node-gyp` build dependencies; `scripts/check-node-version.mjs` checks this automatically).
- **Git** — separate external CLI tool used strictly read-only for repository health, `git fsck` verification, and optional Channel B Private Config Git Repo sync.

### Optional External Tools (`7-Zip`, `rclone`, `restic`) — Do You Need Them?

> **Short answer: No — Backups Pro's default Native AEAD (`.tar.zst.bbx`) and Plain File Copy engines work 100% out of the box with zero optional tools installed.**

All optional tools are separate third-party binaries (**never bundled**). Both **`rclone`** and **`restic`** stay **locked OFF by default** per machine for defense-in-depth and are never unlocked by installing them or by multi-machine Config Sync.

| Tool | What It Does | Do I Need It? | How to Install (Windows / Linux) | How to Enable in Backups Pro |
| :--- | :--- | :--- | :--- | :--- |
| **7-Zip** (`7z` / `7zz`) | Compresses `.7z.bbx` (AEAD-wrapped) or classic `.7z` archives | **Optional** — skip if using native `.tar.zst.bbx` or Plain File Copy | **Win:** `winget install --id 7zip.7zip --exact`<br>**Linux:** `sudo apt install -y 7zip` (or `p7zip-full` / `dnf install p7zip p7zip-plugins`) | Works automatically once detected in **Software & Security** |
| **rclone** | One-way **Cloud-to-Local Pull** (downloads Google Drive / OneDrive / Dropbox directly onto an external USB drive with `--backup-dir` versioning and zero `C:` mirroring) | **Optional** — skip if you only back up local folders *out* to cloud/USB | **Win:** `winget install --id Rclone.Rclone --exact`<br>**Linux (latest official):** `curl -fsSL https://rclone.org/install.sh \| sudo bash` *(Ubuntu/Debian `apt` ships older versions)* | Open **Software & Security** → click **Enable rclone** on the rclone card (or toggle the security gate on **Cloud Pull**). Lock OFF again when done. |
| **restic** | Encrypted deduplicated chunk repositories strictly on **Local, USB, or NAS** storage (always blocked on desktop cloud sync folders) | **Optional** — skip if using native `.tar.zst.bbx` Full/Differential or Plain File Copy | **Win:** `winget install --id restic.restic --exact`<br>**Linux:** `sudo apt install -y restic` *(or place the latest official binary in `~/.local/bin/restic` to enable one-click `restic self-update`)* | Open **Software & Security** → click **Enable restic** on the restic card, then pick **Restic** in **Sources & Git**. |

> **Linux version tip:** After installing or upgrading a tool manually on Linux, click **Check installed versions & updates** in **Software & Security**. Backups Pro probes `PATH`, `~/.local/bin`, `/usr/local/bin`, `/usr/bin`, and `/snap/bin` and displays the exact resolved binary path on each card. If your distro's `apt` package shadows a newer manual binary, expand **Custom binary path** on that tool's card to point directly to your newer binary.

### GNOME Online Accounts & Linux Cloud Drives

On Linux desktops (especially Ubuntu / Fedora GNOME), cloud storage connects differently than Windows desktop sync apps:
- **Works out of the box (auto-detected in Destinations → Auto-Detect):** Dropbox (`~/.dropbox/info.json` & `~/Dropbox`), `abraunegg/onedrive` (`~/OneDrive`, `~/OneDrive - *`), **Insync** (`~/Insync/...`), **Nextcloud** (`~/Nextcloud`), **pCloud** (`~/pCloudDrive`), **MEGA** (`~/MEGAsync`), active `rclone mount` / `google-drive-ocamlfuse` FUSE mounts (`/proc/mounts`), and **GNOME Online Accounts OneDrive (GNOME 46+) & WebDAV** under `/run/user/$UID/gvfs/` (Backups Pro automatically uses FUSE-safe verified writes on GVFS mounts).
- **Important GNOME Online Accounts Google Drive limitation:** GNOME's built-in `gvfs/google-drive:` mount exposes opaque Google Drive object IDs instead of real filenames and breaks atomic `.partial` → rename archive writes. Backups Pro detects it and blocks unsafe direct archive writes to `gvfs/google-drive:` — for Google Drive on Linux, use **Insync**, **`rclone mount --vfs-cache-mode writes`**, or Backups Pro's opt-in **Cloud Pull**.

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
| **Software & Security** | Per-machine `rclone`/`restic` security kill-switches, local version diagnostics, allowlisted upstream update checks, and distro-aware update commands (`winget` on Windows; `apt`/`dnf`/`pacman`/`zypper` + writable self-updates on Linux). |
| **Help & Guide** | Searchable offline reference synchronized with every feature, Windows/Linux setup guide, and CLI command. |
| **Support Project** | Independent open-source project details and optional **Buy Me a Coffee** support link (`buymeacoffee.com/lwytch`). |

> Press **`Ctrl+K`** anywhere to open the **Command Palette** for instant navigation, Full/Diff/Forced backups, Dry Run, **Sync Backups with Attached Drives**, pending delivery resume, retained log history, and Dark/Light theme switching.

---

## Core Capabilities

### Backup Formats & Encryption
- **Native AEAD `.tar.zst.bbx` (Default)**: Pure Node.js PAX `tar` + Zstd compression + memory-hard `scrypt`/`argon2id` + `AES-256-GCM` authenticated 64 KB chunks. Preserves POSIX permissions and symlinks even on exFAT drives, supports split volumes (e.g., 500 MB for iCloud Drive), and passes zero passphrases on CLI arguments.
- **7-Zip AEAD (`.7z.bbx`) & Classic 7-Zip (`.7z`)**: Optional 7-Zip compression wrapped in AEAD outer encryption (zero CLI password leak) or universal `.7z -mhe=on`.
- **Plain File Copy (Unencrypted)**: Writes a dated, readable folder (`files-*` or `diff-*`) directly onto Local, USB, or NAS drives (blocked on cloud sync folders), 100% SHA-256 verified before atomic publication, with resumable `.bb-resume-*` staging.
- **Restic (Opt-In)**: Encrypted deduplicated snapshots strictly for Local/USB/NAS (hard-blocked on desktop cloud sync folders and locked OFF by default).

### Full, Differential & Multi-Group 3-2-1 Compliance
- **Differential Mode**: Compares live scans against local Base Full baselines (`state/baselines/`), packs only added/modified files plus a `.backups-pro-diff.json` deletion record, protects referenced Base Full snapshots from retention pruning, and automatically merges Base Full + Differential + deletions during **Restore**.
- **Weekly Full + Daily Differential**: Configure a single daily job in **Automatic jobs**, choose your Full day (e.g., Sunday), and Backups Pro automatically runs a Base Full on that day and fast Differentials on the other 6 days (promoting automatically to Full if the PC was offline on the Full day).
- **Multi-Group 3-2-1**: Evaluates ≥3 copies, ≥2 media types, and ≥1 offsite copy independently for every enabled Source Group in the Dashboard's **Source Group Protection & 3-2-1 Breakdown** matrix.

### File Selection, Backup Coverage, Retention & Drive Sync
- **Shared File Selection**: Choose **All files**, **Development exclusions**, or **Custom exclusions** on Source Groups and Automatic Jobs and inspect exact counts via **Preview selected files**. Every snapshot records a local **Backup coverage** report in `catalog.db` (never leaked into destination manifests).
- **Live-Change Policy**: Under **Setup → Global Backup Safety Defaults**, choose **Ask my approval before publishing** (inspect live IDE/Git edits on Dashboard and click **Approve, Re-verify & Publish** in seconds), **Auto-reconcile up to limit**, or **Strict**. Genuine storage corruption always fails hard.
- **Customizable Retention**: Configure **Keep last N**, **Smart GFS**, **Keep for N days**, **Keep forever**, and optional **Max GB** per Destination, Source Group, or Automatic Job (precedence: Job → Source Group → Destination) for both encrypted archives and plain copies, with safe pre-backup excess pruning when disk space is tight.
- **Sync with Drives**: Manually deleted old backups on an external drive? Click **Sync with Drives** in **Backups** (`backups-pro backups sync`) to reconcile attached drives without touching detached USB history or hydrating cloud placeholders, then hide or purge dead catalog rows anytime.

### Multi-Machine Config Sync (Channel A & Channel B)
- **Shared (`profile.json`)**: Source Group names, backup formats & modes, exclusions, retention rules, automatic schedules, registered USB drive IDs, notifications, and safety defaults.
- **Local Only (`machine.json`)**: Machine-local folder paths (`C:\Path\To\Projects` on Windows vs `~/projects` on Linux), local cloud mount roots, staging drive, friendly machine name, and `rclone`/`restic` security gates.
- **Channel A — Drive & Cloud Config Vault (`.bbcfg`, on by default)**: Automatically writes AEAD-encrypted `_config/*.bbcfg` revisions alongside encrypted backups for 100% offline bare-metal recovery.
- **Channel B — Private Config & Fleet Git Repo (optional, off by default)**: Point to a **separate empty Private Git repo** (e.g., `backups-pro-config`). Auto-encrypts to `.bbcfg` on push with a hard `BBCF` pre-push guard blocking plaintext files, merges concurrent edits conflict-free by stable ID + timestamp + tombstones, and publishes per-machine Fleet backup & scheduled-job heartbeats to your Dashboard.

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
| Linux dock or Applications menu shows a generic gear/settings icon instead of the **`B`** logo | Electron on Wayland/X11 needs matching `desktopName` / `StartupWMClass=backups-pro` and an installed XDG hicolor icon. Run `bash scripts/install-linux-desktop.sh --clear-icon-cache` (installs `~/.local/share/icons/hicolor/256x256/apps/backups-pro.png`, updates `backups-pro.desktop`, and clears/rebuilds GTK, XDG, and KDE icon caches), stop any hidden tray instance (`pkill -f "Backups-Pro/packages/desktop" \|\| true`), and relaunch. If a pinned dock favorite still shows the old gear icon on GNOME Wayland, unpin and re-pin it (or log out & back in once); on GNOME X11 press `Alt+F2`, type `r`, and press Enter. |
| Desktop app still shows an older UI after `git pull` and `npm run build` | Closing the window hides Backups Pro to the system tray, and single-instance mode focuses that older running process on relaunch. Right-click the **`B`** tray icon → **Quit Backups Pro** (or on Linux run `pkill -f "Backups-Pro/packages/desktop" \|\| true` if the tray icon is hidden on GNOME), confirm `git log -n 1 --oneline` matches the latest commit, run `npm run build` (and `bash scripts/install-linux-desktop.sh` on Linux so the app menu points to this checkout), then launch again. |
| Linux `npm ci` fails with `EBADENGINE` (unsupported Node/npm version) | Linux distro repos often ship Node 18/20. Run `bash scripts/setup-linux.sh` — it automatically installs Node.js 22 LTS per-user via `nvm` (zero `sudo`), builds the workspace, configures the Electron sandbox, and installs the Applications menu launcher with Node 22 pinned in `PATH`. |
| Ubuntu 24.04+ / Linux fails to launch Electron (`chrome-sandbox` / `setuid_sandbox_host.cc`) | Ubuntu 23.10+/24.04+ restricts unprivileged user namespaces via AppArmor (`kernel.apparmor_restrict_unprivileged_userns=1`). Run `bash scripts/setup-linux.sh --fix-sandbox` to install a targeted `/etc/apparmor.d/backups-pro` profile (keeps Chromium's full sandbox active and survives future `npm ci` runs) or configure `chrome-sandbox` (`root:root 4755`) automatically on non-AppArmor hardened kernels. |
| Linux software update command failed (`7zip` not found or `rclone selfupdate` permission denied) | Backups Pro auto-detects `apt` (`7zip \|\| p7zip-full`), `dnf`, `pacman`, and `zypper`, and only runs `rclone selfupdate` / `restic self-update` when the binary is user-writable. Re-open **Software & Security** and click **Check installed versions & updates** to refresh your distro commands. |
| Backup paused with "Awaiting Live-Change Approval" | An open IDE, dev server, or GitHub Desktop modified file(s) mid-backup while 0 files were missing or corrupted. Inspect the changed file list on **Dashboard → Pending Approvals** and click **Approve, Re-verify & Publish** (finishes in seconds), or adjust the policy under **Setup → Global Backup Safety Defaults**. |
| Automatic job shows `Ready (Attention)` in orange | Hover the badge or read the inline yellow **Why this scheduled task needs attention** box on **Automatic jobs** (common causes: unsaved schedule drift or legacy console task), then click **Save & apply jobs**. |
| Deleted old backups manually on a USB drive still appear in Backups | Plug in the drive, open **Backups**, and click **Sync with Drives** (or `npm run cli -- backups sync`). Detached USB drives are safely skipped. Keep **Hide removed** checked or click **Purge Removed** to clear dead catalog rows. |
| Staging drive ran low on space during verification | Point **Setup → This Machine → Staging Folder** to a drive with more free space, clear leftover workspaces via **Dashboard → Staging Data**, or configure a tighter **Retention Policy** on **Destinations**. |
| Backup file count looks smaller than Windows Explorer folder count | Open **Backups → Backup coverage** to inspect whether **Development exclusions** (`node_modules`, `dist`, `build`, etc.) omitted dependency trees. Switch **File selection** to **All files** on **Sources & Git** or **Automatic jobs** if you want every dependency and build file included. |
| Channel B `Encrypt & Push` failed with pre-push guard error | Confirm your Channel B remote is a **separate empty Private Git repo** (not your app checkout) and contains no stray plaintext files outside `.bbcfg` bundles and standard GitHub boilerplate. |
| Linux notifications or keyring unavailable | Install `libsecret-tools` and `libnotify-bin` (Debian/Ubuntu), `libsecret libnotify` (Fedora/Arch), or `libsecret-tools libnotify-tools` (openSUSE). Without `secret-tool`, Backups Pro falls back to a `chmod 600` keyfile in `~/.config/backups-pro`. |

---

## Architecture

```text
Backups-Pro/
├── packages/
│   ├── core/          # @backups-pro/core: zero-dependency Node built-ins backup engine,
│   │                  # AEAD/7z/plain-copy/restic drivers, diff engine, SQLite catalog,
│   │                  # multi-group 3-2-1, retention, USB drive registry, cloud adapters,
│   │                  # config vault, fleet sync, OS scheduler, notifications
│   ├── cli/           # @backups-pro/cli: headless `backups-pro` CLI for terminals, Task Scheduler, systemd & cron
│   └── desktop/       # @backups-pro/desktop: Electron + React + TypeScript + Tailwind GUI & system tray app
├── docs/
│   ├── badges/        # Self-hosted README status badges (zero external proxy/Camo dependency)
│   └── screenshots/   # Hero banner & sanitized blank-config desktop screenshots
├── scripts/
│   ├── check-node-version.mjs   # Friendly Node.js >= 22.15.0 preflight check
│   ├── setup-linux.sh           # One-command Linux bootstrapper (Node 22 via nvm, Ubuntu/Linux Electron sandbox, app menu)
│   ├── check-repo-hygiene.mjs   # Zero-dependency secret, PII, file:// URL & version parity gate
│   ├── decrypt-bbx.mjs          # Standalone zero-dependency offline AEAD decryptor
│   ├── install-start-menu.ps1   # Per-user Windows Start Menu shortcut installer
│   ├── install-linux-desktop.sh # Per-user Linux Applications menu (.desktop) installer
│   ├── release-public.mjs       # Audited clean squashed release exporter
│   └── setup-hooks.mjs          # Installs `.githooks/pre-commit`
├── LICENSE            # GNU General Public License v3.0
├── SECURITY.md        # Security policy, threat model & responsible disclosure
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
npm run release:public -- --version v1.1.3   # Export clean squashed public snapshot
```

---

## Third-Party Software, External Tools & Trademarks

### Open-Source Dependencies
- **`@backups-pro/core` & `@backups-pro/cli`**: Zero external runtime npm packages — built exclusively on **Node.js** built-ins (`node:crypto`, `node:sqlite`, `node:zlib`, `node:fs`), licensed under the MIT License.
- **`@backups-pro/desktop`**: Uses permissive, GPLv3-compatible open-source libraries including **Electron** (MIT), **React & React DOM** (MIT), **Lucide Icons** (ISC), **Tailwind CSS** (MIT), **Vite** (MIT), and **TypeScript** (Apache-2.0). Full dependency license metadata is tracked in `package-lock.json` and preserved under each project's respective license.

### Separate External CLI Tools (Not Bundled)
Backups Pro does **not** bundle, statically link, or redistribute any of the following independent third-party projects. Each tool is optional (or user-installed for Git), remains governed solely by its own license, and is invoked strictly as a separate operating-system process when present and permitted by you:

| External Tool | License | Relationship to Backups Pro |
| :--- | :--- | :--- |
| **[Git](https://git-scm.com/)** | GNU GPLv2 | Separate user-installed CLI invoked read-only for repository health/`git fsck` and optional Channel B config sync. |
| **[7-Zip](https://www.7-zip.org/)** | GNU LGPLv2.1+ (with unRAR restriction) | Separate optional user-installed CLI invoked only if you choose `.7z.bbx` or `.7z` backup formats. |
| **[Rclone](https://rclone.org/)** | MIT License | Separate optional user-installed CLI, **locked OFF by default**, invoked only when explicitly enabled for pull-only **Cloud Pull**. |
| **[Restic](https://restic.net/)** | BSD-2-Clause License | Separate optional user-installed CLI, **locked OFF by default**, invoked only when explicitly enabled for Local/USB/NAS repositories. |
| **[nvm](https://github.com/nvm-sh/nvm)** | MIT License | Optional per-user Node Version Manager referenced by `scripts/setup-linux.sh` when a Linux host ships an older Node.js runtime. |

### Third-Party Trademarks & Non-Affiliation
**Backups Pro** is an independent open-source project and is **not affiliated with, endorsed by, sponsored by, or officially connected to** Google LLC (Google Drive), Microsoft Corporation (Windows, OneDrive), Apple Inc. (iCloud), Dropbox, Inc., Nord Security (NordLocker), GitHub, Inc., the Git project, 7-Zip / Igor Pavlov, Rclone, or Restic. All product names, service names, icons, and trademarks are the property of their respective owners and are used strictly for identification and interoperability. Backups Pro does not embed proprietary cloud vendor SDKs or store cloud OAuth tokens — cloud destinations operate strictly by writing locally encrypted archives to your existing desktop sync folders.

---

## License & Disclaimer of Liability

**Backups Pro** is free software licensed under the **GNU General Public License v3.0 (GPLv3)** — see [`LICENSE`](./LICENSE) for full terms.

**This program is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY; without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.** Always test restoring a critical archive into an empty verification folder using **Restore** or `scripts/decrypt-bbx.mjs` and store an offline copy of your Master Encryption Key before relying exclusively on any backup copy. In no event shall the authors or copyright holders be liable for any data loss, hardware failure, cloud service outage, or damages arising out of the use or inability to use this software.

---

<a id="release-notes"></a>
<details>
<summary><strong>Release Notes</strong></summary>

### Release v1.1.3 (2026-12-14)

- **Windows Taskbar, Start Menu `B` Icon & Notification Fix:** Switched Windows `BrowserWindow` and tray icon loading to `assets/backups-pro.ico`, bound Electron's Windows taskbar `AppUserModelID` (`BackupsPro.Desktop`) and icon via `mainWindow.setAppDetails(...)`, replaced Electron's built-in `new Notification()` on unpackaged Windows with a registry-backed `BackupsPro.Desktop` WinRT toast (`tray.displayBalloon` fallback) plus startup cleanup so notifications never recreate a conflicting `Electron.lnk` shortcut that hides `Backups Pro` in Windows 11 Start Menu, and updated `scripts/install-start-menu.ps1` to stamp `System.AppUserModel.ID`, register the toast AUMID, clean up stale `Electron.lnk`, and refresh Windows Shell.
- **Vite `CVE-2026-140097` Hardening & Electron Dev-Server Guards:** Raised `@backups-pro/desktop`'s Vite floor to `^6.4.6` (matching the locked patched `6.4.6` release), pinned `vite --host 127.0.0.1` with `server.fs.strict: true` and loopback `allowedHosts`, added strict loopback origin validation and navigation origin equality in Electron (`dev-server-guard.ts` + desktop unit tests), and removed silent dev-server fallback when `dist/index.html` is missing.
- **Automated Dependabot, Gitleaks & Dual-OS CI Standards:** Added `.github/dependabot.yml` (`github-actions` + `npm` workspaces), `.github/workflows/hygiene-and-gitleaks.yml` (full-history Gitleaks + repo hygiene gate), upgraded `.github/workflows/ci.yml` to dual-OS (`ubuntu-latest` + `windows-latest`) with Dependency Review on PRs, strengthened `.githooks/pre-commit`, `scripts/check-repo-hygiene.mjs`, `scripts/setup-hooks.mjs`, `scripts/release-public.mjs`, `.gitignore`, `.gitattributes`, and `SECURITY.md`, and added `REPO_MAP.md`, `docs/PUBLIC-OSS-FIREWALL.md`, `.github/copilot-instructions.md`, and PR/Issue templates.

### Release v1.1.2 (2026-12-08)

- **Linux Parity, GNOME Cloud Drives, `rclone`/`restic` Controls & Security Hardening:**
  - Fixed Linux tool & version detection across `git`, `7-Zip` (`p7zip-full` `[64]` banner parsing), `rclone`, and `restic` by resolving absolute binary paths across `PATH`, `~/.local/bin`, `/usr/local/bin`, `/usr/bin`, and `/snap/bin` (fixing Linux writable self-update detection, desktop launcher/`systemd` `PATH`, and `git/git` semantic tag sorting), plus per-card **Enable / Lock OFF** switches for `rclone`/`restic`, **Custom binary path** overrides in **Software & Security**, and a complete **Optional External Tools** guide in `README.md` & `Help & Guide`.
  - Added Linux cloud auto-detection for **GNOME Online Accounts (GVFS)** (`onedrive:`, `dav:`, and safety-guarded detection for `google-drive:` ID mounts), `fuse.rclone` / `google-drive-ocamlfuse` (`/proc/mounts`), Insync, Nextcloud, pCloud, and MEGA, plus FUSE-safe verified destination writes.
  - Standardized desktop layout spacing across all tabs, expanded **Support Project** cards to full content width, added an empty-state card to **Destinations**, and removed the redundant `Software & security` link inside the sidebar software status box.
  - Hardened security to **0 npm audit vulnerabilities** (upgraded Electron to `45.6.1`), restricted `bb:open-path` to directories only (`showItemInFolder` for files), blocked Electron popups & external renderer navigation, added tar extraction symlink-escape protection, and guarded `rclone`/`restic` against CLI flag injection.
- **Linux Dock & App-Menu `B` Logo Fix + Icon Cache Clear:** Aligned Wayland `app_id` / X11 `WM_CLASS` (`desktopName: "backups-pro.desktop"`, `CHROME_DESKTOP=backups-pro.desktop`, `--class=backups-pro`, `StartupWMClass=backups-pro`), updated `scripts/install-linux-desktop.sh` to install the 256×256 `B` logo into the XDG hicolor theme (`~/.local/share/icons/hicolor/256x256/apps/backups-pro.png`) with a `--clear-icon-cache` flag, and documented GNOME/KDE cache clearing in `README.md` and `Help & Guide`.
- **Updating After `git pull` Guide (Windows & Linux):** Added explicit update & tray-restart instructions (including stopping hidden background/tray instances on Linux GNOME with `pkill -f "Backups-Pro/packages/desktop"`) to `README.md` and `Help & Guide` so pulled updates always load the freshly built UI.
- **Dedicated Support Project Tab:** Added a dedicated **Support Project** sidebar tab (`SupportPage.tsx`) featuring a themed **Buy Me a Coffee** card (`buymeacoffee.com/lwytch`) with allowlisted `https:` browser opening across Windows and Linux.
- **Blank Fresh-Install Defaults (Zero Pre-Created Jobs or Folders):** Brand-new installs now start 100% blank (`sourceGroups: []`, `destinations: []`, `schedules: []`, `sourceBindings: {}`) with zero pre-created `Git Projects` source group, zero pre-created schedule, and zero pre-bound folder paths — plus clean empty-state cards on **Dashboard**, **Sources & Git**, and **Automatic jobs** — while leaving existing saved `profile.json` and `machine.json` configs completely untouched. Replaced remaining path examples across the UI and docs with generic placeholders (`C:\Path\To\Projects`, `~/projects`).
- **Automatic Ubuntu 24.04+ & Linux Electron Sandbox Setup:** Updated `scripts/setup-linux.sh` (plus standalone `--fix-sandbox` and `--remove-sandbox-profile` flags) to detect Linux kernels restricting unprivileged user namespaces and automatically install a targeted `/etc/apparmor.d/backups-pro` AppArmor 4.0 profile (keeping Chromium's full sandbox enabled and surviving future `npm ci` reinstalls) with an automatic `chrome-sandbox` (`root:root 4755`) fallback on non-AppArmor hardened kernels, plus clear remediation guidance in `packages/desktop/launch.mjs` if Electron fails to launch before sandbox setup.

### Release v1.1.1 (2026-12-07)

- **Cross-Platform Custom Desktop Title Bar (Windows & Linux):** Replaced the duplicate native title bar and default Electron menu bar (`File | Edit | View | Window | Help`) with a single unified frameless custom title bar (`frame: false`, `thickFrame: true`, `Menu.setApplicationMenu(null)`). Features a single **`B`** logo and active tab indicator, draggable header region, live job trace pill, Command Palette (`Ctrl+K`), Dark/Light theme toggle with native window background sync, and IPC-synchronized Minimize, Maximize/Restore, and Close-to-tray controls across Windows and Linux (X11 & Wayland).
- **Repaired README Top Badges & Release Notes Anchor:** Replaced flaky external `img.shields.io` badge URLs with 7 crisp self-hosted SVG badges under `docs/badges/` (zero external proxy/Camo or percent-encoding failures) and added an explicit `#release-notes` anchor so clicking the Release badge jumps straight to Release Notes.

### Release v1.1.0 (2026-12-06)

- **Backups Pro Rebrand, Single-`B` Brand Identity & GNU GPLv3 Governance:** Rebranded from Backup Bridge to **Backups Pro** (`@backups-pro/*`, `backups-pro` CLI, `%APPDATA%\BackupsPro`, `~/.config/backups-pro`), adopted the clean single-**`B`** icon tile matching sibling suite apps, switched to **GNU GPLv3** (`LICENSE`), added [`SECURITY.md`](./SECURITY.md) plus full third-party dependency/trademark disclaimers, and preserved seamless backward compatibility with existing `.bbx`/`.bbcfg` archives, OS credentials, drive markers, and legacy schedule cleanup.
- **End-to-End Linux Compatibility & Node 22 Bootstrap:** Added `scripts/setup-linux.sh` (auto-installs Node.js 22 LTS via per-user `nvm` when distro Node/npm triggers `EBADENGINE`, builds, and installs the Applications menu shortcut with Node 22 pinned in `PATH`), `scripts/check-node-version.mjs`, dynamic Linux package-manager detection (`apt` with `7zip || p7zip-full` fallback, `dnf`, `pacman`, `zypper`) plus binary-writability checks in **Software & Security**, `lsblk` parent-transport propagation for external USB drives, and `PATH`-pinned `systemd --user` services.
- **Dedicated Restore, Config Sync & Setup tabs:** Split the combined Restore & Vault page into three single-purpose tabs (**Restore**, **Config Sync** with full Channel A/B architecture guide and 4-step Windows + Linux walkthrough, and **Setup** housing Master Encryption Key, local Machine/Staging/Tray Auto-Start, OS Job Notifications, and Global Backup Safety Defaults).
- **Multi-Group 3-2-1 Compliance & Dashboard stats overhaul:** Evaluates 3-2-1 compliance independently for every enabled Source Group, displays the **Source Group Protection & 3-2-1 Breakdown** matrix and live stored backup volume on Dashboard, and surfaces explicit warning summaries and Backup Method badges across Dashboard and Backups.
- **Customizable Retention Policies & Attached-Drive Catalog Sync:** Added editable `Keep last N`, `Smart GFS`, `Keep for N days`, `Keep forever`, and `Max GB` retention rules across Destinations (with live Preview & Prune Now), Sources, and Automatic jobs for both encrypted archives and plain copies, plus **Sync with Drives**, **Hide removed**, and **Purge Removed** in Backups.
- **Differential Backups & Weekly Full + Daily Differential scheduling:** Added Differential (`_diff`) archives and plain folders with automatic Base Full protection and merged restore (`git fsck`), Weekly Full + Daily Diff schedules with a 7-day calendar strip, live OS drift detection, and silent Windows background runs (zero Command Prompt popups) traceable live in-app.
- **Shared File Selection, Backup Coverage & Live-Change Approvals:** Unified `All files` / `Development exclusions` / `Custom exclusions` controls with engine-backed previews, local Backup Coverage reports, Dashboard Pending Approvals for mid-run IDE/Git edits, and Staging Data cleanup.
- **Dedicated Cloud Pull, One-Click Tool Updates, Theme/Log Upgrades & Linux Shortcut:** Added dedicated **Cloud Pull** tab with per-machine `rclone`/`restic` kill-switches and `rclone-audit.jsonl`, one-click tool updates in **Software & Security**, full Light/Dark theme parity, byte-cursor retained log history, **Dropbox** support on Windows & Linux, per-user Linux desktop menu shortcut installer (`scripts/install-linux-desktop.sh`), and strengthened repo hygiene checks.

### Release v1.0.0 (2026-12-01)

- Initial cross-platform Windows & Linux release (`packages/core`, `packages/cli`, `packages/desktop`).
- Native AEAD `.tar.zst.bbx` streaming encryption (`scrypt` + `AES-256-GCM`, zero CLI password leaks, split volumes, standalone `scripts/decrypt-bbx.mjs`), 7-Zip AES-256, Plain File Copy, and opt-in External-Drive `restic`.
- Embedded SQLite provenance catalog, 3-tier USB drive identity registry, zero-OAuth multi-cloud sync adapters, Channel A/B encrypted `.bbcfg` config vault, read-only Git health & lock inspector, OS scheduler integration (Windows Task Scheduler + Linux `systemd --user` / `cron`), native OS toast notifications, Windows Start Menu shortcut installer, and Electron + React developer GUI.

</details>
