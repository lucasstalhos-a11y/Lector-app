'use strict';

const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, net, protocol, screen, shell } = require('electron');
const {
  getMimeTypeForPath,
  isAllowedDictionaryProxyUrl,
  isProxiedApiPath,
  normalizeServerBaseUrl,
  resolveDistFilePath,
  sanitizeProxyResponseHeaders,
} = require('./protocolUtils.cjs');

const APP_ORIGIN = 'lector://app';
const DIST_ROOT = path.join(__dirname, 'app-dist');
const DEFAULT_WIDTH = 1280;
const DEFAULT_HEIGHT = 840;
const MIN_WIDTH = 720;
const MIN_HEIGHT = 540;
const SAFE_FORWARD_HEADERS = ['content-type', 'accept', 'authorization', 'accept-language'];

/** @type {BrowserWindow | null} */
let mainWindow = null;

function loadRuntimeConfig() {
  const configPath = path.join(__dirname, 'runtime-config.json');
  try {
    const raw = fs.readFileSync(configPath, 'utf8');
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

const runtimeConfig = loadRuntimeConfig();
const voiceServerUrl = normalizeServerBaseUrl(
  process.env.LECTOR_SERVER_URL || runtimeConfig.serverUrl
);

// Must be called before app.whenReady()
protocol.registerSchemesAsPrivileged([
  {
    scheme: 'lector',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

function getWindowStatePath() {
  return path.join(app.getPath('userData'), 'window-state.json');
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function isBoundsVisibleOnAnyDisplay(x, y, width, height) {
  try {
    const displays = screen.getAllDisplays();
    if (!Array.isArray(displays) || displays.length === 0) return true;
    return displays.some((display) => {
      const wa = display.workArea;
      if (!wa) return false;
      const overlapX = Math.min(x + width, wa.x + wa.width) - Math.max(x, wa.x);
      const overlapY = Math.min(y + height, wa.y + wa.height) - Math.max(y, wa.y);
      return overlapX >= 100 && overlapY >= 60;
    });
  } catch {
    return false;
  }
}

function loadWindowBounds() {
  const defaults = { width: DEFAULT_WIDTH, height: DEFAULT_HEIGHT };
  try {
    const raw = fs.readFileSync(getWindowStatePath(), 'utf8');
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return defaults;

    const width = isFiniteNumber(data.width) ? Math.max(MIN_WIDTH, Math.round(data.width)) : DEFAULT_WIDTH;
    const height = isFiniteNumber(data.height) ? Math.max(MIN_HEIGHT, Math.round(data.height)) : DEFAULT_HEIGHT;
    const bounds = { width, height };

    if (isFiniteNumber(data.x) && isFiniteNumber(data.y)) {
      const x = Math.round(data.x);
      const y = Math.round(data.y);
      if (isBoundsVisibleOnAnyDisplay(x, y, width, height)) {
        bounds.x = x;
        bounds.y = y;
      }
    }
    return bounds;
  } catch {
    return defaults;
  }
}

function saveWindowBounds(win) {
  if (!win || win.isDestroyed()) return;
  try {
    const rawBounds = win.isMaximized() || win.isMinimized() ? win.getNormalBounds() : win.getBounds();
    if (
      !rawBounds ||
      !isFiniteNumber(rawBounds.width) ||
      !isFiniteNumber(rawBounds.height) ||
      !isFiniteNumber(rawBounds.x) ||
      !isFiniteNumber(rawBounds.y)
    ) {
      return;
    }
    const payload = {
      x: Math.round(rawBounds.x),
      y: Math.round(rawBounds.y),
      width: Math.max(MIN_WIDTH, Math.round(rawBounds.width)),
      height: Math.max(MIN_HEIGHT, Math.round(rawBounds.height)),
    };
    fs.writeFileSync(getWindowStatePath(), JSON.stringify(payload, null, 2), 'utf8');
  } catch {
    // Ignore transient persistence errors
  }
}

function buildApplicationMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'services' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: 'File',
      submenu: [isMac ? { role: 'close' } : { role: 'quit' }],
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        ...(isMac ? [{ role: 'pasteAndMatchStyle' }, { role: 'delete' }] : []),
        { role: 'selectAll' },
      ],
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        ...(isMac ? [{ role: 'zoom' }] : []),
        { role: 'close' },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function handleDictProxy(request, parsedUrl) {
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  const targetUrl = parsedUrl.searchParams.get('url') || '';
  if (!isAllowedDictionaryProxyUrl(targetUrl)) {
    return new Response(JSON.stringify({ error: 'Disallowed proxy target' }), {
      status: 400,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  try {
    const upstream = await net.fetch(targetUrl, {
      method: request.method,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'LectorAI/1.0 (Academic Study Reader)',
      },
      signal: AbortSignal.timeout(6000),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: sanitizeProxyResponseHeaders(upstream.headers),
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Dictionary upstream unreachable' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
}

async function handleApiProxy(request, parsedUrl) {
  if (parsedUrl.pathname === '/api/dict-proxy') {
    return handleDictProxy(request, parsedUrl);
  }

  const targetUrl = `${voiceServerUrl}${parsedUrl.pathname}${parsedUrl.search}`;
  const headers = {};
  for (const headerName of SAFE_FORWARD_HEADERS) {
    const value = request.headers.get(headerName);
    if (value !== null) {
      headers[headerName] = value;
    }
  }

  const timeoutMs = parsedUrl.pathname.startsWith('/synthesize') ? 16000 : 10000;
  const fetchOptions = {
    method: request.method,
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  };

  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const body = await request.arrayBuffer();
    if (body.byteLength > 0) {
      fetchOptions.body = body;
    }
  }

  try {
    const upstream = await net.fetch(targetUrl, fetchOptions);
    // net.fetch transparently decompresses gzip/br bodies, so strip content-encoding/
    // content-length/transfer-encoding before returning into the Chromium renderer.
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: sanitizeProxyResponseHeaders(upstream.headers),
    });
  } catch {
    return new Response(JSON.stringify({ error: 'Voice server unreachable' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
}

async function serveStaticFile(parsedUrl) {
  const targetFile = resolveDistFilePath(DIST_ROOT, parsedUrl.pathname);
  if (!targetFile) {
    return new Response('Forbidden', {
      status: 403,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  try {
    const stat = await fs.promises.stat(targetFile);
    if (stat.isFile()) {
      const content = await fs.promises.readFile(targetFile);
      return new Response(content, {
        status: 200,
        headers: {
          'Content-Type': getMimeTypeForPath(targetFile),
          'Cache-Control': 'no-cache',
        },
      });
    }
  } catch {
    // Missing path or unreadable entry; handled below
  }

  if (path.extname(targetFile)) {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }

  const indexFile = path.join(DIST_ROOT, 'index.html');
  try {
    const html = await fs.promises.readFile(indexFile);
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-cache',
      },
    });
  } catch {
    return new Response('Not Found', {
      status: 404,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

function registerLectorProtocol() {
  protocol.handle('lector', async (request) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(request.url);
    } catch {
      return new Response('Bad Request', {
        status: 400,
        headers: { 'Content-Type': 'text/plain; charset=utf-8' },
      });
    }

    if (isProxiedApiPath(parsedUrl.pathname)) {
      return handleApiProxy(request, parsedUrl);
    }

    return serveStaticFile(parsedUrl);
  });
}

function createWindow() {
  const bounds = loadWindowBounds();
  const iconFile = process.platform === 'win32' ? 'icon.ico' : 'icon.png';

  const win = new BrowserWindow({
    ...bounds,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    title: 'Lector',
    icon: path.join(__dirname, 'resources', iconFile),
    autoHideMenuBar: process.platform !== 'darwin',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow = win;

  let saveTimer = null;
  const scheduleSaveBounds = () => {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      saveTimer = null;
      saveWindowBounds(win);
    }, 250);
  };

  win.on('resize', scheduleSaveBounds);
  win.on('move', scheduleSaveBounds);
  win.on('close', () => {
    if (saveTimer) {
      clearTimeout(saveTimer);
      saveTimer = null;
    }
    saveWindowBounds(win);
  });
  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
    return { action: 'deny' };
  });

  win.webContents.on('will-navigate', (event, url) => {
    if (url.startsWith(`${APP_ORIGIN}/`) || url === APP_ORIGIN) {
      return;
    }
    event.preventDefault();
    if (/^https?:\/\//i.test(url)) {
      shell.openExternal(url);
    }
  });

  win.loadURL(`${APP_ORIGIN}/`);
  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!mainWindow) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.whenReady().then(() => {
    registerLectorProtocol();

    // Non-blocking warmup for the hosted voice server
    net
      .fetch(`${voiceServerUrl}/api/health`, { signal: AbortSignal.timeout(15000) })
      .catch(() => {});

    buildApplicationMenu();
    createWindow();

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
