import { Capacitor } from '@capacitor/core';
import { App as CapacitorApp } from '@capacitor/app';
import { StatusBar, Style } from '@capacitor/status-bar';
import type { ReaderTheme } from '../types/study';

export function isAndroidNative(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'android'
    );
  } catch {
    return false;
  }
}

export function isIosNative(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Capacitor.isNativePlatform() &&
      Capacitor.getPlatform() === 'ios'
    );
  } catch {
    return false;
  }
}

export function isDesktopAppShell(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const win = window as unknown as {
      lectorDesktop?: { isDesktop?: boolean };
    };
    if (win.lectorDesktop?.isDesktop === true) return true;
  } catch {
    // Ignore access errors
  }
  return (
    typeof navigator !== 'undefined' &&
    /\bElectron\//i.test(navigator.userAgent || '')
  );
}

export function isNativeMobileShell(): boolean {
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function syncAndroidStatusBar(theme: ReaderTheme): Promise<void> {
  if (typeof document !== 'undefined') {
    document.documentElement.style.colorScheme =
      theme === 'dark' ? 'dark' : 'light';
  }
  if (!isNativeMobileShell()) return;
  try {
    if (isAndroidNative()) {
      await StatusBar.setOverlaysWebView({ overlay: true }).catch(
        () => undefined
      );
    }
    if (theme === 'dark') {
      await StatusBar.setStyle({ style: Style.Dark });
    } else {
      await StatusBar.setStyle({ style: Style.Light });
    }
    if (isAndroidNative()) {
      await StatusBar.setBackgroundColor({ color: '#00000000' }).catch(
        () => undefined
      );
    }
  } catch {
    // Ignore when StatusBar plugin is unavailable on web preview
  }
}

export async function setNativeImmersiveFullscreen(
  immersive: boolean
): Promise<void> {
  if (!isNativeMobileShell()) return;
  try {
    if (isAndroidNative()) {
      await StatusBar.setOverlaysWebView({ overlay: true }).catch(
        () => undefined
      );
    }
    if (immersive) {
      await StatusBar.hide();
    } else {
      await StatusBar.show();
    }
  } catch {
    // Ignore when StatusBar plugin is unavailable on web preview
  }
}

export async function syncBrowserFullscreen(enter: boolean): Promise<void> {
  if (typeof document === 'undefined' || isNativeMobileShell()) return;
  try {
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    const root = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void> | void;
    };
    const isCurrentlyFs = Boolean(
      doc.fullscreenElement || doc.webkitFullscreenElement
    );
    if (enter && !isCurrentlyFs) {
      if (typeof root.requestFullscreen === 'function') {
        await root.requestFullscreen({ navigationUI: 'hide' }).catch(() =>
          root.requestFullscreen()
        );
      } else if (typeof root.webkitRequestFullscreen === 'function') {
        await root.webkitRequestFullscreen();
      }
    } else if (!enter && isCurrentlyFs) {
      if (typeof doc.exitFullscreen === 'function') {
        await doc.exitFullscreen();
      } else if (typeof doc.webkitExitFullscreen === 'function') {
        await doc.webkitExitFullscreen();
      }
    }
  } catch {
    // Ignore Fullscreen API rejections (e.g. iframe restrictions or iOS Safari)
  }
}

export function registerAndroidBackButtonHandler(
  shouldHandleAndConsume: () => boolean
): () => void {
  if (!isAndroidNative()) {
    return () => {};
  }

  let removed = false;
  let listenerHandle: { remove: () => Promise<void> } | null = null;

  void CapacitorApp.addListener('backButton', ({ canGoBack }) => {
    if (shouldHandleAndConsume()) {
      return;
    }
    if (canGoBack && typeof window !== 'undefined') {
      window.history.back();
      return;
    }
    void CapacitorApp.minimizeApp().catch(() => undefined);
  })
    .then((handle) => {
      if (removed) {
        void handle.remove().catch(() => undefined);
      } else {
        listenerHandle = handle;
      }
    })
    .catch(() => undefined);

  return () => {
    removed = true;
    if (listenerHandle) {
      void listenerHandle.remove().catch(() => undefined);
      listenerHandle = null;
    }
  };
}

let activeWakeLock: WakeLockSentinel | null = null;
let desiredWakeLockActive = false;
let wakeLockVisibilityRegistered = false;

async function acquireReadingWakeLock(): Promise<void> {
  if (
    !desiredWakeLockActive ||
    activeWakeLock ||
    typeof navigator === 'undefined' ||
    !('wakeLock' in navigator)
  ) {
    return;
  }
  try {
    const sentinel = await navigator.wakeLock.request('screen');
    if (!desiredWakeLockActive) {
      await sentinel.release().catch(() => undefined);
      return;
    }
    activeWakeLock = sentinel;
    activeWakeLock.addEventListener?.('release', () => {
      if (activeWakeLock === sentinel) {
        activeWakeLock = null;
      }
    });
  } catch {
    // Wake Lock can fail silently if battery saver is active or tab is hidden
  }
}

function ensureWakeLockVisibilityListener(): void {
  if (wakeLockVisibilityRegistered || typeof document === 'undefined') {
    return;
  }
  wakeLockVisibilityRegistered = true;
  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      desiredWakeLockActive &&
      !activeWakeLock
    ) {
      void acquireReadingWakeLock();
    }
  });
}

export async function setReadingWakeLock(active: boolean): Promise<void> {
  desiredWakeLockActive = active;
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
    return;
  }
  try {
    if (active) {
      ensureWakeLockVisibilityListener();
      await acquireReadingWakeLock();
    } else if (activeWakeLock) {
      const sentinel = activeWakeLock;
      activeWakeLock = null;
      await sentinel.release();
    }
  } catch {
    // Wake Lock can fail silently if battery saver is active or tab is hidden
  }
}

export interface ReaderMediaSessionCallbacks {
  onPlay: () => void;
  onPause: () => void;
  onStop: () => void;
  onPrevParagraph: () => void;
  onNextParagraph: () => void;
}

export function updateReaderMediaSession(params: {
  title: string;
  subtitle: string;
  playbackState: 'playing' | 'paused' | 'none';
}): void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return;
  }
  try {
    navigator.mediaSession.playbackState = params.playbackState;
    if (
      params.playbackState !== 'none' &&
      typeof MediaMetadata !== 'undefined'
    ) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: params.title || 'Lector',
        artist: params.subtitle || 'Neural Reader',
        album: 'Lector',
        artwork: [
          {
            src: '/pwa-192x192.png',
            sizes: '192x192',
            type: 'image/png',
          },
          {
            src: '/pwa-512x512.png',
            sizes: '512x512',
            type: 'image/png',
          },
        ],
      });
    }
  } catch {
    // MediaSession metadata may not be supported in all embedded WebViews
  }
}

export function registerReaderMediaSessionActions(
  callbacks: ReaderMediaSessionCallbacks
): () => void {
  if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) {
    return () => {};
  }

  const actions: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
    ['play', callbacks.onPlay],
    ['pause', callbacks.onPause],
    ['stop', callbacks.onStop],
    ['previoustrack', callbacks.onPrevParagraph],
    ['nexttrack', callbacks.onNextParagraph],
  ];

  for (const [action, handler] of actions) {
    try {
      navigator.mediaSession.setActionHandler(action, handler);
    } catch {
      // Ignore unsupported actions on specific Android WebView versions
    }
  }

  return () => {
    for (const [action] of actions) {
      try {
        navigator.mediaSession.setActionHandler(action, null);
      } catch {
        // Ignore cleanup failures
      }
    }
  };
}
