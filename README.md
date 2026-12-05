# Backup Bridge

Cross-platform (**Windows & Linux**) encrypted backup engine, headless CLI, and developer-grade desktop application for Git repositories, local folders, cloud sync drives, and external USB drives.

> **Security by design:** Backup Bridge is **strictly read-only** on your source Git repositories, stores **zero personal data, paths, or credentials inside this repository**, and keeps all runtime configuration, SQLite history, logs, and credentials strictly in OS AppData / XDG directories.

---

## Key Capabilities

- **Zero-CLI-Leak Encryption (AEAD Default + Multi-Format Engine)**
  - **Native AEAD `.tar.zst.bbx` (Default)**: PAX `tar` + `Zstd` compression streamed through memory-hard `scrypt`/`argon2id` + `AES-256-GCM` authenticated chunks (64 KB). Preserves Linux POSIX modes & symlinks, supports **split volumes** (e.g., 500 MB for iCloud Drive), never passes passphrases in CLI args, and includes a zero-dependency standalone decryptor ([`scripts/decrypt-bbx.mjs`](./scripts/decrypt-bbx.mjs)).
  - **7-Zip AES-256 (`-mhe=on` or `.7z.bbx`)**: Universal manual portability or 7-Zip compression wrapped in AEAD outer encryption.
  - **Deduplicated Incremental (`restic`)**: Fast deduplicated snapshots for External USB Drives & Local/NAS (hard-blocked inside desktop cloud sync folders to prevent sync corruption).
  - **Optional Git Bundle Supplement & Legacy Restore**: Supports encrypted `git bundle --all` supplements and restores legacy `.7z` / `.tar.aes` (`GPBK`) archives.
  - **Full & Differential Modes**: Supports self-contained Full snapshots as well as fast **Differential** snapshots (backing up only files added or modified since the last Base Full, with encrypted deletion metadata, retention protection so referenced Base Full archives are never pruned, and automatic Base Full + Diff merged restore).
  - **`keyId` Fingerprinting & Emergency Recovery Kit**: Instantly detects passphrase mismatches across multiple machines.

- **Multi-Cloud Sync + External USB Drive Identity + Opt-In Audited Cloud-to-Local Pull**
  - Auto-detects **Google Drive**, **OneDrive Personal**, **OneDrive for Business**, **Dropbox** (Windows & Linux), **iCloud Drive**, **NordLocker**, and **Custom / NAS** folders using your already-signed-in desktop apps (zero OAuth tokens stored in Backup Bridge for Local → Cloud).
  - **3-Tier External USB Drive Identity**: Tracks drives by Volume GUID/Serial + `<DriveRoot>\Backup-Bridge\.backup-bridge-drive.json` marker so Windows drive-letter swaps (`P:`, `E:`, `F:`) never break backups, and detached drives remain visible offline with overdue catch-up prompts.
  - **Cloud-to-Local Pull (`rclone`, Disabled by Default)**: Opt-in, pull-only streaming of cloud drives straight to external hard drives with `--backup-dir` versioning, **zero `C:` drive mirroring**, exact command previews, and a local `rclone-audit.jsonl` activity trail.

- **Multi-Machine Federated Fleet & Portable Encrypted Config Vault**
  - Differentiates **Origin Machine**, **Origin Drive**, **Source Group**, and **Stored Destinations** across unlimited Windows and Linux machines with conflict-free `_fleet/` heartbeats (including per-machine OS scheduled job status).
  - **Channel A — Destination Config Vault**: Automatically saves AEAD-encrypted `.bbcfg` config snapshots (last 5 revisions) to your cloud/external drives for offline recovery.
  - **Channel B — Optional Private Config & Fleet Git Repo**: Automatically encrypts on push / decrypts & merges conflict-free on pull (plaintext NEVER touches the Git working tree), giving instant zero-knowledge multi-machine sync and unified per-machine schedule visibility across Windows and Linux via your existing local `git` auth.

