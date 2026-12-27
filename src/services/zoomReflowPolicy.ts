import type { DeviceType } from './environmentDetector.ts';
import { clampZoom, getMaxZoomForDevice, MAX_ZOOM } from './sliderUtils.ts';

export type PdfViewMode = 'auto' | 'reflow' | 'original';
export type EffectivePageViewMode = 'reflow' | 'original';

export const PDF_VIEW_MODE_STORAGE_KEY = 'lector_pdf_view_mode';

const SCANNED_PLACEHOLDER_PREFIX =
  'this pdf page contains a scanned image or figure without an embedded text layer';

export function readStoredPdfViewMode(): PdfViewMode {
  if (typeof window === 'undefined') return 'auto';
  try {
    const raw = window.localStorage.getItem(PDF_VIEW_MODE_STORAGE_KEY);
    if (raw === 'reflow' || raw === 'original' || raw === 'auto') {
      return raw;
    }
  } catch {
    // Ignore storage access errors in private/restricted contexts
  }
  return 'auto';
}

export function saveStoredPdfViewMode(mode: PdfViewMode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(PDF_VIEW_MODE_STORAGE_KEY, mode);
  } catch {
    // Ignore storage quota/access errors
  }
}

export function pageHasExtractableText(
  paragraphs: ReadonlyArray<{ text: string; isPageNumber?: boolean }>
): boolean {
  let totalChars = 0;
  for (const para of paragraphs) {
    if (para.isPageNumber) continue;
    const trimmed = (para.text || '').trim();
    if (!trimmed) continue;
    if (trimmed.toLowerCase().startsWith(SCANNED_PLACEHOLDER_PREFIX)) continue;
    totalChars += trimmed.length;
    if (totalChars >= 20) return true;
  }
  return false;
}

export function resolveEffectivePageViewMode(params: {
  device: DeviceType;
  preferredMode: PdfViewMode;
  hasExactLayout: boolean;
  hasExtractableText: boolean;
  isScannedOrDiagramPage?: boolean;
}): EffectivePageViewMode {
  if (!params.hasExactLayout) {
    return 'reflow';
  }
  if (!params.hasExtractableText || params.isScannedOrDiagramPage) {
    return 'original';
  }
  if (params.preferredMode === 'reflow') {
    return 'reflow';
  }
  if (params.preferredMode === 'original') {
    return 'original';
  }
  return params.device === 'phone' ? 'reflow' : 'original';
}

export interface AdaptiveReflowStyleParams {
  device: DeviceType;
  isLandscape: boolean;
  availableWidthPx: number;
  baseColumnWidthPx: number;
  baseFontPx: number;
  zoom: number;
  lineSpacingMultiplier?: number;
}

export interface AdaptiveReflowStyleResult {
  fontSizePx: number;
  lineHeight: number;
  maxWidthPx: number;
  paddingInlinePx: number;
  paddingBlockPx: number;
  isEdgeToEdge: boolean;
  allowHorizontalOverflow: false;
}

function applyLineSpacingMultiplier(baseLineHeight: number, multiplier?: number): number {
  if (typeof multiplier !== 'number' || !Number.isFinite(multiplier) || multiplier === 1) {
    return baseLineHeight;
  }
  return Math.round(Math.max(1.2, Math.min(2.2, baseLineHeight * multiplier)) * 100) / 100;
}

