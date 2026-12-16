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

export interface InProcessSecretProvider {
  isAvailable(): boolean;
  encrypt(plaintext: string): Buffer;
  decrypt(ciphertext: Buffer): string;
}

let inProcessSecretProvider: InProcessSecretProvider | null = null;

/**
 * Registers an in-process OS secret provider (e.g., Electron's built-in `safeStorage`
 * backed by Win32 DPAPI / Linux libsecret) so zero PowerShell child processes are spawned.
 */
export function registerInProcessSecretProvider(provider: InProcessSecretProvider | null): void {
  inProcessSecretProvider = provider;
}

function getSafeStorageBlobPath(): string {
  const dirs = resolveAppDirectories();
  return path.join(dirs.stateDir, 'passphrase.safe');
}

function getWindowsDpapiPath(): string {
  const dirs = resolveAppDirectories();
  return path.join(dirs.stateDir, 'passphrase.dpapi');
}

function getUnixKeyFilePath(): string {
  const dirs = resolveAppDirectories();
  return path.join(dirs.configDir, 'passphrase');
}

const PY_DPAPI_PROTECT = `
import ctypes, ctypes.wintypes as wt, os, sys
class DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wt.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]
crypt32 = ctypes.windll.crypt32
kernel32 = ctypes.windll.kernel32
plain = sys.stdin.buffer.read()
ent = b"backups-pro-passphrase-v1"
in_b = DATA_BLOB(len(plain), ctypes.cast(ctypes.create_string_buffer(plain, len(plain)), ctypes.POINTER(ctypes.c_char)))
ent_b = DATA_BLOB(len(ent), ctypes.cast(ctypes.create_string_buffer(ent, len(ent)), ctypes.POINTER(ctypes.c_char)))
out_b = DATA_BLOB()
if not crypt32.CryptProtectData(ctypes.byref(in_b), None, ctypes.byref(ent_b), None, None, 0, ctypes.byref(out_b)):
    sys.exit(1)
try:
    data = ctypes.string_at(out_b.pbData, out_b.cbData)
finally:
    kernel32.LocalFree(out_b.pbData)
with open(os.environ["BB_DPAPI_PATH"], "wb") as f:
    f.write(data)
`;

const PY_DPAPI_UNPROTECT = `
import ctypes, ctypes.wintypes as wt, os, sys
class DATA_BLOB(ctypes.Structure):
    _fields_ = [("cbData", wt.DWORD), ("pbData", ctypes.POINTER(ctypes.c_char))]
crypt32 = ctypes.windll.crypt32
kernel32 = ctypes.windll.kernel32
with open(os.environ["BB_DPAPI_PATH"], "rb") as f:
    blob = f.read()
in_b = DATA_BLOB(len(blob), ctypes.cast(ctypes.create_string_buffer(blob, len(blob)), ctypes.POINTER(ctypes.c_char)))
for ent in (b"backups-pro-passphrase-v1", b"backup-bridge-passphrase-v2"):
    ent_b = DATA_BLOB(len(ent), ctypes.cast(ctypes.create_string_buffer(ent, len(ent)), ctypes.POINTER(ctypes.c_char)))
    out_b = DATA_BLOB()
    if crypt32.CryptUnprotectData(ctypes.byref(in_b), None, ctypes.byref(ent_b), None, None, 0, ctypes.byref(out_b)):
        try:
            sys.stdout.buffer.write(ctypes.string_at(out_b.pbData, out_b.cbData))
            sys.exit(0)
        finally:
            kernel32.LocalFree(out_b.pbData)
sys.exit(1)
`;

