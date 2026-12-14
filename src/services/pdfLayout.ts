import type {
  PdfBlockLayout,
  PdfWordRect,
  StudyParagraph,
} from '../types/study.ts';

/**
 * Increment whenever 2-page layout or page-number detection improves so
 * already-stored PDFs in IndexedDB automatically upgrade on next load.
 */
export const CURRENT_PDF_LAYOUT_VERSION = 3;

export interface RawPdfTextItem {
  str?: string;
  transform?: number[];
  width?: number;
  height?: number;
  fontName?: string;
  hasEOL?: boolean;
}

export interface DocumentTwoUpHint {
  mode: 'horizontal' | 'vertical';
  /** Normalized split coordinate 0..1 relative to pageWidth (horizontal) or pageHeight (vertical) */
  splitRatio: number;
  /** Reference page aspect ratio so portrait cover sheets aren't force-split by landscape spreads */
  referenceAspect: number;
}

export interface PdfExtractionOptions {
  pageWidth?: number;
  pageHeight?: number;
  viewportTransform?: number[];
  styles?: Record<string, { fontFamily?: string }>;
  documentTwoUpHint?: DocumentTwoUpHint | null;
}

export interface PageTwoUpSignature {
  pageWidth: number;
  pageHeight: number;
  mode: 'horizontal' | 'vertical' | 'single';
  splitRatio?: number;
  confidence: number;
}

interface AtomicToken {
  text: string;
  x: number;
  right: number;
  yTop: number;
  yBottom: number;
  baselineY: number;
  fontH: number;
  fontCategory: 'serif' | 'sans' | 'mono';
  isBold: boolean;
  isItalic: boolean;
  leadingSpace: boolean;
  trailingSpace: boolean;
  sourceItemId: number;
  precedingSpacesCount: number;
}

interface PositionedToken {
  text: string;
  x: number;
  yTop: number;
  w: number;
  h: number;
  cont?: {
    x: number;
    yTop: number;
    w: number;
    h: number;
  };
}

interface VisualSegment {
  text: string;
  tokens: PositionedToken[];
  x: number;
  right: number;
  yTop: number;
  yBottom: number;
  baselineY: number;
  fontH: number;
  fontCategory: 'serif' | 'sans' | 'mono';
  isBold: boolean;
  isItalic: boolean;
  isPageNumber?: boolean;
  regionId?: string;
  regionX?: number;
  regionWidth?: number;
}

interface SubPageBounds {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Whether this sub-page comes from a confirmed 2-up spread (vs single full sheet) */
  isTwoUpSubPage: boolean;
}

function clampPct(val: number): number {
  return Math.round(Math.max(0, Math.min(100, val)) * 1000) / 1000;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.max(
    0,
    Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))
  );
  return sorted[idx];
}

/**
 * Multiplies two 6-element PDF/Canvas 2D affine transforms: m1 * m2.
 */
function multiplyTransform(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ];
}

function classifyFont(
  fontName: string,
  styleFamily: string
): {
  fontCategory: 'serif' | 'sans' | 'mono';
  isBold: boolean;
  isItalic: boolean;
} {
  const combined = `${fontName} ${styleFamily}`.toLowerCase();
  const isBold = /(?:bold|black|heavy|semibold|demi|medi|\b[bd]x\b|cmbx)/i.test(
    fontName
  );
  const isItalic = /(?:italic|oblique|slant|cmti|cmsl)/i.test(fontName);
  const isMono =
    /mono|courier|consola|inconsolata|cmtt|typewriter/i.test(combined);
  const isSans =
    !isMono &&
    /sans|helvetica|arial|calibri|verdana|tahoma|inter|roboto|open\s*sans|segoe|futura|gill|cmss/i.test(
      combined
    );

  return {
    fontCategory: isMono ? 'mono' : isSans ? 'sans' : 'serif',
    isBold,
    isItalic,
  };
}

/**
 * Returns true if a short isolated string looks like a printed page number
 * (Arabic digits, decorated numbers like "- 14 -", fractions like "12 / 48",
 * labeled forms like "Page 12" / "Sida 5" / "p. 42", or Roman front-matter numerals).
 */
export function matchesPageNumberText(rawText: string): boolean {
  const text = rawText.replace(/\s+/g, ' ').trim();
  if (!text || text.length > 28) return false;

  // 1. Plain Arabic number: 1 .. 9999
  if (/^\d{1,4}$/.test(text)) return true;

  // 2. Decorated / bracketed / dashed / dotted page number: "- 14 -", "[14]", "(14)", "14.", "| 14 |"
  if (/^[-–—·•|[\]()\s]*\d{1,4}[-–—·•|[\]()\s.]*$/.test(text)) {
    const digits = text.replace(/\D/g, '');
    if (digits.length >= 1 && digits.length <= 4) return true;
  }

  // 3. Fraction or "X of Y" (multilingual: EN/SV/IT/ES): "12 / 48", "Page 4 of 20", "Sida 3 av 12"
  if (
    /^(?:page|p\.?|pp\.?|sida|s\.?|pag\.?|pág\.?|pagina|página)?\s*\d{1,4}\s*(?:\/|of|av|di|de)\s*\d{1,4}$/i.test(
      text
    )
  ) {
    return true;
  }

  // 4. Labeled page number: "Page 12", "p. 12", "Sida 12", "pág. 12"
  if (
    /^(?:page|p\.?|pp\.?|sida|s\.?|pag\.?|pág\.?|pagina|página)\s*\d{1,4}\.?$/i.test(
      text
    )
  ) {
    return true;
  }

  // 5. Lowercase/uppercase Roman front-matter page numerals (i..xcix, excluding ambiguous capital "I")
  const romanCore = text.replace(/^[-–—·•|[\]()\s]+|[-–—·•|[\]()\s.]+$/g, '');
  if (
    romanCore.length >= 1 &&
    romanCore.length <= 7 &&
    romanCore !== 'I' &&
    /^(?:x{0,3}(?:ix|iv|v?i{0,3})|l?x{0,3}(?:ix|iv|v?i{0,3}))$/i.test(romanCore)
  ) {
    return true;
  }

  return false;
}

/**
 * Runtime fallback checker for StudyParagraphs (including already-cached pages):
 * identifies standalone page numbers sitting in bottom corners, bottom center footer,
 * or top corners of a page (or sub-page of a 2-up spread) so TTS skips them cleanly.
 */
export function isParagraphCornerPageNumber(
  para: Pick<StudyParagraph, 'text' | 'isPageNumber' | 'layout'>
): boolean {
  if (para.isPageNumber) return true;
  if (!para.layout || !matchesPageNumberText(para.text)) return false;

  const { xPct, yPct, wPct, hPct } = para.layout;
  const centerY = yPct + hPct / 2;
  const rightPct = xPct + wPct;
  const centerX = xPct + wPct / 2;

  if (wPct > 24) return false;

  // Bottom margin (outer corners, inner 2-up corners near 50%, or bottom center)
  if (centerY >= 84) {
    const isOuterCorner = xPct <= 20 || rightPct >= 80;
    const isBottomCenterOrInnerCorner =
      (centerX >= 36 && centerX <= 64) ||
      (centerX >= 20 && centerX <= 30) ||
      (centerX >= 70 && centerX <= 80);
    if (isOuterCorner || (centerY >= 87 && isBottomCenterOrInnerCorner)) {
      return true;
    }
  }

  // Top outer corners
  if (centerY <= 11 && (xPct <= 18 || rightPct >= 82)) {
    return true;
  }

  return false;
}

