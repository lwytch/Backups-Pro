import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import { execFile, spawn } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { WorkerResult } from './backup-worker.js';
import {
  isAllowedRendererNavigation,
  resolveLoopbackDevServerUrl,
  shouldUseDevServer,
} from './dev-server-guard.js';
import {
  BackupCatalog,
  applyRetentionNowForDestination,
  approvePendingApproval,
  buildLocalFleetStatus,
  clearAllStaging,
  clearStagingItem,
  software, checkSoftware, installOrUpdateSoftware, type SoftwareId, type ScheduleConfig,
  collectFleetStatusesFromDestinations,
  detectAvailableDestinations,
  discardPendingApproval,
  discardPendingDelivery,
  discoverGitRepos,
  evaluatePassphraseStrength,
  executeSafeRestore,
  expandUserPath,
  findGitExecutable,
  findRcloneExecutable,
  findResticExecutable,
  findSevenZipExecutable,
  generateEmergencyRecoveryKit,
  getAvailableDiskBytes,
  getCloudPullProviderGuidance,
  getPassphraseStatus,
  inspectExternalSchedules,
  inspectGitRepoHealth,
  inspectStagingData,
  listConfigVaultRevisions,
  listEncryptedArchiveContents,
  listMountedVolumes,
  listPendingApprovals,
  listPendingDeliveries,
  listRcloneAuditEntries,
  listRcloneRemotes,
  listRecentLogs,
  loadAppConfig,
  loadMasterPassphrase,
  readSoftwareVersion,
  type SoftwareStatus,
  pullConfigFromPrivateGitRepo,
  pushConfigToPrivateGitRepo,
  readLiveRunState,
  reconcileCatalogWithAttachedDrives,
  readLogPage,
  readLogTail,
  registerExternalDrive,
  removeLegacySchedules,
  resolveAppDirectories,
  resolveRegisteredExternalDrives,
  restoreConfigFromBbcfgFile,
  resumePendingDelivery,
  runCloudPullJob,
  saveAppConfig,
  saveMasterPassphrase,
  syncSchedulesToOs,
  triggerOsScheduleNow,
  validateAppConfig,
  verifyEncryptedArchiveStream,
  type AppConfig,
  type BackupExecutionResult,
  type CloudPullProvider,
} from '@backups-pro/core';

const execFileAsync = promisify(execFile);

const WIN_APP_USER_MODEL_ID = 'BackupsPro.Desktop';

app.setName('Backups Pro');
if (process.platform === 'win32') {
  app.setAppUserModelId(WIN_APP_USER_MODEL_ID);
} else if (process.platform === 'linux') {
  process.env.CHROME_DESKTOP = 'backups-pro.desktop';
  app.commandLine.appendSwitch('class', 'backups-pro');
}

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let lastObservedRunId: string | undefined;
let lastObservedActive = false;
let connectedDriveIds = new Set<string>();
let lastSentWindowState = '';

function getWindowChromeState(): {
  isMaximized: boolean;
  isFullScreen: boolean;
  isFocused: boolean;
  platform: string;
} {
  return {
    isMaximized: mainWindow?.isMaximized() ?? false,
    isFullScreen: mainWindow?.isFullScreen() ?? false,
    isFocused: mainWindow?.isFocused() ?? true,
    platform: process.platform,
  };
}

function sendWindowState(force = false): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const state = getWindowChromeState();
  const key = `${state.isMaximized}:${state.isFullScreen}:${state.isFocused}`;
  if (!force && key === lastSentWindowState) return;
  lastSentWindowState = key;
  mainWindow.webContents.send('bb:window-state', state);
}

const EXTERNAL_LINKS = {
  buyMeACoffee: 'https://buymeacoffee.com/lwytch',
} as const;

type ExternalLinkId = keyof typeof EXTERNAL_LINKS;

function getWindowIconPath(): string {
  const assetsDir = path.join(import.meta.dirname, '..', 'assets');
  if (process.platform === 'win32') {
    const icoPath = path.join(assetsDir, 'backups-pro.ico');
    if (fs.existsSync(icoPath)) return icoPath;
  }
  return path.join(assetsDir, 'backups-pro.png');
}

function createTrayIcon(): Electron.NativeImage {
  const preferred = nativeImage.createFromPath(getWindowIconPath());
  if (!preferred.isEmpty()) return preferred;
  return nativeImage.createFromPath(path.join(import.meta.dirname, '..', 'assets', 'backups-pro.png'));
}

function getCliEntryPath(): string {
  return path.resolve(import.meta.dirname, '..', '..', 'cli', 'dist', 'index.js');
}

async function validateLocalLogPath(logPath: string): Promise<void> {
  const relative = path.relative(resolveAppDirectories().logsDir, logPath);
  if (relative !== path.basename(relative) || !/\.(jsonl|log)$/i.test(relative)) {
    throw new Error('Choose a Backups Pro log from the local logs directory.');
  }
  const entry = await fsp.lstat(logPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (entry && !entry.isFile()) throw new Error('The selected log must be a local file.');
}

function showWindow(): void {
  if (mainWindow?.isMinimized()) mainWindow.restore();
  if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setIcon(getWindowIconPath());
  }
  mainWindow?.show();
  mainWindow?.focus();
  sendWindowState(true);
}

let winToastAumidRegistered = false;

function getWindowsPngIconPath(): string {
  return path.join(import.meta.dirname, '..', 'assets', 'backups-pro.png');
}

