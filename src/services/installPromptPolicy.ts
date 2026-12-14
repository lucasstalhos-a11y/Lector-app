export type InstallPlatform = 'android' | 'ios' | 'desktop';

export const INSTALL_BOX_STORAGE_KEY = 'lector_install_box_completed_v1';

export interface InstallBoxVisibilitySignals {
  isInIframe: boolean;
  isInstalled: boolean;
  isNativeApp: boolean;
  hasCompletedOrDismissed: boolean;
}

/**
 * Pure visibility policy for the standalone first-time install box:
 * - Never shown inside AI Studio or any embedded iframe.
 * - Never shown inside an already-installed PWA / Samsung WebAPK / native Android app.
 * - Never shown again once the user has pressed download/install or dismissed it in this browser.
 */
export function shouldShowInstallPromptBox(
  signals: InstallBoxVisibilitySignals
): boolean {
  if (signals.isInIframe) return false;
  if (signals.isNativeApp) return false;
  if (signals.isInstalled) return false;
  if (signals.hasCompletedOrDismissed) return false;
  return true;
}

export function detectInstallPlatform(uaString?: string): InstallPlatform {
  const ua =
    uaString ??
    (typeof navigator !== 'undefined' ? navigator.userAgent || '' : '');
  if (/android/i.test(ua)) return 'android';
  if (/iphone|ipad|ipod/i.test(ua)) return 'ios';
  return 'desktop';
}

export function detectIsEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.self !== window.top) return true;
  } catch {
    // Cross-origin frame access throws SecurityError -> definitely embedded
    return true;
  }
  try {
    if (window.frameElement !== null) return true;
  } catch {
    return true;
  }
  try {
    const ancestors = (
      window.location as Location & { ancestorOrigins?: DOMStringList }
    ).ancestorOrigins;
    if (ancestors && ancestors.length > 0) return true;
  } catch {
    // Ignore unsupported ancestorOrigins
  }
  return false;
}