export function computeAdaptiveReflowStyle(
  params: AdaptiveReflowStyleParams
): AdaptiveReflowStyleResult {
  const maxZoom = getMaxZoomForDevice(params.device);
  const zoomScale = clampZoom(params.zoom, maxZoom) / 100;
  const fontSizePx = Math.round(params.baseFontPx * zoomScale * 10) / 10;
  const safeAvail = Math.max(260, Math.round(params.availableWidthPx));

  if (params.device === 'phone' && !params.isLandscape) {
    // Full-bleed edge-to-edge phone portrait reading: text always wraps inside
    // 100% of available phone width, with padding and line-height tapering gently
    // as zoom increases to keep lines cohesive and maximize characters per line.
    const t = Math.max(0, Math.min(1, (zoomScale - 1.1) / 0.7));
    const paddingInlinePx = Math.round(18 - t * 6);
    const lineHeightT = Math.max(0, Math.min(1, (zoomScale - 1.0) / 1.0));
    const baseLineHeight = Math.round((1.62 - lineHeightT * 0.18) * 100) / 100;
    const lineHeight = applyLineSpacingMultiplier(baseLineHeight, params.lineSpacingMultiplier);

    return {
      fontSizePx,
      lineHeight,
      maxWidthPx: safeAvail,
      paddingInlinePx,
      paddingBlockPx: 12,
      isEdgeToEdge: true,
      allowHorizontalOverflow: false,
    };
  }

  if (params.device === 'phone' && params.isLandscape) {
    const t = Math.max(0, Math.min(1, (zoomScale - 1.1) / 0.7));
    const paddingInlinePx = Math.round(24 - t * 10);
    const lineHeightT = Math.max(0, Math.min(1, (zoomScale - 1.0) / 1.0));
    const baseLineHeight = Math.round((1.58 - lineHeightT * 0.16) * 100) / 100;
    const lineHeight = applyLineSpacingMultiplier(baseLineHeight, params.lineSpacingMultiplier);
    const maxWidthPx = Math.min(
      safeAvail,
      Math.round(Math.max(540, Math.min(720, safeAvail * 0.88)))
    );

    return {
      fontSizePx,
      lineHeight,
      maxWidthPx,
      paddingInlinePx,
      paddingBlockPx: 12,
      isEdgeToEdge: false,
      allowHorizontalOverflow: false,
    };
  }

  // Tablet & Desktop: gentle column expansion strictly capped at viewport width so
  // zooming all the way up to 400% wraps cleanly without forcing horizontal scroll.
  const base = Math.min(
    safeAvail,
    Math.max(320, Math.round(params.baseColumnWidthPx))
  );
  const expanded =
    zoomScale >= 1
      ? Math.round(base * (1 + (zoomScale - 1) * 0.35))
      : Math.round(base * (1 - (1 - zoomScale) * 0.5));
  const maxWidthPx = Math.min(safeAvail, Math.max(320, expanded));

  const basePadX = Math.round(Math.max(20, Math.min(56, safeAvail * 0.032)));
  const highZoomPadT = Math.max(0, Math.min(1, (zoomScale - 2.0) / 2.0));
  const minHighZoomPadX = Math.max(16, Math.round(basePadX * 0.65));
  const paddingInlinePx =
    zoomScale > 2.0
      ? Math.round(basePadX - highZoomPadT * (basePadX - minHighZoomPadX))
      : basePadX;

  const paddingBlockPx = Math.round(
    Math.max(22, Math.min(48, 28 * Math.min(1.5, Math.max(0.85, zoomScale))))
  );
  const lineHeightT = Math.max(0, Math.min(1, (zoomScale - 1.2) / 1.1));
  const extraZoomLhT = Math.max(0, Math.min(1, (zoomScale - 2.3) / 1.7));
  const baseLineHeight =
    Math.round((1.65 - lineHeightT * 0.15 - extraZoomLhT * 0.14) * 100) / 100;
  const lineHeight = applyLineSpacingMultiplier(baseLineHeight, params.lineSpacingMultiplier);

  return {
    fontSizePx,
    lineHeight,
    maxWidthPx,
    paddingInlinePx,
    paddingBlockPx,
    isEdgeToEdge: false,
    allowHorizontalOverflow: false,
  };
}

export interface ReflowCssVars {
  '--lector-reflow-font': string;
  '--lector-reflow-lh': string;
  '--lector-reflow-pad-x': string;
  '--lector-reflow-pad-y': string;
  '--lector-reflow-max-w': string;
}

export function buildReflowCssVars(
  style: AdaptiveReflowStyleResult
): ReflowCssVars {
  return {
    '--lector-reflow-font': `${style.fontSizePx}px`,
    '--lector-reflow-lh': `${style.lineHeight}`,
    '--lector-reflow-pad-x': `${style.paddingInlinePx}px`,
    '--lector-reflow-pad-y': `${style.paddingBlockPx}px`,
    '--lector-reflow-max-w': style.isEdgeToEdge
      ? '100%'
      : `${style.maxWidthPx}px`,
  };
}

/**
 * Frame-rate-independent exponential smoothing step for fluid zoom text wrapping.
 * Runs at identical physical speed on 60Hz desktop monitors and 120Hz LTPO phones.
 */
export function stepFluidZoom(
  currentZoom: number,
  targetZoom: number,
  dtMs: number,
  responsiveness: number = 16,
  maxZoom: number = MAX_ZOOM
): { nextZoom: number; settled: boolean } {
  const safeCurrent = Number.isFinite(currentZoom) ? currentZoom : targetZoom;
  const safeTarget = clampZoom(targetZoom, maxZoom);
  const diff = safeTarget - safeCurrent;

  if (Math.abs(diff) <= 0.15) {
    return { nextZoom: safeTarget, settled: true };
  }

  const dtSec = Math.max(0.001, Math.min(0.05, (Number.isFinite(dtMs) ? dtMs : 16.67) / 1000));
  const safeResp = Math.max(1, Number.isFinite(responsiveness) ? responsiveness : 16);
  const alpha = 1 - Math.exp(-safeResp * dtSec);
  const nextZoom = safeCurrent + diff * alpha;

  if (Math.abs(safeTarget - nextZoom) <= 0.15) {
    return { nextZoom: safeTarget, settled: true };
  }

  return { nextZoom, settled: false };
}
