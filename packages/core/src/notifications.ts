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
      // Do NOT shell PowerShell from headless scheduled tasks (triggers Windows Defender/AMSI heuristics).
      // Desktop GUI handles native Electron Notifications in-process; headless scheduled alerts write desktop notes on warning/failure.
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
