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
  - **`keyId` Fingerprinting & Emergency Recovery Kit**: Instantly detects passphrase mismatches across multiple machines.

- **Multi-Cloud Sync + External USB Drive Identity + Cloud-to-Local Pull**
  - Auto-detects **Google Drive**, **OneDrive Personal**, **OneDrive for Business**, **iCloud Drive**, **NordLocker**, and **Custom / NAS** folders using your already-signed-in desktop apps (zero OAuth tokens stored in Backup Bridge for Local → Cloud).
  - **3-Tier External USB Drive Identity**: Tracks drives by Volume GUID/Serial + `<DriveRoot>\Backup-Bridge\.backup-bridge-drive.json` marker so Windows drive-letter swaps (`P:`, `E:`, `F:`) never break backups, and detached drives remain visible offline with overdue catch-up prompts.
  - **Cloud-to-Local Pull (`rclone`)**: Stream cloud drives directly to external hard drives with `--backup-dir` versioning and **zero `C:` drive mirroring**.

- **3-Machine Federated Fleet & Portable Encrypted Config Vault**
  - Differentiates **Origin Machine**, **Origin Drive**, **Source Group**, and **Stored Destinations** across segregated Windows and Linux machines with conflict-free `_fleet/` heartbeats.
  - **Channel A — Destination Config Vault**: Automatically saves AEAD-encrypted `.bbcfg` config snapshots (last 5 revisions) to your cloud/external drives for offline recovery.
  - **Channel B — Optional Private Config & Fleet Git Repo**: Automatically encrypts on push / decrypts on pull (plaintext NEVER touches the Git working tree), giving instant zero-knowledge 3-machine sync across Windows and Linux via your existing local `git` auth.

- **5-Layer Miss-Proof Scheduling, Git Safety & Developer GUI**
  - **Headless CLI** (`packages/cli`) runs via Windows Task Scheduler (Daily + Logon + Workstation Unlock + Retry) and Linux `systemd --user` timers / `cron` without launching the GUI.
  - **Live External Schedule Inspector**: Reads real OS scheduler state (`LastTaskResult`, next run, broken paths, and legacy `GitProjectsSnapshotBackup` tasks).
  - **Git-in-Use & Lock Protection**: Detects active `.git/index.lock` / merge / rebase / open IDE workspaces, retries transient locks, verifies with `git fsck`, and provides a read-only **Repositories Health** view.
  - **Developer-First Desktop GUI** (`packages/desktop`): Dark/light precision UI, Command Palette (`Ctrl+K`), SVG cloud/drive logos, system tray, real-time terminal log drawer, and native completion/warning/failure OS toasts.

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

### Private use and Git

The application runs entirely from a local checkout. Use `main` for the working version and optional feature branches for changes you want to review. To host the source privately, point `origin` at an empty **private** GitHub repository and push `main` normally. An existing checkout with the app committed can skip the history-reset guide.

On Windows the app keeps your settings in `%APPDATA%\BackupBridge\profile.json` and `machine.json`, and its catalog and logs in `%LOCALAPPDATA%\BackupBridge`. Moving the checkout on the same machine preserves those settings. `config.example.json` is a reference. By default the app writes encrypted settings snapshots under `_config` on backup destinations. The **Private Config Git Repo** option is off initially. Enable it only if you want to sync configuration across machines, using a separate private repository for that purpose.

### Headless CLI Reference

| Command | Description |
| :--- | :--- |
| `backup-bridge run [--group <id>] [--force] [--scheduled]` | Run verified encrypted backup & distribute to destinations |
| `backup-bridge dry-run [--group <id>]` | Preview files, Git locks, sizes, and destinations without writing |
| `backup-bridge status` | Show last run health, 3-2-1 compliance, and overdue alerts |
| `backup-bridge backups list [--machine <name>]` | List snapshots with full Origin → Destination provenance |
| `backup-bridge restore --archive <path> --dest <newDir> [--only <subpath>]` | Safely decrypt, verify hashes + `git fsck`, and restore into a new folder |
| `backup-bridge verify --archive <path>` | Cryptographically verify an encrypted `.bbx` / `.7z` snapshot |
| `backup-bridge passphrase set \| status \| recovery-kit` | Manage OS-stored passphrase & export printable offline recovery sheet |
| `backup-bridge drives list \| register <root> --name <label>` | Manage 3-tier USB drive identity registry |
| `backup-bridge destinations detect \| test` | Auto-detect & verify Google Drive, OneDrive, iCloud, NordLocker, USB |
| `backup-bridge repos health` | Read-only Git repo status (branch, dirty, unpushed, active locks, `fsck`) |
| `backup-bridge schedule inspect \| sync \| test \| remove-legacy` | Inspect/repair live Windows Task Scheduler or Linux `systemd`/`cron` |
| `backup-bridge config sync --push \| --pull \| restore --from <path>` | Sync or restore encrypted `.bbcfg` setup (Drive Vault or Private Config Git Repo) |
| `backup-bridge fleet` | Display 3-machine fleet status across segregated Windows & Linux devices |
| `backup-bridge cloud-pull run [--job <id>]` | Stream cloud drives to external hard drives via `rclone` with `--backup-dir` versioning |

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
