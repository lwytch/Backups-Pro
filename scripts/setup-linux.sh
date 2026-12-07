#!/usr/bin/env bash
# End-to-end Linux setup for Backups Pro (Ubuntu, Debian, Mint, Pop!_OS, Fedora, Arch, openSUSE).
# Solves outdated distro Node/npm (EBADENGINE) automatically via per-user nvm (Node 22 LTS),
# configures the Electron sandbox on Ubuntu 24.04+ / hardened Linux kernels (targeted AppArmor
# profile that survives `npm ci`, or SUID chrome-sandbox fallback), builds the workspace, and
# installs the Linux Applications menu shortcut.
#
# Optional flags:
#   --fix-sandbox             Configure/reload only the Linux Electron sandbox (skip nvm/npm ci/build)
#   --remove-sandbox-profile  Remove the targeted /etc/apparmor.d/backups-pro profile
set -euo pipefail

SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd -P "${SCRIPT_DIR}/.." && pwd -P)"
MIN_MAJOR=22
MIN_MINOR=15
APPARMOR_PROFILE="/etc/apparmor.d/backups-pro"

canonical_path() {
  if command -v realpath >/dev/null 2>&1; then
    realpath "$1"
  elif command -v readlink >/dev/null 2>&1; then
    readlink -f "$1"
  else
    echo "$1"
  fi
}

can_use_sudo() {
  command -v sudo >/dev/null 2>&1 || return 1
  if sudo -n true 2>/dev/null; then
    return 0
  fi
  [[ -t 0 ]]
}

remove_sandbox_profile() {
  if [[ ! -f "${APPARMOR_PROFILE}" ]]; then
    echo "No AppArmor profile found at ${APPARMOR_PROFILE}."
    return 0
  fi
  if ! can_use_sudo; then
    echo "Run manually to remove the Backups Pro AppArmor profile:" >&2
    echo "  sudo apparmor_parser -R \"${APPARMOR_PROFILE}\" 2>/dev/null || true" >&2
    echo "  sudo rm -f \"${APPARMOR_PROFILE}\"" >&2
    return 1
  fi
  echo "==> Removing Backups Pro AppArmor profile (${APPARMOR_PROFILE})..."
  sudo apparmor_parser -R "${APPARMOR_PROFILE}" 2>/dev/null || true
  sudo rm -f "${APPARMOR_PROFILE}"
  echo "==> Removed ${APPARMOR_PROFILE}."
}

