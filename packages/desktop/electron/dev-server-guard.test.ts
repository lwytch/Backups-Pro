import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  DEFAULT_DEV_SERVER_URL,
  isAllowedRendererNavigation,
  resolveLoopbackDevServerUrl,
  shouldUseDevServer,
} from './dev-server-guard.js';

test('resolveLoopbackDevServerUrl allows only loopback http origins', () => {
  assert.equal(resolveLoopbackDevServerUrl(undefined), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl(''), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl('http://127.0.0.1:5173'), 'http://127.0.0.1:5173');
  assert.equal(resolveLoopbackDevServerUrl('http://127.0.0.1:5174/app?x=1#top'), 'http://127.0.0.1:5174');
  assert.equal(resolveLoopbackDevServerUrl('http://localhost:5173/'), 'http://localhost:5173');
  assert.equal(resolveLoopbackDevServerUrl('http://[::1]:5173/'), 'http://[::1]:5173');
});

test('resolveLoopbackDevServerUrl rejects remote, non-http, and credentialed URLs', () => {
  assert.equal(resolveLoopbackDevServerUrl('http://0.0.0.0:5173'), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl('http://198.51.100.10:5173'), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl('http://example.com:5173'), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl('https://127.0.0.1:5173'), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl('ftp://127.0.0.1:5173'), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl('http://user:pass@127.0.0.1:5173'), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl(pathToFileURL(path.resolve('index.html')).href), DEFAULT_DEV_SERVER_URL);
  assert.equal(resolveLoopbackDevServerUrl('not-a-url'), DEFAULT_DEV_SERVER_URL);
});

test('shouldUseDevServer requires explicit dev flag or NODE_ENV=development', () => {
  assert.equal(shouldUseDevServer(['electron', '.'], {}), false);
  assert.equal(shouldUseDevServer(['electron', '.'], { NODE_ENV: 'production' }), false);
  assert.equal(shouldUseDevServer(['electron', '.', '--dev-renderer'], {}), true);
  assert.equal(shouldUseDevServer(['electron', '.'], { NODE_ENV: 'development' }), true);
});

test('isAllowedRendererNavigation enforces strict origin equality and local prodHtml', () => {
  const prodHtml = path.resolve('packages', 'desktop', 'dist', 'index.html');
  const prodUrl = pathToFileURL(prodHtml).href;

  assert.equal(
    isAllowedRendererNavigation('http://127.0.0.1:5173/dashboard', {
      isPackaged: false,
      useDevServer: true,
      devUrl: 'http://127.0.0.1:5173',
      prodHtml,
    }),
    true,
  );

  // Prefix-bypass attempt must be blocked
  assert.equal(
    isAllowedRendererNavigation('http://127.0.0.1:5173.example.com/phish', {
      isPackaged: false,
      useDevServer: true,
      devUrl: 'http://127.0.0.1:5173',
      prodHtml,
    }),
    false,
  );

  // Dev server URL must be blocked when not in dev mode or when packaged
  assert.equal(
    isAllowedRendererNavigation('http://127.0.0.1:5173/', {
      isPackaged: false,
      useDevServer: false,
      devUrl: 'http://127.0.0.1:5173',
      prodHtml,
    }),
    false,
  );
  assert.equal(
    isAllowedRendererNavigation('http://127.0.0.1:5173/', {
      isPackaged: true,
      useDevServer: true,
      devUrl: 'http://127.0.0.1:5173',
      prodHtml,
    }),
    false,
  );

  // Exact production index.html file URL allowed; arbitrary file URL blocked
  assert.equal(
    isAllowedRendererNavigation(prodUrl, {
      isPackaged: false,
      useDevServer: false,
      devUrl: 'http://127.0.0.1:5173',
      prodHtml,
    }),
    true,
  );
  assert.equal(
    isAllowedRendererNavigation('https://example.com', {
      isPackaged: false,
      useDevServer: false,
      devUrl: 'http://127.0.0.1:5173',
      prodHtml,
    }),
    false,
  );
});