function isCornerPageNumberSegment(
  seg: VisualSegment,
  subPage: SubPageBounds,
  bodyMinY: number,
  bodyMaxY: number
): boolean {
  if (!matchesPageNumberText(seg.text)) return false;

  const segW = seg.right - seg.x;
  if (segW > subPage.width * 0.30) return false;

  const relLeft = (seg.x - subPage.x) / Math.max(1, subPage.width);
  const relRight = (seg.right - subPage.x) / Math.max(1, subPage.width);
  const relCenterX =
    ((seg.x + seg.right) / 2 - subPage.x) / Math.max(1, subPage.width);
  const relCenterY =
    ((seg.yTop + seg.yBottom) / 2 - subPage.y) / Math.max(1, subPage.height);

  // Guard: standalone single-letter Roman numeral ("i", "v", "x") only counts when deeply isolated in margin
  const cleanCore = seg.text.replace(/[^a-zA-Z0-9]/g, '');
  const isSingleRomanChar = /^[ivx]$/i.test(cleanCore);

  // 1. Bottom corners of this page / sub-page (bottom-left or bottom-right)
  const inBottomCornerBand = relCenterY >= 0.80;
  const inLeftOrRightCorner = relLeft <= 0.25 || relRight >= 0.75;
  const nearOrBelowBodyBottom =
    seg.yTop >= bodyMaxY - seg.fontH * 1.15 || relCenterY >= 0.87;

  if (inBottomCornerBand && inLeftOrRightCorner && nearOrBelowBodyBottom) {
    if (isSingleRomanChar) {
      return relCenterY >= 0.86 && seg.yTop >= bodyMaxY + seg.fontH * 0.5;
    }
    return true;
  }

  // 2. Bottom center footer page number (strictly below main body text)
  const inBottomCenterBand = relCenterY >= 0.84;
  const inCenterFooter = relCenterX >= 0.34 && relCenterX <= 0.66;
  const strictlyBelowBody =
    seg.yTop >= bodyMaxY - 2 || relCenterY >= 0.90;

  if (inBottomCenterBand && inCenterFooter && strictlyBelowBody) {
    if (isSingleRomanChar) {
      return relCenterY >= 0.88 && seg.yTop >= bodyMaxY + seg.fontH * 0.6;
    }
    return true;
  }

  // 3. Top outer corners (running header page numbers common in academic books & 2-up spreads)
  const inTopCornerBand = relCenterY <= 0.12;
  const inTopCornerX = relLeft <= 0.22 || relRight >= 0.78;
  const nearOrAboveBodyTop =
    seg.yBottom <= bodyMinY + seg.fontH * 0.8 || relCenterY <= 0.08;

  if (inTopCornerBand && inTopCornerX && nearOrAboveBodyTop && !isSingleRomanChar) {
    return true;
  }

  return false;
}

function isTinyBindingNoise(text: string): boolean {
  const t = text.trim();
  return t.length <= 2 && !/[a-z0-9åäöà-öø-ÿ]/i.test(t);
}

/**
 * Converts raw PDF.js text items into upright horizontal atomic word tokens with exact
 * bounding boxes. Splitting multi-word strings into word tokens BEFORE row/spine analysis
 * guarantees that even OCR/PDF streams that put left-page and right-page text in the same
 * text item (separated by spaces) still split cleanly at the 2-page spine!
 */
function extractAtomicTokens(
  items: RawPdfTextItem[],
  pageWidth: number,
  pageHeight: number,
  options?: PdfExtractionOptions
): AtomicToken[] {
  const m =
    Array.isArray(options?.viewportTransform) &&
    options.viewportTransform.length === 6
      ? options.viewportTransform
      : null;

  interface RawNorm {
    str: string;
    vx: number;
    baselineY: number;
    yTop: number;
    width: number;
    fontH: number;
    fontCategory: 'serif' | 'sans' | 'mono';
    isBold: boolean;
    isItalic: boolean;
    isVerticalRotated: boolean;
  }

  const rawNorm: RawNorm[] = [];

  for (const item of items) {
    if (!item || typeof item.str !== 'string') continue;
    const rawStr = item.str;
    if (!rawStr.trim()) continue;

    const tr =
      Array.isArray(item.transform) && item.transform.length === 6
        ? item.transform
        : [11, 0, 0, 11, 0, 0];

    const ctm = m
      ? multiplyTransform(m, tr)
      : [tr[0], -tr[1], tr[2], -tr[3], tr[4], pageHeight - tr[5]];

    const vx = ctm[4];
    const vy = ctm[5];
    const isVerticalRotated = Math.abs(ctm[1]) > Math.abs(ctm[0]) * 1.5;

    const scaleY = Math.hypot(ctm[2] || 0, ctm[3] || 0);
    const scaleX = Math.hypot(ctm[0] || 0, ctm[1] || 0);
    const fontH = Math.max(
      4.5,
      Math.abs(
        typeof item.height === 'number' && item.height > 0
          ? item.height
          : scaleY > 0
            ? scaleY
            : scaleX > 0
              ? scaleX
              : 11
      )
    );

    // Only trust item.width when strictly positive; rotated/OCR PDFs sometimes emit width=0
    const rawW = typeof item.width === 'number' && item.width > 0 ? item.width : 0;
    const estWidth =
      rawW > 0 ? rawW : Math.max(fontH * 0.45, rawStr.length * fontH * 0.48);

    const fontName = String(item.fontName || '');
    const styleFamily = String(
      options?.styles?.[fontName]?.fontFamily || ''
    );
    const fontInfo = classifyFont(fontName, styleFamily);

    rawNorm.push({
      str: rawStr,
      vx,
      baselineY: vy,
      yTop: vy - fontH * 0.85,
      width: estWidth,
      fontH,
      fontCategory: fontInfo.fontCategory,
      isBold: fontInfo.isBold,
      isItalic: fontInfo.isItalic,
      isVerticalRotated,
    });
  }

  // Isolate 90°/270° rotated margin stamps (e.g. arXiv vertical sidebars)
  const horizontalItems = rawNorm.filter((it) => !it.isVerticalRotated);
  const workingItems = horizontalItems.length > 0 ? horizontalItems : rawNorm;

  const tokens: AtomicToken[] = [];
  for (let itemIdx = 0; itemIdx < workingItems.length; itemIdx++) {
    const it = workingItems[itemIdx];
    const s = it.str;
    const totalLen = Math.max(1, s.length);
    const startsWithSpace = /^\s/.test(s);
    const endsWithSpace = /\s$/.test(s);
    const parts = s.split(/(\s+)/);
    let charPos = 0;

    // Track first and last non-whitespace part indices so leadingSpace/trailingSpace stay exact
    const nonSpaceIndices: number[] = [];
    for (let pi = 0; pi < parts.length; pi++) {
      if (parts[pi] && !/^\s+$/.test(parts[pi])) {
        nonSpaceIndices.push(pi);
      }
    }
    const firstNonSpaceIdx = nonSpaceIndices[0] ?? -1;
    const lastNonSpaceIdx = nonSpaceIndices[nonSpaceIndices.length - 1] ?? -1;

    let prevWhitespaceLen = 0;
    for (let pi = 0; pi < parts.length; pi++) {
      const part = parts[pi];
      if (!part) continue;
      const partLen = part.length;
      if (/^\s+$/.test(part)) {
        prevWhitespaceLen = partLen;
      } else {
        const x = it.vx + (charPos / totalLen) * it.width;
        const w = Math.max(2, (partLen / totalLen) * it.width);
        const h = it.fontH * 1.15;
        tokens.push({
          text: part,
          x,
          right: x + w,
          yTop: it.yTop,
          yBottom: it.yTop + h,
          baselineY: it.baselineY,
          fontH: it.fontH,
          fontCategory: it.fontCategory,
          isBold: it.isBold,
          isItalic: it.isItalic,
          leadingSpace: pi === firstNonSpaceIdx ? startsWithSpace : true,
          trailingSpace: pi === lastNonSpaceIdx ? endsWithSpace : true,
          sourceItemId: itemIdx,
          precedingSpacesCount: pi === firstNonSpaceIdx ? 0 : prevWhitespaceLen,
        });
        prevWhitespaceLen = 0;
      }
      charPos += partLen;
    }
  }

  // Filter out completely off-canvas phantom OCR artifacts far outside page bounds
  const inBounds = tokens.filter(
    (t) =>
      t.right > -pageWidth * 0.08 &&
      t.x < pageWidth * 1.08 &&
      t.yBottom > -pageHeight * 0.08 &&
      t.yTop < pageHeight * 1.08
  );
  return inBounds.length > 0 ? inBounds : tokens;
}

