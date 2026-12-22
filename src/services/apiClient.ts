const STORAGE_API_BASE_KEY = 'studielasare_api_base_url';

export function normalizeApiBaseUrl(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (!/^https?:\/\//i.test(trimmed)) return '';
  return trimmed.replace(/\/+$/, '');
}

export function isCapacitorOrigin(origin?: string): boolean {
  if (!origin) return false;
  return (
    origin.startsWith('capacitor://') ||
    origin === 'http://localhost' ||
    origin === 'https://localhost'
  );
}

export function isDesktopAppOrigin(origin?: string): boolean {
  return Boolean(origin && origin.startsWith('lector://'));
}

/**
 * Resolves relative Express API routes (`/synthesize`, `/api/ai/*`) cleanly across:
 * - Standard web / Android PWA / TWA (same-origin relative path)
 * - Electron desktop shell (`lector://app` custom protocol proxy unless explicit URL set)
 * - Capacitor Android/iOS native WebView (prefixes configured `VITE_API_BASE_URL` or user server URL)
 */
export function resolveApiUrl(
  path: string,
  options?: {
    envBaseUrl?: string;
    storedBaseUrl?: string;
    windowOrigin?: string;
    isNativeCapacitor?: boolean;
  }
): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  if (/^https?:\/\//i.test(path)) {
    return path;
  }

  let envBase = options?.envBaseUrl;
  if (envBase === undefined && typeof import.meta !== 'undefined') {
    const metaEnv = (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env;
    envBase = metaEnv?.VITE_API_BASE_URL;
  }

  let storedBase = options?.storedBaseUrl;
  if (storedBase === undefined && typeof localStorage !== 'undefined') {
    try {
      storedBase = localStorage.getItem(STORAGE_API_BASE_KEY) || '';
    } catch {
      storedBase = '';
    }
  }

  const origin =
    options?.windowOrigin ??
    (typeof window !== 'undefined' ? window.location.origin : '');
  const isNative =
    options?.isNativeCapacitor ?? isCapacitorOrigin(origin);

  const explicitBase =
    normalizeApiBaseUrl(storedBase) || normalizeApiBaseUrl(envBase);

  if (explicitBase) {
    return `${explicitBase}${normalizedPath}`;
  }

  if (isDesktopAppOrigin(origin)) {
    return normalizedPath;
  }

  if (isNative) {
    return normalizedPath;
  }

  return normalizedPath;
}

export function setCustomApiBaseUrl(url: string): void {
  if (typeof localStorage === 'undefined') return;
  const clean = normalizeApiBaseUrl(url);
  try {
    if (clean) {
      localStorage.setItem(STORAGE_API_BASE_KEY, clean);
    } else {
      localStorage.removeItem(STORAGE_API_BASE_KEY);
    }
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getCustomApiBaseUrl(): string {
  if (typeof localStorage === 'undefined') return '';
  try {
    return normalizeApiBaseUrl(localStorage.getItem(STORAGE_API_BASE_KEY));
  } catch {
    return '';
  }
}

export function getConfiguredApiBaseUrl(options?: {
  envBaseUrl?: string;
  storedBaseUrl?: string;
}): string {
  let envBase = options?.envBaseUrl;
  if (envBase === undefined && typeof import.meta !== 'undefined') {
    const metaEnv = (
      import.meta as unknown as { env?: Record<string, string | undefined> }
    ).env;
    envBase = metaEnv?.VITE_API_BASE_URL;
  }

  let storedBase = options?.storedBaseUrl;
  if (storedBase === undefined) {
    storedBase = getCustomApiBaseUrl();
  }

  return normalizeApiBaseUrl(storedBase) || normalizeApiBaseUrl(envBase);
}

export function hasExplicitApiServerUrl(options?: {
  envBaseUrl?: string;
  storedBaseUrl?: string;
}): boolean {
  return getConfiguredApiBaseUrl(options).length > 0;
}
