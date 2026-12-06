# Backup Bridge

**Cross-platform (Windows & Linux) encrypted backup engine, headless CLI, and developer desktop application** for Git repositories, local folders, cloud sync drives, and external USB drives.

[![Platform: Windows & Linux](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-0ea5e9)](#installation--shortcuts-windows-vs-linux)
[![Node.js >= 22.15](https://img.shields.io/badge/node-%3E%3D22.15.0-22c55e)](#requirements)
[![Encryption: AES-256-GCM AEAD](https://img.shields.io/badge/encryption-scrypt%20%2B%20AES--256--GCM-10b981)](#backup-formats--encryption)
[![Zero Native Addons](https://img.shields.io/badge/native%20C%2B%2B%20deps-none-8b5cf6)](#architecture)

> **Security & Privacy by Design:** Backup Bridge is **strictly read-only** on source Git repositories, uses pure Node.js built-ins (`node:crypto`, `node:sqlite`, `node:zlib`) with zero native C++ build toolchains, stores **zero secrets, personal paths, or runtime data inside this repository**, and keeps all configuration, SQLite history, logs, and OS keyring credentials strictly in OS AppData / XDG directories.

![Backup Bridge Dashboard — Fresh Blank Configuration](./docs/screenshots/dashboard.png)

---

## Highlights

- **Zero-CLI-Leak Authenticated Encryption**: Native **AEAD `.tar.zst.bbx`** default (PAX `tar` + `Zstd` + memory-hard `scrypt`/`argon2id` + 64 KB `AES-256-GCM` chunks) with zero passphrases on CLI arguments, split-volume support (e.g., 500 MB for iCloud Drive), `keyId` fingerprinting, and a zero-dependency standalone decryptor ([`scripts/decrypt-bbx.mjs`](./scripts/decrypt-bbx.mjs)). Also supports **7-Zip AEAD (`.7z.bbx`)**, classic **7-Zip (`.7z`)**, verified resumable **Plain File Copy** (Local/USB/NAS), and opt-in **`restic`** (Local/USB/NAS only — hard-blocked inside desktop cloud sync folders).
- **Full, Differential & Weekly Full + Daily Diff**: Self-contained Full snapshots plus fast Differential backups (changed/added files + deletion records), automatic Base Full protection during retention pruning, and one-click auto-merged Base Full + Differential restores verified with `git fsck`.
- **Multi-Group 3-2-1 Compliance & Fleet Visibility**: Evaluates the 3-2-1 backup rule (≥3 copies, ≥2 media types, ≥1 offsite copy) independently for every enabled Source Group, and tracks backup & scheduled-job health across unlimited Windows and Linux machines.
- **3-Tier External USB Drive Identity**: Anchors USB drives via Volume GUID/Serial + `.backup-bridge-drive.json` marker so Windows drive-letter swaps (`D:`, `E:`, `P:`) and Linux `/media` vs `/run/media` mount changes never break backups, while detached drives remain visible offline.
- **Zero-OAuth Multi-Cloud Sync + Opt-In Audited Cloud Pull**: Writes immutable encrypted archives through your existing desktop sync clients (**Google Drive**, **OneDrive Personal/Business** with placeholder safety, **Dropbox** on Windows & Linux, **iCloud Drive**, **NordLocker**, **Custom/NAS**). Optional one-way **Cloud-to-Local Pull** streams cloud files directly onto an external drive via `rclone` with `--backup-dir` versioning, zero `C:` drive mirroring, and an explicit per-machine security gate + audit trail (`logs/rclone-audit.jsonl`).
- **Customizable Retention & Attached-Drive Catalog Sync**: Configure **Keep last N**, **Smart GFS**, **Keep for N days**, **Keep forever**, and **Max GB** caps per Destination, Source Group, or Automatic Job (for both archives and plain copies), plus **Sync with Drives** to reconcile manually deleted backups without touching detached drive history.
- **Silent Headless Scheduling & Live Tracing**: Runs headlessly via **Windows Task Scheduler** (hidden `wscript.exe` launcher — zero Command Prompt popups) and **Linux `systemd --user` timers / `cron`**, live-traceable inside the desktop app with native Windows/Linux OS popups.

---

## Screenshots (Fresh Blank Configuration)

<details open>
<summary><strong>Sources &amp; Git</strong> — Source Groups, Backup Method, Full/Diff Mode, File Selection &amp; Read-Only Git Health</summary>

![Sources and Git page](./docs/screenshots/sources.png)
</details>

<details>
<summary><strong>Automatic Jobs</strong> — Weekly Full + Daily Differential 7-Day Plan, Group Selection, File &amp; Retention Overrides</summary>

![Automatic jobs page](./docs/screenshots/schedules.png)
</details>

<details>
<summary><strong>Config Sync</strong> — Channel A (Drive/Cloud Vault) &amp; Channel B (Private Config &amp; Fleet Git Repo) with Architecture Guide</summary>

![Config Sync page](./docs/screenshots/config-sync.png)
</details>

<details>
<summary><strong>Setup</strong> — Master Encryption Key, Local Machine Identity &amp; Staging, OS Notifications &amp; Global Safety Defaults</summary>

![Setup page](./docs/screenshots/setup.png)
</details>

---

## Requirements

- **Node.js `>= 22.15.0`** (uses built-in `node:sqlite`, `node:crypto`, `node:zlib` — no Python or C++ compiler required)
- **Git** (read-only repository health, `git fsck` verification, and optional Private Config Git Repo sync)
- **Optional external tools** (auto-detected if installed; managed and updated in **Software & Security**):
  - **7-Zip** (`7z`) — only needed for `.7z.bbx` or `.7z` archive formats
  - **Rclone** (`rclone`) — locked OFF by default; only needed for opt-in **Cloud Pull**
  - **Restic** (`restic`) — locked OFF by default; only needed for opt-in Local/USB deduplicated repositories

---

## Installation & Shortcuts (Windows vs Linux)

Backup Bridge runs identically across **Windows 10/11** and **Linux (Ubuntu, Debian, Fedora, Arch, etc.)**. Both the desktop app and headless CLI share the same settings and SQLite catalog.

### Windows (PowerShell)

```powershell
git clone https://github.com/<owner>/backup-bridge.git
cd backup-bridge

npm ci
npm run setup:hooks
npm start

# Optional: add Backup Bridge to your per-user Windows Start Menu
.\scripts\install-start-menu.ps1
```

> Re-run `.\scripts\install-start-menu.ps1` if you move the repository checkout. Enable **Start Backup Bridge in the tray when I sign in to Windows** under **Setup → This Machine** to start minimized in the system tray automatically.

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

# Optional: add Backup Bridge to your Linux Applications menu (~/.local/share/applications/)
bash scripts/install-linux-desktop.sh
# To remove later: bash scripts/install-linux-desktop.sh --uninstall
```

> Enable **Start Backup Bridge in the tray when I sign in to Linux** under **Setup → This Machine** to register `~/.config/autostart/backup-bridge.desktop`. Headless scheduled backups run independently via `systemd --user` timers (with `Persistent=true` catch-up) or `cron`.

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

## First-Run Walkthrough

1. **Setup**: Create your offline **Master Encryption Key** (store a copy safely offline or export the **Offline Recovery Kit**), confirm your local **Machine Name** & **Staging Folder**, and review **OS Job Notifications** and **Global Backup Safety Defaults**.
2. **Sources & Git**: Bind your local folders (e.g. `C:\Path\To\Projects` or `~/projects`), choose your **Backup method**, **Backup mode** (Full or Differential), **File selection** (All files, Development exclusions, or Custom exclusions), and click **Preview selected files**.
3. **Destinations**: Click **Auto-Detect Cloud & Drives** or **Register USB Drive** to add destinations outside your source tree and customize each destination's **Retention policy**.
4. **Dashboard**: Run **Dry Run**, then **Back Up Now** (or **Diff Backup**). Inspect the resulting snapshot in **Backups**, verify it, and test a safe restore into a fresh empty folder via **Restore**.
5. **Automatic jobs**: Configure a **Weekly Full + Daily Differential** schedule (or custom cadence) and click **Save & apply jobs** to register it silently with your OS scheduler.

---

## Desktop Navigation Guide

| Tab | Purpose |
| :--- | :--- |
| **Dashboard** | Top health hero, multi-group **3-2-1 Compliance & Protection Breakdown**, Full/Diff snapshot & stored size stats, Pending Approvals, Staging cleanup, Multi-Machine Fleet Status, Destinations overview, and Recent Runs. |
| **Backups** | Complete provenance ledger (Origin Machine → Source Group → Stored Destinations), local **Backup coverage** reports, **Sync with Drives**, **Hide removed**, and **Purge Removed**. |
| **Restore** | Dedicated **Safe Verified Restore Wizard** (never overwrites live sources, supports TOC content browsing, single-repo selective restore, and automatic Base Full + Differential merge with `git fsck`). |
| **Sources & Git** | Manage Source Groups (method, mode, file selection, group retention override, multi-select destinations, per-machine folder bindings) + **Read-Only Git Repository Health & Lock Inspector**. |
| **Destinations** | Configure outbound cloud sync drives, register/anchor external USB drives, and set per-destination **Retention Policies** with **Preview Retention Cleanup** & **Prune Now**. |
| **Cloud Pull** | Opt-in, pull-only `rclone` Cloud → External Drive transfers with `--backup-dir` versioning, zero `C:` mirroring, command preview, and `rclone-audit.jsonl` trail. |
| **Automatic jobs** | Configure silent OS schedules (Weekly Full + Daily Diff 7-day plan, group/file/retention overrides) and verify live OS Task Scheduler / `systemd` / `cron` registrations. |
| **Config Sync** | **Channel A** (Drive/Cloud `.bbcfg` Config Vault) & **Channel B** (separate Private Config & Fleet Git Repo) with granular auto-sync controls and architecture guide. |
| **Setup** | **Master Encryption Key** + Offline Recovery Kit, **This Machine** (Friendly Name, Staging Folder, Tray Sign-In Auto-Start), **OS Job Notifications**, and **Global Backup Safety Defaults**. |
| **Software & Security** | Per-machine `rclone`/`restic` security kill-switches, local version diagnostics, allowlisted upstream update checks, and one-click updates (`winget` on Windows; self-update/CLI commands on Linux). |
| **Help & Guide** | Searchable offline reference synchronized with every feature, OS guide, and CLI command. |

> Press **`Ctrl+K`** anywhere to open the **Command Palette** for instant navigation, Full/Diff/Forced backups, Dry Run, **Sync Backups with Attached Drives**, pending delivery resume, log history, and Dark/Light theme switching.

---

## How Multi-Machine Config Sync Works

Backup Bridge keeps your backup configuration portable across unlimited Windows and Linux machines while keeping machine-local paths separate and **never storing plaintext settings or secrets in Git or cloud folders**:

- **Shared (`profile.json` — synced):** Source Group names, backup methods & modes, file exclusions, retention policies, automatic schedules, registered USB drive IDs, cloud destination metadata, notification preferences, and global safety defaults.
- **Local Only (`machine.json` — stays on each PC):** Local folder bindings (`C:\Path\To\Projects` on Windows vs `~/projects` on Linux), local cloud mount folders, staging drive path, friendly machine name, and `rclone`/`restic` security kill-switches.
- **Channel A — Drive & Cloud Config Vault (`.bbcfg`, on by default):** Automatically writes AEAD-encrypted `_config/*.bbcfg` snapshots alongside delivered encrypted archives (keeping the last 5 revisions by default). Works 100% offline with zero Git account — ideal for bare-metal recovery straight from a USB drive.
- **Channel B — Private Config & Fleet Git Repo (optional, off by default):** Point to a **separate empty private Git repository** (e.g., `backup-bridge-config` — never your application source repo). Backup Bridge encrypts `.bbcfg` locally before pushing, enforces a hard pre-push `BBCF` magic-header guard blocking any unexpected plaintext file, merges simultaneous edits conflict-free by stable ID + timestamp + deletion tombstones, and publishes per-machine encrypted Fleet backup & scheduled-job heartbeats (`fleet/*.status.bbcfg`) onto the Dashboard.

---

## Backup Formats, Selection, Retention & Safety

### Backup Formats & Encryption
- **Native AEAD `.tar.zst.bbx` (Default)**: Pure Node.js PAX `tar` + Zstd compression + memory-hard `scrypt`/`argon2id` + `AES-256-GCM` authenticated 64 KB chunks. Preserves POSIX permissions and symlinks even on exFAT drives and supports split volumes.
- **7-Zip AEAD (`.7z.bbx`) & Classic 7-Zip (`.7z`)**: Optional 7-Zip compression wrapped in AEAD outer encryption (zero CLI password exposure) or universal `.7z -mhe=on`.
- **Plain File Copy (Unencrypted)**: Writes a dated, readable folder (`files-*` or `diff-*`) directly onto Local, USB, or NAS drives (blocked on cloud sync folders), 100% SHA-256 verified before atomic publication, with resumable `.bb-resume-*` staging.
- **Restic (Opt-In)**: Encrypted deduplicated snapshots strictly for Local/USB/NAS (hard-blocked on desktop cloud sync folders and locked OFF by default).

### File Selection, Live-Change Protection & Verification
- **Shared File Selection**: Choose **All files**, **Development exclusions** (`node_modules`, `dist`, `build`, `target`, `.venv`, etc.), or **Custom exclusions** on Source Groups and Automatic Jobs, and verify exact counts with **Preview selected files**. Every snapshot records a local **Backup coverage** report in `catalog.db` (never leaked into destination manifests).
- **Live-Change Policy**: Under **Setup → Global Backup Safety Defaults**, choose **Ask my approval before publishing** (holds clean staged backups with live IDE/Git edits on Dashboard so you can inspect changed files and click **Approve, Re-verify & Publish** in seconds), **Auto-reconcile up to limit**, or **Strict**. Genuine storage corruption always fails hard.
- **Retention Policies**: Configure **Keep last N**, **Smart GFS** (editable Daily/Weekly/Monthly), **Keep for N days**, **Keep forever**, and optional **Max GB** caps per Destination, Source Group, or Automatic Job (precedence: Job → Source Group → Destination). Always preserves at least 1 newest backup plus every Base Full referenced by kept Differentials.

---

## Headless CLI Reference

Run commands directly from any terminal, Windows Task Scheduler, Linux `systemd`, or `cron`:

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

---

## Standalone Offline Recovery (No App Required)

Decrypt any `.tar.zst.bbx`, `.7z.bbx`, or `.bbcfg` file on any Windows, Linux, or macOS machine using only Node.js (`>= 22.15.0`):

```bash
node scripts/decrypt-bbx.mjs path/to/backup.tar.zst.bbx restored.tar.zst
```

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
├── docs/screenshots/  # Sanitized blank-config desktop screenshots
├── scripts/
│   ├── check-repo-hygiene.mjs   # Zero-dependency secret, PII, file:// URL & doc-parity gate
│   ├── decrypt-bbx.mjs          # Standalone zero-dependency offline AEAD decryptor
│   ├── install-start-menu.ps1   # Per-user Windows Start Menu shortcut installer
│   ├── install-linux-desktop.sh # Per-user Linux Applications menu (.desktop) installer
│   ├── release-public.mjs       # Audited clean squashed release exporter
│   └── setup-hooks.mjs          # Installs `.githooks/pre-commit`
├── AGENTS.md          # Canonical agent rules (Claude, Codex, Cursor, Gemini)
├── CHANGELOG.md       # Keep a Changelog history
└── config.example.json
```

---

## Development & Verification

```bash
npm run verify:hygiene   # Scan for secrets, PII, local file:// URLs, runtime files & doc parity
npm run typecheck        # Strict TypeScript check across core, cli, and desktop
npm run test             # Run unit & integration test suites (isolated in os.tmpdir())
npm run build            # Build core, cli, and desktop bundles
npm run verify:all       # Full gate: hygiene + typecheck + test + build
npm run dev:desktop      # Launch Electron + Vite with hot reload
npm run release:public -- --version v1.0.0   # Export clean squashed public snapshot
```

> **Public Release Hygiene:** `.githooks/pre-commit` and `npm run verify:hygiene` prevent secrets, personal user paths, local `file://` URLs, personal emails, runtime configs, SQLite databases, and encrypted archives from entering Git. See [`scripts/reset-and-rename.md`](./scripts/reset-and-rename.md) or run `npm run release:public` if you want a clean single-commit public release export.
