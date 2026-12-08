import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

// Some editor terminals inherit this flag from their own Electron process.
// The desktop app needs Electron to create a window.
delete process.env.ELECTRON_RUN_AS_NODE;

const require = createRequire(import.meta.url);
const electronBinary = require('electron');
const repoRoot = path.resolve(import.meta.dirname, '..', '..');

function resolveRealPath(targetPath) {
  try {
    return fs.realpathSync(targetPath);
  } catch {
    return targetPath;
  }
}

function isLinuxUserNsRestricted() {
  if (process.platform !== 'linux') return false;
  try {
    if (fs.readFileSync('/proc/sys/kernel/apparmor_restrict_unprivileged_userns', 'utf8').trim() === '1') {
      return true;
    }
  } catch {
    // Sysctl not present on this kernel
  }
  try {
    if (fs.readFileSync('/proc/sys/kernel/unprivileged_userns_clone', 'utf8').trim() === '0') {
      return true;
    }
  } catch {
    // Sysctl not present on this kernel
  }
  return false;
}

function isLinuxSandboxConfigured(electronPath) {
  const realElectron = resolveRealPath(electronPath);
  try {
    const profile = fs.readFileSync('/etc/apparmor.d/backups-pro', 'utf8');
    if (profile.includes(`"${realElectron}"`)) return true;
  } catch {
    // No Backups Pro AppArmor profile installed
  }
  try {
    const sandboxBin = path.join(path.dirname(realElectron), 'chrome-sandbox');
    const st = fs.statSync(sandboxBin);
    if (st.uid === 0 && (st.mode & 0o4777) === 0o4755) return true;
  } catch {
    // chrome-sandbox not configured for SUID
  }
  return false;
}

const electronArgs = process.argv.slice(2);
const launchEnv = { ...process.env };
if (process.platform === 'linux') {
  launchEnv.CHROME_DESKTOP = 'backups-pro.desktop';
  if (!electronArgs.some((arg) => arg === '--class' || arg.startsWith('--class='))) {
    electronArgs.unshift('--class=backups-pro');
  }
}

const child = spawn(electronBinary, electronArgs, {
  stdio: 'inherit',
  windowsHide: false,
  env: launchEnv,
});

child.on('error', (error) => {
  console.error('[Backups Pro] Failed to launch Electron:', error instanceof Error ? error.message : String(error));
  process.exit(1);
});

child.on('close', (code, signal) => {
  const failed = code === null || code !== 0;
  if (failed && isLinuxUserNsRestricted() && !isLinuxSandboxConfigured(electronBinary)) {
    const realElectron = resolveRealPath(electronBinary);
    const sandboxBin = path.join(path.dirname(realElectron), 'chrome-sandbox');
    const setupScript = path.join(repoRoot, 'scripts', 'setup-linux.sh');
    console.error('\n[Backups Pro] Electron could not start because this Linux kernel restricts unprivileged user namespaces (Ubuntu 24.04+ AppArmor).');
    console.error('Configure the sandbox once with (recommended — installs a targeted AppArmor profile that survives `npm ci`):');
    console.error(`  bash "${setupScript}" --fix-sandbox`);
    console.error('\nOr configure chrome-sandbox manually (note: `npm ci` resets these permissions):');
    console.error(`  sudo chown root:root "${sandboxBin}"`);
    console.error(`  sudo chmod 4755 "${sandboxBin}"\n`);
  }
  if (code === null) {
    console.error(electronBinary, 'exited with signal', signal);
    process.exit(1);
  }
  process.exit(code);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    if (!child.killed) {
      child.kill(sig);
    }
  });
}
