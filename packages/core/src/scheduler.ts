import { execFile } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileAsync } from './process.js';
import { ensureAppDirectories, getPlatformOS, resolveAppDirectories, sanitizeSlug, writeFileAtomic } from './paths.js';
import type { ExternalScheduleInfo, ScheduleConfig } from './types.js';
import { validateFileSelection } from './source-selection.js';
import { validateRetentionPolicy } from './retention.js';


export const LEGACY_WINDOWS_TASK_NAME = 'GitProjectsSnapshotBackup';
export const LEGACY_LINUX_UNIT_NAME = 'git-projects-backup.timer';

function getWindowsTaskName(scheduleId: string): string {
  return `BackupsPro-${sanitizeSlug(scheduleId, 'default', 32)}`;
}

function getLinuxUnitStem(scheduleId: string): string {
  return `backups-pro-${sanitizeSlug(scheduleId, 'default', 32)}`;
}

const DAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

export function decodeWindowsTaskResult(hex?: string): string {
  if (!hex) return '—';
  const norm = hex.trim().toUpperCase();
  switch (norm) {
    case '0X0':
      return 'Success (0x0)';
    case '0X41300':
      return 'Ready (0x41300)';
    case '0X41301':
      return 'Currently running (0x41301)';
    case '0X41302':
      return 'Disabled (0x41302)';
    case '0X41303':
      return 'Not run yet (0x41303)';
    case '0X41306':
      return 'Stopped by user (0x41306)';
    case '0X41325':
      return 'Queued by Task Scheduler (0x41325)';
    case '0X1':
      return 'Backup job returned an error (0x1) — check Recent job history or logs';
    case '0X2':
      return 'Launcher or file path not found (0x2) — click Save & apply jobs';
    case '0X800704C7':
      return 'Canceled by user (0x800704C7)';
    default:
      return `Exit code ${hex}`;
  }
}

/**
 * Live External OS Schedule Inspector.
 * Reads ACTUAL tasks/timers directly from Windows Task Scheduler or Linux systemd/cron,
 * flags drift, broken binary paths, exit errors, console-popup tasks, and legacy `GitProjectsSnapshotBackup` tasks.
 */
