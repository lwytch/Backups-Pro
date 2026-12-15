# Install a per-user Windows Start Menu shortcut for this built Backups Pro checkout.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$appDir = Join-Path $root 'packages/desktop'
$electron = Join-Path $root 'node_modules/electron/dist/electron.exe'
$iconPath = Join-Path $appDir 'assets/backups-pro.ico'
$pngIconPath = Join-Path $appDir 'assets/backups-pro.png'
$appUserModelId = 'BackupsPro.Desktop'

foreach ($file in $electron, $iconPath, $pngIconPath, (Join-Path $appDir 'dist/index.html'), (Join-Path $appDir 'dist-electron/main.js'), (Join-Path $appDir 'dist-electron/backup-worker.js')) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw 'Run npm ci and npm run build before installing the shortcut.' }
}

$programs = [Environment]::GetFolderPath('Programs')
$shortcutPath = Join-Path $programs 'Backups Pro.lnk'

# Remove legacy Backup Bridge shortcut and any stale auto-created Electron.lnk that
# claimed BackupsPro.Desktop or this checkout's electron.exe (otherwise Windows 11
# Start Menu deduplicates by AppUserModelID and hides Backups Pro under "Electron").
$legacyLnk = Join-Path $programs 'Backup Bridge.lnk'
if (Test-Path -LiteralPath $legacyLnk) { Remove-Item -LiteralPath $legacyLnk -Force -ErrorAction SilentlyContinue }

$shellApp = New-Object -ComObject Shell.Application
$programsNs = $shellApp.NameSpace($programs)
$wshShell = New-Object -ComObject WScript.Shell
foreach ($existing in Get-ChildItem -LiteralPath $programs -Filter '*.lnk' -File -ErrorAction SilentlyContinue) {
    if ($existing.Name -ieq 'Backups Pro.lnk') { continue }
    $existingAumid = ''
    try {
        $shellItem = $programsNs.ParseName($existing.Name)
        if ($null -ne $shellItem) {
            $existingAumid = [string]$shellItem.ExtendedProperty('System.AppUserModel.ID')
        }
    } catch { }
    $existingTarget = ''
    try {
        $existingTarget = [string]($wshShell.CreateShortcut($existing.FullName).TargetPath)
    } catch { }
    if ($existingAumid -ieq $appUserModelId -or $existingTarget -ieq $electron) {
        Remove-Item -LiteralPath $existing.FullName -Force -ErrorAction SilentlyContinue
        Write-Output "Removed conflicting Start menu shortcut: $($existing.Name)"
    }
}

$link = $wshShell.CreateShortcut($shortcutPath)
$link.TargetPath = $electron
$link.Arguments = '"' + $appDir + '"'
$link.WorkingDirectory = $root
$link.IconLocation = $iconPath + ',0'
$link.Description = 'Open the Backups Pro dashboard'
$link.Save()

# Stamp System.AppUserModel.ID onto the shortcut so Windows Taskbar and notifications
# bind the running Backups Pro window directly to this shortcut and its B icon instead
# of falling back to electron.exe's embedded icon.
if (-not ('BackupsProShellProps' -as [type])) {
    Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class BackupsProShellProps
{
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    private struct PROPERTYKEY
    {
        public Guid fmtid;
        public uint pid;
    }

    [StructLayout(LayoutKind.Explicit, Size = 24)]
    private struct PROPVARIANT
    {
        [FieldOffset(0)] public ushort vt;
        [FieldOffset(2)] public ushort wReserved1;
        [FieldOffset(4)] public ushort wReserved2;
        [FieldOffset(6)] public ushort wReserved3;
        [FieldOffset(8)] public IntPtr ptr;
        [FieldOffset(16)] public IntPtr extra;
    }

    [ComImport]
    [Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IPropertyStore
    {
        int GetCount(out uint cProps);
        int GetAt(uint iProp, out PROPERTYKEY pkey);
        int GetValue(ref PROPERTYKEY key, out PROPVARIANT pv);
        int SetValue(ref PROPERTYKEY key, ref PROPVARIANT pv);
        int Commit();
    }

    [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = true)]
    private static extern int SHGetPropertyStoreFromParsingName(
        string pszPath,
        IntPtr pbc,
        uint flags,
        ref Guid riid,
        out IPropertyStore ppv);

    [DllImport("ole32.dll", PreserveSig = true)]
    private static extern int PropVariantClear(ref PROPVARIANT pvar);

    [DllImport("shell32.dll")]
    private static extern void SHChangeNotify(int wEventId, uint uFlags, IntPtr dwItem1, IntPtr dwItem2);

    private const uint GPS_READWRITE = 0x00000002;
    private const ushort VT_LPWSTR = 31;
    private const int SHCNE_ASSOCCHANGED = 0x08000000;

    public static void SetAppUserModelId(string shortcutPath, string appId)
    {
        Guid iid = new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
        IPropertyStore store;
        int hr = SHGetPropertyStoreFromParsingName(shortcutPath, IntPtr.Zero, GPS_READWRITE, ref iid, out store);
        if (hr != 0 || store == null) Marshal.ThrowExceptionForHR(hr);
        try
        {
            PROPERTYKEY pkey = new PROPERTYKEY
            {
                fmtid = new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),
                pid = 5
            };
            PROPVARIANT pv = new PROPVARIANT
            {
                vt = VT_LPWSTR,
                ptr = Marshal.StringToCoTaskMemUni(appId)
            };
            try
            {
                hr = store.SetValue(ref pkey, ref pv);
                if (hr != 0) Marshal.ThrowExceptionForHR(hr);
                hr = store.Commit();
                if (hr != 0) Marshal.ThrowExceptionForHR(hr);
            }
            finally
            {
                PropVariantClear(ref pv);
            }
        }
        finally
        {
            Marshal.ReleaseComObject(store);
        }
        SHChangeNotify(SHCNE_ASSOCCHANGED, 0, IntPtr.Zero, IntPtr.Zero);
    }
}
"@
}

[BackupsProShellProps]::SetAppUserModelId($shortcutPath, $appUserModelId)

# Register per-user AppUserModelId display name & icon for native Windows toast notifications
# so toasts show "Backups Pro" with the B logo without creating a conflicting Electron.lnk shortcut.
$aumidRegPath = "HKCU:\Software\Classes\AppUserModelId\$appUserModelId"
if (!(Test-Path -LiteralPath $aumidRegPath)) { New-Item -Path $aumidRegPath -Force | Out-Null }
Set-ItemProperty -Path $aumidRegPath -Name 'DisplayName' -Value 'Backups Pro' -Type String
Set-ItemProperty -Path $aumidRegPath -Name 'IconUri' -Value $pngIconPath -Type String
Set-ItemProperty -Path $aumidRegPath -Name 'IconBackgroundColor' -Value 'FF0A0C10' -Type String

Write-Output "Installed Backups Pro in the current user Start menu (AppUserModelID: $appUserModelId)."
