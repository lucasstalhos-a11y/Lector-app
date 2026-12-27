import {
  DEFAULT_HOVER_ENCYCLOPEDIA_DELAY_MS,
  DEFAULT_TOUCH_HOLD_DELAY_MS,
  MAX_HOVER_DELAY_MS,
  MAX_TOUCH_HOLD_DELAY_MS,
  MIN_HOVER_DELAY_MS,
  MIN_TOUCH_HOLD_DELAY_MS,
} from './hoverWordPolicy.ts';
import { clampSpeedRate } from './sliderUtils.ts';

export type ReflowLineSpacing = 'compact' | 'normal' | 'relaxed';

export interface LectorUserSettings {
  reflowFontSizePx: number | null;
  reflowLineSpacing: ReflowLineSpacing;
  defaultSpeed: number;
  autoScrollWhileReading: boolean;
  hoverLookupEnabled: boolean;
  hoverDelayMs: number;
  touchHoldDelayMs: number;
  showBootAnimation: boolean;
  inputDiagnosticsEnabled: boolean;
}

export const USER_SETTINGS_STORAGE_KEY = 'lector_user_settings_v1';
export const BOOT_ANIMATION_STORAGE_KEY = 'lector_boot_animation';

export const MIN_REFLOW_FONT_SIZE_PX = 13;
export const MAX_REFLOW_FONT_SIZE_PX = 24;

export const DEFAULT_USER_SETTINGS: LectorUserSettings = {
  reflowFontSizePx: null,
  reflowLineSpacing: 'normal',
  defaultSpeed: 1.0,
  autoScrollWhileReading: true,
  hoverLookupEnabled: true,
  hoverDelayMs: DEFAULT_HOVER_ENCYCLOPEDIA_DELAY_MS,
  touchHoldDelayMs: DEFAULT_TOUCH_HOLD_DELAY_MS,
  showBootAnimation: true,
  inputDiagnosticsEnabled: false,
};

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.round(value)));
}

export function sanitizeUserSettings(raw: unknown): LectorUserSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_USER_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;

  const rawFont = obj.reflowFontSizePx;
  const reflowFontSizePx =
    typeof rawFont === 'number' && Number.isFinite(rawFont)
      ? Math.max(
          MIN_REFLOW_FONT_SIZE_PX,
          Math.min(MAX_REFLOW_FONT_SIZE_PX, Math.round(rawFont * 2) / 2)
        )
      : null;

  const rawSpacing = obj.reflowLineSpacing;
  const reflowLineSpacing: ReflowLineSpacing =
    rawSpacing === 'compact' || rawSpacing === 'relaxed' || rawSpacing === 'normal'
      ? rawSpacing
      : 'normal';

  const rawSpeed =
    typeof obj.defaultSpeed === 'number' && Number.isFinite(obj.defaultSpeed)
      ? clampSpeedRate(Math.round(obj.defaultSpeed * 20) / 20)
      : DEFAULT_USER_SETTINGS.defaultSpeed;

  const autoScrollWhileReading =
    typeof obj.autoScrollWhileReading === 'boolean'
      ? obj.autoScrollWhileReading
      : DEFAULT_USER_SETTINGS.autoScrollWhileReading;

  const hoverLookupEnabled =
    typeof obj.hoverLookupEnabled === 'boolean'
      ? obj.hoverLookupEnabled
      : DEFAULT_USER_SETTINGS.hoverLookupEnabled;

  const hoverDelayMs = clampInt(
    obj.hoverDelayMs,
    MIN_HOVER_DELAY_MS,
    MAX_HOVER_DELAY_MS,
    DEFAULT_USER_SETTINGS.hoverDelayMs
  );

  const touchHoldDelayMs = clampInt(
    obj.touchHoldDelayMs,
    MIN_TOUCH_HOLD_DELAY_MS,
    MAX_TOUCH_HOLD_DELAY_MS,
    DEFAULT_USER_SETTINGS.touchHoldDelayMs
  );

  const showBootAnimation =
    typeof obj.showBootAnimation === 'boolean'
      ? obj.showBootAnimation
      : DEFAULT_USER_SETTINGS.showBootAnimation;

  const inputDiagnosticsEnabled =
    typeof obj.inputDiagnosticsEnabled === 'boolean'
      ? obj.inputDiagnosticsEnabled
      : DEFAULT_USER_SETTINGS.inputDiagnosticsEnabled;

  return {
    reflowFontSizePx,
    reflowLineSpacing,
    defaultSpeed: rawSpeed,
    autoScrollWhileReading,
    hoverLookupEnabled,
    hoverDelayMs,
    touchHoldDelayMs,
    showBootAnimation,
    inputDiagnosticsEnabled,
  };
}

export function loadUserSettings(): LectorUserSettings {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_USER_SETTINGS };
  }
  try {
    const raw = window.localStorage.getItem(USER_SETTINGS_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as unknown) : null;
    const settings = sanitizeUserSettings(parsed);
    const bootFlag = window.localStorage.getItem(BOOT_ANIMATION_STORAGE_KEY);
    if (bootFlag === '0') {
      settings.showBootAnimation = false;
    } else if (bootFlag === '1' && (!parsed || typeof (parsed as Record<string, unknown>).showBootAnimation !== 'boolean')) {
      settings.showBootAnimation = true;
    }
    return settings;
  } catch {
    return { ...DEFAULT_USER_SETTINGS };
  }
}

export function saveUserSettings(settings: LectorUserSettings): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const clean = sanitizeUserSettings(settings);
    window.localStorage.setItem(USER_SETTINGS_STORAGE_KEY, JSON.stringify(clean));
    window.localStorage.setItem(
      BOOT_ANIMATION_STORAGE_KEY,
      clean.showBootAnimation ? '1' : '0'
    );
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}

export function getLineSpacingMultiplier(spacing: ReflowLineSpacing): number {
  switch (spacing) {
    case 'compact':
      return 0.88;
    case 'relaxed':
      return 1.15;
    case 'normal':
    default:
      return 1.0;
  }
}
