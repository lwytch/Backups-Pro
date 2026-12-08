import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Cloud,
  Coffee,
  ExternalLink,
  HardDrive,
  KeyRound,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AppConfig, AppDirectories } from '@backups-pro/core';

interface HelpSection {
  id: string;
  title: string;
  category: string;
  icon: React.ReactNode;
  keywords: string;
  summary: string;
  items: Array<{ heading: string; body: string; code?: string }>;
}

export const HelpPage: React.FC<{
  config: AppConfig;
  dirs: AppDirectories;
  onToast?: (title: string, body: string, severity?: 'success' | 'warning' | 'error' | 'info') => void;
}> = ({ config, dirs, onToast }) => {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  const openBuyMeACoffee = async () => {
    try {
      if (window.backupsPro?.openExternal) {
        await window.backupsPro.openExternal('buyMeACoffee');
      } else {
        window.open('https://buymeacoffee.com/lwytch', '_blank', 'noopener,noreferrer');
      }
      onToast?.('Opening Buy Me a Coffee', 'Opened https://buymeacoffee.com/lwytch in your default browser.', 'info');
    } catch (err) {
      onToast?.('Could Not Open Link', err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const sections: HelpSection[] = useMemo(
    () => [
      {
        id: 'install-windows-linux',
        title: 'Installing, Running & Setting Up Shortcuts (Windows vs Linux)',
        category: 'Setup & OS',
        icon: <HardDrive className="h-4 w-4 text-bb-success" />,
        keywords: 'linux windows install setup shortcut start menu desktop entry app menu systemd libsecret notify-send lsblk tray autostart prerequisites ubuntu debian fedora arch nvm ebadengine node 22 apparmor chrome-sandbox sandbox setuid fix-sandbox',
        summary: 'Side-by-side setup, full Linux feature parity, automatic Node 22 bootstrap (`setup-linux.sh`), application menu shortcuts, and tray auto-start on Windows and Linux.',
        items: [
          {
            heading: 'Does Backups Pro Fully Work on Linux?',
            body: 'YES — Backups Pro is built cross-platform from the ground up with full Windows & Linux parity:\n• Core Engine & Headless CLI: Pure Node.js (>= 22.15.0) built-ins (`node:crypto`, `node:sqlite`, `node:zlib`) — zero native C++ build toolchains. On Ubuntu/Debian/Mint/Fedora systems whose default repositories ship older Node 18/20 (which triggers `EBADENGINE`), running `bash scripts/setup-linux.sh` automatically installs Node 22 LTS per-user via `nvm` with zero `sudo`.\n• External USB 3-Tier Drive Identity: Uses `lsblk -J -b` (propagating parent disk transport to partitions) + `statfs` + `.backups-pro-drive.json` markers on Linux (matching Windows Volume GUID/Serial detection) so drives mount reliably under `/media/$USER` or `/run/media/$USER`.\n• Credential Store: Uses GNOME/KDE Secret Service (`secret-tool` / `libsecret`) with an automatic `chmod 600` private keyfile fallback on headless Linux.\n• Silent Background Schedules: Registers native `systemd --user` timers (`Persistent=true` + `OnBootSec=2min` catch-up, pinning your active Node 22 directory into `PATH`) or falls back to `crontab`.\n• Desktop Notifications & Tray: Native `notify-send` / Electron notifications + `~/.config/autostart/backups-pro.desktop` tray startup.\n• Cloud Sync: Auto-detects Dropbox (`~/.dropbox/info.json` + `~/Dropbox`), `~/OneDrive`, `~/GoogleDrive`, plus any custom mount (Insync, `abraunegg/onedrive`, SMB/NFS/SSHFS) and optional `rclone` Cloud Pull.',
          },
          {
            heading: 'Windows Setup & Start Menu Shortcut',
            body: 'Prerequisites: Node.js >= 22.15.0 (`winget install OpenJS.NodeJS.LTS`) and Git for Windows (optional: 7-Zip for `.7z.bbx`). Run from PowerShell in the repo folder to install dependencies, enable the local Git pre-commit hygiene hook, build, launch, and register a Windows Start Menu shortcut:',
            code: `npm ci\nnpm run setup:hooks\nnpm start\n.\\scripts\\install-start-menu.ps1`,
          },
          {
            heading: 'Linux One-Command Setup (Node 22, Ubuntu 24.04+ Electron Sandbox & App Menu)',
            body: 'Linux distros often ship Node 18/20 in default apt/dnf repos (causing `npm ci` to fail with `EBADENGINE`), and Ubuntu 23.10+/24.04+ restricts unprivileged user namespaces via AppArmor (`chrome-sandbox` / `setuid_sandbox_host.cc` launch errors). Run `bash scripts/setup-linux.sh` — it auto-detects `apt`/`dnf`/`pacman`/`zypper`, installs Node 22 LTS via per-user `nvm` if needed, runs `npm ci`, `npm run setup:hooks`, `npm run build`, installs a targeted `/etc/apparmor.d/backups-pro` profile that keeps Chromium’s full sandbox active and survives future `npm ci` runs (falling back to `chrome-sandbox` `root:root 4755` on non-AppArmor hardened kernels), and installs `~/.local/share/applications/backups-pro.desktop` with your Node 22 PATH pinned (`--fix-sandbox` refreshes only the sandbox; `--remove-sandbox-profile` removes the AppArmor profile):',
            code: `# Recommended one-command Linux bootstrap (Node 22 via nvm, build, Electron sandbox & app shortcut)\nbash scripts/setup-linux.sh\n\n# Refresh only the Ubuntu/Linux Electron sandbox (e.g. after moving the repo or running npm ci on non-AppArmor kernels)\nbash scripts/setup-linux.sh --fix-sandbox\n\n# Optional native keyring & toast helpers (Debian/Ubuntu; Fedora: libsecret libnotify; Arch: libsecret libnotify)\nsudo apt install -y libsecret-tools libnotify-bin\n\n# Launch from terminal or from your Linux Applications menu\nnpm start`,
          },
          {
            heading: 'Where Each Setting Lives (Logical Tab Layout)',
            body: '• Dashboard: Health hero, multi-group 3-2-1 Compliance & Protection Breakdown, Full/Diff snapshot & volume totals, Pending Approvals, Staging cleanup, Multi-Machine Fleet Status, Destinations, and Recent Runs.\n• Backups: Complete snapshot provenance ledger, Backup Coverage reports, Sync with Drives, Hide removed, and Purge Removed.\n• Restore: Dedicated Safe Verified Restore Wizard (with single-repo TOC browsing and automatic Differential merge).\n• Sources & Git: Source Groups (Backup Method, Full/Diff Mode, File Selection, Group Retention, Multi-Select Destinations, Bound Folders) + Read-Only Git Repository Health.\n• Destinations: Outbound cloud sync folders, registered USB drives, and per-destination Retention + Preview Cleanup.\n• Cloud Pull: Opt-in audited one-way `rclone` Cloud → External Drive transfers.\n• Automatic jobs: Silent OS schedules (Weekly Full + Daily Diff, File Selection & Retention overrides, live OS task verification).\n• Config Sync: Channel A (Drive/Cloud `.bbcfg` Vault) + Channel B (Private Config & Fleet Git Repo) + step-by-step multi-machine walkthrough.\n• Setup: Master Encryption Key + Offline Recovery Kit, This Machine (Friendly Name, Staging Folder, Start in Tray on Sign-In), OS Job Notifications, and Global Backup Safety Defaults.\n• Software & Security: Per-machine `rclone`/`restic` kill-switches, version checks, and one-click tool updates.',
          },
        ],
      },
      {
        id: 'architecture',
        title: 'Where Settings, Logs & Backups Live + Multi-Group 3-2-1 Rule',
        category: 'Basics',
        icon: <HardDrive className="h-4 w-4 text-bb-info" />,
        keywords: 'appdata xdg config profile machine catalog sqlite logs self backup repo folder 321 3-2-1 multiple groups jobs compliance',
        summary: 'Runtime storage outside Git, split profile vs machine files, and how 3-2-1 compliance evaluates multiple backup groups.',
        items: [
          {
            heading: 'Split Configuration Files (Zero Secrets in Git)',
            body: 'Backups Pro splits configuration into two files stored strictly in OS AppData (Windows) or XDG (Linux): profile.json (shared backup groups, destinations, schedules, retention, notifications, global verification defaults) and machine.json (machine-local folder paths, drive mounts, staging folder, friendly machine name, tool paths). Your master passphrase is NEVER stored in either JSON file — it lives only in Windows DPAPI or Linux Secret Service or a local keyfile with private permissions. The keyfile fallback contains a recoverable passphrase, so protect the OS account and its files.',
            code: `Current machine (${config.machine.machineName} · ${config.machine.os}):\nConfig Dir:  ${dirs.configDir}\nState Dir:   ${dirs.stateDir}\nStaging Dir: ${dirs.stagingDir}\nLogs Dir:    ${dirs.logsDir}`,
          },
          {
            heading: 'How the 3-2-1 Backup Rule Works With Multiple Backup Groups & Jobs',
            body: 'If you have multiple Source Groups or Automatic Jobs (for example, "Git Projects" going to USB + OneDrive, and "Personal Photos" going only to USB), Backups Pro evaluates the 3-2-1 rule INDEPENDENTLY for every enabled Source Group:\n• 3 Copies: Your live source folder (1) + at least 2 verified synced backup destinations.\n• 2+ Media Types: At least 2 distinct media categories (e.g., local-source + external-usb + cloud or nas).\n• 1 Offsite Copy: At least 1 synced copy on a cloud destination (OneDrive, Google Drive, Dropbox, iCloud, or NordLocker).\nThe Dashboard KPI displays `X/Y Groups` passing and shows the **Source Group Protection & 3-2-1 Breakdown** matrix underneath so you can see exactly which group meets 3-2-1 and which one needs another destination. Overall `ALL PASS` requires every enabled group to satisfy 3-2-1.',
          },
          {
            heading: 'Backing Up a Folder That Contains the Backups Pro Repo',
            body: 'It is safe to keep the backups-pro source checkout inside your Git projects root. Backups Pro reads source folders and keeps staging, SQLite, logs and credentials outside the repository. Destination and staging folders must stay outside the source. Plain copies include the checkout files, dependency folders and build outputs when development exclusions are off.',
          },
          {
            heading: 'Special Dot-Folders Like .github Inside a Projects Folder',
            body: 'If you have a cloned GitHub profile or organization repository named ".github" inside your projects root (containing its own .git folder), Backups Pro scans and backs it up cleanly alongside your other repositories. It does not interfere with sibling repositories.',
          },
        ],
      },
      {
        id: 'formats-exclusions',
        title: 'Backup Formats, Presets & Why Backup Size Is Smaller Than Disk Size',
        category: 'Backups',
        icon: <ShieldCheck className="h-4 w-4 text-bb-success" />,
        keywords: 'size 6gb 20gb missing exclusions coverage file count node_modules target dist build bin venv plain copy tar zst bbx 7z differential diff full incremental baseline retention prune keep count gfs days max gb sync drives removed history',
        summary: 'Understand selected files, coverage reports, backup formats, retention policies, drive sync, and Full vs Differential mode.',
        items: [
          {
            heading: 'Complete Copies and Explicit Exclusions',
            body: 'Sources & Git and Automatic jobs share the File selection control. All files includes regular and hidden files, dependencies, build outputs and caches, with exclusion lists inactive. Development exclusions applies the standard dependency/build folder and filename rules plus any additional names you enter. Custom exclusions only applies the names you enter. Automatic jobs can use each source group selection or override it for that job. This override is independent of archive format and Full/Differential strategy. Names match at every depth. Exclusions never apply inside .git/. Older settings retain their saved choices; a plain copy without a saved preference includes all files.',
          },
          {
            heading: 'Requirements, Lock Files and Reinstallable Dependencies',
            body: 'A requirements.txt file, package manifest or lock file can help reinstall dependencies. It does not prove that a dependency folder or build output can be recreated exactly. Local package edits, unavailable versions, generated assets and files placed under names such as bin or build may be important. Choose All files when you need those copies, or inspect the Development exclusions list and preview before using it. Keep the requirements, package and lock files you need for recovery.',
          },
          {
            heading: 'Previewing Manual and Automatic Selections',
            body: 'Preview selected files in Sources & Git saves that group selection and runs the manual preview. The same button in Automatic jobs previews the current draft, including unsaved method, strategy, group, file-selection and destination overrides, without registering or running an automatic backup. The preview evaluates weekly strategies for today. Both previews use the backup engine and display selected file/folder/link counts, excluded folder samples, rules, unreadable entries and destinations. Use Save & apply jobs to activate job changes. Custom lists accept one folder or filename, or *.extension pattern, per line; paths and recursive globs are unsupported.',
          },
          {
            heading: 'Comparing Source File Counts with a Backup',
            body: 'A Full snapshot contains all selected files. In Backups, Backup coverage records the selected regular files, folders and links, the actual exclusion rules, omitted path samples and unreadable entry count. Folder exclusion counts represent whole trees whose descendant files are omitted from the selected count. Runs that exclude data finish with a warning. A Differential contains changed files and uses its Base Full for the rest, so compare its source coverage count as well as its delta count. Older snapshots show that a coverage report was not recorded. Verification proves that selected data was copied correctly; review coverage to decide whether the selection includes everything you need. Links are recorded as links and their targets are not traversed. Unsupported or unreadable filesystem entries are reported, and fail the run under the default strict unreadable-file setting.',
          },
          {
            heading: 'Supported Backup Formats',
            body: '• AEAD .tar.zst.bbx (Default): Pure Node.js PAX tar + Zstd compression + scrypt + AES-256-GCM authenticated chunks. Zero external dependencies, preserves Linux permissions and symlinks even on exFAT drives, supports split volumes (e.g. 500 MB for iCloud Drive), and works identically on Windows and Linux.\n• AEAD .7z.bbx / Classic .7z: Uses 7-Zip for compression (wrapped in AEAD for zero CLI passphrase leaks).\n• Plain File Copy (Unencrypted): Writes a dated, readable folder directly onto Local, USB, or NAS storage (blocked on cloud sync folders). Verified byte-for-byte before publishing. On exFAT/FAT32 drives (which do not support symlinks or npm workspace junctions), all regular files are still copied and 100% SHA-256 verified while unsupported symlinks are skipped with a clear warning.\n• Restic (Opt-In): Encrypted deduplicated snapshots for Local/USB/NAS only (hard-blocked on desktop cloud sync folders to prevent chunk corruption; disabled by default under Tool Security).',
          },
          {
            heading: 'Full vs Differential & Weekly Full + Daily Differential',
            body: 'Backups Pro supports self-contained Full snapshots, fast Differential snapshots, and a combined Weekly Full + Daily Differential strategy:\n• Full Snapshot: Complete self-contained archive or folder — serves as a Base Full baseline.\n• Differential (Changed Files Only): Compares the live scan against the local Base Full index (state/baselines/) and packs added or modified files plus a `.backups-pro-diff.json` deletion record. Archive payloads encrypt this record. Plain differential folders store it as readable metadata.\n• Weekly Full + Daily Differential (in Automatic jobs): Configure ONE daily job, choose your weekly Full day (e.g. Sunday), and Backups Pro automatically runs a complete Base Full on that day and fast Differentials on the other 6 days (with a 7-day visual preview). If your PC was powered off on the Full day, the next run automatically promotes to Full once the previous Base Full exceeds 7 days.\n• Safety & Auto-Merged Restore: Retention pruning refuses to delete any Base Full archive referenced by a kept Differential snapshot, and clicking Restore... on a Differential archive automatically extracts the Base Full first, overlays the Differential archive, applies deletions, and runs `git fsck` on the merged tree. Dashboard shows your Full vs Diff totals and Base Full age, and Backups lets you filter by Full or Differential.',
          },
          {
            heading: 'Recovering Plain Differential Folders',
            body: 'A plain differential folder contains changed files and readable deletion metadata. Keep its Base Full folder. The Backups action opens the saved folder, while the archive Restore Wizard handles encrypted archive chains. To recover a plain differential, copy the Base Full into a new recovery folder, overlay the changed files and apply the recorded deletions to that recovery folder. Verify the result before using it. Original source folders are valuable working data.',
          },
          {
            heading: 'Retention Policies (Controlling How Many Backups Are Kept)',
            body: 'You can configure retention per Destination (Destinations page), override per Source Group (Sources & Git), or override per Automatic Job (precedence: Job → Source Group → Destination). Supported modes:\n• Keep last N backups (editable count 1–365)\n• Smart GFS (editable Daily / Weekly / Monthly counts)\n• Keep for N days (age limit, always keeps at least 1 newest backup)\n• Keep forever (manual cleanup)\n• Optional Max GB cap per source group (0 = unlimited)\nRetention runs automatically after each verified backup for BOTH encrypted archives AND Plain File Copy folders, immediately marks pruned copies as PRUNED in the Backups ledger, and ALWAYS protects at least the newest backup plus any Base Full archive or folder needed by kept Differentials. If staging or destination free space is tight before a backup starts, Backups Pro safely pre-prunes ONLY excess copies strictly beyond your retention limit (never dropping below your retention minimum). You can also click "Preview Retention Cleanup" -> "Prune Now" on any attached destination card or run `backups-pro backups prune --dry-run`.',
          },
          {
            heading: 'Syncing Backups History After Manually Deleting Old Backups',
            body: 'If you manually delete older backup files or folders from an external drive to free space, open Backups and click "Sync with Drives" (or run `backups-pro backups sync`). Backups Pro checks ONLY currently attached/mounted drives using metadata-only existence checks (never hydrates OneDrive/iCloud placeholders, handles USB drive-letter swaps via driveId, and strictly skips detached USB drives so their history is preserved). Missing copies are marked REMOVED (and restored to SYNCED if they reappear). By default, snapshots with zero remaining copies are hidden via "Hide removed (N)", and you can permanently clear dead rows from local catalog.db anytime with "Purge Removed (N)" (never touches any files on disk).',
          },
          {
            heading: 'Verification Modes (Balanced vs Thorough / Paranoid)',
            body: 'Native AEAD archives authenticate their encrypted stream. Balanced mode periodically performs a full restore check using the configured interval, initially 7 days. Thorough/Paranoid and Differential archive runs require deeper checks. Plain copies hash the copied tree before publication. Restic entries record snapshot metadata checks separately. The engine checks staging space before packing and again before extraction. Space needs depend on the format, compression, verification depth and any existing staging data.',
          },
        ],
      },
      {
        id: 'verification-resume',
        title: 'Verification, Open IDEs / GitHub Desktop & Resuming Halfway Jobs',
        category: 'Reliability',
        icon: <RotateCcw className="h-4 w-4 text-bb-accent" />,
        keywords: 'failed verification git fsck ide github desktop lock timeout resume halfway interrupted health unpushed dirty working tree',
        summary: 'Why verification fails when files change mid-run, what Git Health checks, how telemetry pinpoints exact repos, and how interrupted jobs recover.',
        items: [
          {
            heading: 'What Read-Only Git Repository Health Checks (Sources & Git)',
            body: 'The Read-Only Git Repository Health panel inspects every repository inside your bound source folders without EVER modifying, committing, resetting, or pushing them:\n• Working Tree: Shows uncommitted edits or untracked files (backed up normally, though active IDE saves during a run can trigger live-change checks).\n• Unpushed: Local commits ahead of your GitHub/remote tracking branch — code that exists ONLY on this PC until backed up or pushed.\n• Git Lock / Safety: Flags active `.git/index.lock` files or in-progress merges/rebases from Git or GitHub Desktop.\n• fsck Integrity: Clicking "Scan + git fsck" verifies every Git object inside `.git/objects` is uncorrupted on disk.',
          },
          {
            heading: 'Do I Need to Close IDEs or GitHub Desktop?',
            body: 'Backups Pro detects running IDEs (VS Code, Cursor, Antigravity, JetBrains, Visual Studio) and GitHub Desktop, and waits for transient .git/index.lock files before starting. However, if a long backup runs while an IDE, dev server, or GitHub Desktop background fetch actively edits files or runs git gc inside your source folder, files read later in the run may differ from the initial scan hash. Closing GitHub Desktop / build watchers during multi-gigabyte Thorough runs avoids live-mutation verification mismatches.',
          },
          {
            heading: 'Pinpointing Exact Repos or Files on Verification Failure',
            body: 'Whenever content verification or git fsck fails, Backups Pro logs and reports the exact failing repository path(s), git fsck output, whether a repo timed out (timeout is 5 minutes per repo with Windows core.longpaths=true enabled), and whether mismatched files changed live on disk during the run. External Git worktree/submodule pointers outside the archive are warned cleanly instead of causing false failures.',
          },
          {
            heading: 'Live-Changed File Approvals, Auto-Reconcile & Staging Cleanup',
            body: 'When a file changes live on disk mid-backup (for example, a Git reflog or open IDE save) while 0 files are missing and 0 files are corrupted, you control what happens under Setup -> Global Backup Safety Defaults -> "Files Modified Live During Backup" (inherited by all groups and automatic jobs; individual Source Groups can also customize compression & verification depth via their Preset):\n• Ask my approval before publishing (Default): Holds the completed staged copy on Dashboard -> Pending Approvals, lists every changed file, and lets you click "Approve, Re-verify & Publish" (re-verifies only those changed files against live disk SHA-256 and finishes in seconds) or "Discard & Clear".\n• Auto-reconcile & verify up to limit: Automatically re-copies and SHA-256 verifies up to N live-changed files (default 25) and finishes with a warning; above your limit it still asks for your approval.\n• Strict: Always fails immediately on any mid-run file change.\nGenuine storage corruption (where a copied file does NOT match live disk) ALWAYS fails hard and is never bypassed.\n\nUse Dashboard -> Staging Data & Failed-Job Cleanup (or `npm run cli -- staging list --sizes` / `staging clear --all`) to inspect local staging folders and destination `.bb-resume-*` folders, measure their disk usage, or wipe failed staging data cleanly (published snapshots and source folders can never be deleted).',
          },
          {
            heading: 'Recovering Halfway / Interrupted Jobs',
            body: '• Encrypted Archives: Once an archive finishes verification, if delivery fails partway (e.g. USB drive disconnected or cloud offline), Backups Pro saves a durable checkpoint in state/pending/. Click "Resume All Pending" on the Dashboard (or run `npm run cli -- resume`) to finish copying the verified archive without re-scanning, re-compressing, or re-verifying.\n• Plain File Copies: Plain copies stage into a deterministic `.bb-resume-<group>` folder on the target drive. If interrupted halfway, the next run automatically reuses already-copied files whose size and timestamp match, copies only remaining files, verifies 100% of SHA-256 hashes, and then publishes the completed folder.',
          },
        ],
      },
      {
        id: 'multi-machine-sync',
        title: 'Multi-Machine Config Sync & Fleet Status (Windows + Linux)',
        category: 'Multi-Machine',
        icon: <Server className="h-4 w-4 text-bb-info" />,
        keywords: 'sync fleet 2 windows linux multiple machines github private config repo merge schedule status',
        summary: 'Sync settings cleanly across any number of Windows and Linux machines and monitor every machine’s backups & automatic jobs from one panel.',
        items: [
          {
            heading: 'Should I Create a Separate Private GitHub Repo for Config Sync?',
            body: 'YES — create ONE separate, empty, PRIVATE repository on GitHub (for example, `backups-pro-config`) dedicated strictly to encrypted config & fleet heartbeats. Do NOT point config sync at your `backups-pro` application source repo. Backups Pro manages its own isolated local clone inside LocalAppData / XDG state (outside your source folders) so plaintext JSON never touches your Git working tree.',
          },
          {
            heading: 'Step-by-Step Setup Across 2+ Windows & Linux Machines',
            body: '1. Create an empty Private repo on GitHub (e.g. `git@github.com:<user>/backups-pro-config.git` or HTTPS with your existing Git credential helper).\n2. On Machine #1 (Windows): Set your master passphrase in Setup -> Master Encryption Key. Then open the dedicated Config Sync tab, enable "Channel B — Private Config & Fleet Git Repo", paste the private config repo URL, and click "Encrypt & Push".\n3. On Machine #2 (Windows) and Machine #3+ (Linux): Set the EXACT SAME master passphrase in Setup (verify the 8-char Key ID matches!), open Config Sync, enable Channel B, enter the same private config repo URL, and click "Pull & Decrypt".\n4. Adjust each machine’s local folder bindings in Sources & Git and Destinations (stored locally in `machine.json` — Windows paths like `C:\\Path\\To\\Projects` and Linux paths like `~/projects` never overwrite each other).',
          },
          {
            heading: 'Conflict-Free Merging & Viewing All Scheduled Jobs in One Panel',
            body: 'When multiple machines edit or sync concurrently, Backups Pro fetches remote changes first, decrypts `fleet-profile.bbcfg`, merges Source Groups, Destinations, Schedules, Cloud Pull Jobs, and External Drives by stable ID + timestamp (respecting deletions via tombstones), and re-encrypts before pushing — eliminating binary Git conflicts. Each machine writes its own namespaced heartbeat (`fleet/<machine>_<id>.status.bbcfg`) containing BOTH its backup status AND its per-machine OS scheduled job status (last run, next run, healthy/issue) so Dashboard -> Multi-Machine Fleet Status shows every machine at a glance.',
          },
          {
            heading: 'Channel A (Drive/Cloud Vault) vs Channel B (Private Config Git Repo)',
            body: 'Channel A writes encrypted `_config/*.bbcfg` revisions alongside delivered encrypted archives when destination vault sync is enabled. The initial retention is 5 revisions. Channel B shares configuration and fleet status through a separate private Git repo. Remote status is last-known information from the latest successful sync. Inspect each machine heartbeat time before relying on its job status. Plain folder copies alone do not create an encrypted destination config vault.',
          },
        ],
      },
      {
        id: 'cloud-security',
        title: 'Cloud Connections, Encryption & Credentials',
        category: 'Cloud & Privacy',
        icon: <Cloud className="h-4 w-4 text-bb-success" />,
        keywords: 'cloud encryption tls oauth secrets dropbox google drive onedrive icloud nordlocker linux windows',
        summary: 'How Backups Pro protects your backups in transit and at rest on both Windows and Linux without storing OAuth tokens.',
        items: [
          {
            heading: 'Who Handles Cloud Credentials?',
            body: 'For a destination using a desktop sync folder, Backups Pro writes an encrypted archive and the configured sync client transfers it. That client manages cloud authentication. Opt-in Cloud Pull uses rclone and its separate local configuration. Clients use credentials or OAuth tokens to authenticate with their intended provider. Backups Pro does not include the master passphrase or rclone.conf in its config vault. Source files can themselves contain secrets, so choose encrypted archives when confidentiality is required. Plain file copies are readable on the destination. Destination manifests expose archive, machine/group, timestamp, size and verification metadata while omitting source filenames and local paths.',
          },
          {
            heading: 'Windows vs Linux Cloud Connections',
            body: '• Windows: Auto-detects Google Drive for Desktop (`G:\\My Drive`), OneDrive Personal & Business (registry + profile, Files On-Demand safe), Dropbox (`info.json` + folder), iCloud Drive (500 MB split volumes), and NordLocker (locked-vault check).\n• Linux: Auto-detects Dropbox (`~/.dropbox/info.json` + `~/Dropbox`) and common sync mounts (`~/GoogleDrive`, `~/OneDrive`, etc.). Because Google Drive, iCloud, and NordLocker do not ship native official Linux desktop clients, Linux users can bind any custom folder synced by Dropbox, `abraunegg/onedrive`, Insync, NAS/SMB/SSHFS mount, or External USB Drives (which work identically on both OSes via 3-tier drive identity).',
          },
          {
            heading: 'Are Connections to Cloud Services Properly Encrypted?',
            body: 'Native .bbx archives use authenticated AES-256-GCM encryption before delivery, and the encrypted config vault uses the same envelope design. Transport protection depends on the configured client, mount or rclone backend. Use HTTPS/TLS or SSH where available and verify third-party mount settings. A plain local/NAS file copy provides no content encryption through Backups Pro. A cloud pull downloads readable provider files onto the selected destination unless the remote uses its own encryption scheme.',
          },
        ],
      },
      {
        id: 'rclone-restic-security',
        title: 'rclone & restic Security Model, Visibility, Updates & Cloud-to-Local Pull',
        category: 'Security',
        icon: <ShieldAlert className="h-4 w-4 text-bb-warning" />,
        keywords: 'rclone restic breach extract exfiltrate disable audit log updates cloud pull c drive sync winget update install',
        summary: 'How to lock down rclone/restic, audit every command on the dedicated Cloud Pull page, and update optional tools in one click.',
        items: [
          {
            heading: 'Why rclone & restic Are Disabled by Default (and How to Toggle Them)',
            body: 'Backups Pro does NOT need rclone or restic for normal encrypted backups or plain copies. Because rclone can hold cloud API OAuth tokens in its own config file (`rclone.conf`) and could be abused by malware if your OS account were ever compromised, BOTH `rclone` and `restic` are locked OFF by default in Backups Pro (`Software & Security` and the dedicated `Cloud Pull` page). Enable them ONLY when you explicitly need them, and disable them again immediately afterwards. Updating or installing `rclone` or `restic` NEVER unlocks these kill-switches. For maximum defense-in-depth, encrypt `rclone.conf` with a configuration password (`rclone config` -> Set configuration password) and use read-only scopes where supported (e.g., Google Drive `drive.readonly`).',
          },
          {
            heading: 'Dedicated Cloud Pull Page & Full rclone Command Audit Trail',
            body: 'Cloud-to-Local Pull has its own sidebar page (`Cloud Pull`) separate from outbound `Destinations`. Backups Pro enforces a Pull-Only guardrail (blocking local-to-cloud uploads via rclone), displays the exact `rclone` command and flags before execution, and records every invocation (timestamp, exact arguments, source remote, local destination, dry-run flag, duration, and status — including blocked attempts) in `logs/rclone-audit.jsonl`, viewable directly on the `Cloud Pull` page or via `npm run cli -- cloud-pull audit`.',
          },
          {
            heading: 'How Cloud-to-Local Pull Avoids Hitting Your C: Drive (and Does It Auto-Sync?)',
            body: 'Unlike Google Drive / OneDrive desktop apps (which mirror or cache files onto `C:`), `rclone sync <remote>: <ExternalDrive>\\Backups-Pro\\Cloud-Pull\\<provider>\\current --backup-dir ...` downloads files straight from the cloud API over HTTPS in memory buffers and writes directly onto your plugged-in External Hard Drive — zero bytes are mirrored on `C:`. Deleted or overwritten cloud files are moved into `versions/<timestamp>/` instead of being permanently lost. Cloud-to-Local Pull does NOT continuously watch/auto-sync actively changing cloud files; it runs ONLY when you manually click "Pull Now" or run `backups-pro cloud-pull run` on a schedule while your external drive is attached.',
          },
          {
            heading: 'Software Update Alerts & One-Click Updates (Git, 7-Zip, rclone, restic)',
            body: 'Open `Software & Security` and click "Check installed versions & updates" anytime to compare your installed versions against official allowlisted GitHub releases (`rclone/rclone`, `restic/restic`, `git-for-windows/git` / `git/git`, `ip7z/7zip`). On Windows, you can update or install any tool in one click via official `winget` package IDs right from its card (with installer output shown inline and versions refreshed automatically). On Linux, Backups Pro detects your active distro package manager (`apt` with `7zip || p7zip-full` fallback, `dnf`, `pacman`, or `zypper`) to generate working copyable commands, and only runs `rclone selfupdate` / `restic self-update` when the installed binary is user-writable (never failing on root-owned `/usr/bin` binaries). The desktop app also checks quietly on startup and shows a toast whenever an installed tool has an update.',
          },
        ],
      },
      {
        id: 'schedules-notifications',
        title: 'Automatic Jobs, System Tray & Windows / Linux Toast Notifications',
        category: 'Automation',
        icon: <CalendarClock className="h-4 w-4 text-bb-info" />,
        keywords: 'schedule task scheduler systemd cron tray startup login toast notification popup checkbox command prompt cmd silent hidden trace live log override attention ready weekly full daily diff',
        summary: 'Set up silent background schedules (including Weekly Full + Daily Diff), verify OS task sync, understand Attention badges, and configure OS popups.',
        items: [
          {
            heading: 'Silent Automatic Jobs, Weekly Full + Daily Diff & OS Drift Verification',
            body: 'In Automatic jobs, pick a Backup Strategy — including "Weekly Full + Daily Diff" (choose one Full day per week and run fast Differentials on the other 6 days, previewed on the 7-day strip) — plus optional Backup Method override and Source Groups (automatically inheriting each group’s destinations, with an optional collapsed Advanced destination override). Click "Save & apply jobs" to push every change directly into Windows Task Scheduler or Linux `systemd --user` timers / `cron`. On Windows, tasks launch via a silent `wscript.exe` background wrapper (`state/run-scheduled-hidden.vbs`) with zero Command Prompt popups and live Top Bar / Watch Live Log tracing. Each job card also displays the exact trigger registered in your OS and explains any "Ready (Attention)" warning inline (such as legacy console-window tasks, schedule time drift, or decoded Windows exit codes like `0x0` Success or `0x41303` Not run yet).',
          },
          {
            heading: 'Start in Tray on Sign-In & Native OS Popups (Now in Setup)',
            body: 'Under Setup -> This Machine, the "Start Backups Pro in the tray when I sign in" toggle configures Windows `HKCU\\...\\Run` or Linux `~/.config/autostart/backups-pro.desktop` independently of scheduled tasks. Under Setup -> OS Job Notifications, toggling Job started, Job completed, Warning, Failure, or Desktop notes saves immediately and triggers native Windows 11 / Linux (`notify-send` / desktop) popups even while Backups Pro is minimized to the tray. Use "Send test popup" to confirm popups appear on your desktop.',
          },
        ],
      },
      {
        id: 'interface-logs-palette',
        title: 'Custom Title Bar, Theme, Software Status, Log History & Command Palette',
        category: 'Using the App',
        icon: <BookOpen className="h-4 w-4 text-bb-info" />,
        keywords: 'title bar titlebar frameless window controls minimize maximize restore close tray menu bar night light dark theme software node runtime versions green disabled terminal history logs earlier command palette ctrl k keyboard',
        summary: 'Use the unified Windows/Linux custom title bar, theme toggle, software status, full log history, and command palette.',
        items: [
          {
            heading: 'Unified Custom Title Bar (Windows & Linux)',
            body: 'Backups Pro uses a single frameless custom title bar on both Windows and Linux with the default Electron menu bar removed — eliminating duplicate logos and menu chrome. Drag anywhere along the top bar to move the window, double-click it (or click Maximize/Restore) to expand, click Minimize to send to the taskbar/dock, or click Close to hide Backups Pro into the system tray while background monitoring and notifications stay active. Pressing F11 toggles fullscreen, and Light/Dark theme switches synchronize the native window background cleanly.',
          },
          {
            heading: 'Light and Dark Appearance',
            body: 'Use the Sun/Moon button in the custom title bar or Switch Theme in the command palette. The choice applies to the title bar, navigation, panels, forms, tooltips and logs, and is saved locally for the next desktop launch.',
          },
          {
            heading: 'Machine and Software Status',
            body: 'The lower-left pane displays versions consistently. Desktop Node is embedded in Electron. Backup Node is the standalone runtime used by backup workers and scheduled CLI jobs. Ready is green, Disabled is amber, and Unavailable is red. An installed rclone/restic version can be shown while its data operations are disabled. Open Software & security to inspect tool paths, permissions, release checks and supported update actions. Version checks run locally, while upstream update checks contact the allowlisted release services.',
          },
          {
            heading: 'Reading the Entire Saved Log',
            body: 'Open Terminal Output & Structured Logs and select a file or Follow latest run. The drawer starts with a recent page. Load earlier entries retrieves older pages until Beginning of file appears. New output is appended without replacing history already loaded. Follow latest output returns to the live end. Open full log opens the saved file through your operating system. The file selector lists all retained local log files, and Details expands structured data on entries that have it. Logs can contain private filenames and paths, so review them before sharing.',
          },
          {
            heading: 'Command Palette',
            body: 'Press Ctrl+K to open the palette, type to filter, use Up/Down to choose a command, Enter to run it, or Escape to close. Its panel shortcuts stay automatically synced with the sidebar navigation list (including Restore, Config Sync, and Setup). Direct actions include default, Full and Differential backups, force snapshot, selection preview, Sync Backups with Attached Drives, pending delivery resume, refresh, log history and theme switching. Backup commands are disabled while another backup or preview is active. A resume action requires pending deliveries.',
          },
          {
            heading: 'License, Security Policy & Public Release Hygiene',
            body: 'Backups Pro is licensed under the GNU General Public License v3.0 (GPLv3 — see LICENSE and SECURITY.md). Runtime settings, credentials, catalogs and logs live strictly outside the source repo in AppData/XDG, and `npm run verify:hygiene` scans tracked files for accidental secrets, PII, personal paths, local `file://` URLs, and gitignored local AI folders before commit.',
          },
        ],
      },
      {
        id: 'recovery-cli',
        title: 'Emergency Offline Recovery & Headless CLI Commands',
        category: 'Recovery',
        icon: <KeyRound className="h-4 w-4 text-bb-success" />,
        keywords: 'restore decrypt bbx bbcfg offline recovery kit cli commands doctor',
        summary: 'Restore a full snapshot or single repo safely — even on a clean machine without Backups Pro installed.',
        items: [
          {
            heading: 'Safe Restore Rules',
            body: 'Backups Pro ALWAYS refuses to extract directly over a live source directory. Restore into a fresh empty folder via the dedicated Restore tab (supports browsing contents, single-repo selective restore, and automatic Differential + Base Full merge) or CLI, verify files, and then move them across. View or export your Offline Recovery Kit anytime under Setup -> Master Encryption Key.',
            code: `npm run cli -- doctor\nnpm run cli -- dry-run [--mode full|differential] [--format tar-zst-bbx|7z-bbx|plain-copy]\nnpm run cli -- run [--mode full|differential] [--format <fmt>] [--destinations <id1,id2>]\nnpm run cli -- backups sync [--purge]\nnpm run cli -- backups prune [--dest <id>] [--dry-run]\nnpm run cli -- resume\nnpm run cli -- approvals list\nnpm run cli -- staging list --sizes\nnpm run cli -- staging clear --all\nnpm run cli -- fleet\nnpm run cli -- schedule inspect\nnpm run cli -- restore --archive <path.bbx> --dest <empty-folder>\nnode scripts/decrypt-bbx.mjs <backup.tar.zst.bbx> restored.tar.zst`,
          },
        ],
      },
    ],
    [config.machine.machineName, config.machine.os, dirs.configDir, dirs.logsDir, dirs.stagingDir, dirs.stateDir]
  );

  const categories = useMemo(() => ['All', ...new Set(sections.map((s) => s.category))], [sections]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sections.filter((s) => {
      if (selectedCategory !== 'All' && s.category !== selectedCategory) return false;
      if (!q) return true;
      const haystack = `${s.title} ${s.category} ${s.summary} ${s.keywords} ${s.items.map((i) => `${i.heading} ${i.body}`).join(' ')}`.toLowerCase();
      return haystack.includes(q);
    });
  }, [query, sections, selectedCategory]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-bb-info" />
            Help &amp; Architecture Guide
          </h1>
          <p className="text-xs text-slate-400">
            Complete searchable offline reference for Windows &amp; Linux — kept synchronized with every Backups Pro feature.
          </p>
        </div>

        <div className="relative">
          <Search className="h-3.5 w-3.5 text-slate-400 absolute left-2.5 top-2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search help (e.g. rclone, 6 GB, sync, Linux, fsck)..."
            className="rounded-md border border-slate-700 bg-slate-900/80 pl-8 pr-3 py-1.5 text-xs font-mono outline-none focus:border-sky-500 w-72"
          />
        </div>
      </div>

      {/* Category Filter Pills */}
      <div className="flex flex-wrap gap-1.5">
        {categories.map((cat) => (
          <button
            key={cat}
            onClick={() => setSelectedCategory(cat)}
            className={`rounded-full px-3 py-1 text-xs font-mono border transition-colors ${
              selectedCategory === cat
                ? 'border-sky-500/50 bg-sky-500/15 text-bb-info'
                : 'border-slate-800 bg-slate-900/50 text-slate-400 hover:text-slate-200'
            }`}
          >
            {cat}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div className="bb-card p-8 text-center text-xs font-mono text-slate-500">
          No help topics match &quot;{query}&quot;. Try searching for &quot;rclone&quot;, &quot;sync&quot;, &quot;exclusions&quot;, or &quot;restore&quot;.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((section) => (
            <section key={section.id} className="bb-card p-5 space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  {section.icon}
                  <div>
                    <h2 className="text-sm font-semibold">{section.title}</h2>
                    <p className="text-xs text-slate-400">{section.summary}</p>
                  </div>
                </div>
                <span className="text-[10px] font-mono text-slate-500 border border-slate-800 rounded px-2 py-0.5 shrink-0">
                  {section.category}
                </span>
              </div>

              <div className="space-y-3 pt-1">
                {section.items.map((item, idx) => (
                  <div key={idx} className="bb-elevated rounded-lg p-3.5 space-y-1.5">
                    <h3 className="text-xs font-semibold text-bb-info">{item.heading}</h3>
                    <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed">{item.body}</p>
                    {item.code && (
                      <pre className="mt-2 rounded bg-slate-950/80 border border-slate-800 p-2.5 text-[11px] font-mono text-bb-success overflow-x-auto">
                        {item.code}
                      </pre>
                    )}
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Buy Me a Coffee Support Card */}
      <section className="bb-card p-5">
        <div className="flex items-start gap-3.5">
          <div
            className="h-9 w-9 rounded-lg bb-elevated flex items-center justify-center shrink-0 mt-0.5"
            aria-hidden="true"
          >
            <Coffee className="h-[18px] w-[18px] text-bb-info" />
          </div>

          <div className="min-w-0 flex-1">
            <h2 className="text-sm font-semibold">Support Backups Pro</h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Built and maintained independently by Liam Wytcherley (lwytch)
            </p>

            <blockquote className="mt-2.5 border-l-2 border-sky-500 pl-3 py-0.5 text-xs text-slate-300 leading-relaxed">
              Backups Pro is completely free, privacy-first, and open source with no ads, tracking, or paywalls. If it
              makes your day-to-day workflow easier and you&apos;d like to support ongoing updates, you can buy me a
              coffee below — thank you!
            </blockquote>

            <div className="mt-3 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => void openBuyMeACoffee()}
                title="Opens https://buymeacoffee.com/lwytch in your default browser"
                className="rounded-md bg-sky-500 hover:bg-sky-400 text-bb-on-accent font-semibold px-3.5 py-1.5 text-xs inline-flex items-center gap-1.5 shadow-lg shadow-sky-500/20 transition-colors cursor-pointer"
              >
                <Coffee className="h-3.5 w-3.5" />
                Buy Me a Coffee
              </button>
              <button
                type="button"
                onClick={() => void openBuyMeACoffee()}
                title="Opens https://buymeacoffee.com/lwytch in your default browser"
                className="text-xs font-mono text-bb-info underline hover:opacity-80 inline-flex items-center gap-1 transition-opacity cursor-pointer"
              >
                <span>buymeacoffee.com/lwytch</span>
                <ExternalLink className="h-3 w-3 shrink-0" />
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};