- **5-Layer Miss-Proof Scheduling, Resumable Jobs, Git Safety & Developer GUI**
  - **Headless CLI** (`packages/cli`) runs via Windows Task Scheduler (Daily + Logon + Workstation Unlock + Retry) and Linux `systemd --user` timers / `cron` without launching the GUI.
  - **Resumable Halfway Jobs**: Verified encrypted archives preserve a pending-delivery checkpoint (`backup-bridge resume`) if any destination fails/disconnects, and Plain File Copies reuse unchanged files from interrupted staging folders before final SHA-256 verification.
  - **Live External Schedule Inspector**: Reads real OS scheduler state (`LastTaskResult`, next run, broken paths, and legacy `GitProjectsSnapshotBackup` tasks).
  - **Git-in-Use & Lock Protection**: Detects active `.git/index.lock` / merge / rebase / open IDEs & GitHub Desktop, retries transient locks, verifies with `git fsck` (with per-repo diagnostic telemetry and Windows `core.longpaths=true`), and provides a read-only **Repositories Health** view.
  - **Developer-First Desktop GUI** (`packages/desktop`): Dark/light precision UI, searchable in-app **Help & Guide**, Command Palette (`Ctrl+K`), SVG cloud/drive logos, Windows & Linux tray auto-start, real-time terminal log drawer, and native Windows/Linux start/completion/warning/failure OS toasts.

---

## Architecture

```text
backup-bridge/
├── packages/
│   ├── core/          # Shared TypeScript engine, AEAD/7z/restic crypto, SQLite catalog,
│   │                  # drive registry, cloud adapters, fleet sync, OS scheduler, notifications
│   ├── cli/           # Headless Node.js CLI for terminals, Task Scheduler, systemd & cron
│   └── desktop/       # Electron + React + TypeScript + Tailwind developer GUI & system tray
├── scripts/
│   ├── check-repo-hygiene.mjs  # Local secret, PII, binary & multi-agent doc parity scanner
│   ├── decrypt-bbx.mjs         # Zero-dependency offline cross-platform AEAD decryptor
│   ├── release-public.mjs      # Audited clean squashed release exporter for open-source mirrors
│   ├── setup-hooks.mjs         # Configures `.githooks/pre-commit`
│   └── reset-and-rename.md     # Clean rename & orphan history reset instructions
├── AGENTS.md          # Canonical instructions (Codex, Gemini/Antigravity, Cursor, Claude)
├── CLAUDE.md          # Claude Code pointer
├── GEMINI.md          # Gemini / Antigravity pointer
├── .cursor/rules/     # Cursor / Grok Build always-on rules
├── .agents/skills/    # Shared skills (feature-commit, docs-and-agents-sync, security-audit)
└── config.example.json
```

---

## Requirements

- **Node.js `>= 22.15.0`** (uses built-in `node:sqlite`, `node:crypto`, `node:zlib` — zero native C++ `node-gyp` dependencies!)
- **Git** (for `git fsck` verification, read-only repo health, and optional private config repo sync)
- **Optional tools** (auto-detected if installed):
  - **7-Zip** (`7z`) for `.7z` / `.7z.bbx` archive mode
  - **Restic** (`restic`) for External-Drive deduplicated repositories
  - **Rclone** (`rclone`) for Cloud-to-Local Pull jobs

---

## Quick Start

From the repository root, run the following on first setup. The desktop and CLI share the same settings.

```bash
npm ci
npm run setup:hooks
npm start
```

Use `npm start` for later launches. It builds the engine, CLI, and desktop window. For live renderer edits, use `npm run dev:desktop`.

On Windows, run `.\scripts\install-start-menu.ps1` in PowerShell after building to add **Backup Bridge** to Start. Run the script again if you move the checkout. Closing the window hides it in the system tray. Open it again from Start or the tray.

Desktop backups run in a separate background process. You can quit and reopen the desktop app during a backup. The Dashboard shows the folder being scanned, file and byte counts, and the time of the last update. Open **Terminal Output & Structured Logs** and choose **Follow latest run** to watch scanning, packing, compression, encryption, verification, and delivery. Logs are kept in the local state directory under `logs`. For status from a terminal, run `npm run cli -- status`. If the backup process exits early, the Dashboard and run history show which stage was interrupted.