function getMedianFontHeightFromTokens(tokens: AtomicToken[]): number {
  if (tokens.length === 0) return 11;
  const heights = tokens.map((t) => t.fontH).sort((a, b) => a - b);
  return heights[Math.floor(heights.length / 2)] || 11;
}

interface TokenLineCluster {
  baselineY: number;
  yTop: number;
  yBottom: number;
  tokens: AtomicToken[];
}

function clusterTokensByY(
  tokens: AtomicToken[],
  medianFontH: number
): TokenLineCluster[] {
  const sorted = [...tokens].sort(
    (a, b) => a.baselineY - b.baselineY || a.x - b.x
  );
  const clusters: TokenLineCluster[] = [];
  for (const tok of sorted) {
    const last = clusters[clusters.length - 1];
    if (last) {
      const tol = Math.max(2.4, Math.min(medianFontH, tok.fontH) * 0.44);
      if (Math.abs(tok.baselineY - last.baselineY) <= tol) {
        last.tokens.push(tok);
        if (tok.yTop < last.yTop) last.yTop = tok.yTop;
        if (tok.yBottom > last.yBottom) last.yBottom = tok.yBottom;
        continue;
      }
    }
    clusters.push({
      baselineY: tok.baselineY,
      yTop: tok.yTop,
      yBottom: tok.yBottom,
      tokens: [tok],
    });
  }
  for (const cl of clusters) {
    cl.tokens.sort((a, b) => a.x - b.x);
  }
  return clusters;
}

interface HorizontalSpineResult {
  spineX: number;
  confidence: number;
  corridorWidth: number;
  leftLineCount: number;
  rightLineCount: number;
  crossingLineCount: number;
  topBannerClusters: TokenLineCluster[];
  bottomBannerClusters: TokenLineCluster[];
}

/**
 * Token-level horizontal 2-page spread spine detector.
 * Runs BEFORE row-grouping so tight gutters, skewed scans, 1–2 overhanging lines,
 * or binding specks along the spine can NEVER fuse left-page and right-page text.
 */
function detectHorizontalTwoUpSpine(
  tokens: AtomicToken[],
  pageWidth: number,
  pageHeight: number,
  medianFontH: number,
  forcedSpineX?: number
): HorizontalSpineResult | null {
  const realTokens = tokens.filter((t) => !isTinyBindingNoise(t.text));
  if (realTokens.length < 3) return null;

  const isWideEnough =
    pageWidth >= pageHeight * 0.92 || forcedSpineX !== undefined;
  if (!isWideEnough) return null;

  const clusters = clusterTokensByY(realTokens, medianFontH);
  if (clusters.length < 2) return null;

  const lowBound =
    forcedSpineX !== undefined
      ? Math.max(pageWidth * 0.30, forcedSpineX - pageWidth * 0.06)
      : pageWidth * 0.35;
  const highBound =
    forcedSpineX !== undefined
      ? Math.min(pageWidth * 0.70, forcedSpineX + pageWidth * 0.06)
      : pageWidth * 0.65;

  const candidates: number[] = [];
  if (forcedSpineX !== undefined) {
    candidates.push(forcedSpineX);
  }
  const step = Math.max(2, Math.min(6, pageWidth / 140));
  for (let gx = lowBound; gx <= highBound; gx += step) {
    candidates.push(gx);
  }

  // Also include exact gap midpoints inside clusters near the middle band
  for (const cl of clusters) {
    for (let i = 1; i < cl.tokens.length; i++) {
      const prev = cl.tokens[i - 1];
      const curr = cl.tokens[i];
      if (curr.x - prev.right >= 5) {
        const mid = (prev.right + curr.x) / 2;
        if (mid >= lowBound && mid <= highBound) {
          candidates.push(mid);
        }
      }
    }
  }

  candidates.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const gx of candidates) {
    if (deduped.length === 0 || gx - deduped[deduped.length - 1] >= 1.5) {
      deduped.push(gx);
    }
  }

  let best: { result: HorizontalSpineResult; score: number } | null = null;
  const minCorridor = Math.max(6, medianFontH * 0.72);
  const wordSpaceBridgeLimit = Math.max(medianFontH * 1.05, 6.2);

  for (const gx of deduped) {
    const leftEdgeList: number[] = [];
    const rightEdgeList: number[] = [];
    let leftLineCount = 0;
    let rightLineCount = 0;
    let leftMinX = Infinity;
    let leftMaxR = -Infinity;
    let rightMinX = Infinity;
    let rightMaxR = -Infinity;

    const crossingClusters: TokenLineCluster[] = [];
    const nonCrossingClusters: TokenLineCluster[] = [];

    for (const cl of clusters) {
      const leftSide: AtomicToken[] = [];
      const rightSide: AtomicToken[] = [];
      let tokenStraddlesCenter = false;

      for (const tok of cl.tokens) {
        const midX = (tok.x + tok.right) / 2;
        if (tok.x < gx - 2.5 && tok.right > gx + 2.5 && tok.right - tok.x > 6) {
          tokenStraddlesCenter = true;
        }
        if (midX < gx) {
          leftSide.push(tok);
        } else {
          rightSide.push(tok);
        }
      }

      let bridgesAcrossSpine = tokenStraddlesCenter;
      if (!bridgesAcrossSpine && leftSide.length > 0 && rightSide.length > 0) {
        const maxLeftR = leftSide[leftSide.length - 1].right;
        const minRightX = rightSide[0].x;
        const innerGap = minRightX - maxLeftR;
        if (innerGap <= wordSpaceBridgeLimit) {
          bridgesAcrossSpine = true;
        }
      }

      if (bridgesAcrossSpine) {
        crossingClusters.push(cl);
      } else {
        nonCrossingClusters.push(cl);
        if (leftSide.length > 0) {
          leftLineCount++;
          const lMin = leftSide[0].x;
          const lMax = leftSide[leftSide.length - 1].right;
          leftEdgeList.push(lMax);
          if (lMin < leftMinX) leftMinX = lMin;
          if (lMax > leftMaxR) leftMaxR = lMax;
        }
        if (rightSide.length > 0) {
          rightLineCount++;
          const rMin = rightSide[0].x;
          const rMax = rightSide[rightSide.length - 1].right;
          rightEdgeList.push(rMin);
          if (rMin < rightMinX) rightMinX = rMin;
          if (rMax > rightMaxR) rightMaxR = rMax;
        }
      }
    }

    if (leftLineCount === 0 || rightLineCount === 0) continue;
    if (
      forcedSpineX === undefined &&
      leftLineCount + rightLineCount < 3
    ) {
      continue;
    }

    // Separate genuine top/bottom full-sheet banners from true mid-page crossing lines
    const bodyMinY = Math.min(...nonCrossingClusters.map((c) => c.yTop));
    const bodyMaxY = Math.max(...nonCrossingClusters.map((c) => c.yBottom));
    const topBannerClusters: TokenLineCluster[] = [];
    const bottomBannerClusters: TokenLineCluster[] = [];
    const middleCrossings: TokenLineCluster[] = [];

    for (const cl of crossingClusters) {
      if (cl.yBottom <= bodyMinY + 2) {
        topBannerClusters.push(cl);
      } else if (cl.yTop >= bodyMaxY - 2) {
        bottomBannerClusters.push(cl);
      } else {
        middleCrossings.push(cl);
      }
    }

    const totalBodyLines = nonCrossingClusters.length + middleCrossings.length;
    const crossingRatio =
      middleCrossings.length / Math.max(1, totalBodyLines);

    // Reject single-column wide prose where many lines flow across the center
    const maxAllowedMiddleCrossings =
      forcedSpineX !== undefined
        ? Math.max(2, Math.floor(totalBodyLines * 0.14))
        : Math.min(2, Math.floor(totalBodyLines * 0.08));
    if (middleCrossings.length > maxAllowedMiddleCrossings) continue;
    if (middleCrossings.length > 0 && crossingRatio > (forcedSpineX !== undefined ? 0.14 : 0.08)) {
      continue;
    }

    // Use robust 92nd / 8th percentile inner margins so 1 stray long formula/URL cannot collapse corridor
    leftEdgeList.sort((a, b) => a - b);
    rightEdgeList.sort((a, b) => a - b);
    const robustLeftInner = percentile(leftEdgeList, 0.92);
    const robustRightInner = percentile(rightEdgeList, 0.08);
    const corridorWidth = robustRightInner - robustLeftInner;

    if (corridorWidth < (forcedSpineX !== undefined ? Math.max(4, medianFontH * 0.5) : minCorridor)) {
      continue;
    }

    const leftSpan = leftMaxR - leftMinX;
    const rightSpan = rightMaxR - rightMinX;
    const hasSubstantiveSpan =
      leftSpan >= pageWidth * 0.12 || rightSpan >= pageWidth * 0.12;
    if (!hasSubstantiveSpan && forcedSpineX === undefined) continue;

    // On near-square sheets (0.92..1.04 aspect), require stronger 2-page evidence so a portrait 2-col table isn't misread
    if (pageWidth < pageHeight * 1.03 && forcedSpineX === undefined) {
      const strongTwoPageEvidence =
        (leftLineCount >= 3 && rightLineCount >= 3) ||
        corridorWidth >= Math.max(18, medianFontH * 1.8);
      if (!strongTwoPageEvidence) continue;
    }

    const refinedSpine = (robustLeftInner + robustRightInner) / 2;
    const centerDist = Math.abs(refinedSpine - pageWidth / 2) / pageWidth;
    const forcedBonus =
      forcedSpineX !== undefined
        ? Math.max(0, 20 - Math.abs(refinedSpine - forcedSpineX))
        : 0;

    const score =
      (leftLineCount + rightLineCount) * 14 +
      Math.min(corridorWidth, 72) * 0.85 -
      middleCrossings.length * 45 -
      centerDist * 30 +
      forcedBonus;

    const confidence = Math.max(
      0,
      Math.min(
        1,
        (1 - crossingRatio * 5) *
          Math.min(1, corridorWidth / Math.max(12, medianFontH * 1.5)) *
          Math.min(1, (leftLineCount + rightLineCount) / 6)
      )
    );

    if (!best || score > best.score) {
      best = {
        score,
        result: {
          spineX: refinedSpine,
          confidence,
          corridorWidth,
          leftLineCount,
          rightLineCount,
          crossingLineCount: middleCrossings.length,
          topBannerClusters,
          bottomBannerClusters,
        },
      };
    }
  }

  return best ? best.result : null;
}