function showWindowsUnpackagedToast(
  title: string,
  body: string,
  severity: 'success' | 'warning' | 'error' | 'info',
): void {
  const iconPng = getWindowsPngIconPath();
  const psScript = `
    $ErrorActionPreference = 'Stop'
    $appId = 'BackupsPro.Desktop'
    $regPath = "HKCU:\\Software\\Classes\\AppUserModelId\\$appId"
    if (!(Test-Path -LiteralPath $regPath)) { New-Item -Path $regPath -Force | Out-Null }
    Set-ItemProperty -Path $regPath -Name 'DisplayName' -Value 'Backups Pro' -Type String
    if ($env:BB_TOAST_ICON -and (Test-Path -LiteralPath $env:BB_TOAST_ICON)) {
      Set-ItemProperty -Path $regPath -Name 'IconUri' -Value $env:BB_TOAST_ICON -Type String
      Set-ItemProperty -Path $regPath -Name 'IconBackgroundColor' -Value 'FF0A0C10' -Type String
    }
    [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
    [Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
    $t = [System.Security.SecurityElement]::Escape($env:BB_TOAST_TITLE)
    $b = [System.Security.SecurityElement]::Escape($env:BB_TOAST_BODY)
    $xml = New-Object Windows.Data.Xml.Dom.XmlDocument
    $xml.LoadXml("<toast><visual><binding template='ToastGeneric'><text>$t</text><text>$b</text></binding></visual></toast>")
    $toast = New-Object Windows.UI.Notifications.ToastNotification $xml
    $notifier = [Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier($appId)
    $notifier.Show($toast)
  `;
  const skipReg = winToastAumidRegistered;
  const scriptToRun = skipReg
    ? psScript.replace(/\$regPath[\s\S]*?IconBackgroundColor[^\n]*\n\s*\}\n/, '')
    : psScript;

  execFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', scriptToRun],
    {
      windowsHide: true,
      timeout: 8000,
      env: {
        ...process.env,
        BB_TOAST_TITLE: title.slice(0, 120),
        BB_TOAST_BODY: body.slice(0, 300),
        BB_TOAST_ICON: iconPng,
      },
    },
    (err) => {
      if (!err) {
        winToastAumidRegistered = true;
        return;
      }
      if (tray && !tray.isDestroyed()) {
        tray.displayBalloon({
          icon: createTrayIcon(),
          iconType: severity === 'error' ? 'error' : severity === 'warning' ? 'warning' : 'info',
          title: title.slice(0, 64),
          content: body.slice(0, 250),
        });
      }
    },
  );
}

function cleanupStaleWindowsElectronShortcut(): void {
  if (process.platform !== 'win32' || app.isPackaged) return;
  const appData = process.env.APPDATA;
  if (!appData) return;
  const staleElectronLnk = path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Electron.lnk');
  if (!fs.existsSync(staleElectronLnk)) return;
  const psScript = `
    $lnk = $env:BB_STALE_LNK
    $exe = $env:BB_ELECTRON_EXE
    if (!(Test-Path -LiteralPath $lnk)) { exit 0 }
    try {
      $wsh = New-Object -ComObject WScript.Shell
      $target = [string]($wsh.CreateShortcut($lnk).TargetPath)
      $shell = New-Object -ComObject Shell.Application
      $item = $shell.NameSpace((Split-Path -Parent $lnk)).ParseName((Split-Path -Leaf $lnk))
      $aumid = if ($null -ne $item) { [string]$item.ExtendedProperty('System.AppUserModel.ID') } else { '' }
      if ($aumid -ieq 'BackupsPro.Desktop' -or $target -ieq $exe) {
        Remove-Item -LiteralPath $lnk -Force -ErrorAction SilentlyContinue
      }
    } catch {}
  `;
  execFile(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
    {
      windowsHide: true,
      timeout: 6000,
      env: { ...process.env, BB_STALE_LNK: staleElectronLnk, BB_ELECTRON_EXE: process.execPath },
    },
    () => {},
  );
}

function showDesktopToast(title: string, body: string, severity: 'success' | 'warning' | 'error' | 'info' = 'info'): void {
  if (process.platform === 'win32' && !app.isPackaged) {
    // Avoid Electron's built-in Notification on unpackaged Windows: its WinToast handler
    // auto-creates Start Menu\Programs\Electron.lnk with BackupsPro.Desktop, causing
    // Windows 11 Start Menu to hide Backups Pro under "Electron".
    showWindowsUnpackagedToast(title, body, severity);
  } else if (Notification.isSupported()) {
    const n = new Notification({ title, body, icon: createTrayIcon() });
    n.on('click', () => {
      showWindow();
    });
    n.show();
  }
  mainWindow?.webContents.send('bb:toast', { title, body, severity, ts: new Date().toISOString() });
}

const WIN_RUN_REG_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const WIN_RUN_VALUE_NAME = 'Backups Pro';
const LEGACY_WIN_RUN_VALUE_NAME = 'Backup Bridge';

function getLinuxAutostartFile(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'autostart', 'backups-pro.desktop');
}

function getLegacyLinuxAutostartFile(): string {
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config');
  return path.join(xdgConfig, 'autostart', 'backup-bridge.desktop');
}