async function tryPythonWin32Dpapi(mode: 'protect' | 'unprotect', dpapiPath: string, stdinText = ''): Promise<{ ok: boolean; stdout: string }> {
  const script = mode === 'protect' ? PY_DPAPI_PROTECT : PY_DPAPI_UNPROTECT;
  for (const pyBin of ['python.exe', 'py.exe']) {
    const args = pyBin === 'py.exe' ? ['-3', '-c', script] : ['-c', script];
    const res = await new Promise<{ ok: boolean; stdout: string }>((resolve) => {
      const child = execFile(
        pyBin,
        args,
        { windowsHide: true, timeout: 8000, env: { ...process.env, BB_DPAPI_PATH: dpapiPath } },
        (error, stdout) => resolve({ ok: !error, stdout: String(stdout ?? '') })
      );
      child.on('error', () => resolve({ ok: false, stdout: '' }));
      if (mode === 'protect') {
        child.stdin?.write(stdinText, 'utf8');
      }
      child.stdin?.end();
    });
    if (res.ok) return res;
  }
  return { ok: false, stdout: '' };
}

async function saveWindowsDpapi(passphrase: string): Promise<void> {
  const dirs = resolveAppDirectories();
  await ensureAppDirectories(dirs);
  if (inProcessSecretProvider?.isAvailable()) {
    const encrypted = inProcessSecretProvider.encrypt(passphrase);
    await writeFileAtomic(getSafeStorageBlobPath(), encrypted);
  }
  const dpapiPath = getWindowsDpapiPath();
  // Prefer direct Win32 CryptProtectData via signed python.exe (zero PowerShell / zero AMSI trigger!)
  const pyRes = await tryPythonWin32Dpapi('protect', dpapiPath, passphrase);
  if (pyRes.ok) return;
  if (inProcessSecretProvider?.isAvailable()) return;

  // Standard PowerShell fallback only if neither in-process Electron safeStorage nor Python ctypes is present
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
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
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
  // 1. Prefer 100% in-process Electron safeStorage if registered and blob exists
  if (inProcessSecretProvider?.isAvailable()) {
    try {
      const safeBuf = await fsp.readFile(getSafeStorageBlobPath());
      const decrypted = inProcessSecretProvider.decrypt(safeBuf);
      if (decrypted) return decrypted;
    } catch {
      // fall through to legacy passphrase.dpapi blob and auto-migrate!
    }
  }
  const dpapiPath = getWindowsDpapiPath();
  try {
    await fsp.access(dpapiPath);
  } catch {
    return null;
  }
  // 2. Direct Win32 CryptUnprotectData via signed python.exe (zero PowerShell / zero AMSI heuristic!)
  const pyRes = await tryPythonWin32Dpapi('unprotect', dpapiPath);
  if (pyRes.ok && pyRes.stdout.length > 0) {
    if (inProcessSecretProvider?.isAvailable()) {
      await writeFileAtomic(getSafeStorageBlobPath(), inProcessSecretProvider.encrypt(pyRes.stdout)).catch(() => {});
    }
    return pyRes.stdout;
  }
  // 3. Standard PowerShell fallback only when neither safeStorage nor Python is present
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
      ['-NoProfile', '-NonInteractive', '-Command', psScript],
      { windowsHide: true, env: { ...process.env, BB_DPAPI_PATH: dpapiPath } },
      (error, stdout) => {
        resolve({
          code: error ? 1 : 0,
          stdout: String(stdout ?? ''),
        });
      }
    );
  });
  if (result.code === 0 && result.stdout.length > 0) {
    if (inProcessSecretProvider?.isAvailable()) {
      await writeFileAtomic(getSafeStorageBlobPath(), inProcessSecretProvider.encrypt(result.stdout)).catch(() => {});
    }
    return result.stdout;
  }
  return null;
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
  await fsp.rm(getSafeStorageBlobPath(), { force: true }).catch(() => {});
  await fsp.rm(getWindowsDpapiPath(), { force: true }).catch(() => {});
  await fsp.rm(getUnixKeyFilePath(), { force: true }).catch(() => {});
  if (process.platform !== 'win32') {
    for (const service of ['backups-pro', 'backup-bridge']) {
      await execFileAsync('secret-tool', ['clear', 'service', service, 'username', 'passphrase']).catch(() => {});
    }
  }
}