interface VerticalTwoUpResult {
  splitY: number;
  gapHeight: number;
  confidence: number;
}

function detectVerticalTwoUpSplit(
  tokens: AtomicToken[],
  pageWidth: number,
  pageHeight: number,
  medianFontH: number,
  forcedSplitY?: number
): VerticalTwoUpResult | null {
  const realTokens = tokens.filter((t) => !isTinyBindingNoise(t.text));
  if (realTokens.length < 4) return null;
  if (pageHeight < pageWidth * 1.05 && forcedSplitY === undefined) return null;

  const clusters = clusterTokensByY(realTokens, medianFontH);
  if (clusters.length < 4) return null;

  const minBandGap =
    forcedSplitY !== undefined
      ? Math.max(pageHeight * 0.03, medianFontH * 2.2)
      : Math.max(pageHeight * 0.055, medianFontH * 3.8);

  const lowY =
    forcedSplitY !== undefined
      ? Math.max(pageHeight * 0.30, forcedSplitY - pageHeight * 0.08)
      : pageHeight * 0.36;
  const highY =
    forcedSplitY !== undefined
      ? Math.min(pageHeight * 0.70, forcedSplitY + pageHeight * 0.08)
      : pageHeight * 0.64;

  let runningMaxBottom = clusters[0].yBottom;
  let bestGap = 0;
  let bestMidY = -1;

  for (let i = 1; i < clusters.length; i++) {
    const cl = clusters[i];
    const gapH = cl.yTop - runningMaxBottom;
    if (gapH >= minBandGap) {
      const midY = (runningMaxBottom + cl.yTop) / 2;
      const topCount = i;
      const bottomCount = clusters.length - i;
      if (
        midY >= lowY &&
        midY <= highY &&
        topCount >= 2 &&
        bottomCount >= 2 &&
        gapH > bestGap
      ) {
        bestGap = gapH;
        bestMidY = midY;
      }
    }
    if (cl.yBottom > runningMaxBottom) {
      runningMaxBottom = cl.yBottom;
    }
  }

  if (bestMidY < 0) return null;

  return {
    splitY: bestMidY,
    gapHeight: bestGap,
    confidence: Math.min(1, bestGap / Math.max(40, pageHeight * 0.09)),
  };
}

/**
 * Inspects a single PDF page's raw items to classify its 2-up spread signature.
 * Used by `pdfLoader.ts` to compute document-wide 2-up consensus across all sheets.
 */
export function analyzePageTwoUpSignature(
  items: RawPdfTextItem[],
  options?: PdfExtractionOptions
): PageTwoUpSignature {
  const pageWidth =
    options?.pageWidth && options.pageWidth > 0 ? options.pageWidth : 595.28;
  const pageHeight =
    options?.pageHeight && options.pageHeight > 0 ? options.pageHeight : 841.89;

  const tokens = extractAtomicTokens(items, pageWidth, pageHeight, options);
  if (tokens.length < 3) {
    return { pageWidth, pageHeight, mode: 'single', confidence: 0 };
  }

  const medianFontH = getMedianFontHeightFromTokens(tokens);
  const hSpine = detectHorizontalTwoUpSpine(
    tokens,
    pageWidth,
    pageHeight,
    medianFontH
  );
  if (hSpine && hSpine.confidence >= 0.45) {
    return {
      pageWidth,
      pageHeight,
      mode: 'horizontal',
      splitRatio: hSpine.spineX / pageWidth,
      confidence: hSpine.confidence,
    };
  }

  const vSplit = detectVerticalTwoUpSplit(
    tokens,
    pageWidth,
    pageHeight,
    medianFontH
  );
  if (vSplit && vSplit.confidence >= 0.55) {
    return {
      pageWidth,
      pageHeight,
      mode: 'vertical',
      splitRatio: vSplit.splitY / pageHeight,
      confidence: vSplit.confidence,
    };
  }

  return { pageWidth, pageHeight, mode: 'single', confidence: 0 };
}

/**
 * Computes a consistent document-wide 2-up spread hint from per-page signatures.
 * Ensures sparse chapter-opener or ending spreads inherit the document's exact spine.
 */
