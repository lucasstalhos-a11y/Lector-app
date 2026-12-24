export type DeviceType = 'phone' | 'tablet' | 'desktop';
export type ScreenOrientation = 'portrait' | 'landscape';
export type RuntimeHost =
  | 'native-android'
  | 'native-ios'
  | 'desktop-app'
  | 'pwa'
  | 'browser';
export type InputMode = 'touch' | 'hybrid' | 'mouse';
export type ChromeMode = 'compact-landscape' | 'phone' | 'tablet' | 'desktop';

export interface EnvironmentSignals {
  width: number;
  height: number;
  screenWidth?: number;
  screenHeight?: number;
  dpr?: number;
  coarsePointer: boolean;
  finePointer: boolean;
  anyCoarsePointer?: boolean;
  anyFinePointer?: boolean;
  canHover: boolean;
  maxTouchPoints: number;
  orientationType?: string | null;
  orientationAngle?: number | null;
  userAgent?: string;
  isNativeCapacitor?: boolean;
  capacitorPlatform?: string;
  isDesktopApp?: boolean;
  isStandalonePwa?: boolean;
  isKeyboardOpen?: boolean;
  keyboardInsetPx?: number;
}

export interface EnvironmentLayoutMetrics {
  chromeMode: ChromeMode;
  isCompactLandscape: boolean;
  isTouchFriendly: boolean;
  isWideMonitor: boolean;
  canDockWordSidebarInline: boolean;
  headerHeightPx: number;
  footerHeightPx: number;
  readerTopPaddingPx: number;
  readerBottomPaddingPx: number;
  readerHorizontalPaddingPx: number;
  portraitPageBaseWidthPx: number;
  landscapePageBaseWidthPx: number;
  reflowFontBasePx: number;
  minTouchTargetPx: number;
  uiScale: number;
}

export interface AppEnvironment {
  device: DeviceType;
  orientation: ScreenOrientation;
  runtime: RuntimeHost;
  inputMode: InputMode;
  width: number;
  height: number;
  dpr: number;
  isNative: boolean;
  isDesktopApp: boolean;
  isPwa: boolean;
  isBrowser: boolean;
  isPhone: boolean;
  isTablet: boolean;
  isDesktop: boolean;
  isPortrait: boolean;
  isLandscape: boolean;
  isKeyboardOpen: boolean;
  keyboardInsetPx: number;
  layout: EnvironmentLayoutMetrics;
}

function isLikelyTabletUserAgent(ua: string): boolean {
  if (!ua) return false;
  if (/\biPad\b/i.test(ua)) return true;
  if (/\bTablet\b|\bPlayBook\b|\bSilk\b/i.test(ua)) return true;
  // Android tablets typically include "Android" without "Mobile"
  if (/\bAndroid\b/i.test(ua) && !/\bMobile\b/i.test(ua)) return true;
  return false;
}

function isLikelyPhoneUserAgent(ua: string): boolean {
  if (!ua) return false;
  if (/\biPhone\b|\biPod\b|\bWindows Phone\b/i.test(ua)) return true;
  if (/\bAndroid\b/i.test(ua) && /\bMobile\b/i.test(ua)) return true;
  return false;
}

export function classifyRuntimeHost(signals: EnvironmentSignals): RuntimeHost {
  if (signals.isNativeCapacitor) {
    const plat = (signals.capacitorPlatform || '').toLowerCase();
    if (plat === 'ios') return 'native-ios';
    return 'native-android';
  }
  if (signals.isDesktopApp) {
    return 'desktop-app';
  }
  if (signals.isStandalonePwa) {
    return 'pwa';
  }
  return 'browser';
}

export function classifyOrientation(
  signals: EnvironmentSignals
): ScreenOrientation {
  const w = Math.max(1, signals.width);
  const h = Math.max(1, signals.height);
  const oType = (signals.orientationType || '').toLowerCase();

  // When a virtual keyboard is open on Android/iOS, innerHeight shrinks artificially;
  // trust hardware screen orientation so a portrait phone doesn't flip to compact-landscape.
  if (signals.isKeyboardOpen) {
    if (oType.startsWith('portrait')) return 'portrait';
    if (oType.startsWith('landscape')) return 'landscape';
    if (
      typeof signals.orientationAngle === 'number' &&
      (signals.orientationAngle === 0 || Math.abs(signals.orientationAngle) === 180)
    ) {
      return 'portrait';
    }
    if (
      typeof signals.screenWidth === 'number' &&
      typeof signals.screenHeight === 'number' &&
      Math.abs(signals.screenWidth - signals.screenHeight) >= 24
    ) {
      return signals.screenWidth > signals.screenHeight ? 'landscape' : 'portrait';
    }
  }

  // Live viewport aspect ratio is the ground truth for split-screen & resized windows
  if (Math.abs(w - h) >= 24) {
    return w > h ? 'landscape' : 'portrait';
  }

  if (oType.startsWith('landscape')) return 'landscape';
  if (oType.startsWith('portrait')) return 'portrait';

  if (
    typeof signals.orientationAngle === 'number' &&
    (Math.abs(signals.orientationAngle) === 90 ||
      Math.abs(signals.orientationAngle) === 270)
  ) {
    return 'landscape';
  }

  return w >= h ? 'landscape' : 'portrait';
}