async function getOrSetTrayAutostart(enabled?: boolean): Promise<boolean> {
  if (process.platform === 'win32') {
    const commandValue = `"${process.execPath}" "${app.getAppPath()}" --start-in-tray`;
    if (typeof enabled === 'boolean') {
      // Clean up legacy Backup Bridge startup value whenever toggling
      await execFileAsync(
        'reg.exe',
        ['delete', WIN_RUN_REG_KEY, '/v', LEGACY_WIN_RUN_VALUE_NAME, '/f'],
        { windowsHide: true, timeout: 8000 }
      ).catch(() => {});
      if (enabled) {
        await execFileAsync(
          'reg.exe',
          ['add', WIN_RUN_REG_KEY, '/v', WIN_RUN_VALUE_NAME, '/t', 'REG_SZ', '/d', commandValue, '/f'],
          { windowsHide: true, timeout: 8000 }
        );
      } else {
        await execFileAsync(
          'reg.exe',
          ['delete', WIN_RUN_REG_KEY, '/v', WIN_RUN_VALUE_NAME, '/f'],
          { windowsHide: true, timeout: 8000 }
        ).catch(() => {});
      }
    }
    try {
      const { stdout } = await execFileAsync(
        'reg.exe',
        ['query', WIN_RUN_REG_KEY, '/v', WIN_RUN_VALUE_NAME],
        { windowsHide: true, timeout: 8000 }
      );
      return stdout.includes(WIN_RUN_VALUE_NAME);
    } catch {
      return false;
    }
  }

  // Linux XDG autostart (~/.config/autostart/backups-pro.desktop)
  const desktopFile = getLinuxAutostartFile();
  if (typeof enabled === 'boolean') {
    await fsp.rm(getLegacyLinuxAutostartFile(), { force: true }).catch(() => {});
    if (enabled) {
      await fsp.mkdir(path.dirname(desktopFile), { recursive: true });
      const xdgData = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
      const hicolorIcon = path.join(xdgData, 'icons', 'hicolor', '256x256', 'apps', 'backups-pro.png');
      const iconValue = fs.existsSync(hicolorIcon)
        ? 'backups-pro'
        : path.join(app.getAppPath(), 'assets', 'backups-pro.png');
      const extraPaths = [path.join(os.homedir(), '.local', 'bin'), '/usr/local/bin', '/usr/bin', '/bin', '/snap/bin'];
      const mergedPath = [...new Set([...(process.env.PATH ? process.env.PATH.split(':') : []), ...extraPaths])].filter(Boolean).join(':');
      const envPrefix = `env CHROME_DESKTOP=backups-pro.desktop PATH="${mergedPath}" `;
      const content = [
        '[Desktop Entry]',
        'Type=Application',
        'Version=1.0',
        'Name=Backups Pro',
        'Comment=Encrypted backup engine and system tray monitor',
        `Exec=${envPrefix}"${process.execPath}" --class=backups-pro "${app.getAppPath()}" --start-in-tray`,
        `Icon=${iconValue}`,
        'Terminal=false',
        'Categories=Utility;Archiving;',
        'StartupWMClass=backups-pro',
        'X-GNOME-Autostart-enabled=true',
        '',
      ].join('\n');
      await fsp.writeFile(desktopFile, content, 'utf8');
    } else {
      await fsp.rm(desktopFile, { force: true }).catch(() => {});
    }
  }
  return fs.existsSync(desktopFile);
}

function createWindow(): void {
  lastSentWindowState = '';
  const windowIconPath = getWindowIconPath();
  mainWindow = new BrowserWindow({
    show: !process.argv.includes('--start-in-tray'),
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    frame: false,
    thickFrame: true,
    autoHideMenuBar: true,
    hasShadow: true,
    backgroundColor: '#0a0c10',
    title: 'Backups Pro',
    icon: windowIconPath,
    webPreferences: {
      preload: path.join(import.meta.dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform === 'win32') {
    mainWindow.setIcon(windowIconPath);
    mainWindow.setAppDetails({
      appId: WIN_APP_USER_MODEL_ID,
      appIconPath: windowIconPath,
      appIconIndex: 0,
      relaunchCommand: `"${process.execPath}" "${app.getAppPath()}"`,
      relaunchDisplayName: 'Backups Pro',
    });
  }

  mainWindow.setMenuBarVisibility(false);
  if (process.platform !== 'darwin') {
    mainWindow.removeMenu();
  }

  const devUrl = resolveLoopbackDevServerUrl(process.env.VITE_DEV_SERVER_URL);
  const prodHtml = path.resolve(import.meta.dirname, '..', 'dist', 'index.html');

  const useDevServer = shouldUseDevServer(process.argv, process.env);
  if (!app.isPackaged && useDevServer) {
    void mainWindow.loadURL(devUrl);
  } else if (fs.existsSync(prodHtml)) {
    void mainWindow.loadFile(prodHtml);
  } else {
    const missingMessage = `Missing built renderer bundle at ${prodHtml}. Run "npm run build" first (or "npm run dev:desktop" for development).`;
    console.error(`[Backups Pro] ${missingMessage}`);
    dialog.showErrorBox('Backups Pro — Renderer Build Missing', missingMessage);
    app.quit();
    return;
  }

  // Electron security hardening: never allow popups or navigation away from the local app renderer
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, targetUrl) => {
    if (
      isAllowedRendererNavigation(targetUrl, {
        isPackaged: app.isPackaged,
        useDevServer,
        devUrl,
        prodHtml,
      })
    ) {
      return;
    }
    event.preventDefault();
  });

  mainWindow.on('maximize', () => sendWindowState());
  mainWindow.on('unmaximize', () => sendWindowState());
  mainWindow.on('enter-full-screen', () => sendWindowState());
  mainWindow.on('leave-full-screen', () => sendWindowState());
  mainWindow.on('focus', () => sendWindowState());
  mainWindow.on('blur', () => sendWindowState());
  mainWindow.on('resize', () => sendWindowState());
  mainWindow.webContents.on('did-finish-load', () => sendWindowState(true));

  // Keep useful window & developer shortcuts working with the default Electron menu removed
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.key === 'F11') {
      event.preventDefault();
      if (mainWindow) mainWindow.setFullScreen(!mainWindow.isFullScreen());
      return;
    }
    if (!app.isPackaged) {
      const ctrlOrMeta = input.control || input.meta;
      if (input.key === 'F12' || (ctrlOrMeta && input.shift && input.key.toLowerCase() === 'i')) {
        event.preventDefault();
        mainWindow?.webContents.toggleDevTools();
      } else if (ctrlOrMeta && input.shift && input.key.toLowerCase() === 'r') {
        event.preventDefault();
        mainWindow?.webContents.reloadIgnoringCache();
      }
    }
  });

  mainWindow.on('close', (event) => {
    if (!isQuitting && tray) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
}

function setupTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('Backups Pro — Encrypted Backup Engine');
  const rebuildMenu = (): void => {
    const menu = Menu.buildFromTemplate([
      {
        label: 'Open Backups Pro',
        click: showWindow,
      },
      { type: 'separator' },
      {
        label: 'Back Up Now',
        click: () => {
          mainWindow?.show();
          void triggerBackupFromMain({ trigger: 'manual-gui' }).catch((error: Error) => {
            showDesktopToast('Backup Failed', error.message, 'error');
          });
        },
      },
      {
        label: 'Run Dry Run',
        click: () => {
          mainWindow?.show();
          mainWindow?.webContents.send('bb:trigger-dry-run');
        },
      },
      { type: 'separator' },
      {
        label: 'Quit Backups Pro',
        click: () => {
          isQuitting = true;
          app.quit();
        },
      },
    ]);
    tray?.setContextMenu(menu);
  };
  rebuildMenu();
  tray.on('click', showWindow);
  tray.on('double-click', showWindow);
}

