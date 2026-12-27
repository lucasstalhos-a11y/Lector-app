/**
 * Pure policy & geometry helpers for the hover-triggered temporary Vocabulary Encyclopedia.
 *
 * - Hovering over any lexical word (default 700ms, adjustable in Settings) opens the side
 *   encyclopedia temporarily — works anytime (both during active TTS reading and while paused).
 * - Pressing and holding a word with a finger (default 1000ms, adjustable in Settings) opens
 *   the encyclopedia in pinned mode on touchscreens.
 * - Moving the pointer past the 6px micro-jitter deadzone dismisses the temporary hover
 *   panel immediately without disturbing explicitly clicked/pinned word panels.
 */

export const HOVER_PREFETCH_DELAY_MS = 280;
export const DEFAULT_HOVER_ENCYCLOPEDIA_DELAY_MS = 700;
export const MIN_HOVER_DELAY_MS = 300;
export const MAX_HOVER_DELAY_MS = 2000;
export const HOVER_ENCYCLOPEDIA_DELAY_MS = DEFAULT_HOVER_ENCYCLOPEDIA_DELAY_MS;
export const HOVER_POINTER_MOVE_DEADZONE_PX = 6;

export const DEFAULT_TOUCH_HOLD_DELAY_MS = 1000;
export const MIN_TOUCH_HOLD_DELAY_MS = 400;
export const MAX_TOUCH_HOLD_DELAY_MS = 2000;
export const TOUCH_HOLD_ENCYCLOPEDIA_DELAY_MS = DEFAULT_TOUCH_HOLD_DELAY_MS;
export const TOUCH_HOLD_MOVE_TOLERANCE_PX = 14;
export const TOUCH_MOUSE_COMPAT_SUPPRESSION_MS = 650;

export type WordSidebarMode = 'pinned' | 'hover';

/**
 * Returns true if the token contains enough real lexical characters to warrant
 * opening the Vocabulary Encyclopedia on hover (ignoring lone punctuation/symbols).
 */