export async function inspectExternalSchedules(
  expectedCliPath?: string,
  reportErrors = false,
  expectedSchedules?: ScheduleConfig[]
): Promise<ExternalScheduleInfo[]> {
  const platform = getPlatformOS();
  const out: ExternalScheduleInfo[] = [];

  if (platform === 'windows') {
    const psScript = `
      $tasks = Get-ScheduledTask -ErrorAction Stop | Where-Object {
        $_.TaskName -like 'BackupsPro*' -or $_.TaskName -like 'BackupBridge*' -or $_.TaskName -eq '${LEGACY_WINDOWS_TASK_NAME}'
      }
      $res = foreach ($t in $tasks) {
        $info = $null
        try { $info = Get-ScheduledTaskInfo -TaskName $t.TaskName -TaskPath $t.TaskPath -ErrorAction SilentlyContinue } catch {}
        $act = $t.Actions | Select-Object -First 1
        $trigParts = @()
        $primaryTime = ''
        $primaryCadence = ''
        foreach ($tr in @($t.Triggers)) {
          $cn = [string]$tr.CimClass.CimClassName
          $sb = [string]$tr.StartBoundary
          $hhmm = ''
          if ($sb -match 'T(\\d{2}:\\d{2})') { $hhmm = $Matches[1] }
          if ($cn -like '*Daily*') {
            $primaryCadence = 'daily'
            $primaryTime = $hhmm
            $trigParts += ("Daily at " + $hhmm)
          } elseif ($cn -like '*Weekly*') {
            $primaryCadence = 'weekly'
            $primaryTime = $hhmm
            $trigParts += ("Weekly (" + [string]$tr.DaysOfWeek + ") at " + $hhmm)
          } elseif ($cn -like '*Logon*') {
            $trigParts += 'On sign-in'
          } elseif ($cn -like '*SessionStateChange*') {
            $trigParts += 'On unlock'
          }
        }
        [PSCustomObject]@{
          taskName = [string]$t.TaskName
          state = [string]$t.State
          enabled = [bool]($t.Settings.Enabled)
          execute = if ($act) { [string]$act.Execute } else { '' }
          arguments = if ($act) { [string]$act.Arguments } else { '' }
          triggerSummary = ($trigParts -join ' + ')
          primaryCadence = $primaryCadence
          primaryTime = $primaryTime
          nextRun = if ($info -and $info.NextRunTime -and $info.NextRunTime.Year -gt 1999) { $info.NextRunTime.ToString('o') } else { '' }
          lastRun = if ($info -and $info.LastRunTime -and $info.LastRunTime.Year -gt 1999) { $info.LastRunTime.ToString('o') } else { '' }
          lastResult = if ($info) { ('0x{0:X}' -f ([uint32]$info.LastTaskResult)) } else { '' }
        }
      }
      $res | ConvertTo-Json -Compress
    `;
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', psScript],
        { timeout: 10_000, maxBuffer: 2 * 1024 * 1024 }
      );
      const trimmed = stdout.trim();
      if (trimmed) {
        const parsed = JSON.parse(trimmed) as Array<Record<string, unknown>> | Record<string, unknown>;
        const rows = Array.isArray(parsed) ? parsed : [parsed];
        for (const row of rows) {
          const taskName = String(row.taskName ?? '');
          const isLegacy = taskName === LEGACY_WINDOWS_TASK_NAME || taskName.startsWith('BackupBridge-');
          const isManaged = taskName.startsWith('BackupsPro-');
          const enabled = Boolean(row.enabled);
          const cmd = `${String(row.execute ?? '')} ${String(row.arguments ?? '')}`.trim();
          const lastResult = String(row.lastResult ?? '');
          const silentBackground = String(row.execute ?? '').toLowerCase().includes('wscript');
          const rawTriggerSummary = String(row.triggerSummary ?? '').trim();
          const primaryTime = String(row.primaryTime ?? '').trim();
          const primaryCadence = String(row.primaryCadence ?? '').trim();
          const issues: string[] = [];

          if (isLegacy) {
            issues.push('Legacy scheduled task detected — remove it to avoid duplicate backups.');
          }
          if (!enabled) {
            issues.push('Scheduled task is disabled in Windows Task Scheduler.');
          }
          if (lastResult && lastResult !== '0x0' && lastResult !== '0x41303' && lastResult !== '0x41301' && lastResult !== '0x41300' && lastResult !== '0x41325') {
            issues.push(`Last Windows run failed: ${decodeWindowsTaskResult(lastResult)}.`);
          }
          if (expectedCliPath && isManaged && !cmd.toLowerCase().includes(path.resolve(expectedCliPath).toLowerCase())) {
            issues.push('Registered CLI path differs from this Backups Pro checkout — click "Save & apply jobs" to update.');
          }
          if (isManaged && !silentBackground) {
            issues.push('Task still uses the old visible Command Prompt launcher — click "Save & apply jobs" to switch to silent background mode.');
          }
          if (isManaged && expectedSchedules) {
            const matchedSched = expectedSchedules.find((s) => getWindowsTaskName(s.id) === taskName);
            if (matchedSched && matchedSched.enabled) {
              const expectedCadence =
                matchedSched.backupModeOverride === 'weekly-full-daily-diff' ? 'daily' : matchedSched.cadence;
              if (primaryTime && primaryTime !== matchedSched.time) {
                issues.push(
                  `Windows Task Scheduler is still set to ${primaryTime} (saved job is ${matchedSched.time}) — click "Save & apply jobs".`
                );
              } else if (primaryCadence && primaryCadence !== expectedCadence) {
                issues.push(
                  `Windows Task Scheduler cadence (${primaryCadence}) differs from saved job (${expectedCadence}) — click "Save & apply jobs".`
                );
              }
            }
          }

          const triggerSummary = rawTriggerSummary
            ? `${rawTriggerSummary}${isManaged ? (silentBackground ? ' · Silent background' : ' · Visible console (legacy)') : ''}`
            : undefined;

          out.push({
            id: taskName,
            os: 'windows',
            engine: 'windows-task-scheduler',
            taskName,
            isManagedByBackupsPro: isManaged,
            isLegacyTask: isLegacy,
            enabled,
            state: String(row.state ?? 'Unknown'),
            nextRunAt: row.nextRun ? String(row.nextRun) : undefined,
            lastRunAt: row.lastRun ? String(row.lastRun) : undefined,
            lastResult: lastResult || undefined,
            lastResultLabel: decodeWindowsTaskResult(lastResult),
            triggerSummary,
            silentBackground,
            commandLine: cmd,
            healthy: issues.length === 0,
            issues,
          });
        }
      }
    } catch (error) {
      if (reportErrors) throw new Error('Could not read Windows Task Scheduler: ' + String(error));
      // Background diagnostics tolerate a restricted scheduler.
    }
    return out;
  }

  // Linux: inspect systemd --user timers first, then crontab
  try {
    const { stdout } = await execFileAsync(
      'systemctl',
      ['--user', 'list-timers', '--all', '--no-pager', '--output=json'],
      { timeout: 6000 }
    );
    const timers = JSON.parse(stdout) as Array<Record<string, unknown>>;
    for (const t of timers) {
      const unit = String(t.unit ?? '');
      if (!unit.startsWith('backups-pro-') && !unit.startsWith('backup-bridge-') && unit !== LEGACY_LINUX_UNIT_NAME) continue;
      const isLegacy = unit === LEGACY_LINUX_UNIT_NAME || unit.startsWith('backup-bridge-');
      const issues: string[] = isLegacy
        ? [`Legacy ${unit} timer detected — remove to prevent duplicate backups.`]
        : [];
      out.push({
        id: unit,
        os: 'linux',
        engine: 'systemd-user',
        taskName: unit,
        isManagedByBackupsPro: unit.startsWith('backups-pro-'),
        isLegacyTask: isLegacy,
        enabled: true,
        state: 'Active',
        nextRunAt: typeof t.next === 'number' && t.next > 0 ? new Date(t.next / 1000).toISOString() : undefined,
        lastRunAt: typeof t.last === 'number' && t.last > 0 ? new Date(t.last / 1000).toISOString() : undefined,
        healthy: issues.length === 0,
        issues,
      });
    }
  } catch {
    // systemd user session unavailable
  }

  // Also check user crontab
  try {
    const { stdout } = await execFileAsync('crontab', ['-l'], { timeout: 5000 });
    for (const line of stdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      if (trimmed.includes('backups-pro') || trimmed.includes('backup-bridge') || trimmed.includes('git-projects-backup')) {
        const isLegacy = trimmed.includes('git-projects-backup') || (trimmed.includes('backup-bridge') && !trimmed.includes('backups-pro'));
        out.push({
          id: `cron:${trimmed.match(/--schedule-id '([a-zA-Z0-9_-]+)'/)?.[1] ?? trimmed.slice(0, 32)}`,
          os: 'linux',
          engine: 'cron',
          taskName: isLegacy ? 'cron (legacy task)' : 'cron (backups-pro)',
          isManagedByBackupsPro: !isLegacy,
          isLegacyTask: isLegacy,
          enabled: true,
          state: 'Scheduled',
          commandLine: trimmed,
          healthy: !isLegacy,
          issues: isLegacy ? ['Legacy cron entry found — clean up to avoid duplicate runs.'] : [],
        });
      }
    }
  } catch {
    // no crontab
  }

  return out;
}

