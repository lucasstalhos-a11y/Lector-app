import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isAndroidNative, isDesktopAppShell } from './androidNative.ts';

export const CURRENT_APP_VERSION = '1.17.0';
export const GITHUB_LATEST_RELEASE_API =
  'https://api.github.com/repos/lucasstalhos-a11y/Lector-app/releases/latest';
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000; // 4 hours

const SKIPPED_VERSION_STORAGE_KEY = 'lector_skipped_update_version';
const LAST_CHECK_STORAGE_KEY = 'lector_last_update_check_at';

export type UpdaterPlatform = 'android' | 'windows' | 'linux' | 'macos' | 'web';

export interface ReleaseAsset {
  name: string;
  browser_download_url: string;
  size?: number;
}

export interface AvailableAppUpdate {
  version: string;
  tagName: string;
  releaseUrl: string;
  highlights: string[];
  primaryAsset?: ReleaseAsset;
  alternateAsset?: ReleaseAsset;
}

export type UpdateCheckResult =
  | { status: 'update-available'; update: AvailableAppUpdate }
  | { status: 'up-to-date'; latestVersion: string }
  | { status: 'skipped'; version: string }
  | { status: 'throttled' }
  | { status: 'offline' }
  | { status: 'error'; error: string };

export interface DownloadProgressEvent {
  progress: number;
  downloadedBytes: number;
  totalBytes: number;
}

