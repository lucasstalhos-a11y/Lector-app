export const MIN_SPEED = 0.5;
export const MAX_SPEED = 2.0;
export const SPEED_SNAP_TARGETS = [0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0] as const;
export const STANDARD_SPEED_STEPS = [
  0.5, 0.6, 0.75, 0.85, 0.9, 1.0, 1.1, 1.25, 1.35, 1.5, 1.65, 1.75, 1.9, 2.0,
] as const;
export const MIN_ZOOM = 50;
export const MAX_ZOOM = 250;
export const ZOOM_SNAP_TARGETS = [50, 75, 100, 125, 150, 175, 200, 250] as const;
export const STANDARD_ZOOM_STEPS = [50, 60, 75, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250] as const;

/**
 * Snaps a raw slider value to the nearest preset target when within `tolerance`.
 */
export function snapToTarget(
  rawValue: number,
  targets: readonly number[],
  tolerance: number
): number {
  let closestTarget: number | null = null;
  let closestDist = Infinity;

  for (const target of targets) {
    const dist = Math.abs(rawValue - target);
    if (dist <= tolerance && dist < closestDist) {
      closestDist = dist;
      closestTarget = target;
    }
  }

  return closestTarget !== null ? closestTarget : rawValue;
}

export function clampSpeedRate(rawRate: number): number {
  if (!Number.isFinite(rawRate)) return 1.0;
  return Math.max(MIN_SPEED, Math.min(MAX_SPEED, rawRate));
}

export function snapSpeedRate(rawRate: number): number {
  const clamped = clampSpeedRate(rawRate);
  const snapped = snapToTarget(clamped, SPEED_SNAP_TARGETS, 0.055);
  return clampSpeedRate(Math.round(snapped * 20) / 20);
}

/**
 * Steps to the next or previous standard playback speed preset cleanly.
 */
export function stepSpeedRate(currentRate: number, direction: 1 | -1): number {
  const rate = clampSpeedRate(currentRate);
  const eps = 0.001;
  if (direction === 1) {
    for (const step of STANDARD_SPEED_STEPS) {
      if (step > rate + eps) return step;
    }
    return STANDARD_SPEED_STEPS[STANDARD_SPEED_STEPS.length - 1];
  }
  for (let i = STANDARD_SPEED_STEPS.length - 1; i >= 0; i--) {
    if (STANDARD_SPEED_STEPS[i] < rate - eps) return STANDARD_SPEED_STEPS[i];
  }
  return STANDARD_SPEED_STEPS[0];
}

export function clampZoom(rawZoom: number): number {
  if (!Number.isFinite(rawZoom)) return 100;
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, rawZoom));
}

export function snapZoomLevel(rawZoom: number): number {
  const clamped = clampZoom(rawZoom);
  const snapped = snapToTarget(clamped, ZOOM_SNAP_TARGETS, 3);
  return clampZoom(Math.round(snapped / 5) * 5);
}

/**
 * Steps to the next or previous standard zoom preset cleanly.
 */
export function stepZoomLevel(currentZoom: number, direction: 1 | -1): number {
  const zoom = clampZoom(currentZoom);
  if (direction === 1) {
    for (const step of STANDARD_ZOOM_STEPS) {
      if (step > zoom) return step;
    }
    return STANDARD_ZOOM_STEPS[STANDARD_ZOOM_STEPS.length - 1];
  }
  for (let i = STANDARD_ZOOM_STEPS.length - 1; i >= 0; i--) {
    if (STANDARD_ZOOM_STEPS[i] < zoom) return STANDARD_ZOOM_STEPS[i];
  }
  return STANDARD_ZOOM_STEPS[0];
}

/**
 * Computes the next continuous zoom percentage from a Ctrl+Wheel (or trackpad pinch)
 * event using normalized deltaMode units and symmetric exponential scaling.
 */
export function computeWheelZoomTarget(
  currentZoom: number,
  deltaY: number,
  deltaMode: number = 0
): number {
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return clampZoom(currentZoom);
  }
  const pixelDelta =
    deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 320 : deltaY;
  // Clamp single-event spikes so fast wheel flicks remain smooth and controllable
  const clampedDelta = Math.max(-180, Math.min(180, pixelDelta));
  const scaleFactor = Math.exp(-clampedDelta * 0.00125);
  return clampZoom(currentZoom * scaleFactor);
}

/**
 * Computes Euclidean pixel distance between two touch points.
 */
export function computeTouchPinchDistance(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  if (
    !Number.isFinite(x1) ||
    !Number.isFinite(y1) ||
    !Number.isFinite(x2) ||
    !Number.isFinite(y2)
  ) {
    return 0;
  }
  return Math.hypot(x2 - x1, y2 - y1);
}

/**
 * Computes the screen-space midpoint between two touch points.
 */
export function computeTouchPinchMidpoint(
  x1: number,
  y1: number,
  x2: number,
  y2: number
): { x: number; y: number } {
  return {
    x: (x1 + x2) / 2,
    y: (y1 + y2) / 2,
  };
}

/**
 * Computes the next continuous zoom percentage from a two-finger touch pinch gesture.
 */
export function computePinchZoomTarget(
  startZoom: number,
  startDistance: number,
  currentDistance: number
): number {
  if (
    !Number.isFinite(startZoom) ||
    !Number.isFinite(startDistance) ||
    !Number.isFinite(currentDistance) ||
    startDistance < 10 ||
    currentDistance <= 0
  ) {
    return clampZoom(startZoom);
  }
  return clampZoom(startZoom * (currentDistance / startDistance));
}

/**
 * Computes a crisp PDF.js render scale and canvas pixel size while respecting
 * GPU memory and maximum edge limits so zooming up to 250% never freezes the browser.
 */
export function computeSafeCanvasRenderDimensions(
  pageWidth: number,
  pageHeight: number,
  displayWidth: number,
  dpr: number,
  maxPixels: number = 6_000_000,
  maxEdge: number = 2800
): { renderScale: number; targetW: number; targetH: number } {
  const safePageW = Math.max(1, pageWidth || 595.28);
  const safePageH = Math.max(1, pageHeight || 841.89);
  const safeDisplayW = Math.max(1, displayWidth);
  const safeDpr = Math.max(1, Math.min(2.5, dpr || 1));

  const rawScale = (safeDisplayW / safePageW) * safeDpr;
  const rawW = safePageW * rawScale;
  const rawH = safePageH * rawScale;

  const edgeFactor = Math.min(1, maxEdge / Math.max(1, rawW, rawH));
  const areaFactor = Math.min(
    1,
    Math.sqrt(maxPixels / Math.max(1, rawW * rawH))
  );
  const effectiveScale = rawScale * Math.min(edgeFactor, areaFactor);

  return {
    renderScale: effectiveScale,
    targetW: Math.max(1, Math.floor(safePageW * effectiveScale)),
    targetH: Math.max(1, Math.floor(safePageH * effectiveScale)),
  };
}