export function isHoverableWordToken(rawWord: string): boolean {
  const cleaned = String(rawWord || '')
    .replace(
      /^[\u201C\u201D\u2018\u2019"'«»¿¡(\[{—–]+|[.,!?;:\u201C\u201D\u2018\u2019"'«»)\]}—–]+$/g,
      ''
    )
    .trim();
  if (cleaned.length < 2) return false;
  return /\p{L}/u.test(cleaned);
}

/**
 * Returns true once the pointer moves farther than `deadzonePx` (Euclidean distance)
 * from its hover anchor coordinate. A small deadzone (~6px) prevents microscopic hand
 * tremor from canceling the dwell timer or flickering the temporary encyclopedia shut.
 */
export function hasPointerMovedPastDeadzone(
  anchorX: number,
  anchorY: number,
  clientX: number,
  clientY: number,
  deadzonePx: number = HOVER_POINTER_MOVE_DEADZONE_PX
): boolean {
  const dx = clientX - anchorX;
  const dy = clientY - anchorY;
  return dx * dx + dy * dy > deadzonePx * deadzonePx;
}

/**
 * Decides whether a pointer move should immediately dismiss the currently open sidebar.
 * Only temporary hover-triggered previews auto-dismiss on movement; pinned (clicked)
 * panels remain open until the user explicitly closes them.
 */
export function shouldDismissSidebarOnPointerMove(
  mode: WordSidebarMode,
  hasOpenTarget: boolean,
  anchor: { x: number; y: number } | null,
  clientX: number,
  clientY: number,
  deadzonePx: number = HOVER_POINTER_MOVE_DEADZONE_PX
): boolean {
  if (!hasOpenTarget || mode !== 'hover') return false;
  if (!anchor) return true;
  return hasPointerMovedPastDeadzone(
    anchor.x,
    anchor.y,
    clientX,
    clientY,
    deadzonePx
  );
}

/**
 * Returns true for hover-capable pointers (mouse, stylus/pen, or legacy MouseEvent
 * with an empty/undefined pointerType) and false for finger touch pointers.
 */
export function isHoverCapablePointerType(pointerType?: string | null): boolean {
  if (!pointerType) return true;
  return pointerType === 'mouse' || pointerType === 'pen';
}

/**
 * Returns true when the currently hovered word key still matches the active word key.
 */
export function shouldKeepHoverForSameWord(
  activeWordKey: string | null,
  hoveredWordKey: string | null
): boolean {
  return Boolean(activeWordKey && hoveredWordKey && activeWordKey === hoveredWordKey);
}

/**
 * Resolves the nearest rendered reader word span (`[data-para-id][data-word-idx]`)
 * from an event target (supporting both Element and Text nodes) with a fallback
 * to `document.elementFromPoint(clientX, clientY)` when needed.
 */
export function resolveWordSpanFromTarget(
  target: EventTarget | null,
  clientX?: number,
  clientY?: number
): HTMLElement | null {
  let targetEl: Element | null = null;
  if (typeof Element !== 'undefined' && target instanceof Element) {
    targetEl = target;
  } else if (typeof Node !== 'undefined' && target instanceof Node) {
    targetEl = target.parentElement;
  }

  const direct =
    targetEl?.closest<HTMLElement>('[data-para-id][data-word-idx]') ?? null;
  if (direct) return direct;

  if (
    typeof document !== 'undefined' &&
    typeof clientX === 'number' &&
    typeof clientY === 'number' &&
    Number.isFinite(clientX) &&
    Number.isFinite(clientY)
  ) {
    const pointEl = document.elementFromPoint(clientX, clientY);
    if (pointEl) {
      return (
        pointEl.closest<HTMLElement>('[data-para-id][data-word-idx]') ?? null
      );
    }
  }
  return null;
}

export interface HoverEventCheckParams {
  kind: 'pointer' | 'mouse';
  pointerType?: string | null;
  buttons?: number;
  hoverEnabled?: boolean;
  nowMs?: number;
  lastTouchMs?: number;
  lastPointerHoverMs?: number;
}

/**
 * Decides per event (never per device classification) whether a hover event should arm,
 * maintain, or dismiss the temporary Vocabulary Encyclopedia preview.
 * - Accepts `pointer` events for mouse, pen, or empty pointerType; rejects `touch`.
 * - Accepts legacy `mouse` events when no touch occurred recently and no equivalent
 *   pointer hover event fired in the last 40ms (covers Android WebViews / Samsung DeX
 *   that emit mouse hover events instead of pointerover/pointermove).
 */
export function shouldAcceptHoverEvent(params: HoverEventCheckParams): boolean {
  if (params.hoverEnabled === false) return false;
  if (((params.buttons ?? 0) & 1) !== 0) return false;

  if (params.kind === 'pointer') {
    return isHoverCapablePointerType(params.pointerType);
  }

  const nowMs = params.nowMs ?? Date.now();
  const lastTouchMs = params.lastTouchMs ?? 0;
  const lastPointerHoverMs = params.lastPointerHoverMs ?? 0;
  if (lastTouchMs > 0 && nowMs - lastTouchMs < TOUCH_MOUSE_COMPAT_SUPPRESSION_MS) {
    return false;
  }
  if (lastPointerHoverMs > 0 && nowMs - lastPointerHoverMs < 40) {
    return false;
  }
  return true;
}

/**
 * Computes a responsive prefetch delay scaled to the configured hover dwell time.
 */
export function computeHoverPrefetchDelayMs(hoverDelayMs: number): number {
  const safeDelay = Number.isFinite(hoverDelayMs)
    ? hoverDelayMs
    : DEFAULT_HOVER_ENCYCLOPEDIA_DELAY_MS;
  return Math.min(HOVER_PREFETCH_DELAY_MS, Math.max(120, Math.round(safeDelay * 0.4)));
}

export const NATIVE_HOVER_EVENT_NAME = 'lector:native-hover';
export const NATIVE_HOVER_REAL_POINTER_SUPPRESSION_MS = 100;

export type NativeHoverAction = 'enter' | 'move' | 'exit';

export interface NativeHoverEventDetail {
  x: number;
  y: number;
  action: NativeHoverAction;
}

export interface NativeHoverPointConversionParams {
  rawX: number;
  rawY: number;
  viewOffsetX?: number;
  viewOffsetY?: number;
  density: number;
}

export interface CssPoint {
  x: number;
  y: number;
}

export interface NativeHoverAcceptParams {
  action: NativeHoverAction;
  hoverEnabled?: boolean;
  nowMs?: number;
  lastRealMousePointerMs?: number;
  lastTouchMs?: number;
  realPointerSuppressionMs?: number;
  touchSuppressionMs?: number;
}

/**
 * Converts native Android hover coordinates (screen-raw minus WebView offset, or
 * view-local with offset 0) into CSS pixels using the display density.
 */
export function convertNativeHoverCoordsToCss(
  params: NativeHoverPointConversionParams
): CssPoint | null {
  const viewOffsetX = params.viewOffsetX ?? 0;
  const viewOffsetY = params.viewOffsetY ?? 0;
  if (
    !Number.isFinite(params.rawX) ||
    !Number.isFinite(params.rawY) ||
    !Number.isFinite(viewOffsetX) ||
    !Number.isFinite(viewOffsetY)
  ) {
    return null;
  }
  const safeDensity =
    Number.isFinite(params.density) && params.density > 0 ? params.density : 1;
  return {
    x: (params.rawX - viewOffsetX) / safeDensity,
    y: (params.rawY - viewOffsetY) / safeDensity,
  };
}

/**
 * Decides whether a native hover bridge event (`lector:native-hover`) should be
 * processed, suppressing it briefly after real mouse pointermove events (~100ms)
 * so native and WebView hover don't fight, and after touch events (~650ms).
 */
export function shouldAcceptNativeHoverEvent(
  params: NativeHoverAcceptParams
): boolean {
  if (params.hoverEnabled === false) return false;
  const nowMs = params.nowMs ?? Date.now();
  const lastRealMousePointerMs = params.lastRealMousePointerMs ?? 0;
  const lastTouchMs = params.lastTouchMs ?? 0;
  const realPointerSuppressionMs =
    params.realPointerSuppressionMs ?? NATIVE_HOVER_REAL_POINTER_SUPPRESSION_MS;
  const touchSuppressionMs =
    params.touchSuppressionMs ?? TOUCH_MOUSE_COMPAT_SUPPRESSION_MS;

  if (
    lastRealMousePointerMs > 0 &&
    nowMs - lastRealMousePointerMs < realPointerSuppressionMs
  ) {
    return false;
  }
  if (lastTouchMs > 0 && nowMs - lastTouchMs < touchSuppressionMs) {
    return false;
  }
  return true;
}

/**
 * Parses a compact WebView / browser version string from navigator.userAgent.
 */
export function parseWebViewVersion(userAgent: string): string {
  const ua = String(userAgent || '').trim();
  if (!ua) return 'unknown';

  const chromeMatch = ua.match(/\bChrome\/([\d.]+)/);
  if (chromeMatch) {
    const isWebView = /\bwv\b/.test(ua);
    return isWebView ? `wv Chrome/${chromeMatch[1]}` : `Chrome/${chromeMatch[1]}`;
  }
  const electronMatch = ua.match(/\bElectron\/([\d.]+)/);
  if (electronMatch) {
    return `Electron/${electronMatch[1]}`;
  }
  const versionMatch = ua.match(/\bVersion\/([\d.]+)/);
  if (versionMatch) {
    return `Version/${versionMatch[1]}`;
  }
  return ua.slice(0, 48);
}