async function triggerBackupFromMain(opts: {
  trigger?: 'manual-gui' | 'usb-attach' | 'tray-watchdog';
  sourceGroupIds?: string[];
  force?: boolean;
  dryRun?: boolean;
  previewSchedule?: AppConfig['profile']['schedules'][number];
  formatOverride?: AppConfig['profile']['defaultFormat'];
  backupModeOverride?: 'full' | 'differential';
  destinationIdsOverride?: string[];
}) {
  return new Promise<BackupExecutionResult>((resolve, reject) => {
    const worker = spawn(process.env.npm_node_execpath || 'node', [path.join(import.meta.dirname, 'backup-worker.js')], {
      windowsHide: true,
      detached: true,
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
    });
    worker.once('error', reject);
    worker.once('message', (reply: WorkerResult) => {
      if ('error' in reply) reject(new Error(reply.error));
      else resolve(reply.result);
    });
    worker.once('exit', (code, signal) => {
      reject(new Error(`Backup process exited before returning a result (${signal ?? code}). Check Recent Backup Runs.`));
    });
    worker.send(opts, (error) => { if (error) reject(error); });
  });
}

/**
 * Watches live run-state.json written by headless scheduled CLI runs AND watches for
 * registered USB External Hard Drives being plugged in!
 */
function startBackgroundMonitors(): void {
  // Poll live run state every 2.5s and fire native Windows/Linux OS toasts when jobs start, complete, warn, or fail
  setInterval(async () => {
    try {
      const state = await readLiveRunState();
      mainWindow?.webContents.send('bb:live-state', state);
      tray?.setToolTip(`Backups Pro — ${state.active || state.stage === 'error' ? state.message : 'Idle'}`.slice(0, 120));

      const isManualGuiWorker = state.trigger === 'manual-gui';
      // Job start toast & immediate catalog/log refresh (visible for both manual AND scheduled OS jobs!)
      if (!lastObservedActive && state.active && state.runId && state.runId !== lastObservedRunId) {
        mainWindow?.webContents.send('bb:catalog-updated');
        const cfg = await loadAppConfig().catch(() => null);
        const jobName = cfg?.profile.schedules.find((s) => s.id === state.scheduleId)?.name ?? state.sourceGroupName ?? 'Backup job';
        if (cfg?.profile.notifications.toastOnStart && isManualGuiWorker) {
          showDesktopToast('Backups Pro — Job Started', `${jobName}: ${state.message}`, 'info');
        } else if (!isManualGuiWorker) {
          mainWindow?.webContents.send('bb:toast', {
            title: `Scheduled Job Running — ${jobName}`,
            body: 'Running silently in background. Click "Live Log" in the top bar to trace live progress.',
            severity: 'info',
            ts: new Date().toISOString(),
          });
        }
      }

      // Detect completion / warning / failure / interruption
      if (lastObservedActive && !state.active && state.runId && state.runId === lastObservedRunId) {
        const cfg = await loadAppConfig().catch(() => null);
        const notifs = cfg?.profile.notifications;
        if (state.interrupted) {
          if (notifs?.toastOnFailure !== false) {
            showDesktopToast('Backups Pro — Run Interrupted', state.message, 'error');
          }
        } else if (isManualGuiWorker) {
          if (state.stage === 'error') {
            if (notifs?.toastOnFailure !== false) {
              showDesktopToast('Backups Pro — Backup Failed', state.message, 'error');
            }
          } else if (state.warnings.length > 0) {
            if (notifs?.toastOnWarning !== false) {
              showDesktopToast('Backups Pro — Complete (With Warnings)', `${state.message} (${state.warnings[0]})`, 'warning');
            }
          } else if (notifs?.toastOnSuccess !== false) {
            showDesktopToast('Backups Pro — Backup Complete ✓', state.message, 'success');
          }
        }
        mainWindow?.webContents.send('bb:catalog-updated');
      }
      lastObservedActive = state.active;
      lastObservedRunId = state.runId;
    } catch {
      // ignore poll errors
    }
  }, 2500);

  // Quietly check for updates to installed optional tools (e.g. rclone / restic / git / 7-Zip) once shortly after startup
  setTimeout(async () => {
    try {
      const cfg = await loadAppConfig();
      const results = await checkSoftware(cfg.machine, true);
      const outdated = results.filter((t) => t.installed && t.update === true);
      if (outdated.length > 0) {
        const names = outdated.map((t) => `${t.name} (${t.installed} → ${t.latest})`).join(', ');
        showDesktopToast(
          'Backups Pro — Tool Update Available',
          `Updates available for installed tool(s): ${names}. Open Software & Security to review.`,
          'info'
        );
      }
    } catch {
      // Offline or rate-limited — ignore quietly
    }
  }, 15_000);

  // Watch for registered external USB drives transitioning detached -> connected every 15s
  setInterval(async () => {
    try {
      const config = await loadAppConfig();
      if (config.profile.externalDrives.length === 0) return;
      const resolved = await resolveRegisteredExternalDrives(config.profile.externalDrives);
      const nextConnected = new Set(resolved.filter((r) => r.connected).map((r) => r.registry.driveId));

      for (const item of resolved) {
        if (item.connected && !connectedDriveIds.has(item.registry.driveId)) {
          if (connectedDriveIds.size > 0 || app.isReady()) {
            const matchingDest = config.profile.destinations.find((d) => d.driveId === item.registry.driveId);
            if (matchingDest) {
              showDesktopToast(
                `External Drive Connected — ${item.registry.friendlyName}`,
                `Mounted at ${item.currentRootPath}. ${matchingDest.autoCatchUpOnAttach ? 'Ready for catch-up sync.' : 'Available for backup.'}`,
                'info'
              );
              mainWindow?.webContents.send('bb:drive-attached', item);
            }
          }
        }
      }
      connectedDriveIds = nextConnected;
    } catch {
      // ignore drive poll errors
    }
  }, 15_000);
}

