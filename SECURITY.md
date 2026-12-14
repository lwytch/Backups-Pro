# Security Policy

## Security & Privacy Guarantees

**Backups Pro** is designed around strict zero-trust encryption, zero-PII repository hygiene, and read-only source safety:

- **Zero secrets or personal data in Git:** All runtime configuration, SQLite history, logs, staging workspaces, and credentials live strictly outside the source repository in OS AppData (`%APPDATA%\BackupsPro`, `%LOCALAPPDATA%\BackupsPro` on Windows) or XDG (`~/.config/backups-pro`, `~/.local/state/backups-pro` on Linux).
- **Zero CLI passphrase leaks:** Native AEAD archives (`.tar.zst.bbx`, `.7z.bbx`, `.bbcfg`) stream encryption in-process using Node.js `node:crypto` (memory-hard `scrypt` / `argon2id` key derivation + authenticated 64 KB `AES-256-GCM` chunks). Master passphrases are never passed as command-line arguments, never written to `.bbcfg` bundles, and never logged.
- **OS-backed credential storage:** Passphrases are stored using Windows DPAPI (`CryptProtectData`, `CurrentUser`) or Linux Secret Service (`secret-tool` / `libsecret`) with a `chmod 600` private keyfile fallback on headless Linux systems.
- **Strictly read-only on source Git repositories:** Backups Pro inspects Git health using read-only commands (`git status`, `git rev-list`, `git fsck`) and never mutates, commits, cleans, resets, or pushes user repositories.
- **Privacy-safe destination manifests:** `.manifest.json` files placed alongside encrypted backups contain archive verification metadata (format, mode, hashes, sizes, timestamps) and never expose local file paths, coverage samples, or passphrases.
- **Cloud-sync safety & placeholder protection:** Mutable chunk stores (`restic`) and live `.git` mirrors are hard-blocked inside desktop cloud sync folders (Google Drive, OneDrive, Dropbox, iCloud, NordLocker). Backups Pro never hydrates OneDrive Files On-Demand or iCloud placeholders when listing or reconciling backups.
- **Default-off optional external tools:** `rclone` (Cloud-to-Local Pull) and `restic` are locked OFF by default per machine, never unlocked by multi-machine config sync, and every `rclone` invocation (including blocked attempts) is logged in `logs/rclone-audit.jsonl` with a pull-only guardrail.

## Supported Versions

| Version | Supported |
| :--- | :--- |
| Latest (`v1.1.x`) | Yes |

## Reporting a Vulnerability

If you discover a security vulnerability in Backups Pro, please report it responsibly:

1. **Do not open a public issue** for security vulnerabilities.
2. Use GitHub's [private vulnerability reporting](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability) feature on this repository (or contact the maintainer privately).
3. Include a clear description of the vulnerability, affected platform (Windows/Linux), and reproduction steps.
4. Allow reasonable time for a fix before public disclosure.

## Threat Model & Honest Boundaries

- **Local OS account compromise:** Backups Pro protects archived data at rest on cloud providers and external drives against unauthorized third-party access. Like any local backup tool running in your user session, sufficiently privileged local malware running under your OS account could access live source files or invoke DPAPI/Secret Service.
- **Plain File Copies:** The opt-in **Plain File Copy** format writes unencrypted readable folders strictly to Local, USB, or NAS drives (blocked on cloud sync folders). Use encrypted **Native AEAD (`.tar.zst.bbx`)** or **7-Zip AEAD (`.7z.bbx`)** whenever confidentiality at rest is required.
- **Linux keyfile fallback:** On Linux systems without a running Secret Service (`libsecret` / `secret-tool`), the fallback keyfile (`~/.config/backups-pro/passphrase`) is restricted to `chmod 600` (owner read/write only) and stores a recoverable passphrase — install `libsecret-tools` for desktop keyring protection.
- **Local logs:** Structured run logs under `logs/` can contain local folder and filenames for troubleshooting and should be treated as private local files.
- **Outbound network activity:** Backups Pro makes zero telemetry or analytics calls. The only optional outbound network requests are allowlisted GitHub release version lookups in **Software & Security**, user-configured Channel B `git push`/`git pull`, and user-triggered `rclone` Cloud Pull jobs when explicitly enabled.

## Repository & Supply-Chain Security Baseline

- **Pre-Commit Hygiene Gate:** Local commits run `.githooks/pre-commit` (`node scripts/check-repo-hygiene.mjs --staged` plus `gitleaks protect --staged --redact --no-banner` when `gitleaks` is installed).
- **CI Hygiene, Secret Scan & Dual-OS Verification:** `.github/workflows/hygiene-and-gitleaks.yml` runs the repository hygiene check and a full-history Gitleaks secret scan on pushes and pull requests; `.github/workflows/ci.yml` verifies `npm ci` and `npm run verify:all` across both `ubuntu-latest` and `windows-latest` alongside GitHub Dependency Review on pull requests.
- **Automated Dependency Hygiene:** `.github/dependabot.yml` opens weekly pull requests for `github-actions` and `npm` workspace dependencies; `packages/desktop` pins Vite to `^6.4.6` (`CVE-2026-140097` / `GHSA-p4f5-76q4-ffq7` fixed baseline).
- **Loopback-Only Development Server:** The released desktop app serves static built files (`dist/index.html`) and never runs a Vite dev server. During local development (`npm run dev:desktop`), Vite is pinned to `127.0.0.1:5173` (`--host 127.0.0.1`, `strictPort: true`, `fs.strict: true`, loopback `allowedHosts`), and Electron validates `VITE_DEV_SERVER_URL` strictly to unauthenticated `http:` loopback origins with strict origin equality in `will-navigate`.
- **Public OSS Firewall:** See [`docs/PUBLIC-OSS-FIREWALL.md`](./docs/PUBLIC-OSS-FIREWALL.md) for the 10-step sanitisation gate enforced before public releases.