export function inferDocumentTwoUpConsensus(
  signatures: PageTwoUpSignature[]
): DocumentTwoUpHint | null {
  const active = signatures.filter((s) => s.pageWidth > 0 && s.pageHeight > 0);
  if (active.length < 2) return null;

  const hMatches = active.filter(
    (s) => s.mode === 'horizontal' && typeof s.splitRatio === 'number'
  );
  if (hMatches.length >= 2 || (active.length <= 3 && hMatches.length >= 1)) {
    const ratios = hMatches
      .map((s) => s.splitRatio as number)
      .sort((a, b) => a - b);
    const medianRatio = ratios[Math.floor(ratios.length / 2)];
    const consistent = hMatches.filter(
      (s) => Math.abs((s.splitRatio as number) - medianRatio) <= 0.06
    );
    const landscapePages = active.filter(
      (s) => s.pageWidth >= s.pageHeight * 0.92
    );
    if (
      consistent.length >= Math.max(1, Math.ceil(landscapePages.length * 0.4))
    ) {
      const aspects = consistent
        .map((s) => s.pageWidth / s.pageHeight)
        .sort((a, b) => a - b);
      return {
        mode: 'horizontal',
        splitRatio: medianRatio,
        referenceAspect: aspects[Math.floor(aspects.length / 2)],
      };
    }
  }

  const vMatches = active.filter(
    (s) => s.mode === 'vertical' && typeof s.splitRatio === 'number'
  );
  if (vMatches.length >= 2) {
    const ratios = vMatches
      .map((s) => s.splitRatio as number)
      .sort((a, b) => a - b);
    const medianRatio = ratios[Math.floor(ratios.length / 2)];
    const consistent = vMatches.filter(
      (s) => Math.abs((s.splitRatio as number) - medianRatio) <= 0.06
    );
    const portraitPages = active.filter(
      (s) => s.pageHeight >= s.pageWidth * 1.05
    );
    if (consistent.length >= Math.ceil(portraitPages.length * 0.5)) {
      const aspects = consistent
        .map((s) => s.pageWidth / s.pageHeight)
        .sort((a, b) => a - b);
      return {
        mode: 'vertical',
        splitRatio: medianRatio,
        referenceAspect: aspects[Math.floor(aspects.length / 2)],
      };
    }
  }

  return null;
}

function tagRegion(
  segments: VisualSegment[],
  regionId: string,
  regionX: number,
  regionWidth: number
): VisualSegment[] {
  return segments.map((s) => ({
    ...s,
    regionId,
    regionX,
    regionWidth,
  }));
}

function collectGutterCandidates(
  segments: VisualSegment[],
  minX: number,
  maxX: number,
  lowerRatio: number,
  upperRatio: number
): number[] {
  const totalSpan = maxX - minX;
  const lowBound = minX + totalSpan * lowerRatio;
  const highBound = minX + totalSpan * upperRatio;
  const raw: number[] = [];

  const step = Math.max(6, totalSpan / 40);
  for (let gx = lowBound; gx <= highBound; gx += step) {
    raw.push(gx);
  }

  const sortedByX = [...segments].sort(
    (a, b) => a.x - b.x || a.right - b.right
  );
  let runningMaxRight = sortedByX[0]?.right ?? minX;
  for (let i = 1; i < sortedByX.length; i++) {
    const seg = sortedByX[i];
    if (seg.x > runningMaxRight + 4) {
      const mid = (runningMaxRight + seg.x) / 2;
      if (mid >= lowBound && mid <= highBound) {
        raw.push(mid);
      }
    }
    if (seg.right > runningMaxRight) {
      runningMaxRight = seg.right;
    }
  }

  raw.sort((a, b) => a - b);
  const deduped: number[] = [];
  for (const gx of raw) {
    if (deduped.length === 0 || gx - deduped[deduped.length - 1] >= 2) {
      deduped.push(gx);
    }
  }
  return deduped;
}

/**
 * Recursively orders visual line segments using X-Y column-gutter detection so multi-column
 * academic papers and 2-column sub-pages follow true visual reading order
 * (Column 1 top-to-bottom, then Column 2 top-to-bottom).
 */
function orderSegmentsByColumns(
  segments: VisualSegment[],
  regionX: number,
  regionWidth: number,
  regionId: string,
  medianFontH: number
): VisualSegment[] {
  const byY = [...segments].sort((a, b) => a.yTop - b.yTop || a.x - b.x);
  if (byY.length <= 2) {
    return tagRegion(byY, regionId, regionX, regionWidth);
  }

  const minX = Math.min(...byY.map((s) => s.x));
  const maxX = Math.max(...byY.map((s) => s.right));
  const totalSpan = maxX - minX;
  if (totalSpan < Math.max(95, medianFontH * 11)) {
    return tagRegion(byY, regionId, regionX, regionWidth);
  }

  const candidates = collectGutterCandidates(byY, minX, maxX, 0.22, 0.78);
  const gutterHalf = Math.max(3.2, Math.min(6, medianFontH * 0.5));

  interface ColumnSplit {
    gutterX: number;
    bandStartIdx: number;
    bandEndIdx: number;
    score: number;
  }

  let bestSplit: ColumnSplit | null = null;

  const evaluateRun = (gx: number, runStart: number, runEnd: number) => {
    if (runStart === -1 || runEnd <= runStart) return;
    const band = byY.slice(runStart, runEnd + 1);
    const leftSegs = band.filter((s) => s.right <= gx - gutterHalf);
    const rightSegs = band.filter((s) => s.x >= gx + gutterHalf);
    if (leftSegs.length === 0 || rightSegs.length === 0) return;

    const maxLeftW = Math.max(...leftSegs.map((s) => s.right - s.x));
    const maxRightW = Math.max(...rightSegs.map((s) => s.right - s.x));
    const hasProseWidth =
      maxLeftW >= regionWidth * 0.28 || maxRightW >= regionWidth * 0.28;

    const leftTop = Math.min(...leftSegs.map((s) => s.yTop));
    const leftBottom = Math.max(...leftSegs.map((s) => s.yBottom));
    const rightTop = Math.min(...rightSegs.map((s) => s.yTop));
    const rightBottom = Math.max(...rightSegs.map((s) => s.yBottom));
    const verticalOverlap =
      Math.min(leftBottom, rightBottom) - Math.max(leftTop, rightTop);

    const isValidColumnBand =
      (leftSegs.length >= 3 && rightSegs.length >= 3) ||
      (leftSegs.length >= 2 &&
        rightSegs.length >= 2 &&
        hasProseWidth &&
        verticalOverlap > 0);

    if (!isValidColumnBand) return;

    const maxLeftRight = Math.max(...leftSegs.map((s) => s.right));
    const minRightLeft = Math.min(...rightSegs.map((s) => s.x));
    const corridorWidth = minRightLeft - maxLeftRight;
    if (corridorWidth < Math.max(6, medianFontH * 0.8)) return;

    const centerBias =
      1 - Math.abs(gx - (regionX + regionWidth / 2)) / Math.max(1, regionWidth);
    const score =
      (leftSegs.length + rightSegs.length) * 10 +
      Math.min(corridorWidth, 40) * 0.35 +
      centerBias * 4;

    if (!bestSplit || score > bestSplit.score) {
      bestSplit = {
        gutterX: (maxLeftRight + minRightLeft) / 2,
        bandStartIdx: runStart,
        bandEndIdx: runEnd,
        score,
      };
    }
  };

  for (const gx of candidates) {
    let runStart = -1;
    for (let i = 0; i < byY.length; i++) {
      const seg = byY[i];
      const straddles =
        seg.x < gx + gutterHalf && seg.right > gx - gutterHalf;

      if (straddles) {
        evaluateRun(gx, runStart, i - 1);
        runStart = -1;
      } else {
        if (runStart === -1) runStart = i;
      }
    }
    evaluateRun(gx, runStart, byY.length - 1);
  }

  if (!bestSplit) {
    return tagRegion(byY, regionId, regionX, regionWidth);
  }

  const resolvedSplit: ColumnSplit = bestSplit;
  const above = byY.slice(0, resolvedSplit.bandStartIdx);
  const band = byY.slice(
    resolvedSplit.bandStartIdx,
    resolvedSplit.bandEndIdx + 1
  );
  const below = byY.slice(resolvedSplit.bandEndIdx + 1);

  const leftCol = band.filter((s) => s.right <= resolvedSplit.gutterX);
  const rightCol = band.filter((s) => s.x >= resolvedSplit.gutterX);
  const leftRegionWidth = Math.max(40, resolvedSplit.gutterX - regionX);
  const rightRegionWidth = Math.max(
    40,
    regionX + regionWidth - resolvedSplit.gutterX
  );

  return [
    ...orderSegmentsByColumns(
      above,
      regionX,
      regionWidth,
      `${regionId}/top`,
      medianFontH
    ),
    ...orderSegmentsByColumns(
      leftCol,
      regionX,
      leftRegionWidth,
      `${regionId}/colL`,
      medianFontH
    ),
    ...orderSegmentsByColumns(
      rightCol,
      resolvedSplit.gutterX,
      rightRegionWidth,
      `${regionId}/colR`,
      medianFontH
    ),
    ...orderSegmentsByColumns(
      below,
      regionX,
      regionWidth,
      `${regionId}/bot`,
      medianFontH
    ),
  ];
}

