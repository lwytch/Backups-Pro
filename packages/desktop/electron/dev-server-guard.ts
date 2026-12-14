import { pathToFileURL } from 'node:url';

export const DEFAULT_DEV_SERVER_URL = 'http://127.0.0.1:5173';

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/**
 * Validates an optional Vite dev server URL and restricts it strictly to an
 * unauthenticated `http:` loopback origin (`127.0.0.1`, `localhost`, or `[::1]`).
 * Any malformed, credentialed, non-HTTP, or non-loopback URL falls back to the
 * pinned local default (`http://127.0.0.1:5173`).
 */
export function resolveLoopbackDevServerUrl(rawUrl?: string | null): string {
  if (!rawUrl || typeof rawUrl !== 'string') return DEFAULT_DEV_SERVER_URL;
  const trimmed = rawUrl.trim();
  if (!trimmed) return DEFAULT_DEV_SERVER_URL;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:') return DEFAULT_DEV_SERVER_URL;
    if (parsed.username || parsed.password) return DEFAULT_DEV_SERVER_URL;
    if (!LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) return DEFAULT_DEV_SERVER_URL;
    return parsed.origin;
  } catch {
    return DEFAULT_DEV_SERVER_URL;
  }
}

/**
 * Dev-server mode must be explicitly requested via `--dev-renderer` or
 * `NODE_ENV=development` (never implicitly enabled when `dist/index.html` is absent).
 */
export function shouldUseDevServer(argv: readonly string[], env: NodeJS.ProcessEnv): boolean {
  return argv.includes('--dev-renderer') || env.NODE_ENV === 'development';
}

export interface RendererNavigationGuardOptions {
  isPackaged: boolean;
  useDevServer: boolean;
  devUrl: string;
  prodHtml: string;
}

/**
 * Strict navigation allowlist for the Electron renderer window.
 * Allows only the validated loopback dev-server origin (when explicitly in dev mode)
 * or the exact local production `dist/index.html` `file:` URL.
 */
export function isAllowedRendererNavigation(
  targetUrl: string,
  options: RendererNavigationGuardOptions,
): boolean {
  try {
    const parsed = new URL(targetUrl);
    if (!options.isPackaged && options.useDevServer) {
      const allowedOrigin = new URL(resolveLoopbackDevServerUrl(options.devUrl)).origin;
      if (parsed.origin === allowedOrigin) return true;
    }
    if (parsed.protocol === 'file:') {
      const expected = pathToFileURL(options.prodHtml);
      if (parsed.href === expected.href || parsed.pathname === expected.pathname) return true;
    }
  } catch {
    return false;
  }
  return false;
}
