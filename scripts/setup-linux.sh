#!/usr/bin/env bash
# End-to-end Linux setup for Backups Pro (Ubuntu, Debian, Mint, Pop!_OS, Fedora, Arch, openSUSE).
# Solves outdated distro Node/npm (EBADENGINE) automatically via per-user nvm (Node 22 LTS),
# checks optional keyring/notification helpers, builds the workspace, and installs the app menu shortcut.
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
MIN_MAJOR=22
MIN_MINOR=15

detect_pkg_mgr() {
  if command -v apt-get >/dev/null 2>&1; then echo "apt"
  elif command -v dnf >/dev/null 2>&1; then echo "dnf"
  elif command -v pacman >/dev/null 2>&1; then echo "pacman"
  elif command -v zypper >/dev/null 2>&1; then echo "zypper"
  else echo "unknown"
  fi
}

node_is_supported() {
  if ! command -v node >/dev/null 2>&1; then return 1; fi
  local ver major minor
  ver="$(node -v 2>/dev/null | sed 's/^v//')"
  major="$(echo "${ver}" | cut -d. -f1)"
  minor="$(echo "${ver}" | cut -d. -f2)"
  if [[ -z "${major}" || -z "${minor}" ]]; then return 1; fi
  if (( major > MIN_MAJOR )) || (( major == MIN_MAJOR && minor >= MIN_MINOR )); then
    return 0
  fi
  return 1
}

load_nvm_if_present() {
  export NVM_DIR="${NVM_DIR:-${HOME}/.nvm}"
  if [[ -s "${NVM_DIR}/nvm.sh" ]]; then
    # shellcheck disable=SC1090
    set +u
    source "${NVM_DIR}/nvm.sh"
    set -u
    return 0
  fi
  return 1
}

echo "==> Backups Pro — Linux End-to-End Setup"
PKG_MGR="$(detect_pkg_mgr)"
echo "    Detected package manager: ${PKG_MGR}"

# 1. Ensure Node.js >= 22.15.0 (prevents npm EBADENGINE errors on distros shipping Node 18/20)
load_nvm_if_present || true
if ! node_is_supported; then
  CURRENT_NODE="$(node -v 2>/dev/null || echo 'not installed')"
  echo "==> Node.js >= ${MIN_MAJOR}.${MIN_MINOR}.0 required (found: ${CURRENT_NODE})."
  if ! load_nvm_if_present; then
    echo "==> Installing per-user nvm (no sudo required) to install Node.js 22 LTS..."
    if ! command -v curl >/dev/null 2>&1; then
      echo "Error: 'curl' is required to install nvm automatically. Install curl or Node.js 22 LTS first." >&2
      exit 1
    fi
    curl -fsSL https://raw.githubusercontent.com/nvm-sh/nvm/v0.40.3/install.sh | bash
    load_nvm_if_present
  fi
  echo "==> Installing & activating Node.js 22 LTS via nvm..."
  set +u
  nvm install 22
  nvm use 22
  nvm alias default 22
  set -u
fi

echo "==> Using Node $(node -v) and npm $(npm -v) ($(command -v node))"

# 2. Check git & optional Linux desktop helpers (keyring + notifications + 7-Zip)
MISSING_HINT=""
if ! command -v git >/dev/null 2>&1; then
  echo "Error: 'git' is required. Install git using your Linux package manager first." >&2
  exit 1
fi
if ! command -v secret-tool >/dev/null 2>&1 || ! command -v notify-send >/dev/null 2>&1; then
  case "${PKG_MGR}" in
    apt)    MISSING_HINT="sudo apt-get update && sudo apt-get install -y libsecret-tools libnotify-bin" ;;
    dnf)    MISSING_HINT="sudo dnf install -y libsecret libnotify" ;;
    pacman) MISSING_HINT="sudo pacman -S --needed libsecret libnotify" ;;
    zypper) MISSING_HINT="sudo zypper install -y libsecret-tools libnotify-tools" ;;
  esac
  if [[ -n "${MISSING_HINT}" ]]; then
    echo ""
    echo "Optional tip: install Linux keyring & desktop toast helpers for the best experience:"
    echo "  ${MISSING_HINT}"
    echo ""
  fi
fi

# 3. Install dependencies, configure hooks, build, and install desktop launcher
cd "${ROOT}"
echo "==> Installing workspace dependencies (npm ci)..."
npm ci

echo "==> Configuring local git pre-commit hygiene hook..."
npm run setup:hooks

echo "==> Building Backups Pro (core, CLI, and desktop)..."
npm run build

echo "==> Installing Linux Applications menu shortcut..."
bash "${ROOT}/scripts/install-linux-desktop.sh"

echo ""
echo "========================================================================"
echo "  Backups Pro setup complete on Linux!"
echo "  - Launch from your Applications menu ('Backups Pro'), OR run:"
echo "      cd \"${ROOT}\" && npm start"
echo "  - Headless CLI:"
echo "      cd \"${ROOT}\" && npm run cli -- doctor"
echo "========================================================================"
