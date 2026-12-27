'use strict';

const path = require('path');

const DEFAULT_VOICE_SERVER_URL = 'https://lector-voice-server.onrender.com';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.cjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.icc': 'application/vnd.iccprofile',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
};

function getMimeTypeForPath(filePath) {
  if (typeof filePath !== 'string') return 'application/octet-stream';
  const ext = path.extname(filePath).toLowerCase();
  return MIME_TYPES[ext] || 'application/octet-stream';
}

function isProxiedApiPath(pathname) {
  if (typeof pathname !== 'string') return false;
  return (
    pathname === '/synthesize' ||
    pathname.startsWith('/synthesize/') ||
    pathname.startsWith('/api/')
  );
}

function normalizeServerBaseUrl(raw) {
  if (typeof raw !== 'string') return DEFAULT_VOICE_SERVER_URL;
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    return DEFAULT_VOICE_SERVER_URL;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return DEFAULT_VOICE_SERVER_URL;
    }
    return trimmed;
  } catch {
    return DEFAULT_VOICE_SERVER_URL;
  }
}

function resolveDistFilePath(distRoot, urlPathname) {
  if (typeof distRoot !== 'string' || typeof urlPathname !== 'string') {
    return null;
  }

  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) {
    return null;
  }

  const normalized = decoded.replace(/\\/g, '/').replace(/^\/+/, '');
  const resolvedRoot = path.resolve(distRoot);
  const resolvedTarget = path.resolve(resolvedRoot, normalized || 'index.html');

  // Enforce path separator boundary so sibling prefixes (e.g. /dist-evil) cannot match /dist.
  if (resolvedTarget !== resolvedRoot && !resolvedTarget.startsWith(resolvedRoot + path.sep)) {
    return null;
  }

  return resolvedTarget;
}

const ALLOWED_DICTIONARY_PROXY_HOSTS = new Set([
  'translate.googleapis.com',
  'api.dictionaryapi.dev',
  'en.wiktionary.org',
  'en.wikipedia.org',
  'sv.wikipedia.org',
  'it.wikipedia.org',
  'es.wikipedia.org',
]);

const STRIPPED_PROXY_RESPONSE_HEADERS = [
  'content-encoding',
  'content-length',
  'transfer-encoding',
  'connection',
  'keep-alive',
];

function sanitizeProxyResponseHeaders(headers) {
  const clean = new Headers();
  if (!headers) return clean;
  if (typeof headers.forEach === 'function') {
    headers.forEach((value, key) => {
      if (!STRIPPED_PROXY_RESPONSE_HEADERS.includes(String(key).toLowerCase())) {
        clean.append(key, value);
      }
    });
    return clean;
  }
  if (typeof headers === 'object') {
    for (const [key, value] of Object.entries(headers)) {
      if (value === undefined || value === null) continue;
      if (!STRIPPED_PROXY_RESPONSE_HEADERS.includes(String(key).toLowerCase())) {
        clean.set(key, Array.isArray(value) ? value.join(', ') : String(value));
      }
    }
  }
  return clean;
}

function isAllowedDictionaryProxyUrl(rawUrl) {
  if (typeof rawUrl !== 'string' || !rawUrl.trim()) return false;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return false;
    return ALLOWED_DICTIONARY_PROXY_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

module.exports = {
  ALLOWED_DICTIONARY_PROXY_HOSTS,
  DEFAULT_VOICE_SERVER_URL,
  getMimeTypeForPath,
  isAllowedDictionaryProxyUrl,
  isProxiedApiPath,
  normalizeServerBaseUrl,
  resolveDistFilePath,
  sanitizeProxyResponseHeaders,
};