configure_electron_sandbox() {
  local force_reload="${1:-0}"
  local raw_electron="${ROOT}/node_modules/electron/dist/electron"
  local raw_sandbox="${ROOT}/node_modules/electron/dist/chrome-sandbox"

  if [[ ! -f "${raw_electron}" ]]; then
    echo "Error: Electron binary not found at ${raw_electron}. Run 'bash scripts/setup-linux.sh' (or 'npm ci') first." >&2
    return 1
  fi

  local electron_bin sandbox_bin
  electron_bin="$(canonical_path "${raw_electron}")"
  if [[ -e "${raw_sandbox}" ]]; then
    sandbox_bin="$(canonical_path "${raw_sandbox}")"
  else
    sandbox_bin="${raw_sandbox}"
  fi

  local apparmor_restrict userns_clone
  apparmor_restrict="$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null || echo 0)"
  userns_clone="$(cat /proc/sys/kernel/unprivileged_userns_clone 2>/dev/null || echo 1)"

  if [[ "${apparmor_restrict}" != "1" && "${userns_clone}" != "0" ]]; then
    echo "==> Electron sandbox: kernel allows unprivileged user namespaces (no extra permissions needed)."
    return 0
  fi

  # Preferred on Ubuntu 23.10+/24.04+ & Linux Mint 22+: targeted AppArmor 4.0 profile
  # Keeps Chromium's user-namespace sandbox enabled and survives future `npm ci` reinstalls.
  if [[ "${apparmor_restrict}" == "1" ]] \
    && command -v apparmor_parser >/dev/null 2>&1 \
    && [[ -d /etc/apparmor.d ]] \
    && [[ -f /etc/apparmor.d/abi/4.0 ]]; then
    # Refuse paths containing quotes or newlines before writing an AppArmor profile
    if [[ "${electron_bin}" != *'"'* && "${electron_bin}" != *$'\n'* ]]; then
      if [[ "${force_reload}" != "1" ]] \
        && [[ -f "${APPARMOR_PROFILE}" ]] \
        && grep -Fq "\"${electron_bin}\"" "${APPARMOR_PROFILE}" 2>/dev/null; then
        echo "==> Electron AppArmor sandbox profile already configured (${APPARMOR_PROFILE})."
        return 0
      fi

      echo "==> This Linux host restricts unprivileged user namespaces (AppArmor)."
      echo "    Installing a targeted AppArmor profile (${APPARMOR_PROFILE}) so Electron's"
      echo "    native Chromium sandbox works cleanly and survives future 'npm ci' runs."
      if can_use_sudo && sudo -v; then
        if sudo tee "${APPARMOR_PROFILE}" >/dev/null <<EOF
# Backups Pro — allow Electron's native Chromium user-namespace sandbox on Ubuntu 24.04+
abi <abi/4.0>,
include <tunables/global>

profile backups-pro "${electron_bin}" flags=(unconfined) {
  userns,
}
EOF
        then
          if sudo apparmor_parser -r "${APPARMOR_PROFILE}"; then
            echo "==> Installed & loaded ${APPARMOR_PROFILE} (survives future npm ci runs)."
            return 0
          fi
          sudo rm -f "${APPARMOR_PROFILE}" 2>/dev/null || true
        fi
        echo "Warning: could not load AppArmor profile automatically; trying chrome-sandbox fallback..." >&2
      else
        echo ""
        echo "Action required (sudo unavailable, cancelled, or non-interactive shell):"
        echo "  Run this once so Backups Pro's Electron sandbox works on Ubuntu 24.04+ (survives npm ci):"
        echo "    bash \"${ROOT}/scripts/setup-linux.sh\" --fix-sandbox"
        echo "  Or set SUID permissions on chrome-sandbox manually (note: npm ci resets this):"
        echo "    sudo chown root:root \"${sandbox_bin}\" && sudo chmod 4755 \"${sandbox_bin}\""
        echo ""
        return 0
      fi
    fi
  fi

  # Fallback for non-AppArmor hardened kernels (unprivileged_userns_clone=0) or older AppArmor
  if [[ -f "${sandbox_bin}" ]]; then
    local cur_stat
    cur_stat="$(stat -c '%u:%g:%a' "${sandbox_bin}" 2>/dev/null || true)"
    if [[ "${cur_stat}" == "0:0:4755" ]]; then
      echo "==> Electron chrome-sandbox already configured (root:root 4755)."
      return 0
    fi

    if command -v findmnt >/dev/null 2>&1 \
      && findmnt -no OPTIONS -T "${sandbox_bin}" 2>/dev/null | grep -qw nosuid; then
      echo "Warning: ${sandbox_bin} resides on a 'nosuid' filesystem; SUID chmod 4755 may be ignored by the kernel." >&2
    fi

    echo "==> Configuring Electron SUID sandbox helper (${sandbox_bin})..."
    if can_use_sudo; then
      if sudo chown root:root "${sandbox_bin}" && sudo chmod 4755 "${sandbox_bin}"; then
        echo "==> Configured chrome-sandbox (root:root 4755)."
        echo "    Note: if you run 'npm ci' manually later, re-run 'bash scripts/setup-linux.sh --fix-sandbox'."
        return 0
      fi
    fi

    echo ""
    echo "Action required to launch the desktop app on this Linux host:"
    echo "  sudo chown root:root \"${sandbox_bin}\""
    echo "  sudo chmod 4755 \"${sandbox_bin}\""
    echo ""
  fi
}

case "${1:-}" in
  --fix-sandbox)
    configure_electron_sandbox 1
    exit $?
    ;;
  --remove-sandbox-profile)
    remove_sandbox_profile
    exit $?
    ;;
esac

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

echo "==> Checking Linux Electron sandbox configuration..."
configure_electron_sandbox 0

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
