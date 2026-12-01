# Clean Rename & History Reset Guide (`backup-scripts` -> `backup-bridge`)

Follow these exact steps once you are ready to transition your local folder and GitHub repository cleanly to **Backup Bridge** with zero legacy `backup-scripts` commit history:

## Step 1 — Create (or Rename) Your Private GitHub Repository
- **Option A (Brand-new private repo — cleanest)**:
  1. On GitHub, create a brand-new **Private** empty repository named `backup-bridge` (do NOT initialize with a README or license).
- **Option B (Rename existing private repo)**:
  1. On GitHub, open `backup-scripts` -> **Settings** -> **General** -> Rename to `backup-bridge` (ensure visibility is **Private**).

## Step 2 — Create a Clean Orphan Root Commit & Enable Pre-Commit Gate
Run in PowerShell (from the repository root):

```powershell
# 1. Verify hygiene, types, tests, and build first
npm run verify:all

# 2. Configure local pre-commit security/PII hook
npm run setup:hooks

# 3. Reset to a clean orphan main branch (removes old backup-scripts commits and cursor branch)
git checkout --orphan backup-bridge-clean
git add -A
git commit -m "feat: initialize Backup Bridge v1.0.0"
git branch -D main
git branch -D cursor/git-snapshot-backup-0a21 2>$null
git branch -m backup-bridge-clean main

# 4. Point origin to your private backup-bridge repo and push
git remote set-url origin https://github.com/<your-github-username>/backup-bridge.git
git push -u origin main --force
```

## Step 3 — Rename the Local Folder Cleanly
1. Close any editor windows or terminals currently open inside `backup-scripts`.
2. Rename the folder from `backup-scripts` to `backup-bridge` (e.g. `Rename-Item .\backup-scripts backup-bridge`).
3. Reopen your IDE in `backup-bridge` and run `npm run verify:all` to confirm everything passes cleanly.