export interface LectorUpdaterPlugin {
  canRequestPackageInstalls(): Promise<{ granted: boolean }>;
  openInstallPermissionSettings(): Promise<void>;
  downloadAndInstallApk(options: {
    url: string;
    fileName: string;
  }): Promise<{ started: boolean; needsPermission: boolean; cancelled?: boolean }>;
  cancelDownload(): Promise<void>;
  addListener(
    eventName: 'downloadProgress',
    listenerFunc: (event: DownloadProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

export const LectorUpdater =
  registerPlugin<LectorUpdaterPlugin>('LectorUpdater');

interface GitHubReleasePayload {
  tag_name?: string;
  name?: string;
  html_url?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: Array<{
    name?: string;
    browser_download_url?: string;
    size?: number;
  }>;
}

/**
 * Normalizes a version tag such as "v1.13.0", "1.13", or "Lector v1.13" into
 * a numeric tuple suitable for semantic comparison.
 */
export function parseVersionTuple(version: string): number[] {
  const cleaned = String(version || '')
    .trim()
    .replace(/^[^0-9]*/, '')
    .split(/[-+]/)[0];
  if (!cleaned) return [0];
  const parts = cleaned
    .split('.')
    .map((part) => {
      const n = parseInt(part, 10);
      return Number.isFinite(n) && n >= 0 ? n : 0;
    });
  while (parts.length > 1 && parts[parts.length - 1] === 0) {
    parts.pop();
  }
  return parts.length > 0 ? parts : [0];
}

/**
 * Returns >0 if `a` is newer than `b`, <0 if older, and 0 if equivalent.
 * Handles mixed precision like "1.13" vs "1.13.0" as equal.
 */
export function compareVersions(a: string, b: string): number {
  const left = parseVersionTuple(a);
  const right = parseVersionTuple(b);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i++) {
    const lv = left[i] ?? 0;
    const rv = right[i] ?? 0;
    if (lv > rv) return 1;
    if (lv < rv) return -1;
  }
  return 0;
}

export function isNewerVersion(candidate: string, current: string): boolean {
  return compareVersions(candidate, current) > 0;
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Extracts concise plain-text "What's new" bullets from GitHub release markdown,
 * omitting the "Downloads by Platform" section.
 */
export function extractReleaseHighlights(
  body: string,
  maxItems: number = 3
): string[] {
  if (!body || maxItems <= 0) return [];
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const highlights: string[] = [];
  let inDownloadsSection = false;

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#{1,6}\s+/.test(line)) {
      if (/downloads?\s+by\s+platform/i.test(line)) {
        inDownloadsSection = true;
      } else {
        inDownloadsSection = false;
      }
      continue;
    }

    if (inDownloadsSection) continue;

    const bulletMatch = line.match(/^[-*•]\s+(.+)$/);
    if (!bulletMatch) continue;

    const cleaned = stripInlineMarkdown(bulletMatch[1]);
    if (!cleaned) continue;

    highlights.push(
      cleaned.length > 140 ? `${cleaned.slice(0, 137).trimEnd()}…` : cleaned
    );
    if (highlights.length >= maxItems) break;
  }

  return highlights;
}

export function selectReleaseAssetsForPlatform(
  assets: ReleaseAsset[],
  platform: UpdaterPlatform
): { primary?: ReleaseAsset; alternate?: ReleaseAsset } {
  const valid = assets.filter(
    (a) =>
      Boolean(a?.name) &&
      typeof a?.browser_download_url === 'string' &&
      /^https:\/\//i.test(a.browser_download_url)
  );

  if (platform === 'android') {
    const primary = valid.find((a) => /\.apk$/i.test(a.name));
    return primary ? { primary } : {};
  }

  if (platform === 'windows') {
    const primary =
      valid.find((a) => /win-setup\.exe$/i.test(a.name)) ??
      valid.find(
        (a) => /\.exe$/i.test(a.name) && !/portable/i.test(a.name)
      );
    const alternate = valid.find((a) => /win-portable\.exe$/i.test(a.name));
    return {
      ...(primary ? { primary } : {}),
      ...(alternate && alternate.name !== primary?.name ? { alternate } : {}),
    };
  }

  if (platform === 'linux') {
    const primary = valid.find((a) => /\.AppImage$/i.test(a.name));
    const alternate = valid.find((a) => /\.deb$/i.test(a.name));
    return {
      ...(primary ? { primary } : {}),
      ...(alternate ? { alternate } : {}),
    };
  }

  if (platform === 'macos') {
    const primary = valid.find((a) => /\.dmg$/i.test(a.name));
    const alternate = valid.find((a) => /\.zip$/i.test(a.name));
    return {
      ...(primary ? { primary } : {}),
      ...(alternate ? { alternate } : {}),
    };
  }

  return {};
}

export function shouldAutoCheckForUpdates(
  lastCheckedAt: number | null,
  nowMs: number,
  intervalMs: number = UPDATE_CHECK_INTERVAL_MS
): boolean {
  if (lastCheckedAt === null || !Number.isFinite(lastCheckedAt)) return true;
  if (!Number.isFinite(nowMs)) return true;
  if (nowMs < lastCheckedAt) return true;
  return nowMs - lastCheckedAt >= intervalMs;
}

export function isVersionSkipped(
  version: string,
  skippedVersion: string | null
): boolean {
  if (!skippedVersion) return false;
  return compareVersions(version, skippedVersion) === 0;
}

export function detectUpdaterPlatform(): UpdaterPlatform {
  if (isAndroidNative()) return 'android';
  if (isDesktopAppShell() && typeof window !== 'undefined') {
    try {
      const win = window as unknown as {
        lectorDesktop?: { platform?: string };
      };
      const desktopPlatform = (win.lectorDesktop?.platform || '').toLowerCase();
      if (desktopPlatform === 'win32' || desktopPlatform.includes('win')) {
        return 'windows';
      }
      if (desktopPlatform === 'linux') {
        return 'linux';
      }
      if (desktopPlatform === 'darwin' || desktopPlatform.includes('mac')) {
        return 'macos';
      }
    } catch {
      // Ignore access errors
    }
    if (typeof navigator !== 'undefined') {
      const ua = navigator.userAgent || '';
      if (/Windows/i.test(ua)) return 'windows';
      if (/Mac/i.test(ua)) return 'macos';
      if (/Linux/i.test(ua)) return 'linux';
    }
  }
  return 'web';
}

export function getInstalledAppVersion(): string {
  if (typeof window !== 'undefined') {
    try {
      const win = window as unknown as {
        lectorDesktop?: { version?: string };
      };
      const v = win.lectorDesktop?.version;
      if (typeof v === 'string' && v.trim()) {
        return v.trim();
      }
    } catch {
      // Ignore access errors
    }
  }
  return CURRENT_APP_VERSION;
}

export function getSkippedUpdateVersion(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(SKIPPED_VERSION_STORAGE_KEY);
    return val && val.trim() ? val.trim() : null;
  } catch {
    return null;
  }
}

