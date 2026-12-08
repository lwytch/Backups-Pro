#!/usr/bin/env bash
# Install, refresh icon caches for, or remove a per-user Linux desktop application menu shortcut
# and XDG hicolor icon for this built Backups Pro checkout.
#
# Usage:
#   bash scripts/install-linux-desktop.sh                    # Install/refresh menu entry + XDG icon
#   bash scripts/install-linux-desktop.sh --clear-icon-cache # Re-install icon/shortcut & clear stale icon caches
#   bash scripts/install-linux-desktop.sh --uninstall        # Remove menu entry + installed icon
set -euo pipefail

SCRIPT_DIR="$(cd -P "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
ROOT="$(cd -P "${SCRIPT_DIR}/.." && pwd -P)"
APP_DIR="${ROOT}/packages/desktop"
ELECTRON_BIN="${ROOT}/node_modules/electron/dist/electron"
ICON_SRC="${APP_DIR}/assets/backups-pro.png"
XDG_DATA="${XDG_DATA_HOME:-${HOME}/.local/share}"
XDG_CACHE="${XDG_CACHE_HOME:-${HOME}/.cache}"
APPS_DIR="${XDG_DATA}/applications"
ICONS_ROOT="${XDG_DATA}/icons/hicolor"
ICON_DIR="${ICONS_ROOT}/256x256/apps"
ICON_DST="${ICON_DIR}/backups-pro.png"
LEGACY_ICON_DST="${ICON_DIR}/backup-bridge.png"
DESKTOP_FILE="${APPS_DIR}/backups-pro.desktop"
LEGACY_DESKTOP_FILE="${APPS_DIR}/backup-bridge.desktop"

refresh_linux_icon_caches() {
  local clear_caches="${1:-0}"
  if [[ "${clear_caches}" == "1" ]]; then
    rm -f "${ICONS_ROOT}/icon-theme.cache" 2>/dev/null || true
    rm -f "${XDG_CACHE}/icon-cache.kcache" 2>/dev/null || true
    rm -f "${XDG_CACHE}"/ksycoca* 2>/dev/null || true
  fi
  if [[ -d "${ICONS_ROOT}" ]] && command -v gtk-update-icon-cache >/dev/null 2>&1; then
    gtk-update-icon-cache -f -t "${ICONS_ROOT}" >/dev/null 2>&1 || true
  fi
  if [[ -d "${APPS_DIR}" ]] && command -v update-desktop-database >/dev/null 2>&1; then
    update-desktop-database "${APPS_DIR}" >/dev/null 2>&1 || true
  fi
  if command -v xdg-desktop-menu >/dev/null 2>&1; then
    xdg-desktop-menu forceupdate >/dev/null 2>&1 || true
  fi
  if command -v kbuildsycoca6 >/dev/null 2>&1; then
    kbuildsycoca6 --noincremental >/dev/null 2>&1 || true
  elif command -v kbuildsycoca5 >/dev/null 2>&1; then
    kbuildsycoca5 --noincremental >/dev/null 2>&1 || true
  fi
}

if [[ "${1:-}" == "--uninstall" || "${1:-}" == "-u" ]]; then
  rm -f "${DESKTOP_FILE}" "${LEGACY_DESKTOP_FILE}" "${ICON_DST}" "${LEGACY_ICON_DST}"
  refresh_linux_icon_caches 1
  echo "Removed Backups Pro desktop shortcut (${DESKTOP_FILE}) and XDG icon (${ICON_DST})."
  if [[ -f /etc/apparmor.d/backups-pro ]]; then
    echo "Tip: To also remove the AppArmor Electron sandbox profile, run:"
    echo "  bash \"${ROOT}/scripts/setup-linux.sh\" --remove-sandbox-profile"
  fi
  exit 0
fi

CLEAR_CACHE=0
if [[ "${1:-}" == "--clear-icon-cache" || "${1:-}" == "--refresh-icons" ]]; then
  CLEAR_CACHE=1
fi

for required in \
  "${ELECTRON_BIN}" \
  "${ICON_SRC}" \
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

# Pin the active Node 22+ directory into PATH so GUI launchers find nvm/fnm Node for background workers,
# and set CHROME_DESKTOP + --class=backups-pro so Wayland (app_id) and X11 (WM_CLASS) bind cleanly to the B logo.
NODE_BIN_DIR=""
if command -v node >/dev/null 2>&1; then
  NODE_BIN_DIR="$(dirname "$(command -v node)")"
fi

if [[ -n "${NODE_BIN_DIR}" ]]; then
  EXEC_LINE="env CHROME_DESKTOP=backups-pro.desktop PATH=\"${NODE_BIN_DIR}:${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin:/snap/bin\" \"${ELECTRON_BIN}\" --class=backups-pro \"${APP_DIR}\" %U"
else
  EXEC_LINE="env CHROME_DESKTOP=backups-pro.desktop PATH=\"${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin:/snap/bin\" \"${ELECTRON_BIN}\" --class=backups-pro \"${APP_DIR}\" %U"
fi

mkdir -p "${APPS_DIR}" "${ICON_DIR}"
rm -f "${LEGACY_DESKTOP_FILE}" "${LEGACY_ICON_DST}"
cp -f "${ICON_SRC}" "${ICON_DST}"
chmod 644 "${ICON_DST}"

cat > "${DESKTOP_FILE}" <<EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Backups Pro
GenericName=Encrypted Backup Engine
Comment=Cross-platform encrypted backup engine for Git repositories, local folders, cloud sync drives, and USB drives
Exec=${EXEC_LINE}
Path=${ROOT}
Icon=backups-pro
Terminal=false
Categories=Utility;Archiving;Development;
Keywords=backup;git;encryption;aead;sync;restore;
StartupNotify=true
StartupWMClass=backups-pro
EOF

chmod 644 "${DESKTOP_FILE}"
refresh_linux_icon_caches "${CLEAR_CACHE}"

echo "Installed Backups Pro desktop entry (${DESKTOP_FILE}) and XDG icon (${ICON_DST})."
if [[ "${CLEAR_CACHE}" == "1" ]]; then
  echo "Cleared and rebuilt per-user GTK/XDG/KDE icon caches."
  echo "Tip: Quit any running Backups Pro tray instance (pkill -f \"Backups-Pro/packages/desktop\" || true) and relaunch."
  echo "     On GNOME Wayland, if a pinned dock favorite still shows a generic gear icon, unpin & re-pin it (or log out/in once)."
  echo "     On GNOME X11, press Alt+F2, type 'r', and press Enter to reload the shell."
else
  echo "Tip: Pass --clear-icon-cache if your Linux dock still shows a cached gear icon, or --uninstall to remove."
fi