/**
 * Builds visual line segments from atomic tokens inside a single sub-page (or full sheet),
 * performs kerning merges ('fi' + 'gure' -> 'figure'), splits wide column/table gaps,
 * tags corner/footer page numbers relative to this sub-page's exact bounds, and orders
 * columns inside the sub-page.
 */
function buildOrderedSegmentsForSubPage(
  subTokens: AtomicToken[],
  subPage: SubPageBounds,
  medianFontH: number
): VisualSegment[] {
  if (subTokens.length === 0) return [];

  const rows = clusterTokensByY(subTokens, medianFontH);
  const segments: VisualSegment[] = [];

  for (const row of rows) {
    const groups: AtomicToken[][] = [];
    for (const tok of row.tokens) {
      const prevGroup = groups[groups.length - 1];
      if (prevGroup) {
        const prev = prevGroup[prevGroup.length - 1];
        const sameItemSingleSpace =
          prev.sourceItemId === tok.sourceItemId &&
          tok.precedingSpacesCount <= 1;
        const gap = tok.x - prev.right;
        const maxFont = Math.max(prev.fontH, tok.fontH);
        const minFont = Math.min(prev.fontH, tok.fontH);
        const gapThreshold = Math.max(
          maxFont * 1.55,
          Math.min(15, minFont * 1.9)
        );
        if (!sameItemSingleSpace && gap > gapThreshold) {
          groups.push([tok]);
          continue;
        }
      }
      if (!prevGroup) groups.push([tok]);
      else prevGroup.push(tok);
    }

    for (const grp of groups) {
      const merged: (PositionedToken & { trailingSpace: boolean })[] = [];

      for (const tok of grp) {
        const prevTok = merged[merged.length - 1];
        const kerningGap = prevTok ? tok.x - (prevTok.x + prevTok.w) : 999;

        if (
          prevTok &&
          !prevTok.trailingSpace &&
          !tok.leadingSpace &&
          kerningGap < tok.fontH * 0.16 &&
          kerningGap > -tok.fontH * 0.4
        ) {
          prevTok.text += tok.text;
          const newLeft = Math.min(prevTok.x, tok.x);
          const newRight = Math.max(prevTok.x + prevTok.w, tok.right);
          const newTop = Math.min(prevTok.yTop, tok.yTop);
          const newBottom = Math.max(prevTok.yTop + prevTok.h, tok.yBottom);
          prevTok.x = newLeft;
          prevTok.w = newRight - newLeft;
          prevTok.yTop = newTop;
          prevTok.h = newBottom - newTop;
          prevTok.trailingSpace = tok.trailingSpace;
        } else {
          merged.push({
            text: tok.text,
            x: tok.x,
            yTop: tok.yTop,
            w: tok.right - tok.x,
            h: tok.yBottom - tok.yTop,
            trailingSpace: tok.trailingSpace,
          });
        }
      }

      if (merged.length === 0) continue;

      const positionedTokens: PositionedToken[] = merged.map(
        ({ trailingSpace: _ts, ...rest }) => rest
      );
      const text = positionedTokens.map((t) => t.text).join(' ').trim();
      if (!text) continue;

      const segX = Math.min(...positionedTokens.map((t) => t.x));
      const segRight = Math.max(...positionedTokens.map((t) => t.x + t.w));
      const segTop = Math.min(...positionedTokens.map((t) => t.yTop));
      const segBottom = Math.max(...positionedTokens.map((t) => t.yTop + t.h));
      const avgFontH =
        grp.reduce((acc, g) => acc + g.fontH, 0) / Math.max(1, grp.length);
      const avgBaseline =
        grp.reduce((acc, g) => acc + g.baselineY, 0) / Math.max(1, grp.length);
      const boldWeight = grp.filter((g) => g.isBold).length;
      const italicWeight = grp.filter((g) => g.isItalic).length;

      segments.push({
        text,
        tokens: positionedTokens,
        x: segX,
        right: segRight,
        yTop: segTop,
        yBottom: segBottom,
        baselineY: avgBaseline,
        fontH: avgFontH,
        fontCategory: grp[0].fontCategory,
        isBold: boldWeight > grp.length / 2,
        isItalic: italicWeight > grp.length / 2,
      });
    }
  }

  if (segments.length === 0) return [];

  // Determine main body Y bounds (excluding candidate numeric corner lines) so corner page numbers
  // sitting near the bottom or top of this sub-page are recognized accurately.
  const nonNumberSegs = segments.filter((s) => !matchesPageNumberText(s.text));
  const refSegs = nonNumberSegs.length > 0 ? nonNumberSegs : segments;
  const bodyMinY = Math.min(...refSegs.map((s) => s.yTop));
  const bodyMaxY = Math.max(...refSegs.map((s) => s.yBottom));

  for (const seg of segments) {
    if (isCornerPageNumberSegment(seg, subPage, bodyMinY, bodyMaxY)) {
      seg.isPageNumber = true;
    }
  }

  // Order columns INSIDE this sub-page (keeping page numbers excluded from column-gutter splitting
  // so a bottom-center page number never splits a 2-column sub-page prematurely!)
  const bodySegs = segments.filter((s) => !s.isPageNumber);
  const pageNumSegs = segments
    .filter((s) => s.isPageNumber)
    .sort((a, b) => a.yTop - b.yTop || a.x - b.x);

  const orderedBody = orderSegmentsByColumns(
    bodySegs,
    subPage.x,
    subPage.width,
    subPage.id,
    medianFontH
  );

  // Keep top-margin page numbers at the start (tagged) and bottom-margin page numbers at the end
  // of this sub-page so exact layout word boxes stay intact while TTS cleanly skips them.
  const subMidY = subPage.y + subPage.height / 2;
  const topPageNums = tagRegion(
    pageNumSegs.filter((s) => (s.yTop + s.yBottom) / 2 < subMidY),
    `${subPage.id}/pgnumT`,
    subPage.x,
    subPage.width
  );
  const bottomPageNums = tagRegion(
    pageNumSegs.filter((s) => (s.yTop + s.yBottom) / 2 >= subMidY),
    `${subPage.id}/pgnumB`,
    subPage.x,
    subPage.width
  );

  return [...topPageNums, ...orderedBody, ...bottomPageNums];
}

const DEHYPHENATE_SKIP_WORDS = new Set([
  'och',
  'eller',
  'samt',
  'men',
  'and',
  'or',
  'to',
  'e',
  'ed',
  'o',
  'y',
]);

/**
 * Reconstructs 2-up & column-aware paragraphs, headings, corner page-number tags,
 * and exact 1-to-1 PDF bounding geometry from PDF.js text items, preserving
 * de-hyphenation and per-word highlight boxes.
 */