1. In **Sources**, review the folders bound to **Git Projects**. Bind the folder(s) you want to protect on this machine. For a small first backup, replace that binding with one folder.
2. In **Destinations**, add a detected drive or choose **Custom Local / NAS** and select its folder. Choose a location outside your source folder.
3. In **Restore & Vault**, set your master passphrase if needed and keep an offline copy. You need it to restore on another machine.
4. On the **Dashboard**, select **Dry Run**, then **Back Up Now**. Check the copy in **Backups** and try restoring it to an empty folder. When ready for automatic runs, use `npm run cli -- schedule sync` from this checkout and confirm with `npm run cli -- schedule inspect`.

### Backup formats, modes, and presets

In **Sources & Git**, choose a backup method, mode (**Full** or **Differential** with configurable auto-full refresh interval), exclusions toggle, and target destinations for each source group — both when creating a new group and when editing existing groups, with one-click **Run Full** and **Run Diff** actions. The native encrypted format is the default. For encrypted archives, **Fast** uses low compression, **Balanced** uses standard compression, and **Thorough** checks every archive by restoring it. The profile can also require a full check for all runs.

**Differential mode** compares each scan against the machine's saved Base Full baseline index and packs only newly added or modified files (plus an encrypted `.backup-bridge-diff.json` record of deletions). If no Base Full exists yet or the Base Full exceeds the configured interval (default 7 days), Backup Bridge automatically creates a fresh Base Full first. Retention pruning refuses to delete any Base Full archive still referenced by a kept Differential snapshot, and **Restore...** automatically merges the Base Full + Differential archives and applies deletions cleanly.

**Plain file copy (unencrypted)** writes a dated folder (`files-*` or `diff-*` in differential mode) to local, USB or NAS storage. The engine applies your selection rules, verifies the copied tree against the scan, publishes the folder only after verification, and applies your configured retention policy (protecting Base Full folders needed by kept Differentials). Select **Open verified folder** in **Backups** to browse or recover individual files.

### Retention policies & syncing backup history with attached drives

Configure how many backups to keep in **Destinations** (per drive/cloud), override per **Source Group**, or override per **Automatic job** (precedence: **Job → Source Group → Destination**). Choose **Keep last N backups**, **Smart GFS** (editable Daily / Weekly / Monthly), **Keep for N days**, or **Keep forever**, plus an optional **Max GB** cap. Retention applies automatically to both encrypted archives and plain-copy folders after each verified backup, safely pre-prunes excess copies beyond policy if disk space is tight, and always protects at least 1 newest backup plus every Base Full referenced by kept Differentials. Use **Preview Retention Cleanup** on any attached destination to inspect and prune immediately.

If you manually delete old backups on a drive, click **Sync with Drives** in **Backups** (or run `backup-bridge backups sync`). It inspects only currently attached drives (strictly preserving detached USB drive history and never hydrating cloud placeholders), marks missing copies as `REMOVED`, hides removed-only history via **Hide removed**, and lets you clear dead catalog rows with **Purge Removed** (without touching any files on disk).

**Sources & Git** and **Automatic jobs** share a **File selection** control. **All files** includes regular and hidden files, dependencies and build outputs with exclusion lists inactive. **Development exclusions** omits matching standard trees such as `node_modules`, `build`, `bin`, and `target`, plus additional custom names. **Custom exclusions only** applies your own folder and filename rules. Jobs can inherit each source group's selection or override it independently of format and Full/Differential strategy. Plain copies without a saved preference default to all files. **Full** means all selected files.

**Preview selected files** uses the same engine for manual groups, job drafts and actual scheduled runs. It reports counts, exclusions, unreadable entries, folders, effective method/mode and destinations. A manual preview saves the group selection. A job preview evaluates unsaved settings and today's strategy without registering a job. **Save & apply jobs** activates automatic-job changes. Custom lists accept one name or `*.extension` pattern per line. Names match at every depth; paths and recursive globs are unsupported. Requirements and lock files can help reinstall packages, but local edits, missing versions and generated assets can still make dependency/build folders important to back up.