export function classifyInputMode(signals: EnvironmentSignals): InputMode {
  const hasCoarse = Boolean(signals.coarsePointer || signals.anyCoarsePointer);
  const hasFine = Boolean(
    signals.finePointer || signals.anyFinePointer || signals.canHover
  );
  const hasTouchHardware = (signals.maxTouchPoints || 0) > 0;

  if (signals.coarsePointer && !hasFine) {
    return 'touch';
  }
  if (signals.finePointer && (hasCoarse || hasTouchHardware)) {
    return 'hybrid';
  }
  if (hasCoarse || (hasTouchHardware && !signals.canHover)) {
    return 'touch';
  }
  return 'mouse';
}

export function classifyDeviceType(signals: EnvironmentSignals): DeviceType {
  const width = Math.max(1, signals.width);
  const height = Math.max(1, signals.height);
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  const ua = signals.userAgent || '';

  const isTouchPrimary =
    signals.coarsePointer ||
    ((signals.maxTouchPoints || 0) > 0 && !signals.canHover && !signals.finePointer);

  // 1. Explicit mobile phone user-agent (covers large phones in landscape like 932x430)
  if (isLikelyPhoneUserAgent(ua) && shortSide <= 580) {
    return 'phone';
  }

  // 2. Narrow viewport (portrait phones or very narrow browser windows)
  if (width < 600) {
    return 'phone';
  }

  // 3. Landscape phone (short height + touch primary or compact short landscape viewport)
  if (shortSide <= 560 && longSide <= 1120) {
    if (isTouchPrimary || height <= 500) {
      return 'phone';
    }
  }

  // 4. Dedicated tablet detection (iPad, iPadOS masquerading as Macintosh with touch, Android tablet)
  const isIpadOsDesktopUa =
    /\bMacintosh\b/i.test(ua) && (signals.maxTouchPoints || 0) > 1;
  if (isIpadOsDesktopUa || isLikelyTabletUserAgent(ua)) {
    return shortSide < 540 ? 'phone' : 'tablet';
  }

  // 5. Touch-primary medium/large screen (tablets in portrait or landscape)
  if (isTouchPrimary) {
    if (shortSide <= 1100 && longSide <= 1450) {
      return 'tablet';
    }
  }

  // 6. Medium browser window (600px–1023px) adapts using tablet ergonomics
  if (width < 1024) {
    return 'tablet';
  }

  // 7. Standard laptop / desktop / external monitor
  return 'desktop';
}

