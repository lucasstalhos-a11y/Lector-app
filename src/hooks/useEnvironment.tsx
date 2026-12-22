import React, {
  createContext,
  useContext,
  useEffect,
  useState,
} from 'react';
import { Capacitor } from '@capacitor/core';
import {
  AppEnvironment,
  EnvironmentSignals,
  detectEnvironmentFromSignals,
} from '../services/environmentDetector';
import { isDesktopAppShell } from '../services/androidNative';

function safeMatchMedia(query: string): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}

export function readBrowserEnvironmentSignals(): EnvironmentSignals {
  if (typeof window === 'undefined') {
    return {
      width: 1280,
      height: 800,
      dpr: 1,
      coarsePointer: false,
      finePointer: true,
      anyCoarsePointer: false,
      anyFinePointer: true,
      canHover: true,
      maxTouchPoints: 0,
      orientationType: 'landscape-primary',
      orientationAngle: 0,
      userAgent: '',
      isNativeCapacitor: false,
      capacitorPlatform: 'web',
      isDesktopApp: false,
      isStandalonePwa: false,
    };
  }

  // Use innerWidth/innerHeight for stable layout viewport (visualViewport height shrinks when
  // mobile keyboard opens, which we don't want misclassifying a portrait phone as landscape!)
  const width = window.innerWidth || document.documentElement.clientWidth || 1280;
  const height = window.innerHeight || document.documentElement.clientHeight || 800;

  let isNativeCapacitor = false;
  let capacitorPlatform = 'web';
  try {
    isNativeCapacitor = Capacitor.isNativePlatform();
    capacitorPlatform = Capacitor.getPlatform();
  } catch {
    isNativeCapacitor = false;
    capacitorPlatform = 'web';
  }

  const nav = window.navigator as Navigator & { standalone?: boolean };
  const isStandalonePwa =
    safeMatchMedia('(display-mode: standalone)') ||
    safeMatchMedia('(display-mode: fullscreen)') ||
    safeMatchMedia('(display-mode: minimal-ui)') ||
    Boolean(nav.standalone);

  const screenOrientation = window.screen?.orientation;

  return {
    width,
    height,
    screenWidth: window.screen?.width,
    screenHeight: window.screen?.height,
    dpr: window.devicePixelRatio || 1,
    coarsePointer: safeMatchMedia('(pointer: coarse)'),
    finePointer: safeMatchMedia('(pointer: fine)'),
    anyCoarsePointer: safeMatchMedia('(any-pointer: coarse)'),
    anyFinePointer: safeMatchMedia('(any-pointer: fine)'),
    canHover: safeMatchMedia('(hover: hover)'),
    maxTouchPoints: nav.maxTouchPoints || 0,
    orientationType: screenOrientation?.type ?? null,
    orientationAngle:
      typeof screenOrientation?.angle === 'number'
        ? screenOrientation.angle
        : null,
    userAgent: nav.userAgent || '',
    isNativeCapacitor,
    capacitorPlatform,
    isDesktopApp: isDesktopAppShell(),
    isStandalonePwa,
  };
}

function applyEnvironmentToDocument(env: AppEnvironment): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.dataset.device = env.device;
  root.dataset.orientation = env.orientation;
  root.dataset.runtime = env.runtime;
  root.dataset.input = env.inputMode;
  root.dataset.chromeMode = env.layout.chromeMode;
  root.dataset.compactLandscape = env.layout.isCompactLandscape
    ? 'true'
    : 'false';

  root.style.setProperty('--env-vw', `${env.width}px`);
  root.style.setProperty('--env-vh', `${env.height}px`);
  root.style.setProperty('--env-header-h', `${env.layout.headerHeightPx}px`);
  root.style.setProperty('--env-footer-h', `${env.layout.footerHeightPx}px`);
  root.style.setProperty(
    '--env-touch-min',
    `${env.layout.minTouchTargetPx}px`
  );
  root.style.setProperty('--env-ui-scale', String(env.layout.uiScale));
}