**Backups → Backup coverage** records selected file, folder and link counts, unreadable entries, exclusion rules and omitted path samples locally. Runs with applied exclusions finish with a warning. Folder exclusion counts cover entire omitted trees, whose descendant files are absent from the selected count. Links are counted separately and their targets are not traversed. Differential snapshots show their source coverage alongside their delta file count. Older snapshots show that a coverage report was not recorded. A daily skip is invalidated when source paths or exclusion settings change.

### Automatic jobs and notifications

In **Automatic jobs**, choose each job's **Backup Strategy** (including **Weekly Full + Daily Differential** with selectable Full day and 7-day preview, or Inherit / Always Full / Always Differential), optional **Backup Method** override, source groups (inheriting each group's destinations, with an optional collapsed Advanced destination override), time, catch-up triggers, and runtime limit. **Save & apply jobs** registers enabled jobs with the operating system and removes paused or deleted registrations. Each card displays live OS registration details (exact registered trigger, decoded Windows exit codes, and inline explanations for any `Attention` status). On Windows, registered jobs launch silently in the background via a hidden `wscript.exe` wrapper (no visible Command Prompt popup) while you are signed in, even with the desktop app closed, and can be traced live in the desktop app via the Top Bar live status pill and **Watch Live Log** button. **Start Backup Bridge in the tray when I sign in to Windows** controls the desktop window separately.

Choose alerts for starts, completions, warnings, and failures. Interrupted workers appear in the run history when the app next detects their exit. The dashboard and local logs report the failing stage. When archive content differs from the scan, the local log includes counts and examples.

### Software, security gates, and Cloud Pull

- **Cloud Pull** has its own dedicated sidebar section (separate from outbound **Destinations**) for opt-in, pull-only `rclone` Cloud → External Drive transfers with zero `C:` drive mirroring, `--backup-dir` versioning, exact command previews, and the `rclone-audit.jsonl` activity trail.
- **Software & Security** manages per-machine `rclone`/`restic` kill-switches (locked OFF by default), compares installed versions of Git, 7-Zip, rclone, and restic against allowlisted upstream releases, and supports one-click **Update / Install** via official `winget` package IDs on Windows (or self-update / copyable commands on Linux) without ever unlocking security switches.

### Appearance, software status and logs

The Sun/Moon control applies Light or Dark appearance throughout the desktop and saves the choice locally. The lower-left status pane shows versions for Desktop Node, Backup Node, Git, 7-Zip, rclone and restic. Desktop Node is embedded in Electron, while Backup Node runs workers and scheduled CLI jobs. Ready, Disabled and Unavailable states are labelled consistently. Open **Software & security** for tool controls and upstream update checks.

The terminal drawer retains pages already loaded while new output arrives. **Load earlier entries** retrieves the beginning of a long log, **Follow latest output** returns to the live end, and **Open full log** opens its saved file. The file selector includes all retained local logs. Treat logs as private material because they can contain source paths and filenames.

**Ctrl+K** opens the command palette. Up/Down selects a command, Enter runs it and Escape closes it. Navigation commands use the sidebar navigation list. Direct actions include default, Full and Differential backups, forced snapshots, selection preview, pending-delivery resume, refresh, terminal history and theme switching.

### Private use and Git

The application runs entirely from a local checkout. Use `main` for the working version and optional feature branches for changes you want to review. To host the source privately, point `origin` at an empty **private** GitHub repository and push `main` normally. An existing checkout with the app committed can skip the history-reset guide.

On Windows the app keeps your settings in `%APPDATA%\BackupBridge\profile.json` and `machine.json`, and its catalog and logs in `%LOCALAPPDATA%\BackupBridge`. Moving the checkout on the same machine preserves those settings. `config.example.json` is a reference. By default the app writes encrypted settings snapshots under `_config` on backup destinations. The **Private Config Git Repo** option is off initially. Enable it only if you want to sync configuration across machines, using a separate private repository for that purpose.

