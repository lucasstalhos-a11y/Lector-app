export interface PopoverRectInput {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface PopoverBoundsParams {
  anchorRect: PopoverRectInput;
  viewportWidth: number;
  viewportHeight: number;
  visualViewportHeight?: number;
  popWidth: number;
  estimatedPopHeight: number;
  safeTopPx: number;
  safeBottomPx: number;
  safeLeftPx: number;
  safeRightPx: number;
  headerClearancePx: number;
  footerClearancePx: number;
  isFocusDimmed: boolean;
}

export interface PopoverBoundsResult {
  left: number;
  top: number;
  maxHeight: number;
  useAboveTransform: boolean;
}

export function computePopoverBounds(
  params: PopoverBoundsParams
): PopoverBoundsResult {
  const vw = Math.max(240, params.viewportWidth);
  const effectiveHeight =
    typeof params.visualViewportHeight === 'number' &&
    Number.isFinite(params.visualViewportHeight) &&
    params.visualViewportHeight > 120
      ? Math.min(params.viewportHeight, params.visualViewportHeight)
      : params.viewportHeight;
  const vh = Math.max(240, effectiveHeight);

  const safeLeft = Math.max(0, params.safeLeftPx) + 12;
  const safeRight = Math.max(0, params.safeRightPx) + 12;
  const maxAllowedWidth = Math.max(180, vw - safeLeft - safeRight);
  const clampedPopWidth = Math.min(params.popWidth, maxAllowedWidth);

  const anchorCenterX = (params.anchorRect.left + params.anchorRect.right) / 2;
  const left = Math.max(
    safeLeft,
    Math.min(vw - safeRight - clampedPopWidth, anchorCenterX - clampedPopWidth / 2)
  );

  const topSafeMin =
    Math.max(0, params.safeTopPx) +
    (params.isFocusDimmed ? 12 : Math.max(12, params.headerClearancePx));
  const bottomSafeMax = Math.max(
    topSafeMin + 96,
    vh - Math.max(0, params.safeBottomPx) - Math.max(12, params.footerClearancePx)
  );

  const canFitAbove =
    params.anchorRect.top - 10 - params.estimatedPopHeight >= topSafeMin;
  const canFitBelow =
    params.anchorRect.bottom + 10 + params.estimatedPopHeight <= bottomSafeMax;

  let top: number;
  let useAboveTransform = false;

  if (canFitAbove) {
    top = Math.min(bottomSafeMax, params.anchorRect.top - 10);
    useAboveTransform = true;
  } else if (canFitBelow) {
    top = Math.max(topSafeMin, params.anchorRect.bottom + 10);
  } else {
    top = Math.max(
      topSafeMin,
      Math.min(
        bottomSafeMax - params.estimatedPopHeight,
        params.anchorRect.bottom + 10
      )
    );
  }

  return {
    left: Math.round(left),
    top: Math.round(top),
    maxHeight: Math.max(110, Math.round(bottomSafeMax - topSafeMin)),
    useAboveTransform,
  };
}

export function computeScrubTargetPage(
  fraction: number,
  pageCount: number
): number {
  const safePageCount = Math.max(1, Math.round(pageCount || 1));
  if (!Number.isFinite(fraction)) return 1;
  const clamped = Math.min(1, Math.max(0, fraction));
  return Math.min(
    safePageCount,
    Math.max(1, Math.round(clamped * (safePageCount - 1)) + 1)
  );
}

export interface TapToggleCheckParams {
  touchCount: number;
  deltaX: number;
  deltaY: number;
  elapsedMs: number;
  nowMs: number;
  lastPinchEndMs: number;
  lastSelectionMs: number;
  lastOverlayDismissMs?: number;
  hasActiveSelection: boolean;
  isInteractiveTarget: boolean;
  hasOpenReaderOverlay: boolean;
}

export function shouldToggleImmersiveOnTap(
  params: TapToggleCheckParams
): boolean {
  if (params.touchCount !== 1) return false;
  if (params.isInteractiveTarget) return false;
  if (params.hasActiveSelection) return false;
  if (params.hasOpenReaderOverlay) return false;
  if (params.nowMs - params.lastPinchEndMs < 260) return false;
  if (params.nowMs - params.lastSelectionMs < 260) return false;
  if (
    typeof params.lastOverlayDismissMs === 'number' &&
    params.nowMs - params.lastOverlayDismissMs < 260
  ) {
    return false;
  }
  if (params.elapsedMs < 0 || params.elapsedMs > 380) return false;
  if (Math.hypot(params.deltaX, params.deltaY) > 10) return false;
  return true;
}

export function shouldDismissSheetSwipe(
  deltaY: number,
  velocityPxPerMs: number = 0
): boolean {
  if (!Number.isFinite(deltaY) || deltaY <= 0) return false;
  return deltaY >= 72 || (deltaY >= 32 && velocityPxPerMs >= 0.45);
}
