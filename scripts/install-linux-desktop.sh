#!/usr/bin/env bash
# Install or remove a per-user Linux desktop application menu shortcut for this built Backups Pro checkout.
set -euo pipefail

SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd -P "${SCRIPT_DIR}/.." && pwd -P)"
APP_DIR="${ROOT}/packages/desktop"
ELECTRON_BIN="${ROOT}/node_modules/electron/dist/electron"
ICON_PATH="${APP_DIR}/assets/backups-pro.png"
APPS_DIR="${XDG_DATA_HOME:-${HOME}/.local/share}/applications"
DESKTOP_FILE="${APPS_DIR}/backups-pro.desktop"
LEGACY_DESKTOP_FILE="${APPS_DIR}/backup-bridge.desktop"

if [[ "${1:-}" == "--uninstall" || "${1:-}" == "-u" ]]; then
  rm -f "${DESKTOP_FILE}" "${LEGACY_DESKTOP_FILE}"
  if command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
  fi
  echo "Removed Backups Pro desktop shortcut (${DESKTOP_FILE})."
  if [[ -f /etc/apparmor.d/backups-pro ]]; then
    echo "Tip: To also remove the AppArmor Electron sandbox profile, run:"
    echo "  bash \"${ROOT}/scripts/setup-linux.sh\" --remove-sandbox-profile"
  fi
  exit 0
fi

for required in \
  "${ELECTRON_BIN}" \
  "${APP_DIR}/dist/index.html" \
  "${APP_DIR}/dist-electron/main.js" \
  "${APP_DIR}/dist-electron/backup-worker.js"
do
  if [[ ! -f "${required}" ]]; then
    echo "Error: missing build artifact: ${required}" >&2
    echo "Run 'bash scripts/setup-linux.sh' (or 'npm ci && npm run build') before installing the shortcut." >&2
    exit 1
  fi
done

# Pin the active Node 22+ directory into PATH so GUI launchers find nvm/fnm Node for background workers
NODE_BIN_DIR=""
if command -v node >/dev/null 2>&1; then
  NODE_BIN_DIR="$(dirname "$(command -v node)")"
fi

if [[ -n "${NODE_BIN_DIR}" ]]; then
  EXEC_LINE="env PATH=\"${NODE_BIN_DIR}:/usr/local/bin:/usr/bin:/bin\" \"${ELECTRON_BIN}\" \"${APP_DIR}\" %U"
else
  EXEC_LINE="\"${ELECTRON_BIN}\" \"${APP_DIR}\" %U"
fi

mkdir -p "${APPS_DIR}"
rm -f "${LEGACY_DESKTOP_FILE}"

cat > "${DESKTOP_FILE}" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Backups Pro
GenericName=Encrypted Backup Engine
Comment=Cross-platform encrypted backup engine for Git repositories, local folders, cloud sync drives, and USB drives
Exec=${EXEC_LINE}
Path=${ROOT}
Icon=${ICON_PATH}
Terminal=false
Categories=Utility;Archiving;Development;
Keywords=backup;git;encryption;aead;sync;restore;
StartupWMClass=Backups Pro
EOF

chmod 644 "${DESKTOP_FILE}"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
fi

echo "Installed Backups Pro in your Linux application menu: ${DESKTOP_FILE}"
echo "Tip: Pass --uninstall to remove it, or enable 'Start in tray on sign-in' inside Setup."