### Headless CLI Reference

| Command | Description |
| :--- | :--- |
| `backup-bridge run [--group <id>] [--format <fmt>] [--mode full\|differential] [--destinations <ids>] [--force] [--scheduled]` | Run verified backup (Full or Differential, with optional format/destination overrides) & distribute to destinations |
| `backup-bridge dry-run [--group <id>] [--format <fmt>] [--mode full\|differential] [--destinations <ids>]` | Preview files, differential delta counts, exclusions, Git locks, sizes, and destinations without writing |
| `backup-bridge resume [--id <checkpointId>]` | Resume copying an already-verified pending archive to remaining destinations |
| `backup-bridge approvals list \| approve <id> \| discard <id>` | Review, re-verify & publish, or discard jobs paused for live-changed file approval |
| `backup-bridge staging list [--sizes] \| clear [--all \| --path <p>]` | Inspect and safely clear leftover local staging or destination `.bb-resume-*` folders |
| `backup-bridge status` | Show last run health, 3-2-1 compliance, and overdue alerts |
| `backup-bridge backups list [--machine <name>] \| sync [--purge] \| prune [--dest <id>] [--dry-run]` | List snapshots, reconcile catalog against attached drives, or preview/apply retention pruning |
| `backup-bridge restore --archive <path> --dest <newDir> [--only <subpath>]` | Safely decrypt, verify hashes + `git fsck`, and restore into a new folder |
| `backup-bridge verify --archive <path>` | Cryptographically verify an encrypted `.bbx` / `.7z` snapshot |
| `backup-bridge passphrase set \| status \| recovery-kit` | Manage OS-stored passphrase & export printable offline recovery sheet |
| `backup-bridge drives list \| register <root> --name <label>` | Manage 3-tier USB drive identity registry |
| `backup-bridge destinations detect \| test` | Auto-detect & verify Google Drive, OneDrive, Dropbox, iCloud, NordLocker, USB |
| `backup-bridge repos health` | Read-only Git repo status (branch, dirty, unpushed, active locks, `fsck`) |
| `backup-bridge schedule inspect \| sync \| test \| remove-legacy` | Inspect/repair live Windows Task Scheduler or Linux `systemd`/`cron` |
| `backup-bridge config sync --push \| --pull \| restore --from <path>` | Sync or restore encrypted `.bbcfg` setup (Drive Vault or Private Config Git Repo) |
| `backup-bridge fleet` | Display multi-machine fleet & per-machine scheduled job status across Windows & Linux |
| `backup-bridge cloud-pull run [--job <id>] \| remotes \| audit` | Opt-in audited one-way cloud pull via `rclone` with `--backup-dir` versioning |

---

## Standalone Offline Recovery (No App Required)

If you ever need to decrypt a `.bbx` or `.bbcfg` file on a machine without installing Backup Bridge:

```bash
node scripts/decrypt-bbx.mjs path/to/backup.tar.zst.bbx restored.tar.zst
```

---

## Open-Source Readiness & Zero Paid GitHub Features

- All runtime files live in `%APPDATA%\BackupBridge` / `%LOCALAPPDATA%\BackupBridge` (Windows) or `~/.config/backup-bridge` / `~/.local/state/backup-bridge` (Linux).
- `.githooks/pre-commit` and `npm run verify:hygiene` block secrets, personal paths, emails, runtime configs, SQLite databases, and archive binaries from ever entering Git.
- GitHub Free private repos cost **\$0.00/month**; `.github/workflows/ci.yml` runs lightweight `ubuntu-latest` checks only on PR / manual dispatch.
- Run `npm run release:public -- --version v1.0.0` anytime to audit and export a clean, squashed snapshot for a public open-source mirror.
- See [`scripts/reset-and-rename.md`](./scripts/reset-and-rename.md) for the exact step-by-step clean rename & orphan history reset procedure.
