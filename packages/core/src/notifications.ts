import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { getDesktopDirectory, writeFileAtomic } from './paths.js';
import type { NotificationSettings } from './types.js';

export type ToastSeverity = 'success' | 'warning' | 'error' | 'info';

/**
 * Fires a native OS toast notification from headless CLI or background scheduled tasks.
 * Never throws (notification failure must never abort a backup).
 */
export async function sendOsToastNotification(
  title: string,
  body: string,
  severity: ToastSeverity = 'info'
): Promise<void> {
  if (process.env.BACKUPS_PRO_DISABLE_TOASTS === '1' || process.env.BACKUP_BRIDGE_DISABLE_TOASTS === '1') return;

  try {
    if (process.platform === 'win32') {
      const iconKind = severity === 'error' ? 'Error' : severity === 'warning' ? 'Warning' : 'Info';
      const psScript = `
        try {
          [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
          [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
          $t = [System.Security.SecurityElement]::Escape($env:BB_TOAST_TITLE)
          $b = [System.Security.SecurityElement]::Escape($env:BB_TOAST_BODY)
          $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
          $xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
          $toast = New-Object Windows.UI.Notifications.ToastNotification $xml
          $appId = if (Test-Path -LiteralPath 'HKCU:\\Software\\Classes\\AppUserModelId\\BackupsPro.Desktop') { 'BackupsPro.Desktop' } else { '{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe' }
          $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
          $notifier.Show($toast)
        } catch {
          try {
            Add-Type -AssemblyName System.Windows.Forms
            Add-Type -AssemblyName System.Drawing
            $n = New-Object System.Windows.Forms.NotifyIcon
            $n.Icon = [System.Drawing.SystemIcons]::Information
            $n.Visible = $true
            $n.ShowBalloonTip(8000, $env:BB_TOAST_TITLE, $env:BB_TOAST_BODY, [System.Windows.Forms.ToolTipIcon]::${iconKind})
            Start-Sleep -Milliseconds 1200
            $n.Dispose()
          } catch {}
        }
      `;
      await new Promise<void>((resolve) => {
        execFile(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
          { windowsHide: true, timeout: 8000, env: { ...process.env, BB_TOAST_TITLE: title.slice(0, 120), BB_TOAST_BODY: body.slice(0, 300) } },
          () => resolve()
        );
      });
      return;
    }

    // Linux (notify-send)
    const urgency = severity === 'error' ? 'critical' : severity === 'warning' ? 'normal' : 'low';
    await new Promise<void>((resolve) => {
      execFile('notify-send', ['-a', 'Backups Pro', '-u', urgency, title, body], { timeout: 5000 }, () => resolve());
    });
  } catch {
    // Ignore toast errors silently
  }
}

export async function writeDesktopAlertNote(
  kind: 'FAILED' | 'WARNING' | 'OVERDUE',
  machineName: string,
  summary: string,
  logPath?: string
): Promise<void> {
  const desktop = getDesktopDirectory();
  try {
    await fsp.access(desktop);
  } catch {
    return;
  }
  const filePath = path.join(desktop, `Backups Pro ${kind}.txt`);
  const content = [
    `Backups Pro — ${kind}`,
    '',
    `Time:     ${new Date().toISOString()}`,
    `Machine:  ${machineName}`,
    `Summary:  ${summary}`,
    logPath ? `Log:      ${logPath}` : '',
    '',
    'Older verified backups and your master passphrase were NOT modified.',
    'Open Backups Pro to inspect details or run a manual backup.',
    'This note is removed automatically after the next healthy backup.',
    '',
  ]
    .filter((l) => l !== null)
    .join('\n');

  await writeFileAtomic(filePath, content).catch(() => {});
}

export async function clearDesktopAlertNotes(): Promise<void> {
  const desktop = getDesktopDirectory();
  for (const kind of ['FAILED', 'WARNING', 'OVERDUE']) {
    await fsp.rm(path.join(desktop, `Backups Pro ${kind}.txt`), { force: true }).catch(() => {});
    await fsp.rm(path.join(desktop, `Backup Bridge ${kind}.txt`), { force: true }).catch(() => {});
  }
}

export async function dispatchBackupAlerts(params: {
  settings: NotificationSettings;
  severity: ToastSeverity;
  machineName: string;
  title: string;
  body: string;
  logPath?: string;
}): Promise<void> {
  const { settings, severity, machineName, title, body, logPath } = params;
  const shouldToast =
    (severity === 'info' && settings.toastOnStart) ||
    (severity === 'success' && settings.toastOnSuccess) ||
    (severity === 'warning' && settings.toastOnWarning) ||
    (severity === 'error' && settings.toastOnFailure);

  if (shouldToast) {
    await sendOsToastNotification(title, body, severity);
  }

  if (severity === 'error' && settings.desktopNoteOnFailure) {
    await writeDesktopAlertNote('FAILED', machineName, body, logPath);
  } else if (severity === 'warning' && settings.desktopNoteOnWarning !== false) {
    await writeDesktopAlertNote('WARNING', machineName, body, logPath);
  } else if (severity === 'success') {
    await clearDesktopAlertNotes();
  }
}