export function computeLayoutMetrics(params: {
  device: DeviceType;
  orientation: ScreenOrientation;
  inputMode: InputMode;
  width: number;
  height: number;
}): EnvironmentLayoutMetrics {
  const { device, orientation, inputMode, width, height } = params;
  const isLandscape = orientation === 'landscape';
  const isCompactLandscape =
    isLandscape && (height <= 500 || (device === 'phone' && height <= 580));

  const chromeMode: ChromeMode = isCompactLandscape
    ? 'compact-landscape'
    : device === 'phone'
      ? 'phone'
      : device === 'tablet'
        ? 'tablet'
        : 'desktop';

  const isTouchFriendly =
    inputMode === 'touch' ||
    device === 'phone' ||
    device === 'tablet' ||
    inputMode === 'hybrid';

  const isWideMonitor = device === 'desktop' && width >= 1520;

  // Inline word definition sidebar only when horizontal room is generous
  const canDockWordSidebarInline =
    (device === 'desktop' && width >= 1220) ||
    (device === 'tablet' && isLandscape && width >= 1120);

  // Floating bar heights & vertical clearances
  let headerHeightPx = 64;
  let footerHeightPx = 62;
  let readerTopPaddingPx = 104;
  let readerBottomPaddingPx = 156;
  let readerHorizontalPaddingPx = 24;
  let reflowFontBasePx = 16;

  if (chromeMode === 'compact-landscape') {
    headerHeightPx = 38;
    footerHeightPx = 40;
    readerTopPaddingPx = 46;
    readerBottomPaddingPx = 54;
    readerHorizontalPaddingPx = 6;
    reflowFontBasePx = 14.5;
  } else if (chromeMode === 'phone') {
    headerHeightPx = 42;
    footerHeightPx = 48;
    readerTopPaddingPx = 56;
    readerBottomPaddingPx = 70;
    readerHorizontalPaddingPx = 4;
    reflowFontBasePx = width >= 380 ? 16 : 15;
  } else if (chromeMode === 'tablet') {
    headerHeightPx = isLandscape ? 58 : 62;
    footerHeightPx = isLandscape ? 58 : 60;
    readerTopPaddingPx = isLandscape ? 88 : 96;
    readerBottomPaddingPx = isLandscape ? 124 : 140;
    readerHorizontalPaddingPx = isLandscape ? 24 : 18;
    reflowFontBasePx = 15.5;
  } else {
    headerHeightPx = 64;
    footerHeightPx = 64;
    readerTopPaddingPx = 104;
    readerBottomPaddingPx = 152;
    readerHorizontalPaddingPx = isWideMonitor ? 32 : 24;
    reflowFontBasePx = 16;
  }

  // Optimal 100%-zoom base page width tailored to each form factor & orientation
  const usableWidth = Math.max(280, width - readerHorizontalPaddingPx * 2);
  let portraitPageBaseWidthPx: number;
  let landscapePageBaseWidthPx: number;

  if (device === 'phone') {
    if (isLandscape) {
      portraitPageBaseWidthPx = Math.round(
        Math.min(680, Math.max(440, usableWidth * 0.9))
      );
      landscapePageBaseWidthPx = Math.round(
        Math.min(780, Math.max(500, usableWidth * 0.95))
      );
    } else {
      portraitPageBaseWidthPx = Math.round(Math.min(540, usableWidth));
      landscapePageBaseWidthPx = Math.round(Math.min(560, usableWidth));
    }
  } else if (device === 'tablet') {
    if (isLandscape) {
      portraitPageBaseWidthPx = Math.round(
        Math.min(760, Math.max(620, usableWidth * 0.72))
      );
      landscapePageBaseWidthPx = Math.round(
        Math.min(900, Math.max(700, usableWidth * 0.84))
      );
    } else {
      portraitPageBaseWidthPx = Math.round(
        Math.min(740, Math.max(560, usableWidth * 0.94))
      );
      landscapePageBaseWidthPx = Math.round(
        Math.min(780, Math.max(580, usableWidth * 0.96))
      );
    }
  } else {
    // Desktop / external monitors scale cleanly from 1024px laptops up to 4K displays
    if (width >= 1920) {
      portraitPageBaseWidthPx = 860;
      landscapePageBaseWidthPx = 980;
    } else if (width >= 1520) {
      portraitPageBaseWidthPx = 780;
      landscapePageBaseWidthPx = 900;
    } else {
      portraitPageBaseWidthPx = 700;
      landscapePageBaseWidthPx = 800;
    }
  }

  const minTouchTargetPx =
    chromeMode === 'compact-landscape'
      ? 36
      : isTouchFriendly
        ? 44
        : 34;

  const uiScale =
    chromeMode === 'compact-landscape'
      ? 0.88
      : chromeMode === 'phone'
        ? 0.92
        : device === 'desktop' && width >= 1920
          ? 1.06
          : device === 'tablet'
            ? 1.02
            : 1.0;

  return {
    chromeMode,
    isCompactLandscape,
    isTouchFriendly,
    isWideMonitor,
    canDockWordSidebarInline,
    headerHeightPx,
    footerHeightPx,
    readerTopPaddingPx,
    readerBottomPaddingPx,
    readerHorizontalPaddingPx,
    portraitPageBaseWidthPx,
    landscapePageBaseWidthPx,
    reflowFontBasePx,
    minTouchTargetPx,
    uiScale,
  };
}

export function detectEnvironmentFromSignals(
  signals: EnvironmentSignals
): AppEnvironment {
  const width = Math.max(1, Math.round(signals.width));
  const height = Math.max(1, Math.round(signals.height));
  const dpr = Math.max(1, Math.min(4, signals.dpr || 1));

  const runtime = classifyRuntimeHost(signals);
  const orientation = classifyOrientation(signals);
  const inputMode = classifyInputMode(signals);
  const device = classifyDeviceType(signals);
  const keyboardInsetPx = Math.max(0, Math.round(signals.keyboardInsetPx || 0));
  const isKeyboardOpen = Boolean(signals.isKeyboardOpen || keyboardInsetPx > 0);
  const layout = computeLayoutMetrics({
    device,
    orientation,
    inputMode,
    width,
    height,
  });

  return {
    device,
    orientation,
    runtime,
    inputMode,
    width,
    height,
    dpr,
    isNative: runtime === 'native-android' || runtime === 'native-ios',
    isDesktopApp: runtime === 'desktop-app',
    isPwa: runtime === 'pwa',
    isBrowser: runtime === 'browser',
    isPhone: device === 'phone',
    isTablet: device === 'tablet',
    isDesktop: device === 'desktop',
    isPortrait: orientation === 'portrait',
    isLandscape: orientation === 'landscape',
    isKeyboardOpen,
    keyboardInsetPx,
    layout,
  };
}