function areEnvironmentsEqual(a: AppEnvironment, b: AppEnvironment): boolean {
  return (
    a.device === b.device &&
    a.orientation === b.orientation &&
    a.runtime === b.runtime &&
    a.inputMode === b.inputMode &&
    a.width === b.width &&
    a.height === b.height &&
    a.dpr === b.dpr &&
    a.layout.chromeMode === b.layout.chromeMode &&
    a.layout.portraitPageBaseWidthPx === b.layout.portraitPageBaseWidthPx &&
    a.layout.landscapePageBaseWidthPx === b.layout.landscapePageBaseWidthPx
  );
}

const DEFAULT_ENV = detectEnvironmentFromSignals(
  readBrowserEnvironmentSignals()
);

const EnvironmentContext = createContext<AppEnvironment>(DEFAULT_ENV);

export const EnvironmentProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const [env, setEnv] = useState<AppEnvironment>(() => {
    const initial = detectEnvironmentFromSignals(
      readBrowserEnvironmentSignals()
    );
    applyEnvironmentToDocument(initial);
    return initial;
  });

  useEffect(() => {
    let rafId: number | null = null;
    let orientationSettlerA: ReturnType<typeof setTimeout> | null = null;
    let orientationSettlerB: ReturnType<typeof setTimeout> | null = null;

    const refresh = () => {
      const next = detectEnvironmentFromSignals(
        readBrowserEnvironmentSignals()
      );
      applyEnvironmentToDocument(next);
      setEnv((prev) => (areEnvironmentsEqual(prev, next) ? prev : next));
    };

    const scheduleRefresh = () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        refresh();
      });
    };

    // On mobile browsers (iOS Safari / Android Chrome / WebView), orientationchange often
    // fires slightly before innerWidth/innerHeight and browser chrome settle, so re-check twice.
    const handleOrientationChange = () => {
      scheduleRefresh();
      if (orientationSettlerA !== null) clearTimeout(orientationSettlerA);
      if (orientationSettlerB !== null) clearTimeout(orientationSettlerB);
      orientationSettlerA = setTimeout(() => {
        orientationSettlerA = null;
        refresh();
      }, 140);
      orientationSettlerB = setTimeout(() => {
        orientationSettlerB = null;
        refresh();
      }, 360);
    };

    refresh();

    window.addEventListener('resize', scheduleRefresh, { passive: true });
    window.addEventListener('orientationchange', handleOrientationChange, {
      passive: true,
    });

    const screenOrientation = window.screen?.orientation;
    screenOrientation?.addEventListener?.('change', handleOrientationChange);

    const mediaQueries = [
      '(orientation: landscape)',
      '(pointer: coarse)',
      '(pointer: fine)',
      '(hover: hover)',
      '(display-mode: standalone)',
    ];
    const mqlList: MediaQueryList[] = [];
    if (typeof window.matchMedia === 'function') {
      for (const q of mediaQueries) {
        try {
          const mql = window.matchMedia(q);
          mql.addEventListener?.('change', scheduleRefresh);
          mqlList.push(mql);
        } catch {
          // ignore unsupported queries
        }
      }
    }

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      if (orientationSettlerA !== null) clearTimeout(orientationSettlerA);
      if (orientationSettlerB !== null) clearTimeout(orientationSettlerB);
      window.removeEventListener('resize', scheduleRefresh);
      window.removeEventListener('orientationchange', handleOrientationChange);
      screenOrientation?.removeEventListener?.(
        'change',
        handleOrientationChange
      );
      for (const mql of mqlList) {
        mql.removeEventListener?.('change', scheduleRefresh);
      }
    };
  }, []);

  return (
    <EnvironmentContext.Provider value={env}>
      {children}
    </EnvironmentContext.Provider>
  );
};

export function useEnvironment(): AppEnvironment {
  return useContext(EnvironmentContext);
}
