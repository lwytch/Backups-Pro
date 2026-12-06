#!/usr/bin/env node
/**
 * Preflight Node.js version guard (intentionally compatible with older Node releases
 * so users on distro Node 18/20 get an actionable upgrade guide instead of cryptic EBADENGINE errors).
 */

var MIN_MAJOR = 22;
var MIN_MINOR = 15;
var raw = process.versions && process.versions.node ? process.versions.node : '0.0.0';
var parts = raw.split('.').map(function (n) { return parseInt(n, 10) || 0; });
var major = parts[0] || 0;
var minor = parts[1] || 0;

var ok = major > MIN_MAJOR || (major === MIN_MAJOR && minor >= MIN_MINOR);
if (!ok) {
  console.error('');
  console.error('========================================================================');
  console.error('  Backups Pro requires Node.js >= ' + MIN_MAJOR + '.' + MIN_MINOR + '.0 (detected: v' + raw + ')');
  console.error('========================================================================');
  console.error('Why: Backups Pro uses built-in node:sqlite, native Zstd, and Electron 36');
  console.error('(zero native C++ node-gyp build toolchains). Many Linux distros ship');
  console.error('Node 18/20 in apt/dnf by default, which causes npm EBADENGINE errors.');
  console.error('');
  if (process.platform === 'win32') {
    console.error('Fix on Windows (PowerShell):');
    console.error('  winget install --id OpenJS.NodeJS.LTS --exact');
    console.error('  (or download Node.js 22 LTS from https://nodejs.org/)');
  } else {
    console.error('Fix on Linux (recommended — automatic per-user Node 22 LTS via nvm):');
    console.error('  bash scripts/setup-linux.sh');
    console.error('');
    console.error('Or install Node 22 LTS manually with nvm (no sudo required):');
    console.error('  curl -o- https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash');
    console.error('  source ~/.nvm/nvm.sh');
    console.error('  nvm install 22 && nvm use 22 && nvm alias default 22');
    console.error('  node -v   # should print v22.15.0 or higher');
    console.error('  npm ci && npm start');
  }
  console.error('');
  process.exit(1);
}