/**
 * Installs / synchronizes Backups Pro schedules into the OS scheduler:
 * - Windows: Task Scheduler with Daily/Weekly + AtLogOn (+2m) + OnWorkstationUnlock (StateChange=8) + RestartOnFailure!
 * - Linux: `systemd --user` timers with `Persistent=true` + `OnBootSec=2min` (or `cron` + `@reboot` fallback).
 */
export function validateSchedule(job: ScheduleConfig): void {
  const selectionIssues = validateFileSelection(job.fileSelectionOverride, job.excludeDirectoriesOverride, job.excludeFileNamesOverride, true);
  if (selectionIssues.length) throw new Error(`Invalid automatic job file selection: ${selectionIssues.join(' ')}`);
  const retentionIssues = validateRetentionPolicy(job.retentionOverride, `Schedule "${job.name}"`);
  if (retentionIssues.length) throw new Error(`Invalid automatic job retention: ${retentionIssues.join(' ')}`);
  const validFormats = new Set(['inherit', 'tar-zst-bbx', '7z-bbx', '7z-aes256', 'restic', 'plain-copy', 'encrypted-mirror', 'git-bundle-bbx']);
  const validModes = new Set(['inherit', 'full', 'differential', 'weekly-full-daily-diff']);
  if (!/^[a-zA-Z0-9_-]{1,32}$/.test(job.id) || !job.name.trim() || /[\r\n\0]/.test(job.name) ||
      !['daily', 'weekly'].includes(job.cadence) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(job.time) ||
      !Number.isInteger(job.maxRuntimeHours) || job.maxRuntimeHours < 1 || job.maxRuntimeHours > 168 ||
      (job.dayOfWeek !== undefined && (!Number.isInteger(job.dayOfWeek) || job.dayOfWeek < 0 || job.dayOfWeek > 6)) ||
      (job.fullBackupDayOfWeek !== undefined && (!Number.isInteger(job.fullBackupDayOfWeek) || job.fullBackupDayOfWeek < 0 || job.fullBackupDayOfWeek > 6)) ||
      (job.formatOverride !== undefined && !validFormats.has(job.formatOverride)) ||
      (job.backupModeOverride !== undefined && !validModes.has(job.backupModeOverride)) ||
      (job.destinationIdsOverride !== undefined && (!Array.isArray(job.destinationIdsOverride) || job.destinationIdsOverride.some(id => !/^[a-zA-Z0-9_-]+$/.test(id)))) ||
      !Array.isArray(job.sourceGroupIds) || job.sourceGroupIds.some(id => !/^[a-zA-Z0-9_-]+$/.test(id))) {
    throw new Error(`Invalid automatic job settings for "${job.name}". Check its time, groups and runtime limit.`);
  }
}

