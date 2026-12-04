import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CalendarClock,
  Cloud,
  HardDrive,
  KeyRound,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { AppConfig, AppDirectories } from '@backup-bridge/core';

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
}> = ({ config, dirs }) => {
  const [query, setQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');

  const sections: HelpSection[] = useMemo(
    () => [
      {
        id: 'architecture',
        title: 'Where Settings, Logs & Backups Live (Windows & Linux)',
        category: 'Basics',
        icon: <HardDrive className="h-4 w-4 text-sky-400" />,
        keywords: 'appdata xdg config profile machine catalog sqlite logs self backup repo folder',
        summary: 'All runtime state lives outside this Git repository so backing up your code folder is always safe.',
        items: [
          {
            heading: 'Split Configuration Files (Zero Secrets in Git)',
            body: 'Backup Bridge splits configuration into two files stored strictly in OS AppData (Windows) or XDG (Linux): profile.json (shared backup groups, destinations, schedules, retention) and machine.json (machine-local folder paths, drive mounts, staging folder, tool paths). Your master passphrase is NEVER stored in either JSON file — it lives only in Windows DPAPI or Linux Secret Service / chmod 600 keyfile.',
            code: `Current machine (${config.machine.machineName} · ${config.machine.os}):\nConfig Dir:  ${dirs.configDir}\nState Dir:   ${dirs.stateDir}\nStaging Dir: ${dirs.stagingDir}\nLogs Dir:    ${dirs.logsDir}`,
          },
          {
            heading: 'Backing Up a Folder That Contains the Backup Bridge Repo',
            body: 'It is safe to keep the backup-bridge source checkout inside your Git projects root. Backup Bridge reads source folders and keeps staging, SQLite, logs and credentials outside the repository. Destination and staging folders must stay outside the source. Plain copies include the checkout files, dependency folders and build outputs when development exclusions are off.',
          },
          {
            heading: 'Special Dot-Folders Like .github Inside a Projects Folder',
            body: 'If you have a cloned GitHub profile or organization repository named ".github" inside your projects root (containing its own .git folder), Backup Bridge scans and backs it up cleanly alongside your other repositories. It does not interfere with sibling repositories.',
          },
        ],
      },
      {
        id: 'formats-exclusions',
        title: 'Backup Formats, Presets & Why Backup Size Is Smaller Than Disk Size',
        category: 'Backups',
        icon: <ShieldCheck className="h-4 w-4 text-emerald-400" />,
        keywords: 'size 6gb 20gb missing exclusions coverage file count node_modules target dist build bin venv plain copy tar zst bbx 7z differential diff full incremental baseline',
        summary: 'Understand selected files, coverage reports, backup formats, and Full vs Differential mode.',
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
            body: 'Backup Bridge supports self-contained Full snapshots, fast Differential snapshots, and a combined Weekly Full + Daily Differential strategy:\n• Full Snapshot: Complete self-contained archive or folder — serves as a Base Full baseline.\n• Differential (Changed Files Only): Compares the live scan against the local Base Full index (state/baselines/) and packs ONLY files added or modified since the last Full snapshot, plus an encrypted `.backup-bridge-diff.json` record of deleted paths (deleted filenames are never leaked in plaintext `.manifest.json`).\n• Weekly Full + Daily Differential (in Automatic jobs): Configure ONE daily job, choose your weekly Full day (e.g. Sunday), and Backup Bridge automatically runs a complete Base Full on that day and fast Differentials on the other 6 days (with a 7-day visual preview). If your PC was powered off on the Full day, the next run automatically promotes to Full once the previous Base Full exceeds 7 days.\n• Safety & Auto-Merged Restore: Retention pruning refuses to delete any Base Full archive referenced by a kept Differential snapshot, and clicking Restore... on a Differential archive automatically extracts the Base Full first, overlays the Differential archive, applies deletions, and runs `git fsck` on the merged tree. Dashboard shows your Full vs Diff totals and Base Full age, and Backups lets you filter by Full or Differential.',
          },
          {
            heading: 'Verification Modes (Balanced vs Thorough / Paranoid)',
            body: 'Balanced mode verifies the full AEAD cryptographic stream on every run and performs a full extract + hash + git fsck check every 7 days. Thorough/Paranoid mode extracts the archive into staging, verifies every restored file SHA-256, and runs git fsck on every single repository on every run. Note: Thorough extraction requires ~2x source size of free space on your Staging drive.',
          },
        ],
      },
      {
        id: 'verification-resume',
        title: 'Verification, Open IDEs / GitHub Desktop & Resuming Halfway Jobs',
        category: 'Reliability',
        icon: <RotateCcw className="h-4 w-4 text-violet-400" />,
        keywords: 'failed verification git fsck ide github desktop lock timeout resume halfway interrupted health unpushed dirty working tree',
        summary: 'Why verification fails when files change mid-run, what Git Health checks, how telemetry pinpoints exact repos, and how interrupted jobs recover.',
        items: [
          {
            heading: 'What Read-Only Git Repository Health Checks (Sources & Git)',
            body: 'The Read-Only Git Repository Health panel inspects every repository inside your bound source folders without EVER modifying, committing, resetting, or pushing them:\n• Working Tree: Shows uncommitted edits or untracked files (backed up normally, though active IDE saves during a run can trigger live-change checks).\n• Unpushed: Local commits ahead of your GitHub/remote tracking branch — code that exists ONLY on this PC until backed up or pushed.\n• Git Lock / Safety: Flags active `.git/index.lock` files or in-progress merges/rebases from Git or GitHub Desktop.\n• fsck Integrity: Clicking "Scan + git fsck" verifies every Git object inside `.git/objects` is uncorrupted on disk.',
          },
          {
            heading: 'Do I Need to Close IDEs or GitHub Desktop?',
            body: 'Backup Bridge detects running IDEs (VS Code, Cursor, Antigravity, JetBrains, Visual Studio) and GitHub Desktop, and waits for transient .git/index.lock files before starting. However, if a long backup runs while an IDE, dev server, or GitHub Desktop background fetch actively edits files or runs git gc inside your source folder, files read later in the run may differ from the initial scan hash. Closing GitHub Desktop / build watchers during multi-gigabyte Thorough runs avoids live-mutation verification mismatches.',
          },
          {
            heading: 'Pinpointing Exact Repos or Files on Verification Failure',
            body: 'Whenever content verification or git fsck fails, Backup Bridge logs and reports the exact failing repository path(s), git fsck output, whether a repo timed out (timeout is 5 minutes per repo with Windows core.longpaths=true enabled), and whether mismatched files changed live on disk during the run. External Git worktree/submodule pointers outside the archive are warned cleanly instead of causing false failures.',
          },
          {
            heading: 'Live-Changed File Approvals, Auto-Reconcile & Staging Cleanup',
            body: 'When a file changes live on disk mid-backup (for example, a Git reflog or open IDE save) while 0 files are missing and 0 files are corrupted, you control what happens under Restore & Vault -> Security & Vault -> "Files Modified Live During Backup":\n• Ask my approval before publishing (Default): Holds the completed staged copy on Dashboard -> Pending Approvals, lists every changed file, and lets you click "Approve, Re-verify & Publish" (re-verifies only those changed files against live disk SHA-256 and finishes in seconds) or "Discard & Clear".\n• Auto-reconcile & verify up to limit: Automatically re-copies and SHA-256 verifies up to N live-changed files (default 25) and finishes with a warning; above your limit it still asks for your approval.\n• Strict: Always fails immediately on any mid-run file change.\nGenuine storage corruption (where a copied file does NOT match live disk) ALWAYS fails hard and is never bypassed.\n\nUse Dashboard -> Staging Data & Failed-Job Cleanup (or `npm run cli -- staging list --sizes` / `staging clear --all`) to inspect local staging folders and destination `.bb-resume-*` folders, measure their disk usage, or wipe failed staging data cleanly (published snapshots and source folders can never be deleted).',
          },
          {
            heading: 'Recovering Halfway / Interrupted Jobs',
            body: '• Encrypted Archives: Once an archive finishes verification, if delivery fails partway (e.g. USB drive disconnected or cloud offline), Backup Bridge saves a durable checkpoint in state/pending/. Click "Resume All Pending" on the Dashboard (or run `npm run cli -- resume`) to finish copying the verified archive without re-scanning, re-compressing, or re-verifying.\n• Plain File Copies: Plain copies stage into a deterministic `.bb-resume-<group>` folder on the target drive. If interrupted halfway, the next run automatically reuses already-copied files whose size and timestamp match, copies only remaining files, verifies 100% of SHA-256 hashes, and then publishes the completed folder.',
          },
        ],
      },
      {
        id: 'multi-machine-sync',
        title: 'Multi-Machine Config Sync & Fleet Status (Windows + Linux)',
        category: 'Multi-Machine',
        icon: <Server className="h-4 w-4 text-sky-400" />,
        keywords: 'sync fleet 2 windows linux multiple machines github private config repo merge schedule status',
        summary: 'Sync settings cleanly across any number of Windows and Linux machines and monitor every machine’s backups & automatic jobs from one panel.',
        items: [
          {
            heading: 'Should I Create a Separate Private GitHub Repo for Config Sync?',
            body: 'YES — create ONE separate, empty, PRIVATE repository on GitHub (for example, `backup-bridge-config`) dedicated strictly to encrypted config & fleet heartbeats. Do NOT point config sync at your `backup-bridge` application source repo. Backup Bridge manages its own isolated local clone inside LocalAppData / XDG state (outside your source folders) so plaintext JSON never touches your Git working tree.',
          },
          {
            heading: 'Step-by-Step Setup Across 2+ Windows & Linux Machines',
            body: '1. Create an empty Private repo on GitHub (e.g. `git@github.com:<user>/backup-bridge-config.git` or HTTPS with your existing Git credential helper).\n2. On Machine #1 (Windows): Set your master passphrase in Restore & Vault -> Security & Vault. Enable "Channel B — Private Config Git Repo", paste the private config repo URL, and click "Encrypt & Push".\n3. On Machine #2 (Windows) and Machine #3+ (Linux): Set the EXACT SAME master passphrase (verify the 8-char Key ID matches!), enable Channel B, enter the same private config repo URL, and click "Pull & Decrypt".\n4. Adjust each machine’s local folder bindings in Sources & Git and Destinations (stored locally in `machine.json` — Windows paths like `C:\\Path\\To\\Projects` and Linux paths like `~/projects` never overwrite each other).',
          },
          {
            heading: 'Conflict-Free Merging & Viewing All Scheduled Jobs in One Panel',
            body: 'When multiple machines edit or sync concurrently, Backup Bridge fetches remote changes first, decrypts `fleet-profile.bbcfg`, merges Source Groups, Destinations, Schedules, Cloud Pull Jobs, and External Drives by stable ID + timestamp (respecting deletions via tombstones), and re-encrypts before pushing — eliminating binary Git conflicts. Each machine writes its own namespaced heartbeat (`fleet/<machine>_<id>.status.bbcfg`) containing BOTH its backup status AND its per-machine OS scheduled job status (last run, next run, healthy/issue) so Dashboard -> Multi-Machine Fleet Status shows every machine at a glance.',
          },
          {
            heading: 'Channel A (Drive/Cloud Vault) vs Channel B (Private Config Git Repo)',
            body: 'Channel A automatically writes encrypted `_config/*.bbcfg` revisions (last 5) alongside backups on every cloud/USB destination for offline recovery without GitHub. Channel B adds instant cross-machine sync and live multi-machine fleet/schedule visibility even across machines that do not share the same cloud drive.',
          },
        ],
      },
      {
        id: 'cloud-security',
        title: 'Cloud Connections, Encryption, Dropbox & Zero-OAuth Guarantee',
        category: 'Cloud & Privacy',
        icon: <Cloud className="h-4 w-4 text-emerald-400" />,
        keywords: 'cloud encryption tls oauth secrets dropbox google drive onedrive icloud nordlocker linux windows',
        summary: 'How Backup Bridge protects your backups in transit and at rest on both Windows and Linux without storing OAuth tokens.',
        items: [
          {
            heading: 'Zero Secrets or OAuth Tokens Leave Your Machine',
            body: 'For standard Local -> Cloud backups (Google Drive, OneDrive Personal/Business, Dropbox, iCloud Drive, NordLocker), Backup Bridge stores ZERO OAuth tokens, ZERO cloud passwords, and makes ZERO direct cloud API calls. It writes client-side encrypted `.bbx` archives into your already-signed-in local sync folder, and your official desktop sync client uploads those already-encrypted files over HTTPS/TLS. Cloud providers only see random ciphertext and a filename-free `.manifest.json`.',
          },
          {
            heading: 'Windows vs Linux Cloud Connections',
            body: '• Windows: Auto-detects Google Drive for Desktop (`G:\\My Drive`), OneDrive Personal & Business (registry + profile, Files On-Demand safe), Dropbox (`info.json` + folder), iCloud Drive (500 MB split volumes), and NordLocker (locked-vault check).\n• Linux: Auto-detects Dropbox (`~/.dropbox/info.json` + `~/Dropbox`) and common sync mounts (`~/GoogleDrive`, `~/OneDrive`, etc.). Because Google Drive, iCloud, and NordLocker do not ship native official Linux desktop clients, Linux users can bind any custom folder synced by Dropbox, `abraunegg/onedrive`, Insync, NAS/SMB/SSHFS mount, or External USB Drives (which work identically on both OSes via 3-tier drive identity).',
          },
          {
            heading: 'Are Connections to Cloud Services Properly Encrypted?',
            body: 'YES — with TWO independent layers of encryption:\n1. End-to-End Client-Side Encryption (at rest & before upload): Backup Bridge encrypts archives locally using scrypt + AES-256-GCM (`.tar.zst.bbx` / `.7z.bbx`) BEFORE files ever enter a cloud folder. Even if a cloud account is compromised, attackers only see authenticated ciphertext.\n2. Transport Encryption (in transit): Desktop sync clients, `git` over SSH/HTTPS, and `rclone` (when explicitly enabled) all communicate exclusively over TLS/HTTPS or SSH.',
          },
        ],
      },
      {
        id: 'rclone-restic-security',
        title: 'rclone & restic Security Model, Visibility, Updates & Cloud-to-Local Pull',
        category: 'Security',
        icon: <ShieldAlert className="h-4 w-4 text-amber-400" />,
        keywords: 'rclone restic breach extract exfiltrate disable audit log updates cloud pull c drive sync winget update install',
        summary: 'How to lock down rclone/restic, audit every command on the dedicated Cloud Pull page, and update optional tools in one click.',
        items: [
          {
            heading: 'Why rclone & restic Are Disabled by Default (and How to Toggle Them)',
            body: 'Backup Bridge does NOT need rclone or restic for normal encrypted backups or plain copies. Because rclone can hold cloud API OAuth tokens in its own config file (`rclone.conf`) and could be abused by malware if your OS account were ever compromised, BOTH `rclone` and `restic` are locked OFF by default in Backup Bridge (`Software & Security` and the dedicated `Cloud Pull` page). Enable them ONLY when you explicitly need them, and disable them again immediately afterwards. Updating or installing `rclone` or `restic` NEVER unlocks these kill-switches. For maximum defense-in-depth, encrypt `rclone.conf` with a configuration password (`rclone config` -> Set configuration password) and use read-only scopes where supported (e.g., Google Drive `drive.readonly`).',
          },
          {
            heading: 'Dedicated Cloud Pull Page & Full rclone Command Audit Trail',
            body: 'Cloud-to-Local Pull has its own sidebar page (`Cloud Pull`) separate from outbound `Destinations`. Backup Bridge enforces a Pull-Only guardrail (blocking local-to-cloud uploads via rclone), displays the exact `rclone` command and flags before execution, and records every invocation (timestamp, exact arguments, source remote, local destination, dry-run flag, duration, and status — including blocked attempts) in `logs/rclone-audit.jsonl`, viewable directly on the `Cloud Pull` page or via `npm run cli -- cloud-pull audit`.',
          },
          {
            heading: 'How Cloud-to-Local Pull Avoids Hitting Your C: Drive (and Does It Auto-Sync?)',
            body: 'Unlike Google Drive / OneDrive desktop apps (which mirror or cache files onto `C:`), `rclone sync <remote>: <ExternalDrive>\\Backup-Bridge\\Cloud-Pull\\<provider>\\current --backup-dir ...` downloads files straight from the cloud API over HTTPS in memory buffers and writes directly onto your plugged-in External Hard Drive — zero bytes are mirrored on `C:`. Deleted or overwritten cloud files are moved into `versions/<timestamp>/` instead of being permanently lost. Cloud-to-Local Pull does NOT continuously watch/auto-sync actively changing cloud files; it runs ONLY when you manually click "Pull Now" or run `backup-bridge cloud-pull run` on a schedule while your external drive is attached.',
          },
          {
            heading: 'Software Update Alerts & One-Click Updates (Git, 7-Zip, rclone, restic)',
            body: 'Open `Software & Security` and click "Check installed versions & updates" anytime to compare your installed versions against official allowlisted GitHub releases (`rclone/rclone`, `restic/restic`, `git-for-windows/git` / `git/git`, `ip7z/7zip`). On Windows, you can update or install any tool in one click via official `winget` package IDs right from its card (with installer output shown inline and versions refreshed automatically); on Linux, user-writable `rclone`/`restic` binaries support one-click self-update and system packages provide a one-click copyable CLI command alongside Official downloads. The desktop app also checks quietly on startup and shows a toast whenever an installed tool has an update.',
          },
        ],
      },
      {
        id: 'schedules-notifications',
        title: 'Automatic Jobs, System Tray & Windows / Linux Toast Notifications',
        category: 'Automation',
        icon: <CalendarClock className="h-4 w-4 text-sky-400" />,
        keywords: 'schedule task scheduler systemd cron tray startup login toast notification popup checkbox command prompt cmd silent hidden trace live log override attention ready weekly full daily diff',
        summary: 'Set up silent background schedules (including Weekly Full + Daily Diff), verify OS task sync, understand Attention badges, and configure OS popups.',
        items: [
          {
            heading: 'Silent Automatic Jobs, Weekly Full + Daily Diff & OS Drift Verification',
            body: 'In Automatic jobs, pick a Backup Strategy — including "Weekly Full + Daily Diff" (choose one Full day per week and run fast Differentials on the other 6 days, previewed on the 7-day strip) — plus optional Backup Method override and Source Groups (automatically inheriting each group’s destinations, with an optional collapsed Advanced destination override). Click "Save & apply jobs" to push every change directly into Windows Task Scheduler or Linux `systemd --user` timers / `cron`. On Windows, tasks launch via a silent `wscript.exe` background wrapper (`state/run-scheduled-hidden.vbs`) with zero Command Prompt popups and live Top Bar / Watch Live Log tracing. Each job card also displays the exact trigger registered in your OS and explains any "Ready (Attention)" warning inline (such as legacy console-window tasks, schedule time drift, or decoded Windows exit codes like `0x0` Success or `0x41303` Not run yet).',
          },
          {
            heading: 'Start in Tray on Sign-In & Native OS Popups (Windows & Linux)',
            body: 'The "Start Backup Bridge in the tray when I sign in" toggle configures Windows `HKCU\\...\\Run` or Linux `~/.config/autostart/backup-bridge.desktop` independently of scheduled tasks. Under Job notifications, toggling Job started, Job completed, Warning, or Failure saves immediately and triggers native Windows 11 / Linux (`notify-send` / desktop) popups even while Backup Bridge is minimized to the tray. Use "Send test notification" to confirm popups appear on your desktop.',
          },
        ],
      },
      {
        id: 'recovery-cli',
        title: 'Emergency Offline Recovery & Headless CLI Commands',
        category: 'Recovery',
        icon: <KeyRound className="h-4 w-4 text-emerald-400" />,
        keywords: 'restore decrypt bbx bbcfg offline recovery kit cli commands doctor',
        summary: 'Restore a full snapshot or single repo safely — even on a clean machine without Backup Bridge installed.',
        items: [
          {
            heading: 'Safe Restore Rules',
            body: 'Backup Bridge ALWAYS refuses to extract directly over a live source directory. Restore into a fresh empty folder via Restore & Vault -> Restore Wizard (supports browsing contents and single-repo selective restore) or CLI, verify files, and then move them across.',
            code: `npm run cli -- doctor\nnpm run cli -- dry-run [--mode full|differential] [--format tar-zst-bbx|7z-bbx|plain-copy]\nnpm run cli -- run [--mode full|differential] [--format <fmt>] [--destinations <id1,id2>]\nnpm run cli -- resume\nnpm run cli -- approvals list\nnpm run cli -- staging list --sizes\nnpm run cli -- staging clear --all\nnpm run cli -- fleet\nnpm run cli -- schedule inspect\nnpm run cli -- restore --archive <path.bbx> --dest <empty-folder>\nnode scripts/decrypt-bbx.mjs <backup.tar.zst.bbx> restored.tar.zst`,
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
            <BookOpen className="h-5 w-5 text-sky-400" />
            Help &amp; Architecture Guide
          </h1>
          <p className="text-xs text-slate-400">
            Maintained alongside every feature via the repository <code>help-page-sync</code> skill — complete offline reference for Windows &amp; Linux.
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
                ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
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
                    <h3 className="text-xs font-semibold text-sky-300">{item.heading}</h3>
                    <p className="text-xs text-slate-300 whitespace-pre-line leading-relaxed">{item.body}</p>
                    {item.code && (
                      <pre className="mt-2 rounded bg-slate-950/80 border border-slate-800 p-2.5 text-[11px] font-mono text-emerald-300 overflow-x-auto">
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
    </div>
  );
};