function registerIpcHandlers(): void {
  ipcMain.handle('bb:get-bootstrap', async () => {
    const config = await loadAppConfig();
    const dirs = resolveAppDirectories(config.machine.stagingPath);
    const catalog = new BackupCatalog(dirs.catalogDbPath);
    try {
      const [
        passStatus,
        liveState,
        freeStaging,
        mountedVolumes,
        schedules,
        logs,
        gitBin,
        sevenZipBin,
        resticBin,
        rcloneBin,
      ] = await Promise.all([
        getPassphraseStatus(),
        readLiveRunState(catalog),
        getAvailableDiskBytes(dirs.stagingDir),
        listMountedVolumes(),
        inspectExternalSchedules(getCliEntryPath(), false, config.profile.schedules),
        listRecentLogs(20),
        findGitExecutable(config.machine.gitPath),
        findSevenZipExecutable(config.machine.sevenZipPath),
        findResticExecutable(config.machine.resticPath),
        findRcloneExecutable(config.machine.rclonePath),
      ]);

      const binaries: Record<SoftwareId, string | null> = { git: gitBin, sevenZip: sevenZipBin, restic: resticBin, rclone: rcloneBin };
      const [installedSoftware, backupNodeVersion] = await Promise.all([
        Promise.all((Object.keys(software) as SoftwareId[]).map(async (id): Promise<SoftwareStatus> => ({
          id, name: software[id].name, description: software[id].description,
          executable: binaries[id], installed: await readSoftwareVersion(id, binaries[id]),
        }))),
        execFileAsync(process.env.npm_node_execpath || 'node', ['-p', 'process.version'], { windowsHide: true, timeout: 5000 })
          .then(({ stdout }) => stdout.trim()).catch(() => null),
      ]);

      const cred = await loadMasterPassphrase();
      const [externalDrives, fleet, pendingDeliveries, pendingApprovals, stagingItems, rcloneAudit] = await Promise.all([
        resolveRegisteredExternalDrives(config.profile.externalDrives, mountedVolumes),
        collectFleetStatusesFromDestinations(config, catalog, cred?.passphrase, {
          externalSchedules: schedules,
          pullGitRepo: Boolean(config.profile.configSync.gitRepo.enabled && config.profile.configSync.gitRepo.autoPullOnStart),
          keyIdHex: passStatus.keyIdHex,
        }),
        listPendingDeliveries(),
        listPendingApprovals(config.machine.stagingPath),
        inspectStagingData(config, { measureSizes: false }),
        listRcloneAuditEntries(30),
      ]);

      const snapshots = catalog.listSnapshots({ limit: 150 });
      const runs = catalog.listRuns(40);
      const compliance = catalog.evaluate321ComplianceForProfile(config.profile.sourceGroups);

      return {
        config,
        dirs,
        passStatus,
        liveState,
        freeStagingBytes: freeStaging,
        snapshots,
        runs,
        compliance,
        externalDrives,
        fleet,
        externalSchedules: schedules,
        pendingDeliveries,
        pendingApprovals,
        stagingItems,
        rcloneAudit,
        recentLogs: logs,
        tools: { gitBin, sevenZipBin, resticBin, rcloneBin, nodeVersion: process.version, backupNodeVersion, software: installedSoftware },
      };
    } finally {
      catalog.close();
    }
  });

  ipcMain.handle('bb:save-config', async (_ev, nextConfig: AppConfig) => {
    const issues = validateAppConfig(nextConfig);
    if (issues.length > 0) {
      throw new Error(issues.join(' '));
    }
    const savedConfig = await saveAppConfig(nextConfig);
    if (savedConfig.profile.configSync.gitRepo.enabled && savedConfig.profile.configSync.gitRepo.autoPushOnConfigChange && savedConfig.machine.configGitRemoteUrl.trim()) {
      const cred = await loadMasterPassphrase();
      if (cred) {
        try {
          const syncRes = await pushConfigToPrivateGitRepo(savedConfig, cred.passphrase);
          if (syncRes.action === 'pushed') {
            mainWindow?.webContents.send('bb:toast', {
              title: 'Private Config Git Synced ✓',
              body: syncRes.message,
              severity: 'success',
            });
          }
        } catch (err) {
          mainWindow?.webContents.send('bb:toast', {
            title: 'Private Config Git Sync Failed',
            body: err instanceof Error ? err.message : String(err),
            severity: 'error',
          });
        }
      }
    }
    return { ok: true, config: await loadAppConfig() };
  });

  ipcMain.handle(
    'bb:run-backup',
    async (
      _ev,
      opts: {
        sourceGroupIds?: string[];
        force?: boolean;
        dryRun?: boolean;
        previewSchedule?: AppConfig['profile']['schedules'][number];
        formatOverride?: AppConfig['profile']['defaultFormat'];
        backupModeOverride?: 'full' | 'differential';
        destinationIdsOverride?: string[];
      }
    ) => {
      const res = await triggerBackupFromMain({
        trigger: 'manual-gui',
        sourceGroupIds: opts?.sourceGroupIds,
        force: opts?.force,
        dryRun: opts?.dryRun,
        previewSchedule: opts?.previewSchedule,
        formatOverride: opts?.formatOverride,
        backupModeOverride: opts?.backupModeOverride,
        destinationIdsOverride: opts?.destinationIdsOverride,
      });
      if (!opts?.dryRun) {
        mainWindow?.webContents.send('bb:catalog-updated');
      }
      return res;
    }
  );

  ipcMain.handle('bb:detect-destinations', async () => {
    return detectAvailableDestinations();
  });

  ipcMain.handle('bb:register-drive', async (_ev, payload: { mountPoint: string; friendlyName: string }) => {
    const entry = await registerExternalDrive(payload.mountPoint, payload.friendlyName);
    const config = await loadAppConfig();
    config.profile.externalDrives = [
      ...config.profile.externalDrives.filter((d) => d.driveId !== entry.driveId),
      entry,
    ];
    if (!config.profile.destinations.some((d) => d.driveId === entry.driveId)) {
      config.profile.destinations.push({
        id: `dest-ext-${entry.driveId.slice(0, 8)}`,
        name: entry.friendlyName,
        type: 'external-drive',
        enabled: true,
        required: false,
        subpath: 'Backups-Pro',
        driveId: entry.driveId,
        retention: { mode: 'gfs', daily: 7, weekly: 4, monthly: 6 },
        splitVolumeMb: (entry.filesystem ?? '').toUpperCase().includes('FAT') ? 3500 : 0,
        encryptionOverride: 'inherit',
        autoCatchUpOnAttach: true,
      });
    }
    await saveAppConfig(config);
    return entry;
  });

  ipcMain.handle('bb:scan-repos-health', async (_ev, runFsck: boolean) => {
    const config = await loadAppConfig();
    const gitBin = await findGitExecutable(config.machine.gitPath);
    if (!gitBin) return { gitFound: false, repos: [] };
    const roots = Object.values(config.machine.sourceBindings).flat().map(expandUserPath);
    const repoPaths = await discoverGitRepos(roots);
    const repos = [];
    for (const r of repoPaths) {
      repos.push(await inspectGitRepoHealth(r, gitBin, { runFsck }));
    }
    return { gitFound: true, repos };
  });

  ipcMain.handle('bb:list-subfolders', async (_ev, rootDir: string) => {
    const abs = expandUserPath(rootDir);
    if (!fs.existsSync(abs)) return [];
    const entries = fs.readdirSync(abs, { withFileTypes: true });
    return entries
      .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
      .map((e) => ({ name: e.name, fullPath: path.join(abs, e.name) }))
      .sort((a, b) => a.name.localeCompare(b.name));
  });

  ipcMain.handle('bb:pick-directory', async (_ev, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Select Folder',
      properties: ['openDirectory'],
    });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle('bb:pick-file', async (_ev, title?: string) => {
    if (!mainWindow) return null;
    const res = await dialog.showOpenDialog(mainWindow, {
      title: title || 'Select Archive or Config File',
      properties: ['openFile'],
    });
    return res.canceled ? null : res.filePaths[0] ?? null;
  });

  ipcMain.handle('bb:set-passphrase', async (_ev, passphrase: string) => {
    return saveMasterPassphrase(passphrase);
  });

  ipcMain.handle('bb:evaluate-passphrase', async (_ev, passphrase: string) => {
    return evaluatePassphraseStrength(passphrase);
  });

  ipcMain.handle('bb:generate-recovery-kit', async () => {
    const st = await getPassphraseStatus();
    if (!st.configured || !st.keyIdHex) throw new Error('Configure a master passphrase first.');
    const config = await loadAppConfig();
    return generateEmergencyRecoveryKit({ keyIdHex: st.keyIdHex, machineName: config.machine.machineName });
  });

  ipcMain.handle('bb:verify-archive', async (_ev, archivePath: string) => {
    const cred = await loadMasterPassphrase();
    if (!cred) throw new Error('Master passphrase not configured.');
    const config = await loadAppConfig();
    return verifyEncryptedArchiveStream(expandUserPath(archivePath), cred.passphrase, config.machine.sevenZipPath);
  });

  ipcMain.handle('bb:list-archive-contents', async (_ev, archivePath: string) => {
    const cred = await loadMasterPassphrase();
    if (!cred) throw new Error('Master passphrase not configured.');
    const config = await loadAppConfig();
    const dirs = resolveAppDirectories(config.machine.stagingPath);
    const work = path.join(dirs.stagingDir, `toc-${Date.now()}`);
    try {
      return await listEncryptedArchiveContents(expandUserPath(archivePath), cred.passphrase, work);
    } finally {
      fs.rmSync(work, { recursive: true, force: true });
    }
  });

  ipcMain.handle(
    'bb:restore-archive',
    async (_ev, payload: { archivePath: string; destinationDir: string; onlyPrefix?: string; forceNonEmpty?: boolean }) => {
      return executeSafeRestore(payload);
    }
  );

  ipcMain.handle('bb:software', async (_event, updates: boolean) => checkSoftware((await loadAppConfig()).machine, updates === true));
  ipcMain.handle('bb:software-update', async (_event, payload: { id: SoftwareId; mode: 'install' | 'update' }) => {
    const res = await installOrUpdateSoftware(payload.id, payload.mode, (await loadAppConfig()).machine);
    mainWindow?.webContents.send('bb:catalog-updated');
    return res;
  });
  ipcMain.handle('bb:software-download', async (_event, id: SoftwareId) => {
    if (!Object.hasOwn(software, id)) throw new Error('Unknown software');
    await shell.openExternal(software[id].url);
  });
  ipcMain.handle('bb:open-external', async (_event, id: ExternalLinkId) => {
    if (!Object.hasOwn(EXTERNAL_LINKS, id)) throw new Error('Unsupported external link.');
    const targetUrl = new URL(EXTERNAL_LINKS[id]);
    if (targetUrl.protocol !== 'https:') throw new Error('External links must use https.');
    await shell.openExternal(targetUrl.toString());
  });
  ipcMain.handle('bb:startup', async (_event, enabled?: boolean) => {
    return getOrSetTrayAutostart(enabled);
  });

  ipcMain.handle('bb:test-toast', (_event) => {
    showDesktopToast(
      'Backups Pro — Notifications Ready ✓',
      'Native OS alerts will pop up here when jobs start, finish, warn, or fail — even while minimized to the tray.',
      'success'
    );
    return { ok: true };
  });

  ipcMain.handle('bb:sync-schedules', async (_ev, jobs?: ScheduleConfig[]) => {
    const config = await loadAppConfig();
    const previous = config.profile.schedules;
    const next = jobs ?? previous;
    if (!Array.isArray(next) || new Set(next.map(s => s.id)).size !== next.length) throw new Error('Job IDs must be unique.');
    for (const job of next) {
      if (job.enabled && job.sourceGroupIds.some(id => !config.profile.sourceGroups.some(g => g.id === id))) {
        throw new Error(`Choose existing source groups for ${job.name}.`);
      }
    }
    const removed = previous.filter(s => !next.some(n => n.id === s.id)).map(s => ({ ...s, enabled: false }));
    const result = await syncSchedulesToOs([...next, ...removed], getCliEntryPath());
    if (jobs) {
      const nowIso = new Date().toISOString();
      const deletedIds = { ...(config.profile.deletedIds ?? {}) };
      for (const r of removed) deletedIds[`sched:${r.id}`] = nowIso;
      config.profile.deletedIds = deletedIds;
      config.profile.schedules = next.map((j) => ({ ...j, updatedAt: nowIso }));
      config.profile.updatedAt = nowIso;
      config.profile = (await saveAppConfig(config)).profile;
    }
    // Publish updated per-machine schedule status to fleet heartbeat / private config repo if configured
    const cred = await loadMasterPassphrase();
    if (cred && config.profile.configSync.gitRepo.enabled && config.profile.configSync.gitRepo.autoPushOnConfigChange) {
      const catalog = new BackupCatalog();
      try {
        const extScheds = await inspectExternalSchedules(getCliEntryPath(), false, config.profile.schedules).catch(() => []);
        const passSt = await getPassphraseStatus();
        const fleetStatus = buildLocalFleetStatus(config, catalog, passSt.keyIdHex, extScheds);
        catalog.upsertFleetStatus(fleetStatus);
        try {
          await pushConfigToPrivateGitRepo(config, cred.passphrase, fleetStatus);
        } catch (err) {
          mainWindow?.webContents.send('bb:toast', {
            title: 'Private Config Git Sync Failed',
            body: err instanceof Error ? err.message : String(err),
            severity: 'error',
          });
        }
      } finally {
        catalog.close();
      }
    }
    return { ...result, schedules: config.profile.schedules };
  });

  ipcMain.handle('bb:inspect-schedules', async () => {
    const config = await loadAppConfig();
    return inspectExternalSchedules(getCliEntryPath(), true, config.profile.schedules);
  });

  ipcMain.handle('bb:test-schedule', async (_ev, scheduleId: string) => {
    return triggerOsScheduleNow(scheduleId);
  });

  ipcMain.handle('bb:remove-legacy-schedules', async () => {
    return removeLegacySchedules();
  });

  ipcMain.handle('bb:config-git-sync', async (_ev, direction: 'push' | 'pull', applyProfile?: boolean) => {
    const config = await loadAppConfig();
    const cred = await loadMasterPassphrase();
    if (!cred) throw new Error('Configure a master passphrase before syncing encrypted config.');
    const catalog = new BackupCatalog();
    try {
      if (direction === 'push') {
        const extScheds = await inspectExternalSchedules(getCliEntryPath(), false, config.profile.schedules).catch(() => []);
        const passSt = await getPassphraseStatus();
        const fleetStatus = buildLocalFleetStatus(config, catalog, passSt.keyIdHex, extScheds);
        catalog.upsertFleetStatus(fleetStatus);
        return await pushConfigToPrivateGitRepo(config, cred.passphrase, fleetStatus, { force: true });
      }
      const res = await pullConfigFromPrivateGitRepo(config, cred.passphrase, { applyFleetProfile: Boolean(applyProfile) });
      for (const st of res.discoveredFleetStatuses) {
        if (st.machineId && st.machineId !== config.machine.machineId) {
          catalog.upsertFleetStatus(st);
        }
      }
      return res;
    } finally {
      catalog.close();
    }
  });

  ipcMain.handle('bb:list-vault-revisions', async (_ev, dirPath: string) => {
    return listConfigVaultRevisions(expandUserPath(dirPath));
  });

  ipcMain.handle('bb:restore-vault-config', async (_ev, payload: { filePath: string; applyToDisk: boolean }) => {
    const cred = await loadMasterPassphrase();
    if (!cred) throw new Error('Master passphrase required to decrypt .bbcfg.');
    return restoreConfigFromBbcfgFile(payload.filePath, cred.passphrase, { applyToDisk: payload.applyToDisk });
  });

  ipcMain.handle('bb:cloud-pull-remotes', async () => {
    const config = await loadAppConfig();
    return listRcloneRemotes(config.machine.rclonePath, Boolean(config.profile.toolSecurity?.allowRclone));
  });

  ipcMain.handle('bb:cloud-pull-guidance', async (_ev, provider: CloudPullProvider) => {
    return getCloudPullProviderGuidance(provider);
  });

  ipcMain.handle('bb:rclone-audit', async () => {
    return listRcloneAuditEntries(50);
  });

  ipcMain.handle('bb:pending-deliveries', async () => {
    return listPendingDeliveries();
  });

  ipcMain.handle('bb:resume-pending-delivery', async (_ev, checkpointId?: string) => {
    const res = await resumePendingDelivery(checkpointId);
    showDesktopToast(
      res.resumed > 0 ? 'Pending Delivery Resumed ✓' : 'Pending Delivery Still Waiting',
      res.resumed > 0
        ? `Delivered to ${res.syncedDestinations.join(', ')}. Remaining: ${res.remaining}.`
        : res.warnings[0] ?? 'Target destination still offline.',
      res.resumed > 0 ? 'success' : 'warning'
    );
    mainWindow?.webContents.send('bb:catalog-updated');
    return res;
  });

  ipcMain.handle('bb:discard-pending-delivery', async (_ev, checkpointId: string) => {
    await discardPendingDelivery(checkpointId);
    mainWindow?.webContents.send('bb:catalog-updated');
    return { ok: true };
  });

  ipcMain.handle('bb:inspect-staging', async (_ev, measureSizes?: boolean) => {
    const config = await loadAppConfig();
    return inspectStagingData(config, { measureSizes: Boolean(measureSizes) });
  });

  ipcMain.handle('bb:clear-staging', async (_ev, targetPath: string) => {
    const config = await loadAppConfig();
    const res = await clearStagingItem(config, targetPath);
    showDesktopToast('Staging Data Cleared ✓', `Removed ${path.basename(res.removedPath)}.`, 'info');
    mainWindow?.webContents.send('bb:catalog-updated');
    return res;
  });

  ipcMain.handle('bb:clear-all-staging', async () => {
    const config = await loadAppConfig();
    const res = await clearAllStaging(config);
    showDesktopToast(
      res.errors.length === 0 ? 'All Staging Cleared ✓' : 'Staging Cleared With Warnings',
      res.errors.length === 0
        ? `Removed ${res.cleared} leftover staging item(s).`
        : `Cleared ${res.cleared} item(s). ${res.errors[0]}`,
      res.errors.length === 0 ? 'success' : 'warning'
    );
    mainWindow?.webContents.send('bb:catalog-updated');
    return res;
  });

  ipcMain.handle('bb:approve-pending', async (_ev, approvalId: string) => {
    const res = await approvePendingApproval(approvalId);
    showDesktopToast('Backup Approved & Published ✓', res.message, 'success');
    mainWindow?.webContents.send('bb:catalog-updated');
    return res;
  });

  ipcMain.handle('bb:discard-pending', async (_ev, payload: { approvalId: string; clearStaging?: boolean }) => {
    const res = await discardPendingApproval(payload.approvalId, payload.clearStaging ?? true);
    showDesktopToast('Pending Job Discarded', res.message, 'info');
    mainWindow?.webContents.send('bb:catalog-updated');
    return res;
  });

  ipcMain.handle('bb:reconcile-backups', async (_ev, payload?: { purge?: boolean }) => {
    const config = await loadAppConfig();
    const dirs = resolveAppDirectories(config.machine.stagingPath);
    const catalog = new BackupCatalog(dirs.catalogDbPath);
    try {
      const res = await reconcileCatalogWithAttachedDrives(config, catalog, {
        purgeMissingFromCatalog: Boolean(payload?.purge),
      });
      mainWindow?.webContents.send('bb:catalog-updated');
      return res;
    } finally {
      catalog.close();
    }
  });

  ipcMain.handle('bb:purge-removed-backups', async () => {
    const config = await loadAppConfig();
    const dirs = resolveAppDirectories(config.machine.stagingPath);
    const catalog = new BackupCatalog(dirs.catalogDbPath);
    try {
      const res = catalog.purgeOrphanedSnapshots();
      mainWindow?.webContents.send('bb:catalog-updated');
      return res;
    } finally {
      catalog.close();
    }
  });

  ipcMain.handle('bb:delete-snapshot-record', async (_ev, snapshotId: string) => {
    const config = await loadAppConfig();
    const dirs = resolveAppDirectories(config.machine.stagingPath);
    const catalog = new BackupCatalog(dirs.catalogDbPath);
    try {
      const deleted = catalog.deleteSnapshotRecord(snapshotId);
      if (deleted) mainWindow?.webContents.send('bb:catalog-updated');
      return { deleted };
    } finally {
      catalog.close();
    }
  });

  ipcMain.handle('bb:apply-retention', async (_ev, payload: { destinationId: string; dryRun?: boolean }) => {
    const config = await loadAppConfig();
    const dirs = resolveAppDirectories(config.machine.stagingPath);
    const catalog = new BackupCatalog(dirs.catalogDbPath);
    try {
      const res = await applyRetentionNowForDestination(config, catalog, payload.destinationId, {
        dryRun: Boolean(payload.dryRun),
      });
      if (!payload.dryRun) {
        mainWindow?.webContents.send('bb:catalog-updated');
      }
      return res;
    } finally {
      catalog.close();
    }
  });

  ipcMain.handle('bb:cloud-pull-run', async (_ev, payload: { jobId: string; dryRun?: boolean }) => {
    const config = await loadAppConfig();
    const job = config.profile.cloudPullJobs.find((j) => j.id === payload.jobId);
    if (!job) throw new Error('Cloud pull job not found.');
    const res = await runCloudPullJob(job, config, { dryRun: payload.dryRun });
    showDesktopToast(
      res.success ? `Cloud Pull Complete — ${job.name}` : `Cloud Pull Failed — ${job.name}`,
      res.success ? `Synced to ${res.targetPath}` : res.error ?? 'Unknown error',
      res.success ? 'success' : 'error'
    );
    return res;
  });

  ipcMain.handle('bb:read-log', async (_ev, logPath: string) => {
    await validateLocalLogPath(logPath);
    return readLogTail(logPath, 250);
  });

  ipcMain.handle('bb:list-logs', () => listRecentLogs(null));
  ipcMain.handle('bb:read-log-page', async (_event, logPath: string, options?: { before?: number; after?: number; limit?: number }) => {
    await validateLocalLogPath(logPath);
    return readLogPage(logPath, options);
  });

  ipcMain.handle('bb:open-path', async (_ev, targetPath: string) => {
    if (!targetPath || typeof targetPath !== 'string') return;
    const resolved = expandUserPath(targetPath);
    const stat = await fsp.stat(resolved).catch(() => null);
    if (!stat) return;
    // Only invoke shell.openPath on verified directories so files/executables are never launched.
    if (stat.isDirectory()) {
      await shell.openPath(resolved);
    } else {
      shell.showItemInFolder(resolved);
    }
  });

  ipcMain.handle('bb:window-get-state', () => getWindowChromeState());
  ipcMain.handle('bb:window-minimize', () => {
    mainWindow?.minimize();
  });
  ipcMain.handle('bb:window-toggle-maximize', () => {
    if (!mainWindow || mainWindow.isDestroyed()) return false;
    if (mainWindow.isFullScreen()) {
      mainWindow.setFullScreen(false);
    } else if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    sendWindowState(true);
    return mainWindow.isMaximized();
  });
  ipcMain.handle('bb:window-close', () => {
    mainWindow?.close();
  });
  ipcMain.handle('bb:window-set-theme', (_ev, theme: 'dark' | 'light') => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.setBackgroundColor(theme === 'light' ? '#f5f7fb' : '#0a0c10');
    }
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('before-quit', () => { isQuitting = true; });
  app.on('second-instance', showWindow);
  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    cleanupStaleWindowsElectronShortcut();
    registerIpcHandlers();
    setupTray();
    createWindow();
    startBackgroundMonitors();
  });
}

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin' && isQuitting) {
    app.quit();
  }
});

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else mainWindow?.show();
});
