import { execFile } from 'node:child_process';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { execFileAsync } from './process.js';
import { computeKeyIdHex, evaluatePassphraseStrength } from './crypto.js';
import { ensureAppDirectories, resolveAppDirectories, writeFileAtomic } from './paths.js';


export interface PassphraseStatus {
  configured: boolean;
  backend: 'env' | 'windows-dpapi' | 'linux-secret-service' | 'unix-keyfile' | 'none';
  keyIdHex?: string;
  keyIdShort?: string;
}

function getWindowsDpapiPath(): string {
  const dirs = resolveAppDirectories();
  return path.join(dirs.stateDir, 'passphrase.dpapi');
}

function getUnixKeyFilePath(): string {
  const dirs = resolveAppDirectories();
  return path.join(dirs.configDir, 'passphrase');
}

async function runPowerShellWithStdin(script: string, stdinText: string): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, maxBuffer: 2 * 1024 * 1024 },
      (error, stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stdout: String(stdout ?? ''),
          stderr: String(stderr ?? ''),
        });
      }
    );
    child.stdin?.write(stdinText, 'utf8');
    child.stdin?.end();
  });
}

async function saveWindowsDpapi(passphrase: string): Promise<void> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);
  const dpapiPath = getWindowsDpapiPath();
  // Passphrase arrives ONLY via stdin (never CLI arguments)
  const psScript = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $plain = [Console]::In.ReadToEnd()
    $bytes = [Text.Encoding]::UTF8.GetBytes($plain)
    $entropy = [Text.Encoding]::UTF8.GetBytes('backups-pro-passphrase-v1')
    $protected = [Security.Cryptography.ProtectedData]::Protect($bytes, $entropy, 'CurrentUser')
    [IO.File]::WriteAllBytes($env:BB_DPAPI_PATH, $protected)
    [Array]::Clear($bytes, 0, $bytes.Length)
  `;
  const childEnv = { ...process.env, BB_DPAPI_PATH: dpapiPath };
  const result = await new Promise<{ code: number; stderr: string }>((resolve) => {
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { windowsHide: true, env: childEnv },
      (error, _stdout, stderr) => {
        resolve({
          code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
          stderr: String(stderr ?? ''),
        });
      }
    );
    child.stdin?.write(passphrase, 'utf8');
    child.stdin?.end();
  });
  if (result.code !== 0) {
    throw new Error(`Failed to store passphrase with Windows DPAPI: ${result.stderr.trim()}`);
  }
}

async function readWindowsDpapi(): Promise<string | null> {
  const dpapiPath = getWindowsDpapiPath();
  try {
    await fsp.access(dpapiPath);
  } catch {
    return null;
  }
  const psScript = `
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Security
    $protected = [IO.File]::ReadAllBytes($env:BB_DPAPI_PATH)
    $bytes = $null
    foreach ($label in @('backups-pro-passphrase-v1', 'backup-bridge-passphrase-v2')) {
      try {
        $entropy = [Text.Encoding]::UTF8.GetBytes($label)
        $bytes = [Security.Cryptography.ProtectedData]::Unprotect($protected, $entropy, 'CurrentUser')
        break
      } catch {}
    }
    if ($null -eq $bytes) { exit 1 }
    [Console]::Out.Write([Text.Encoding]::UTF8.GetString($bytes))
    [Array]::Clear($bytes, 0, $bytes.Length)
  `;
  const result = await new Promise<{ code: number; stdout: string }>((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { windowsHide: true, env: { ...process.env, BB_DPAPI_PATH: dpapiPath } },
      (error, stdout) => {
        resolve({
          code: error ? 1 : 0,
          stdout: String(stdout ?? ''),
        });
      }
    );
  });
  return result.code === 0 && result.stdout.length > 0 ? result.stdout : null;
}

async function saveLinuxSecretTool(passphrase: string): Promise<boolean> {
  const payload = `BB2:${Buffer.from(passphrase, 'utf8').toString('base64')}`;
  return new Promise((resolve) => {
    const child = execFile(
      'secret-tool',
      ['store', '--label=Backups Pro Master Passphrase', 'service', 'backups-pro', 'username', 'passphrase'],
      (error) => {
        resolve(!error);
      }
    );
    child.on('error', () => resolve(false));
    child.stdin?.write(payload, 'utf8');
    child.stdin?.end();
  });
}

async function readLinuxSecretTool(): Promise<string | null> {
  for (const service of ['backups-pro', 'backup-bridge']) {
    try {
      const { stdout } = await execFileAsync('secret-tool', ['lookup', 'service', service, 'username', 'passphrase'], {
        timeout: 15000,
      });
      const clean = stdout.trim();
      if (clean.startsWith('BB2:')) {
        return Buffer.from(clean.slice(4), 'base64').toString('utf8');
      }
    } catch {
      // try next service name
    }
  }
  return null;
}

async function saveUnixKeyFile(passphrase: string): Promise<void> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);
  const payload = `BB2:${Buffer.from(passphrase, 'utf8').toString('base64')}\n`;
  await writeFileAtomic(getUnixKeyFilePath(), payload, 0o600);
}

async function readUnixKeyFile(): Promise<string | null> {
  try {
    const raw = (await fsp.readFile(getUnixKeyFilePath(), 'utf8')).trim();
    if (!raw.startsWith('BB2:')) return null;
    return Buffer.from(raw.slice(4), 'base64').toString('utf8');
  } catch {
    return null;
  }
}

export async function saveMasterPassphrase(passphrase: string): Promise<PassphraseStatus> {
  const strength = evaluatePassphraseStrength(passphrase);
  if (!strength.valid) {
    throw new Error(strength.feedback[0] ?? 'Passphrase is too short (minimum 12 characters).');
  }
  if (/[\r\n\0]/.test(passphrase)) {
    throw new Error('Passphrase must not contain newline or null characters.');
  }

  const forceKeyfile = Boolean(process.env.BACKUPS_PRO_FORCE_KEYFILE || process.env.BACKUP_BRIDGE_FORCE_KEYFILE);
  let backend: PassphraseStatus['backend'];
  if (process.platform === 'win32' && !forceKeyfile) {
    await saveWindowsDpapi(passphrase);
    backend = 'windows-dpapi';
  } else if (process.platform !== 'win32' && !forceKeyfile && (await saveLinuxSecretTool(passphrase))) {
    await fsp.rm(getUnixKeyFilePath(), { force: true }).catch(() => {});
    backend = 'linux-secret-service';
  } else {
    await saveUnixKeyFile(passphrase);
    backend = 'unix-keyfile';
  }

  const keyIdHex = computeKeyIdHex(passphrase);
  return {
    configured: true,
    backend,
    keyIdHex,
    keyIdShort: keyIdHex.slice(0, 8),
  };
}

export async function loadMasterPassphrase(): Promise<{ passphrase: string; backend: PassphraseStatus['backend'] } | null> {
  const envPass = process.env.BACKUPS_PRO_PASSPHRASE || process.env.BACKUP_BRIDGE_PASSPHRASE;
  if (envPass) {
    return { passphrase: envPass, backend: 'env' };
  }
  const forceKeyfile = Boolean(process.env.BACKUPS_PRO_FORCE_KEYFILE || process.env.BACKUP_BRIDGE_FORCE_KEYFILE);
  if (process.platform === 'win32' && !forceKeyfile) {
    const dpapi = await readWindowsDpapi();
    if (dpapi) return { passphrase: dpapi, backend: 'windows-dpapi' };
  } else if (process.platform !== 'win32' && !forceKeyfile) {
    const keyring = await readLinuxSecretTool();
    if (keyring) return { passphrase: keyring, backend: 'linux-secret-service' };
  }
  const keyFile = await readUnixKeyFile();
  if (keyFile) return { passphrase: keyFile, backend: 'unix-keyfile' };
  return null;
}

export async function getPassphraseStatus(): Promise<PassphraseStatus> {
  const loaded = await loadMasterPassphrase();
  if (!loaded) return { configured: false, backend: 'none' };
  const keyIdHex = computeKeyIdHex(loaded.passphrase);
  return {
    configured: true,
    backend: loaded.backend,
    keyIdHex,
    keyIdShort: keyIdHex.slice(0, 8),
  };
}

export async function clearMasterPassphrase(): Promise<void> {
  await fsp.rm(getWindowsDpapiPath(), { force: true }).catch(() => {});
  await fsp.rm(getUnixKeyFilePath(), { force: true }).catch(() => {});
  if (process.platform !== 'win32') {
    for (const service of ['backups-pro', 'backup-bridge']) {
      await execFileAsync('secret-tool', ['clear', 'service', service, 'username', 'passphrase']).catch(() => {});
    }
  }
}

// Keep unused helper reference clean if needed for future extensions
void runPowerShellWithStdin;