export function setSkippedUpdateVersion(version: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SKIPPED_VERSION_STORAGE_KEY, version.trim());
  } catch {
    // Ignore storage quota/access errors
  }
}

export function clearSkippedUpdateVersion(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(SKIPPED_VERSION_STORAGE_KEY);
  } catch {
    // Ignore storage access errors
  }
}

export function getLastUpdateCheckAt(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(LAST_CHECK_STORAGE_KEY);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function setLastUpdateCheckAt(timestampMs: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LAST_CHECK_STORAGE_KEY, String(timestampMs));
  } catch {
    // Ignore storage errors
  }
}

function formatVersionLabel(tagOrName: string): string {
  const cleaned = tagOrName.trim().replace(/^v/i, '');
  return cleaned || tagOrName.trim();
}

export async function checkForGitHubReleaseUpdate(options?: {
  currentVersion?: string;
  platform?: UpdaterPlatform;
  force?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<UpdateCheckResult> {
  const force = Boolean(options?.force);
  const platform = options?.platform ?? detectUpdaterPlatform();
  const currentVersion = options?.currentVersion ?? getInstalledAppVersion();
  const nowMs = Date.now();

  if (platform === 'web' && !force) {
    return { status: 'throttled' };
  }

  if (!force && !shouldAutoCheckForUpdates(getLastUpdateCheckAt(), nowMs)) {
    return { status: 'throttled' };
  }

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { status: 'offline' };
  }

  const fetchFn = options?.fetchImpl ?? (typeof fetch === 'function' ? fetch : null);
  if (!fetchFn) {
    return { status: 'error', error: 'Fetch is unavailable.' };
  }

  try {
    const res = await fetchFn(GITHUB_LATEST_RELEASE_API, {
      headers: {
        Accept: 'application/vnd.github+json',
      },
      cache: 'no-store',
    });

    if (!res.ok) {
      return {
        status: 'error',
        error: `Update check failed (HTTP ${res.status}).`,
      };
    }

    const payload = (await res.json()) as GitHubReleasePayload;
    setLastUpdateCheckAt(nowMs);

    if (payload.draft || payload.prerelease) {
      return { status: 'up-to-date', latestVersion: currentVersion };
    }

    const tagName = (payload.tag_name || '').trim();
    if (!tagName) {
      return { status: 'up-to-date', latestVersion: currentVersion };
    }

    const normalizedVersion = formatVersionLabel(tagName);
    if (!isNewerVersion(normalizedVersion, currentVersion)) {
      return { status: 'up-to-date', latestVersion: normalizedVersion };
    }

    if (!force && isVersionSkipped(normalizedVersion, getSkippedUpdateVersion())) {
      return { status: 'skipped', version: normalizedVersion };
    }

    const rawAssets: ReleaseAsset[] = Array.isArray(payload.assets)
      ? payload.assets
          .filter(
            (a): a is { name: string; browser_download_url: string; size?: number } =>
              typeof a?.name === 'string' &&
              typeof a?.browser_download_url === 'string'
          )
          .map((a) => ({
            name: a.name,
            browser_download_url: a.browser_download_url,
            size: typeof a.size === 'number' ? a.size : undefined,
          }))
      : [];

    const selected = selectReleaseAssetsForPlatform(rawAssets, platform);
    const releaseUrl =
      typeof payload.html_url === 'string' &&
      /^https:\/\//i.test(payload.html_url)
        ? payload.html_url
        : 'https://github.com/lucasstalhos-a11y/Lector-app/releases/latest';

    return {
      status: 'update-available',
      update: {
        version: normalizedVersion,
        tagName,
        releaseUrl,
        highlights: extractReleaseHighlights(payload.body || '', 3),
        primaryAsset: selected.primary,
        alternateAsset: selected.alternate,
      },
    };
  } catch (err) {
    return {
      status: 'error',
      error: err instanceof Error ? err.message : 'Network error.',
    };
  }
}
