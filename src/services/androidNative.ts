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

export function isNativeMobileShell(): boolean {
  try {
    return typeof window !== 'undefined' && Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

export async function syncAndroidStatusBar(theme: ReaderTheme): Promise<void> {
  if (!isNativeMobileShell()) return;
  try {
    if (theme === 'dark') {
      await StatusBar.setStyle({ style: Style.Dark });
      await StatusBar.setBackgroundColor({ color: '#000000' });
    } else if (theme === 'sepia') {
      await StatusBar.setStyle({ style: Style.Light });
      await StatusBar.setBackgroundColor({ color: '#F4EEDC' });
    } else {
      await StatusBar.setStyle({ style: Style.Light });
      await StatusBar.setBackgroundColor({ color: '#FFFFFF' });
    }
  } catch {
    // Ignore when StatusBar plugin is unavailable on web preview
  }
}

export function registerAndroidBackButtonHandler(
  shouldHandleAndConsume: () => boolean
): () => void {
  if (!isNativeMobileShell()) {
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

export async function setReadingWakeLock(active: boolean): Promise<void> {
  if (typeof navigator === 'undefined' || !('wakeLock' in navigator)) {
    return;
  }
  try {
    if (active) {
      if (!activeWakeLock) {
        activeWakeLock = await navigator.wakeLock.request('screen');
        activeWakeLock.addEventListener?.('release', () => {
          activeWakeLock = null;
        });
      }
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
