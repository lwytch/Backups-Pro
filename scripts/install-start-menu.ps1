# Install a per-user Windows Start Menu shortcut for this built Backups Pro checkout.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$appDir = Join-Path $root 'packages/desktop'
$electron = Join-Path $root 'node_modules/electron/dist/electron.exe'
foreach ($file in $electron, (Join-Path $appDir 'dist/index.html'), (Join-Path $appDir 'dist-electron/main.js'), (Join-Path $appDir 'dist-electron/backup-worker.js')) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Run npm ci and npm run build before installing the shortcut.' }
}
$programs = [Environment]::GetFolderPath('Programs')
# Remove legacy Backup Bridge shortcut if present
$legacyLnk = Join-Path $programs 'Backup Bridge.lnk'
if (Test-Path -LiteralPath $legacyLnk) { Remove-Item -LiteralPath $legacyLnk -Force -ErrorAction SilentlyContinue }

$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $programs 'Backups Pro.lnk'))
$link.TargetPath = $electron
$link.Arguments = '"' + $appDir + '"'
$link.WorkingDirectory = $root
$link.IconLocation = (Join-Path $appDir 'assets/backups-pro.ico') + ',0'
$link.Description = 'Open the Backups Pro dashboard'
$link.Save()
Write-Output 'Installed Backups Pro in the current user Start menu.'