async function ensureWindowsHiddenLauncherScript(): Promise<string> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);
  const vbsPath = path.join(dirs.stateDir, 'run-scheduled-hidden.vbs');
  const script = [
    "' Backups Pro silent Windows Task Scheduler launcher (zero console window flash)",
    'Option Explicit',
    'Dim sh, args, i, cmd, rc',
    'Set sh = CreateObject("WScript.Shell")',
    'Set args = WScript.Arguments',
    'If args.Count < 1 Then WScript.Quit 2',
    'cmd = """" & Replace(args(0), """", """""") & """"',
    'For i = 1 To args.Count - 1',
    '  cmd = cmd & " """ & Replace(args(i), """", """""") & """"',
    'Next',
    'rc = sh.Run(cmd, 0, True)',
    'WScript.Quit rc',
    '',
  ].join('\r\n');
  await writeFileAtomic(vbsPath, script);
  return vbsPath;
}

export async function syncSchedulesToOs(
  schedules: ScheduleConfig[],
  cliEntryScriptPath: string
): Promise<{ synced: string[]; engine: string; notes: string[] }> {
  const platform = getPlatformOS();
  const nodeBin = process.versions.electron
    ? (await execFileAsync(process.env.npm_node_execpath || 'node', ['-p', 'process.execPath'], { timeout: 5000 })).stdout.trim()
    : process.execPath;
  for (const job of schedules) validateSchedule(job);
  const resolvedCli = path.resolve(cliEntryScriptPath);
  if (/[\r\n\0"']/.test(nodeBin) || /[\r\n\0"']/.test(resolvedCli)) {
    throw new Error('Node.js or CLI path contains unsupported quote or newline characters for OS scheduling.');
  }
  const synced: string[] = [];
  const notes: string[] = [];

  if (platform === 'windows') {
    const hiddenLauncherVbs = await ensureWindowsHiddenLauncherScript();
    const wscriptBin = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'wscript.exe');
    for (const sched of schedules) {
      const taskName = getWindowsTaskName(sched.id);
      if (!sched.enabled) {
        await execFileAsync(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-Command', `$ErrorActionPreference='Stop'; if (Get-ScheduledTask -TaskName '${taskName}' -TaskPath '\\' -ErrorAction SilentlyContinue) { Unregister-ScheduledTask -TaskName '${taskName}' -TaskPath '\\' -Confirm:$false }`],
          { timeout: 10_000 }
        );
        continue;
      }

      const groupArg = sched.sourceGroupIds.length > 0 ? ` --groups "${sched.sourceGroupIds.join(',')}"` : '';
      const args = `//B //NoLogo "${hiddenLauncherVbs}" "${nodeBin}" "${resolvedCli}" run --scheduled --schedule-id "${sched.id}"${groupArg}`;
      const dayName = DAY_NAMES[sched.dayOfWeek ?? 0] ?? 'Sunday';
      const effectiveCadence = sched.backupModeOverride === 'weekly-full-daily-diff' ? 'daily' : sched.cadence;
      const primaryTrigger =
        effectiveCadence === 'weekly'
          ? `New-ScheduledTaskTrigger -Weekly -DaysOfWeek ${dayName} -At '${sched.time}'`
          : `New-ScheduledTaskTrigger -Daily -At '${sched.time}'`;

      const psScript = `
        $ErrorActionPreference = 'Stop'
        $action = New-ScheduledTaskAction -Execute $env:BB_EXEC -Argument $env:BB_ARGS
        $triggers = @()
        $triggers += (${primaryTrigger})
        if ($env:BB_LOGON -eq '1') {
          $logon = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
          $logon.Delay = 'PT2M'
          $triggers += $logon
        }
        if ($env:BB_UNLOCK -eq '1') {
          try {
            $cim = Get-CimClass -ClassName MSFT_TaskSessionStateChangeTrigger -Namespace Root/Microsoft/Windows/TaskScheduler
            $unlock = New-CimInstance -CimClass $cim -ClientOnly
            $unlock.StateChange = 8
            $unlock.UserId = $env:USERNAME
            $unlock.Delay = 'PT1M'
            $triggers += $unlock
          } catch {}
        }
        $settings = New-ScheduledTaskSettingsSet \`
          -StartWhenAvailable \`
          -AllowStartIfOnBatteries \`
          -DontStopIfGoingOnBatteries \`
          -MultipleInstances IgnoreNew \`
          -RestartCount 3 \`
          -RestartInterval (New-TimeSpan -Minutes 15) \`
          -ExecutionTimeLimit (New-TimeSpan -Hours ${Math.max(1, sched.maxRuntimeHours || 6)})
        $principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited
        Register-ScheduledTask -TaskName $env:BB_TASK -Action $action -Trigger $triggers -Settings $settings -Principal $principal -Description 'Backups Pro silent background snapshot schedule (traceable in Backups Pro GUI & tray)' -Force | Out-Null
      `;
      await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
        {
          timeout: 15_000,
          env: {
            ...process.env,
            BB_EXEC: wscriptBin,
            BB_ARGS: args,
            BB_TASK: taskName,
            BB_LOGON: sched.catchUpOnLogon ? '1' : '0',
            BB_UNLOCK: sched.catchUpOnUnlock ? '1' : '0',
          },
        }
      );
      synced.push(taskName);
    }
    notes.push('Registered silent Windows Task Scheduler tasks (hidden background execution, live-traceable in Backups Pro app & tray).');
    return { synced, engine: 'windows-task-scheduler', notes };
  }

  // Linux systemd --user (with cron fallback)
  let hasSystemd = false;
  try {
    await execFileAsync('systemctl', ['--user', 'show-environment'], { timeout: 5000 });
    hasSystemd = true;
  } catch {
    hasSystemd = false;
  }

  if (hasSystemd) {
    const unitDir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user');
    await fsp.mkdir(unitDir, { recursive: true });
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    for (const sched of schedules) {
      const stem = getLinuxUnitStem(sched.id);
      if (!sched.enabled) {
        if (fs.existsSync(path.join(unitDir, `${stem}.timer`))) {
          await execFileAsync('systemctl', ['--user', 'disable', '--now', `${stem}.timer`]);
          await fsp.rm(path.join(unitDir, `${stem}.timer`));
          await fsp.rm(path.join(unitDir, `${stem}.service`), { force: true });
          await execFileAsync('systemctl', ['--user', 'daemon-reload']);
        }
        continue;
      }
      const groupArg = sched.sourceGroupIds.length > 0 ? ` --groups "${sched.sourceGroupIds.join(',')}"` : '';
      const effectiveCadence = sched.backupModeOverride === 'weekly-full-daily-diff' ? 'daily' : sched.cadence;
      const onCal =
        effectiveCadence === 'weekly'
          ? `${days[sched.dayOfWeek ?? 0]} *-*-* ${sched.time}:00`
          : `*-*-* ${sched.time}:00`;

      const nodeBinDir = path.dirname(nodeBin);
      const userLocalBin = path.join(os.homedir(), '.local', 'bin');
      const serviceContent = [
        '[Unit]',
        `Description=Backups Pro (${sched.name})`,
        'After=default.target network-online.target',
        '',
        '[Service]',
        'Type=oneshot',
        `Environment="PATH=${nodeBinDir}:${userLocalBin}:/usr/local/bin:/usr/bin:/bin:/snap/bin"`,
        `ExecStart="${nodeBin}" "${resolvedCli}" run --scheduled --schedule-id "${sched.id}"${groupArg}`,
        `WorkingDirectory=${os.homedir()}`,
        'Nice=10',
        `TimeoutStartSec=${Math.max(1, sched.maxRuntimeHours || 6)}h`,
        'Restart=on-failure',
        'RestartSec=900',
        '',
      ].join('\n');

      const timerContent = [
        '[Unit]',
        `Description=Backups Pro Timer (${sched.name})`,
        '',
        '[Timer]',
        `OnCalendar=${onCal}`,
        'Persistent=true',
        ...(sched.catchUpOnLogon ? ['OnBootSec=2min'] : []),
        `Unit=${stem}.service`,
        '',
        '[Install]',
        'WantedBy=timers.target',
        '',
      ].join('\n');

      await writeFileAtomic(path.join(unitDir, `${stem}.service`), serviceContent);
      await writeFileAtomic(path.join(unitDir, `${stem}.timer`), timerContent);
      await execFileAsync('systemctl', ['--user', 'daemon-reload']);
      await execFileAsync('systemctl', ['--user', 'enable', '--now', `${stem}.timer`]);
      synced.push(`${stem}.timer`);
    }
    notes.push('Registered Linux systemd --user timers with Persistent=true and OnBootSec=2min catch-up.');
    return { synced, engine: 'systemd-user', notes };
  }

  // Cron fallback
  let existing = '';
  try {
    const { stdout } = await execFileAsync('crontab', ['-l']);
    existing = stdout;
  } catch (error) {
    if (!/no crontab for/i.test(String((error as { stderr?: string }).stderr))) throw error;
  }
  const cleanedLines: string[] = [];
  let skipping = false;
  for (const line of existing.split(/\r?\n/)) {
    if (line.trim() === '# backups-pro begin' || line.trim() === '# backup-bridge begin') {
      skipping = true;
      continue;
    }
    if (line.trim() === '# backups-pro end' || line.trim() === '# backup-bridge end') {
      skipping = false;
      continue;
    }
    if (!skipping && line.trim()) cleanedLines.push(line);
  }
  const block = ['# backups-pro begin'];
  for (const sched of schedules.filter((s) => s.enabled)) {
    const [hh, mm] = sched.time.split(':');
    const effectiveCadence = sched.backupModeOverride === 'weekly-full-daily-diff' ? 'daily' : sched.cadence;
    const dow = effectiveCadence === 'weekly' ? String(sched.dayOfWeek ?? 0) : '*';
    const groupArg = sched.sourceGroupIds.length > 0 ? ` --groups '${sched.sourceGroupIds.join(',')}'` : '';
    const cmd = `'${nodeBin}' '${resolvedCli}' run --scheduled --schedule-id '${sched.id}'${groupArg}`;
    block.push(`${Number(mm)} ${Number(hh)} * * ${dow} ${cmd}`);
    if (sched.catchUpOnLogon) block.push(`@reboot sleep 90 && ${cmd}`);
    synced.push(`cron:${sched.id}`);
  }
  block.push('# backups-pro end');
  const nextCrontab = `${[...cleanedLines, ...block].join('\n')}\n`;

  await new Promise<void>((resolve, reject) => {
    const child = execFile('crontab', ['-'], (err) => (err ? reject(err) : resolve()));
    child.stdin?.write(nextCrontab, 'utf8');
    child.stdin?.end();
  });
  notes.push('Installed user crontab entries with @reboot catch-up.');
  return { synced, engine: 'cron', notes };
}

