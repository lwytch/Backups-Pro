# Install a per-user shortcut for this built checkout.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$appDir = Join-Path $root 'packages/desktop'
$electron = Join-Path $root 'node_modules/electron/dist/electron.exe'
foreach ($file in $electron, (Join-Path $appDir 'dist/index.html'), (Join-Path $appDir 'dist-electron/main.js'), (Join-Path $appDir 'dist-electron/backup-worker.js')) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Run npm ci and npm run build before installing the shortcut.' }
}
$programs = [Environment]::GetFolderPath('Programs')
$link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path $programs 'Backup Bridge.lnk'))
$link.TargetPath = $electron
$link.Arguments = '"' + $appDir + '"'
$link.WorkingDirectory = $root
$link.IconLocation = (Join-Path $appDir 'assets/bridge.ico') + ',0'
$link.Description = 'Open the Backup Bridge dashboard'
$link.Save()
Write-Output 'Installed Backup Bridge in the current user Start menu.'
