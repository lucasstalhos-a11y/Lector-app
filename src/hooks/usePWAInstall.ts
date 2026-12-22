import { useState, useEffect, useCallback } from 'react';
import {
  isNativeMobileShell,
  isDesktopAppShell,
} from '../services/androidNative';
import {
  INSTALL_BOX_STORAGE_KEY,
  detectInstallPlatform,
  detectIsEmbeddedInIframe,
  shouldShowInstallPromptBox,
  type InstallPlatform,
  type InstallBoxVisibilitySignals,
} from '../services/installPromptPolicy';

export {
  INSTALL_BOX_STORAGE_KEY,
  detectInstallPlatform,
  detectIsEmbeddedInIframe,
  shouldShowInstallPromptBox,
  type InstallPlatform,
  type InstallBoxVisibilitySignals,
};

interface BeforeInstallPromptEvent extends Event {
  readonly platforms: string[];
  readonly userChoice: Promise<{
    outcome: 'accepted' | 'dismissed';
    platform: string;
  }>;
  prompt(): Promise<void>;
}

interface RelatedApplication {
  platform?: string;
  url?: string;
  id?: string;
}

export function detectIsStandaloneInstalled(): boolean {
  if (typeof window === 'undefined') return false;
  if (isNativeMobileShell() || isDesktopAppShell()) return true;

  const displayModes = [
    '(display-mode: standalone)',
    '(display-mode: fullscreen)',
    '(display-mode: minimal-ui)',
    '(display-mode: window-controls-overlay)',
  ];
  for (const query of displayModes) {
    try {
      if (window.matchMedia(query).matches) return true;
    } catch {
      // Ignore matchMedia errors
    }
  }

  if (
    (window.navigator as unknown as { standalone?: boolean }).standalone ===
    true
  ) {
    return true;
  }

  if (
    typeof document !== 'undefined' &&
    document.referrer.startsWith('android-app://')
  ) {
    return true;
  }

  return false;
}

function readInstallBoxHiddenFlag(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(INSTALL_BOX_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function writeInstallBoxHiddenFlag(reason: 'installed' | 'dismissed'): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(INSTALL_BOX_STORAGE_KEY, reason);
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [isInIframe] = useState<boolean>(() => detectIsEmbeddedInIframe());
  const [isNativeApp] = useState<boolean>(
    () => isNativeMobileShell() || isDesktopAppShell()
  );
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    detectIsStandaloneInstalled()
  );
  const [hasCompletedOrDismissed, setHasCompletedOrDismissed] =
    useState<boolean>(() => readInstallBoxHiddenFlag());
  const [isPrompting, setIsPrompting] = useState(false);
  const [platform] = useState<InstallPlatform>(() => detectInstallPlatform());

  useEffect(() => {
    if (typeof window === 'undefined') return;
    if (isNativeMobileShell() || isDesktopAppShell()) {
      setIsInstalled(true);
      return;
    }

    const queries = [
      window.matchMedia('(display-mode: standalone)'),
      window.matchMedia('(display-mode: fullscreen)'),
      window.matchMedia('(display-mode: minimal-ui)'),
    ];

    const checkInstalled = () => {
      if (detectIsStandaloneInstalled()) {
        setIsInstalled(true);
      }
    };

    checkInstalled();
    queries.forEach((mq) => mq.addEventListener?.('change', checkInstalled));

    // Check Chromium/Android Chrome installed WebAPK / related PWA list
    const navWithRelated = navigator as Navigator & {
      getInstalledRelatedApps?: () => Promise<RelatedApplication[]>;
    };
    if (typeof navWithRelated.getInstalledRelatedApps === 'function') {
      navWithRelated
        .getInstalledRelatedApps()
        .then((apps) => {
          if (Array.isArray(apps) && apps.length > 0) {
            setIsInstalled(true);
            writeInstallBoxHiddenFlag('installed');
            setHasCompletedOrDismissed(true);
          }
        })
        .catch(() => {
          // Ignore unsupported / restricted environments
        });
    }

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setDeferredPrompt(null);
      setIsInstalled(true);
      writeInstallBoxHiddenFlag('installed');
      setHasCompletedOrDismissed(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      queries.forEach((mq) =>
        mq.removeEventListener?.('change', checkInstalled)
      );
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const dismissInstallBox = useCallback(
    (reason: 'installed' | 'dismissed' = 'dismissed') => {
      writeInstallBoxHiddenFlag(reason);
      setHasCompletedOrDismissed(true);
    },
    []
  );

  const promptInstall = useCallback(async (): Promise<boolean> => {
    if (!deferredPrompt || isPrompting) return false;
    setIsPrompting(true);
    try {
      await deferredPrompt.prompt();
      const { outcome } = await deferredPrompt.userChoice;
      setDeferredPrompt(null);
      if (outcome === 'accepted') {
        setIsInstalled(true);
        writeInstallBoxHiddenFlag('installed');
        setHasCompletedOrDismissed(true);
        return true;
      }
      return false;
    } catch {
      return false;
    } finally {
      setIsPrompting(false);
    }
  }, [deferredPrompt, isPrompting]);

  const shouldShowBox = shouldShowInstallPromptBox({
    isInIframe,
    isInstalled,
    isNativeApp,
    hasCompletedOrDismissed,
  });

  return {
    canPromptInstall: !!deferredPrompt && !isInstalled,
    isInstalled,
    isInIframe,
    isPrompting,
    platform,
    shouldShowBox,
    promptInstall,
    dismissInstallBox,
  };
}