/**
 * Triggers the ACTUAL OS scheduled task end-to-end to prove permissions, PATH, credentials, and toasts work headlessly.
 */
export async function triggerOsScheduleNow(scheduleId: string): Promise<{ started: boolean; taskName: string }> {
  if (getPlatformOS() === 'windows') {
    const taskName = getWindowsTaskName(scheduleId);
    await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', `Start-ScheduledTask -TaskName '${taskName}'`],
      { timeout: 10_000 }
    );
    return { started: true, taskName };
  }
  const stem = getLinuxUnitStem(scheduleId);
  try {
    await execFileAsync('systemctl', ['--user', 'start', `${stem}.service`], { timeout: 10_000 });
    return { started: true, taskName: `${stem}.service` };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(
      `Could not start systemd user service "${stem}.service" (${msg}). Click "Save & apply jobs" first, or on cron-only Linux hosts test directly with: npm run cli -- run --scheduled --schedule-id ${sanitizeSlug(scheduleId, 'default', 32)}`
    );
  }
}

export async function removeLegacySchedules(): Promise<{ removed: string[] }> {
  const removed: string[] = [];
  if (getPlatformOS() === 'windows') {
    const ps = `
      $tasks = Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object {
        $_.TaskName -eq '${LEGACY_WINDOWS_TASK_NAME}' -or $_.TaskName -like 'BackupBridge-*'
      }
      foreach ($t in $tasks) {
        Unregister-ScheduledTask -TaskName $t.TaskName -TaskPath $t.TaskPath -Confirm:$false -ErrorAction SilentlyContinue
        Write-Output $t.TaskName
      }
    `;
    try {
      const { stdout } = await execFileAsync(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-Command', ps],
        { timeout: 10_000 }
      );
      for (const name of stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)) {
        removed.push(name);
      }
    } catch {
      // ignore
    }
  } else {
    const unitDir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'systemd', 'user');
    await execFileAsync('systemctl', ['--user', 'disable', '--now', LEGACY_LINUX_UNIT_NAME]).catch(() => {});
    if (fs.existsSync(unitDir)) {
      for (const f of await fsp.readdir(unitDir)) {
        if (
          f === 'git-projects-backup.timer' ||
          f === 'git-projects-backup.service' ||
          f.startsWith('backup-bridge-')
        ) {
          if (f.endsWith('.timer')) {
            await execFileAsync('systemctl', ['--user', 'disable', '--now', f]).catch(() => {});
          }
          await fsp.rm(path.join(unitDir, f), { force: true }).catch(() => {});
          removed.push(f);
        }
      }
      await execFileAsync('systemctl', ['--user', 'daemon-reload']).catch(() => {});
    }
  }
  return { removed };
}