export function extractStructuredParagraphsFromItems(
  items: RawPdfTextItem[],
  docId: string,
  pageNumber: number,
  options?: PdfExtractionOptions
): {
  paragraphs: StudyParagraph[];
  totalCharCount: number;
  pageWidth: number;
  pageHeight: number;
} {
  const pageWidth =
    options?.pageWidth && options.pageWidth > 0 ? options.pageWidth : 595.28;
  const pageHeight =
    options?.pageHeight && options.pageHeight > 0 ? options.pageHeight : 841.89;

  const atomicTokens = extractAtomicTokens(
    items,
    pageWidth,
    pageHeight,
    options
  );
  if (atomicTokens.length === 0) {
    return { paragraphs: [], totalCharCount: 0, pageWidth, pageHeight };
  }

  const medianFontHeight = getMedianFontHeightFromTokens(atomicTokens);
  const aspect = pageWidth / Math.max(1, pageHeight);
  const hint = options?.documentTwoUpHint ?? null;
  const hintMatchesAspect =
    hint !== null && Math.abs(aspect - hint.referenceAspect) <= 0.25;

  const forcedHorizontalSpineX =
    hintMatchesAspect && hint?.mode === 'horizontal'
      ? hint.splitRatio * pageWidth
      : undefined;
  const forcedVerticalSplitY =
    hintMatchesAspect && hint?.mode === 'vertical'
      ? hint.splitRatio * pageHeight
      : undefined;

  let orderedSegments: VisualSegment[] = [];

  // 1. Token-level Side-by-Side 2-Up Horizontal Spread (Left Page -> Right Page)
  const hSpine = detectHorizontalTwoUpSpine(
    atomicTokens,
    pageWidth,
    pageHeight,
    medianFontHeight,
    forcedHorizontalSpineX
  );

  if (hSpine) {
    const bannerTokenSet = new Set<AtomicToken>();
    for (const cl of hSpine.topBannerClusters) {
      for (const t of cl.tokens) bannerTokenSet.add(t);
    }
    for (const cl of hSpine.bottomBannerClusters) {
      for (const t of cl.tokens) bannerTokenSet.add(t);
    }

    const topBannerTokens = hSpine.topBannerClusters.flatMap((c) => c.tokens);
    const bottomBannerTokens = hSpine.bottomBannerClusters.flatMap(
      (c) => c.tokens
    );

    const remainingTokens = atomicTokens.filter((t) => !bannerTokenSet.has(t));
    const leftTokens = remainingTokens.filter(
      (t) => (t.x + t.right) / 2 < hSpine.spineX
    );
    const rightTokens = remainingTokens.filter(
      (t) => (t.x + t.right) / 2 >= hSpine.spineX
    );

    const fullSheetSubPage: SubPageBounds = {
      id: '2upH/sheet',
      x: 0,
      y: 0,
      width: pageWidth,
      height: pageHeight,
      isTwoUpSubPage: false,
    };
    const leftSubPage: SubPageBounds = {
      id: '2upH/L',
      x: 0,
      y: 0,
      width: hSpine.spineX,
      height: pageHeight,
      isTwoUpSubPage: true,
    };
    const rightSubPage: SubPageBounds = {
      id: '2upH/R',
      x: hSpine.spineX,
      y: 0,
      width: pageWidth - hSpine.spineX,
      height: pageHeight,
      isTwoUpSubPage: true,
    };

    orderedSegments = [
      ...buildOrderedSegmentsForSubPage(
        topBannerTokens,
        { ...fullSheetSubPage, id: '2upH/top' },
        medianFontHeight
      ),
      ...buildOrderedSegmentsForSubPage(
        leftTokens,
        leftSubPage,
        medianFontHeight
      ),
      ...buildOrderedSegmentsForSubPage(
        rightTokens,
        rightSubPage,
        medianFontHeight
      ),
      ...buildOrderedSegmentsForSubPage(
        bottomBannerTokens,
        { ...fullSheetSubPage, id: '2upH/bot' },
        medianFontHeight
      ),
    ];
  } else {
    // 2. Token-level Vertically Stacked 2-Up Portrait Spread (Top Page/Slide -> Bottom Page/Slide)
    const vSplit = detectVerticalTwoUpSplit(
      atomicTokens,
      pageWidth,
      pageHeight,
      medianFontHeight,
      forcedVerticalSplitY
    );

    if (vSplit) {
      const topTokens = atomicTokens.filter(
        (t) => (t.yTop + t.yBottom) / 2 < vSplit.splitY
      );
      const bottomTokens = atomicTokens.filter(
        (t) => (t.yTop + t.yBottom) / 2 >= vSplit.splitY
      );

      // Strong vertical split confirms true 2-up sub-pages for corner page-number bounding
      const isStrongTwoUpV =
        vSplit.gapHeight >= Math.max(pageHeight * 0.06, medianFontHeight * 4.2) ||
        forcedVerticalSplitY !== undefined;

      orderedSegments = [
        ...buildOrderedSegmentsForSubPage(
          topTokens,
          {
            id: '2upV/T',
            x: 0,
            y: 0,
            width: pageWidth,
            height: isStrongTwoUpV ? vSplit.splitY : pageHeight,
            isTwoUpSubPage: isStrongTwoUpV,
          },
          medianFontHeight
        ),
        ...buildOrderedSegmentsForSubPage(
          bottomTokens,
          {
            id: '2upV/B',
            x: 0,
            y: isStrongTwoUpV ? vSplit.splitY : 0,
            width: pageWidth,
            height: isStrongTwoUpV ? pageHeight - vSplit.splitY : pageHeight,
            isTwoUpSubPage: isStrongTwoUpV,
          },
          medianFontHeight
        ),
      ];
    } else {
      // 3. Standard single-page / multi-column sheet
      orderedSegments = buildOrderedSegmentsForSubPage(
        atomicTokens,
        {
          id: 'root',
          x: 0,
          y: 0,
          width: pageWidth,
          height: pageHeight,
          isTwoUpSubPage: false,
        },
        medianFontHeight
      );
    }
  }

  if (orderedSegments.length === 0) {
    return { paragraphs: [], totalCharCount: 0, pageWidth, pageHeight };
  }

  const isHeadingSegment = (seg: VisualSegment): boolean => {
    if (seg.isPageNumber) return false;
    return (
      (seg.fontH > medianFontHeight * 1.16 && seg.text.length < 130) ||
      (seg.isBold &&
        seg.text.length < 95 &&
        !/[.!?]$/.test(seg.text) &&
        seg.fontH >= medianFontHeight * 0.98) ||
      (/^(?:\d+(?:\.\d+)*|kapitel\s+\d+|chapter\s+\d+|bilaga\s+[a-z0-9]|section\s+\d+|abstract|introduction|methods|results|discussion|conclusion|references)\b/i.test(
        seg.text
      ) &&
        seg.text.length < 110 &&
        !/[.!?]$/.test(seg.text))
    );
  };

  interface BlockBuilder {
    segments: VisualSegment[];
    isHeading: boolean;
    isPageNumber: boolean;
  }

  const blocks: BlockBuilder[] = [];

  for (const seg of orderedSegments) {
    const segIsPageNum = Boolean(seg.isPageNumber);
    const segIsHeading = isHeadingSegment(seg);
    const currBlock = blocks[blocks.length - 1];

    if (!currBlock || segIsPageNum || currBlock.isPageNumber) {
      blocks.push({
        segments: [seg],
        isHeading: segIsHeading,
        isPageNumber: segIsPageNum,
      });
      continue;
    }

    const prevSeg = currBlock.segments[currBlock.segments.length - 1];
    const sameRegion = prevSeg.regionId === seg.regionId;
    const blockMinX = Math.min(...currBlock.segments.map((s) => s.x));
    const blockCenter =
      currBlock.segments.reduce((acc, s) => acc + (s.x + s.right) / 2, 0) /
      currBlock.segments.length;
    const segCenter = (seg.x + seg.right) / 2;

    const baselineStep = seg.baselineY - prevSeg.baselineY;
    const fontScaleDiff =
      Math.abs(seg.fontH - prevSeg.fontH) / Math.max(1, prevSeg.fontH);

    // Jumping upward strongly indicates switching columns/sub-pages
    const isColumnJump = baselineStep < -prevSeg.fontH * 0.45;
    const isLargeVerticalGap =
      baselineStep > Math.max(prevSeg.fontH, seg.fontH) * 1.72;

    const sameLeftTrack =
      Math.abs(seg.x - blockMinX) <= Math.max(24, prevSeg.fontH * 2.5);
    const sameCenterTrack = Math.abs(segCenter - blockCenter) <= 14;

    const startsListItem =
      /^(?:[•●◦▪▸‣*]|\d{1,3}[.)]|\([a-z0-9]{1,3}\))\s+/i.test(seg.text);

    const activeRegionWidth = prevSeg.regionWidth || pageWidth;
    const shortLineThreshold = activeRegionWidth * 0.42;

    const shouldMerge =
      sameRegion &&
      !isColumnJump &&
      !isLargeVerticalGap &&
      fontScaleDiff <= 0.24 &&
      currBlock.isHeading === segIsHeading &&
      !(currBlock.isHeading && baselineStep > prevSeg.fontH * 1.45) &&
      !startsListItem &&
      (sameLeftTrack || sameCenterTrack) &&
      !(/[.!?:]$/.test(prevSeg.text) &&
        prevSeg.right - prevSeg.x < shortLineThreshold &&
        currBlock.segments.length >= 2);

    if (shouldMerge) {
      currBlock.segments.push(seg);
    } else {
      blocks.push({
        segments: [seg],
        isHeading: segIsHeading,
        isPageNumber: false,
      });
    }
  }

  const finalParagraphs: StudyParagraph[] = [];
  let paraCounter = 1;
  let totalCharCount = 0;

  for (const blk of blocks) {
    const segs = blk.segments;
    const mergedTokens: PositionedToken[] = [];

    for (let si = 0; si < segs.length; si++) {
      const lineTokens = segs[si].tokens.map((t) => ({ ...t }));
      if (lineTokens.length === 0) continue;

      if (mergedTokens.length > 0) {
        const lastTok = mergedTokens[mergedTokens.length - 1];
        const firstNext = lineTokens[0];
        if (
          /[a-zåäöà-öø-ÿA-ZÅÄÖ]-$/.test(lastTok.text) &&
          /^[a-zåäöà-öø-ÿ]/.test(firstNext.text) &&
          !DEHYPHENATE_SKIP_WORDS.has(
            firstNext.text.replace(/[^a-zåäöà-öø-ÿ]/gi, '').toLowerCase()
          )
        ) {
          lastTok.text = `${lastTok.text.slice(0, -1)}${firstNext.text}`;
          lastTok.cont = {
            x: firstNext.x,
            yTop: firstNext.yTop,
            w: firstNext.w,
            h: firstNext.h,
          };
          for (let ti = 1; ti < lineTokens.length; ti++) {
            mergedTokens.push(lineTokens[ti]);
          }
          continue;
        }
      }

      for (const tok of lineTokens) {
        mergedTokens.push(tok);
      }
    }

    const cleanText = mergedTokens
      .map((t) => t.text)
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleanText) continue;

    if (!blk.isPageNumber) {
      totalCharCount += cleanText.length;
    }

    const minX = Math.min(...segs.map((s) => s.x));
    const maxR = Math.max(...segs.map((s) => s.right));
    const minY = Math.min(...segs.map((s) => s.yTop));
    const maxY = Math.max(...segs.map((s) => s.yBottom));
    const avgFontPt =
      segs.reduce((acc, s) => acc + s.fontH, 0) / Math.max(1, segs.length);

    let lineStepSum = 0;
    let lineStepCount = 0;
    for (let i = 1; i < segs.length; i++) {
      const dy = segs[i].baselineY - segs[i - 1].baselineY;
      if (dy > avgFontPt * 0.7 && dy < avgFontPt * 2.5) {
        lineStepSum += dy;
        lineStepCount++;
      }
    }
    const lineHeightRatio =
      lineStepCount > 0
        ? Math.max(1.05, Math.min(2.0, lineStepSum / lineStepCount / avgFontPt))
        : 1.32;

    const blockRegionX = segs[0].regionX ?? 0;
    const blockRegionWidth = segs[0].regionWidth ?? pageWidth;
    const regionMid = blockRegionX + blockRegionWidth / 2;

    let align: PdfBlockLayout['align'] = 'left';
    if (segs.length >= 2) {
      const boxMid = (minX + maxR) / 2;
      const centers = segs.map((s) => (s.x + s.right) / 2);
      const maxCenterDrift = Math.max(
        ...centers.map((c) => Math.abs(c - boxMid))
      );
      const maxLeftDrift = Math.max(...segs.map((s) => Math.abs(s.x - minX)));
      const nonLastRightDrifts = segs
        .slice(0, -1)
        .map((s) => Math.abs(s.right - maxR));
      const maxRightDriftAll = Math.max(
        ...segs.map((s) => Math.abs(s.right - maxR))
      );

      if (
        maxLeftDrift <= 6 &&
        nonLastRightDrifts.every((d) => d <= 6) &&
        segs.length >= 3
      ) {
        align = 'justify';
      } else if (
        maxCenterDrift <= 6 &&
        maxLeftDrift > 8 &&
        Math.abs(boxMid - regionMid) < blockRegionWidth * 0.16
      ) {
        align = 'center';
      } else if (maxRightDriftAll <= 5 && maxLeftDrift > 8) {
        align = 'right';
      }
    } else {
      const segMid = (minX + maxR) / 2;
      const relMinX = minX - blockRegionX;
      const relMaxR = maxR - blockRegionX;
      if (
        segs[0].right - segs[0].x < blockRegionWidth * 0.65 &&
        Math.abs(segMid - regionMid) <= blockRegionWidth * 0.04 &&
        relMinX > blockRegionWidth * 0.16
      ) {
        align = 'center';
      } else if (
        relMinX > blockRegionWidth * 0.58 &&
        relMaxR > blockRegionWidth * 0.8
      ) {
        align = 'right';
      }
    }

    const wordBoxes: PdfWordRect[] = mergedTokens.map((tok) => ({
      xPct: clampPct((tok.x / pageWidth) * 100),
      yPct: clampPct((tok.yTop / pageHeight) * 100),
      wPct: clampPct((tok.w / pageWidth) * 100),
      hPct: clampPct((tok.h / pageHeight) * 100),
      ...(tok.cont
        ? {
            cont: {
              xPct: clampPct((tok.cont.x / pageWidth) * 100),
              yPct: clampPct((tok.cont.yTop / pageHeight) * 100),
              wPct: clampPct((tok.cont.w / pageWidth) * 100),
              hPct: clampPct((tok.cont.h / pageHeight) * 100),
            },
          }
        : {}),
    }));

    const layout: PdfBlockLayout = {
      xPct: clampPct((minX / pageWidth) * 100),
      yPct: clampPct((minY / pageHeight) * 100),
      wPct: clampPct(((maxR - minX) / pageWidth) * 100),
      hPct: clampPct(((maxY - minY) / pageHeight) * 100),
      fontSizePt: Math.round(avgFontPt * 100) / 100,
      lineHeightRatio: Math.round(lineHeightRatio * 100) / 100,
      align,
      fontCategory: segs[0].fontCategory,
      isBold: segs.filter((s) => s.isBold).length > segs.length / 2,
      isItalic: segs.filter((s) => s.isItalic).length > segs.length / 2,
      wordBoxes,
    };

    finalParagraphs.push({
      id: `${docId}-p${pageNumber}-${paraCounter++}`,
      text: cleanText,
      isHeading: blk.isHeading,
      ...(blk.isPageNumber ? { isPageNumber: true } : {}),
      layout,
    });
  }

  return { paragraphs: finalParagraphs, totalCharCount, pageWidth, pageHeight };
}
