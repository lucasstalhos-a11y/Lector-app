import type {
  PdfBlockLayout,
  PdfWordRect,
  StudyParagraph,
} from '../types/study.ts';

/**
 * Increment whenever 2-page layout or page-number detection improves so
 * already-stored PDFs in IndexedDB automatically upgrade on next load.
 */
export const CURRENT_PDF_LAYOUT_VERSION = 8;

/**
 * Returns true if a PDF token contains broken/unmapped font glyphs (Unicode
 * replacement characters, Private Use Area glyphs, or C0 control characters)
 * indicating a missing/corrupt /ToUnicode CMap that should be recovered by OCR.
 */
export function isGarbledPdfToken(text: string): boolean {
  const s = String(text || '');
  if (!s.trim()) return false;
  if (/\uFFFD/.test(s)) return true;
  if (/[\uE000-\uF8FF]/.test(s)) return true;
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(s)) return true;
  if (/\(cid:\d+\)/i.test(s)) return true;
  return false;
}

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
 * Estimates proportional horizontal advance weight (in em units) for a single character
 * so splitting multi-word PDF text items into per-word bounding boxes places the yellow
 * marker accurately over narrow ("ill", "in") and wide ("maximum", "www") words alike.
 */
export function estimateCharAdvanceWeight(
  ch: string,
  fontCategory: 'serif' | 'sans' | 'mono' = 'serif',
  isBold: boolean = false
): number {
  if (!ch) return 0;
  // Combining diacritics & invisible zero-width characters do not advance X
  if (/^[\u0300-\u036f\u00AD\u200B\u200C\u200D\uFEFF]$/.test(ch)) {
    return 0;
  }
  if (fontCategory === 'mono') {
    return 0.6;
  }
  if (/\s/.test(ch)) {
    return 0.28;
  }

  let w = 0.54;
  if (/^[ilIj!|.,:;'`’‘¡·íìîïı]$/.test(ch)) {
    w = 0.28;
  } else if (/^[ftr()[\]{}/\\\-–´¨˜ˆ"”“«»1]$/.test(ch)) {
    w = 0.36;
  } else if (/^[ceszavxyk éèêëáàâäåã?¿*°]$/.test(ch)) {
    w = 0.48;
  } else if (/^[bdghnopquñóòôöõøúùûüç023456789=+<>]$/.test(ch)) {
    w = 0.54;
  } else if (/^[mwæœ\uFB00-\uFB02]$/.test(ch)) {
    w = 0.82;
  } else if (/^[BCEFJLPRSTZÉÈÇ]$/.test(ch)) {
    w = 0.65;
  } else if (/^[ADGHKNOQUVXYÁÀÅÄÖÑÓÚÜ]$/.test(ch)) {
    w = 0.76;
  } else if (/^[MW—%@&ÆŒ\uFB03-\uFB04]$/.test(ch)) {
    w = 0.94;
  }

  return isBold ? w * 1.04 : w;
}

function estimateStringAdvanceWeight(
  str: string,
  fontCategory: 'serif' | 'sans' | 'mono' = 'serif',
  isBold: boolean = false
): number {
  let sum = 0;
  for (const ch of str) {
    sum += estimateCharAdvanceWeight(ch, fontCategory, isBold);
  }
  return sum;
}

const MAX_CANVAS_MEASURE_CACHE = 4000;
const canvasAdvanceCache = new Map<string, number>();
let sharedMeasureCtx:
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D
  | null
  | undefined = undefined;

function getSharedTextMeasureCtx():
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D
  | null {
  if (sharedMeasureCtx !== undefined) return sharedMeasureCtx;
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const oc = new OffscreenCanvas(32, 32);
      const ctx = oc.getContext('2d');
      if (ctx) {
        sharedMeasureCtx = ctx;
        return ctx;
      }
    }
    if (typeof document !== 'undefined') {
      const c = document.createElement('canvas');
      const ctx = c.getContext('2d');
      if (ctx) {
        sharedMeasureCtx = ctx;
        return ctx;
      }
    }
  } catch {
    // Headless / Node environment fallback
  }
  sharedMeasureCtx = null;
  return null;
}

function buildCanvasFontSpec(
  fontCategory: 'serif' | 'sans' | 'mono',
  isBold: boolean,
  isItalic: boolean,
  styleFamily: string
): string {
  const style = isItalic ? 'italic ' : '';
  const weight = isBold ? '700 ' : '400 ';
  const cleanFamily = styleFamily
    .replace(/["';{}]/g, '')
    .trim();
  const fallback =
    fontCategory === 'mono'
      ? '"Courier New", Courier, monospace'
      : fontCategory === 'sans'
        ? 'Helvetica, Arial, sans-serif'
        : '"Times New Roman", Georgia, serif';
  const family =
    cleanFamily && !/^(serif|sans-serif|monospace)$/i.test(cleanFamily)
      ? `"${cleanFamily}", ${fallback}`
      : fallback;
  return `${style}${weight}100px ${family}`;
}

/**
 * Measures a string's true em advance width using a cached browser Canvas 2D
 * font context (capturing actual glyph proportions & kerning pairs), falling
 * back cleanly to empirical character advance weights in headless environments.
 */
function measureStringAdvanceEm(
  str: string,
  fontCategory: 'serif' | 'sans' | 'mono' = 'serif',
  isBold: boolean = false,
  isItalic: boolean = false,
  styleFamily: string = ''
): number {
  if (!str) return 0;
  // Strip combining marks & invisible zero-width chars so they never inflate advance
  const stripped = str.replace(/[\u0300-\u036f\u00AD\u200B\u200C\u200D\uFEFF]/g, '');
  if (!stripped) return 0;

  const ctx = getSharedTextMeasureCtx();
  if (ctx) {
    const fontSpec = buildCanvasFontSpec(
      fontCategory,
      isBold,
      isItalic,
      styleFamily
    );
    const cacheKey = `${fontSpec}::${stripped}`;
    const cached = canvasAdvanceCache.get(cacheKey);
    if (cached !== undefined) return cached;

    try {
      ctx.font = fontSpec;
      const measuredEm = ctx.measureText(stripped).width / 100;
      if (Number.isFinite(measuredEm) && measuredEm > 0) {
        if (canvasAdvanceCache.size >= MAX_CANVAS_MEASURE_CACHE) {
          canvasAdvanceCache.clear();
        }
        canvasAdvanceCache.set(cacheKey, measuredEm);
        return measuredEm;
      }
    } catch {
      // Fall back to empirical table
    }
  }

  return estimateStringAdvanceWeight(stripped, fontCategory, isBold);
}

/**
 * Computes exact per-part horizontal offsets & widths for a PDF text item's
 * whitespace-delimited parts, using real font glyph advance metrics, routing
 * justified-line extra spacing (`Tw`) into inter-word/trailing spaces, and
 * clamping extreme standalone single-word metric outliers.
 */
export function computeProportionalPartSpans(
  parts: string[],
  totalWidth: number,
  fontH: number,
  fontCategory: 'serif' | 'sans' | 'mono',
  isBold: boolean,
  isItalic: boolean = false,
  styleFamily: string = ''
): Array<{ offsetX: number; width: number }> {
  const n = parts.length;
  const spans: Array<{ offsetX: number; width: number }> = new Array(n);
  if (n === 0) return spans;

  const isSpacePart = parts.map((p) => /^\s+$/.test(p));
  const rawWeights = parts.map((p, idx) => {
    if (!p) return 0;
    const w = measureStringAdvanceEm(
      p,
      fontCategory,
      isBold,
      isItalic,
      styleFamily
    );
    return !isSpacePart[idx] && w <= 0 ? 0.15 : w;
  });

  let firstWordIdx = -1;
  let lastWordIdx = -1;
  let wordCount = 0;
  for (let i = 0; i < n; i++) {
    if (parts[i] && !isSpacePart[i]) {
      if (firstWordIdx === -1) firstWordIdx = i;
      lastWordIdx = i;
      wordCount++;
    }
  }

  let inkWeight = 0;
  let edgeSpaceWeight = 0;
  let internalSpaceWeight = 0;
  let internalSpaceCount = 0;
  for (let i = 0; i < n; i++) {
    if (!parts[i]) continue;
    if (!isSpacePart[i]) {
      inkWeight += rawWeights[i];
    } else if (i > firstWordIdx && i < lastWordIdx) {
      internalSpaceWeight += rawWeights[i];
      internalSpaceCount++;
    } else {
      edgeSpaceWeight += rawWeights[i];
    }
  }

  const totalWeight = Math.max(
    0.001,
    inkWeight + edgeSpaceWeight + internalSpaceWeight
  );
  const naturalTotalW = totalWeight * fontH;

  // Case 1: Justified multi-word PDF item where extra `Tw` width belongs in internal spaces
  // Threshold 1.25 avoids misclassifying wide/bold display fonts (1.10-1.22x natural width)
  const isJustifiedMultiWord =
    fontCategory !== 'mono' &&
    wordCount >= 2 &&
    internalSpaceCount >= 1 &&
    internalSpaceWeight > 0 &&
    naturalTotalW > 0 &&
    totalWidth > naturalTotalW * 1.25;

  if (isJustifiedMultiWord) {
    const inkScale = Math.min(1.12, totalWidth / naturalTotalW);
    const allocatedNonInternal = (inkWeight + edgeSpaceWeight) * fontH * inkScale;
    const remainingForInternal = Math.max(
      internalSpaceWeight * fontH,
      totalWidth - allocatedNonInternal
    );

    let cursor = 0;
    for (let i = 0; i < n; i++) {
      const part = parts[i];
      if (!part) {
        spans[i] = { offsetX: cursor, width: 0 };
        continue;
      }
      let w: number;
      if (isSpacePart[i] && i > firstWordIdx && i < lastWordIdx) {
        w = (rawWeights[i] / internalSpaceWeight) * remainingForInternal;
      } else {
        w = rawWeights[i] * fontH * inkScale;
      }
      spans[i] = { offsetX: cursor, width: w };
      cursor += w;
    }

    if (cursor > 0 && Math.abs(cursor - totalWidth) > 0.01) {
      const corr = totalWidth / cursor;
      for (let i = 0; i < n; i++) {
        spans[i].offsetX *= corr;
        spans[i].width *= corr;
      }
    }
    return spans;
  }

  // Case 2: Justified single-word item with trailing/leading space (common in LaTeX/Word/InDesign PDFs
  // where each word is emitted as `"word "` with a stretched justified trailing space!)
  const isJustifiedSingleWordWithSpace =
    fontCategory !== 'mono' &&
    wordCount === 1 &&
    edgeSpaceWeight > 0 &&
    naturalTotalW > 0 &&
    totalWidth > naturalTotalW * 1.22;

  if (isJustifiedSingleWordWithSpace) {
    const inkScale = Math.min(1.06, totalWidth / naturalTotalW);
    const wordW = Math.min(totalWidth * 0.92, inkWeight * fontH * inkScale);
    const remainingForEdge = Math.max(0, totalWidth - wordW);

    let cursor = 0;
    for (let i = 0; i < n; i++) {
      const part = parts[i];
      if (!part) {
        spans[i] = { offsetX: cursor, width: 0 };
        continue;
      }
      const w = isSpacePart[i]
        ? (rawWeights[i] / edgeSpaceWeight) * remainingForEdge
        : wordW;
      spans[i] = { offsetX: cursor, width: w };
      cursor += w;
    }
    return spans;
  }

  // Case 3: Standalone single-word item with no spaces — guard against broken PDF font `/W` tables
  // that report wildly inflated sidebearings or collapsed italic glyph advances
  if (
    wordCount === 1 &&
    edgeSpaceWeight === 0 &&
    internalSpaceWeight === 0 &&
    fontCategory !== 'mono' &&
    firstWordIdx >= 0 &&
    naturalTotalW > 0
  ) {
    const wordStr = parts[firstWordIdx];
    const isAllCaps =
      wordStr.length >= 3 &&
      wordStr === wordStr.toUpperCase() &&
      /[A-ZÅÄÖÉÈÑ]/.test(wordStr);
    let fittedW = totalWidth;
    if (!isAllCaps && wordStr.length >= 2 && totalWidth > naturalTotalW * 1.55) {
      // Softly trim extreme phantom sidebearing/column-gap bloat
      fittedW = Math.min(totalWidth, naturalTotalW * 1.35);
    } else if (totalWidth < naturalTotalW * 0.62) {
      // Gently expand severely under-reported italic/subset font boxes
      fittedW = Math.max(totalWidth, naturalTotalW * 0.78);
    }
    for (let i = 0; i < n; i++) {
      spans[i] =
        i === firstWordIdx
          ? { offsetX: 0, width: fittedW }
          : { offsetX: 0, width: 0 };
    }
    return spans;
  }

  // Standard proportional scaling across glyphs and spaces (exact fit for normal/condensed/expanded/mono)
  let cursor = 0;
  for (let i = 0; i < n; i++) {
    const w = parts[i] ? (rawWeights[i] / totalWeight) * totalWidth : 0;
    spans[i] = { offsetX: cursor, width: w };
    cursor += w;
  }
  return spans;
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

  // 5. Lowercase/uppercase Roman front-matter page numerals (i..xcix, excluding ambiguous capital "I"
  //    and excluding punctuated prose fragments like "vi," or "¿vi?")
  if (!/[¿¡?!,;:]/u.test(text)) {
    const romanCore = text.replace(/^[-–—·•|[\]()\s]+|[-–—·•|[\]()\s.]+$/g, '');
    if (
      romanCore.length >= 1 &&
      romanCore.length <= 7 &&
      romanCore !== 'I' &&
      /^(?:x{0,3}(?:ix|iv|v?i{0,3})|l?x{0,3}(?:ix|iv|v?i{0,3}))$/i.test(
        romanCore
      )
    ) {
      return true;
    }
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

  if (wPct > 24 || hPct > 4.8) return false;

  // Guard short ambiguous Roman numerals (e.g. Spanish "vi" = "I saw", "v", "i", "x", "li")
  // so real prose fragments at the bottom of a paragraph are never dropped.
  const cleanCore = para.text.replace(/[^a-zA-Z0-9]/g, '');
  const isAmbiguousRomanWord = /^[ivxl]{1,2}$/i.test(cleanCore);
  if (isAmbiguousRomanWord && /[.,;:!?¿¡]$/.test(para.text.trim())) {
    return false;
  }

  // Bottom margin (outer corners, inner 2-up corners near 50%, or bottom center)
  if (centerY >= 84) {
    if (isAmbiguousRomanWord && centerY < 90) return false;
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
    if (isAmbiguousRomanWord && centerY > 7) return false;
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

  // Guard: short ambiguous Roman numerals ("i", "v", "x", "vi", "li", etc. — e.g. Spanish "vi" = "I saw")
  // only count as page numbers when deeply isolated in the page margin outside the main body
  const cleanCore = seg.text.replace(/[^a-zA-Z0-9]/g, '');
  const isAmbiguousRomanWord = /^[ivxl]{1,2}$/i.test(cleanCore);

  // 1. Bottom corners of this page / sub-page (bottom-left or bottom-right)
  const inBottomCornerBand = relCenterY >= 0.80;
  const inLeftOrRightCorner = relLeft <= 0.25 || relRight >= 0.75;
  const nearOrBelowBodyBottom =
    seg.yTop >= bodyMaxY - seg.fontH * 1.15 || relCenterY >= 0.87;

  if (inBottomCornerBand && inLeftOrRightCorner && nearOrBelowBodyBottom) {
    if (isAmbiguousRomanWord) {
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
    if (isAmbiguousRomanWord) {
      return relCenterY >= 0.88 && seg.yTop >= bodyMaxY + seg.fontH * 0.6;
    }
    return true;
  }

  // 3. Top outer corners (running header page numbers common in academic books & 2-up spreads)
  const inTopCornerBand = relCenterY <= 0.12;
  const inTopCornerX = relLeft <= 0.22 || relRight >= 0.78;
  const nearOrAboveBodyTop =
    seg.yBottom <= bodyMinY + seg.fontH * 0.8 || relCenterY <= 0.08;

  if (
    inTopCornerBand &&
    inTopCornerX &&
    nearOrAboveBodyTop &&
    !isAmbiguousRomanWord
  ) {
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
    styleFamily: string;
    isBold: boolean;
    isItalic: boolean;
    isVerticalRotated: boolean;
  }

  const rawNorm: RawNorm[] = [];

  const viewportScale = m ? Math.hypot(m[0] || 0, m[1] || 0) || 1 : 1;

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

    const rawVx = ctm[4];
    const vy = ctm[5];
    // Only treat truly ~90°/270° rotated glyphs as vertical (never tilted/skewed scans)
    const isVerticalRotated = Math.abs(ctm[1]) > Math.abs(ctm[0]) * 2.0;

    const scaleY = Math.hypot(ctm[2] || 0, ctm[3] || 0);
    const scaleX = Math.hypot(ctm[0] || 0, ctm[1] || 0);
    const scaledItemH =
      typeof item.height === 'number' && item.height > 0
        ? item.height * viewportScale
        : 0;
    const fontH = Math.max(
      4.5,
      Math.abs(
        scaledItemH > 0
          ? scaledItemH
          : scaleY > 0
            ? scaleY
            : scaleX > 0
              ? scaleX
              : 11
      )
    );

    // Only trust item.width when strictly positive; rotated/OCR PDFs sometimes emit width=0
    const rawW =
      typeof item.width === 'number' && item.width > 0
        ? item.width * viewportScale
        : 0;
    const estWidth =
      rawW > 0 ? rawW : Math.max(fontH * 0.45, rawStr.length * fontH * 0.48);

    // If horizontal text has a negative X-advance (180° flipped / mirrored CTM), shift origin left
    const vx =
      !isVerticalRotated && ctm[0] < -0.5 ? rawVx - estWidth : rawVx;

    const fontName = String(item.fontName || '');
    const styleFamily = String(
      options?.styles?.[fontName]?.fontFamily || ''
    );
    const fontInfo = classifyFont(fontName, styleFamily);

    rawNorm.push({
      str: rawStr,
      vx,
      baselineY: vy,
      yTop: vy - fontH * 0.84,
      width: estWidth,
      fontH,
      fontCategory: fontInfo.fontCategory,
      styleFamily,
      isBold: fontInfo.isBold,
      isItalic: fontInfo.isItalic,
      isVerticalRotated,
    });
  }

  // Only drop narrow 90°/270° outer-edge margin stamps (e.g. arXiv vertical sidebars)
  // when upright horizontal prose is the overwhelming majority (>= 80% of characters).
  // Never discard vertical/rotated body text just because a single page number is horizontal.
  const horizontalItems = rawNorm.filter((it) => !it.isVerticalRotated);
  const verticalItems = rawNorm.filter((it) => it.isVerticalRotated);
  let workingItems: RawNorm[] = rawNorm;
  if (horizontalItems.length > 0 && verticalItems.length > 0) {
    const horizChars = horizontalItems.reduce(
      (sum, it) => sum + it.str.trim().length,
      0
    );
    const vertChars = verticalItems.reduce(
      (sum, it) => sum + it.str.trim().length,
      0
    );
    const totalChars = Math.max(1, horizChars + vertChars);
    if (horizChars / totalChars >= 0.8) {
      workingItems = rawNorm.filter((it) => {
        if (!it.isVerticalRotated) return true;
        const inOuterEdgeMargin =
          it.vx < pageWidth * 0.08 || it.vx > pageWidth * 0.92;
        return !inOuterEdgeMargin;
      });
    }
  }

  const tokens: AtomicToken[] = [];
  for (let itemIdx = 0; itemIdx < workingItems.length; itemIdx++) {
    const it = workingItems[itemIdx];
    const s = it.str;
    const startsWithSpace = /^\s/.test(s);
    const endsWithSpace = /\s$/.test(s);
    const parts = s.split(/(\s+)/);
    const partSpans = computeProportionalPartSpans(
      parts,
      it.width,
      it.fontH,
      it.fontCategory,
      it.isBold,
      it.isItalic,
      it.styleFamily
    );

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
      if (/^\s+$/.test(part)) {
        prevWhitespaceLen = part.length;
      } else {
        const span = partSpans[pi];
        const x = it.vx + span.offsetX;
        const w = Math.max(1.8, span.width);
        const h = it.fontH * 1.12;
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
    }
  }

  // Filter out completely off-canvas phantom OCR artifacts far outside page bounds,
  // while never dropping real content on PDFs with unusual CropBox offsets.
  const inBounds = tokens.filter(
    (t) =>
      t.right > -pageWidth * 0.15 &&
      t.x < pageWidth * 1.15 &&
      t.yBottom > -pageHeight * 0.15 &&
      t.yTop < pageHeight * 1.15
  );
  return inBounds.length >= Math.ceil(tokens.length * 0.5) ? inBounds : tokens;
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
      // Allow slight inline baseline variation (superscripts, small caps, OCR jitter)
      // while staying strictly below half a line height so adjacent lines never merge.
      const tol = Math.max(
        2.8,
        Math.min(medianFontH * 0.46, Math.max(medianFontH, tok.fontH) * 0.46)
      );
      if (Math.abs(tok.baselineY - last.baselineY) <= tol) {
        const n = last.tokens.length;
        last.baselineY = (last.baselineY * n + tok.baselineY) / (n + 1);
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

interface TableColumnTrack {
  minX: number;
  maxRight: number;
  segs: VisualSegment[];
}

function clusterSegmentsIntoPhysicalRows(
  segs: VisualSegment[],
  medianFontH: number
): VisualSegment[][] {
  if (segs.length === 0) return [];
  const sorted = [...segs].sort((a, b) => a.yTop - b.yTop || a.x - b.x);
  const yTol = Math.max(3.5, medianFontH * 0.58);
  const rows: { yTop: number; yBottom: number; segs: VisualSegment[] }[] = [];

  for (const seg of sorted) {
    let matchedRow: (typeof rows)[number] | null = null;
    for (let i = rows.length - 1; i >= Math.max(0, rows.length - 4); i--) {
      const r = rows[i];
      const topDiff = Math.abs(seg.yTop - r.yTop);
      const overlap =
        Math.min(seg.yBottom, r.yBottom) - Math.max(seg.yTop, r.yTop);
      const minH = Math.max(1, Math.min(seg.fontH, r.yBottom - r.yTop));
      if (topDiff <= yTol || overlap >= minH * 0.45) {
        matchedRow = r;
        break;
      }
    }
    if (matchedRow) {
      matchedRow.segs.push(seg);
      matchedRow.yTop = Math.min(matchedRow.yTop, seg.yTop);
      matchedRow.yBottom = Math.max(matchedRow.yBottom, seg.yBottom);
    } else {
      rows.push({ yTop: seg.yTop, yBottom: seg.yBottom, segs: [seg] });
    }
  }

  return rows.map((r) => r.segs.sort((a, b) => a.x - b.x));
}

function discoverTableColumnTracks(
  segs: VisualSegment[],
  medianFontH: number
): TableColumnTrack[] {
  if (segs.length === 0) return [];
  const sortedByX = [...segs].sort((a, b) => a.x - b.x || a.right - b.right);
  const mergeGap = Math.max(5.5, medianFontH * 0.72);
  const tracks: TableColumnTrack[] = [];

  for (const seg of sortedByX) {
    const last = tracks[tracks.length - 1];
    if (last && seg.x <= last.maxRight + mergeGap) {
      last.minX = Math.min(last.minX, seg.x);
      last.maxRight = Math.max(last.maxRight, seg.right);
      last.segs.push(seg);
    } else {
      tracks.push({
        minX: seg.x,
        maxRight: seg.right,
        segs: [seg],
      });
    }
  }

  return tracks;
}

function isTabularValueLikeText(text: string): boolean {
  const s = (text || '').trim();
  if (!s) return false;
  if (
    /^[$€£¥+\-±<>≤≥~≈(]?\d[\d.,\s/–—-]*[)%°a-zA-Z]*$/.test(s) ||
    /\d+(?:[.,]\d+)?\s*(?:%|mmHg|kPa|mg|µg|ug|kg|g|ml|mL|dL|L|cm|mm|km|ms|Hz|kHz|kcal|kJ|°C|°F|mol|mmol|mEq|bpm|yr|yrs|years?|mo|months?|days?|hrs?|h|min|s)\b/i.test(
      s
    ) ||
    /^(?:p\s*[<=>≤≥]\s*0?[.,]\d+|n\s*=\s*\d+|r\s*=\s*[-+]?0?[.,]\d+|N\/A|n\/a|NA|—|–|-|\+|\+\/-|±|Yes|No|Ja|Nej|S[ií]|True|False)$/i.test(
      s
    )
  ) {
    return true;
  }
  const tokens = s.split(/\s+/);
  if (tokens.length <= 4 && (s.match(/\d+/g) || []).length >= 2) {
    return true;
  }
  return false;
}

function evaluateTableBand(
  band: VisualSegment[],
  above: VisualSegment[],
  regionWidth: number,
  medianFontH: number
): { isTable: boolean; tracks: TableColumnTrack[] } {
  const physicalRows = clusterSegmentsIntoPhysicalRows(band, medianFontH);
  if (physicalRows.length < 2) {
    return { isTable: false, tracks: [] };
  }

  const multiCellRows = physicalRows.filter((r) => r.length >= 2);
  if (multiCellRows.length < 2) {
    return { isTable: false, tracks: [] };
  }

  const tracks = discoverTableColumnTracks(
    multiCellRows.flat(),
    medianFontH
  );
  if (tracks.length < 2) {
    return { isTable: false, tracks: [] };
  }

  // Check if a Table / Tabell / Tabla / Tabella caption sits right above this band
  const bandTopY = Math.min(...band.map((s) => s.yTop));
  let hasTableCaptionAbove = false;
  for (let i = above.length - 1; i >= Math.max(0, above.length - 3); i--) {
    const prev = above[i];
    if (bandTopY - prev.yBottom > medianFontH * 6) break;
    if (
      /^(?:table|tabell|tabla|tabella|tab\.)\s*(?:\d+|[A-Z]\d*)\b/i.test(
        prev.text.trim()
      )
    ) {
      hasTableCaptionAbove = true;
      break;
    }
  }

  const totalTokens = band.reduce((acc, s) => acc + s.tokens.length, 0);
  const avgTokensPerSeg = totalTokens / Math.max(1, band.length);
  const pairedRowRatio = multiCellRows.length / physicalRows.length;

  let maxColNumericRatio = 0;
  let proseWrapPairs = 0;
  let totalConsecutivePairs = 0;

  for (const track of tracks) {
    const colSegs = [...track.segs].sort((a, b) => a.yTop - b.yTop);
    const numCount = colSegs.filter((s) => isTabularValueLikeText(s.text)).length;
    const numRatio = numCount / Math.max(1, colSegs.length);
    if (numRatio > maxColNumericRatio) {
      maxColNumericRatio = numRatio;
    }

    for (let i = 0; i < colSegs.length - 1; i++) {
      const a = colSegs[i];
      const b = colSegs[i + 1];
      const step = b.baselineY - a.baselineY;
      if (step <= 0) continue;
      totalConsecutivePairs++;
      const aW = a.right - a.x;
      const continuesSentence =
        !/[.!?:;]$/.test(a.text.trim()) &&
        (a.text.trim().endsWith('-') || /^[a-zåäöà-öø-ÿ]/.test(b.text.trim()));
      if (
        step <= Math.max(a.fontH, b.fontH) * 1.58 &&
        continuesSentence &&
        a.tokens.length >= 4 &&
        aW >= regionWidth * 0.24
      ) {
        proseWrapPairs++;
      }
    }
  }

  const proseWrapRatio =
    totalConsecutivePairs > 0 ? proseWrapPairs / totalConsecutivePairs : 0;

  const firstMultiRow = multiCellRows[0];
  const restMultiSegs = multiCellRows.slice(1).flat();
  const hasBoldHeaderRow =
    firstMultiRow.length >= 2 &&
    firstMultiRow.every((s) => s.isBold) &&
    restMultiSegs.some((s) => !s.isBold);

  // 3+ column aligned grid inside a single sub-page -> table unless clearly 3-column wrapped prose
  if (tracks.length >= 3) {
    const looksLikeThreeColProse =
      proseWrapRatio >= 0.35 &&
      maxColNumericRatio < 0.2 &&
      avgTokensPerSeg > 4.5 &&
      !hasTableCaptionAbove &&
      !hasBoldHeaderRow;
    return { isTable: !looksLikeThreeColProse, tracks };
  }

  // 2-column grid: carefully separate 2-column tables from 2-column academic prose
  const col0W = tracks[0].maxRight - tracks[0].minX;
  const col1W = tracks[1].maxRight - tracks[1].minX;
  const col0AvgTok =
    tracks[0].segs.reduce((a, s) => a + s.tokens.length, 0) /
    Math.max(1, tracks[0].segs.length);
  const col1AvgTok =
    tracks[1].segs.reduce((a, s) => a + s.tokens.length, 0) /
    Math.max(1, tracks[1].segs.length);

  // Asymmetric 2-column table (e.g. narrow Label/Key column + wide Description column)
  const asymmetricKeyValTable =
    ((col0W < regionWidth * 0.28 &&
      col0AvgTok <= 3.2 &&
      col1W > regionWidth * 0.36) ||
      (col1W < regionWidth * 0.28 &&
        col1AvgTok <= 3.2 &&
        col0W > regionWidth * 0.36)) &&
    pairedRowRatio >= 0.45;

  if (
    proseWrapRatio >= 0.26 &&
    maxColNumericRatio < 0.35 &&
    !asymmetricKeyValTable &&
    !hasTableCaptionAbove
  ) {
    return { isTable: false, tracks };
  }

  const isTwoColTable =
    (hasTableCaptionAbove && pairedRowRatio >= 0.5) ||
    (maxColNumericRatio >= 0.45 && pairedRowRatio >= 0.55) ||
    asymmetricKeyValTable ||
    (hasBoldHeaderRow &&
      pairedRowRatio >= 0.65 &&
      avgTokensPerSeg <= 4.4 &&
      proseWrapRatio < 0.16) ||
    (avgTokensPerSeg <= 3.2 &&
      pairedRowRatio >= 0.7 &&
      proseWrapRatio < 0.12);

  return { isTable: isTwoColTable, tracks };
}

function assignSegmentToTrack(
  seg: VisualSegment,
  tracks: TableColumnTrack[]
): number {
  const overlapping: number[] = [];
  for (let c = 0; c < tracks.length; c++) {
    const tr = tracks[c];
    const ov = Math.min(seg.right, tr.maxRight) - Math.max(seg.x, tr.minX);
    if (ov > 1) {
      overlapping.push(c);
    }
  }
  if (overlapping.length >= 2) {
    // Spans multiple columns (e.g. full-width group subheader row inside the table)
    return -1;
  }
  if (overlapping.length === 1) {
    return overlapping[0];
  }
  // Nearest column center fallback
  const segMid = (seg.x + seg.right) / 2;
  let bestIdx = 0;
  let bestDist = Infinity;
  for (let c = 0; c < tracks.length; c++) {
    const trMid = (tracks[c].minX + tracks[c].maxRight) / 2;
    const d = Math.abs(segMid - trMid);
    if (d < bestDist) {
      bestDist = d;
      bestIdx = c;
    }
  }
  return bestIdx;
}

/**
 * Orders a detected table band in natural row-by-row, left-to-right reading order,
 * grouping multi-line wrapped cells inside their logical row and assigning unique
 * per-cell `regionId`s so adjacent columns or rows never accidentally merge.
 */
function orderTableBandRowMajor(
  band: VisualSegment[],
  tracks: TableColumnTrack[],
  regionId: string,
  medianFontH: number
): VisualSegment[] {
  const physicalRows = clusterSegmentsIntoPhysicalRows(band, medianFontH);

  interface LogicalTableRow {
    isSpanning: boolean;
    spanningSegs: VisualSegment[];
    cells: Map<number, VisualSegment[]>;
    lastYBottom: number;
    lastBaselineByCol: Map<number, number>;
    primaryColCount: number;
  }

  const logicalRows: LogicalTableRow[] = [];

  for (const physRow of physicalRows) {
    const assigned = physRow.map((seg) => ({
      seg,
      colIdx: assignSegmentToTrack(seg, tracks),
    }));

    const isSpanningRow =
      assigned.length === 1 && assigned[0].colIdx === -1;
    const rowYTop = Math.min(...physRow.map((s) => s.yTop));
    const rowYBottom = Math.max(...physRow.map((s) => s.yBottom));

    const prevRow = logicalRows[logicalRows.length - 1];
    let isContinuationOfPrevRow = false;

    if (!isSpanningRow && prevRow && !prevRow.isSpanning) {
      const hasCol0 = assigned.some((a) => a.colIdx === 0);
      const prevHasCol0 = prevRow.cells.has(0);
      const allColsExistInPrev = assigned.every(
        (a) => a.colIdx >= 0 && prevRow.cells.has(a.colIdx)
      );

      // Compute tightest baseline step from the matching column(s) in prevRow
      let minColBaselineStep = Infinity;
      for (const a of assigned) {
        const prevBase = prevRow.lastBaselineByCol.get(a.colIdx);
        if (prevBase !== undefined) {
          minColBaselineStep = Math.min(
            minColBaselineStep,
            a.seg.baselineY - prevBase
          );
        }
      }
      const verticalGap = rowYTop - prevRow.lastYBottom;
      const tightLeading =
        minColBaselineStep <= medianFontH * 1.62 ||
        verticalGap <= medianFontH * 0.62;

      if (allColsExistInPrev && tightLeading) {
        if (!hasCol0 && prevHasCol0) {
          // Col 0 is empty while a descriptive column wrapped onto the next line
          isContinuationOfPrevRow = true;
        } else if (
          hasCol0 &&
          assigned.length < prevRow.primaryColCount &&
          minColBaselineStep <= medianFontH * 1.45
        ) {
          // Col 0 itself wrapped tightly onto a second line (e.g. lowercase continuation)
          // while data columns stayed single-line
          const col0Item = assigned.find((a) => a.colIdx === 0);
          const prevCol0Segs = prevRow.cells.get(0);
          const prevCol0Last = prevCol0Segs?.[prevCol0Segs.length - 1];
          if (
            col0Item &&
            prevCol0Last &&
            (/^[a-zåäöà-öø-ÿ(]/.test(col0Item.seg.text.trim()) ||
              /[-,/]$/.test(prevCol0Last.text.trim()))
          ) {
            isContinuationOfPrevRow = true;
          }
        }
      }
    }

    if (isContinuationOfPrevRow && prevRow) {
      for (const a of assigned) {
        const list = prevRow.cells.get(a.colIdx);
        if (list) {
          list.push(a.seg);
        } else {
          prevRow.cells.set(a.colIdx, [a.seg]);
        }
        prevRow.lastBaselineByCol.set(a.colIdx, a.seg.baselineY);
      }
      prevRow.lastYBottom = Math.max(prevRow.lastYBottom, rowYBottom);
    } else if (isSpanningRow) {
      logicalRows.push({
        isSpanning: true,
        spanningSegs: physRow,
        cells: new Map(),
        lastYBottom: rowYBottom,
        lastBaselineByCol: new Map(),
        primaryColCount: 1,
      });
    } else {
      const cells = new Map<number, VisualSegment[]>();
      const lastBaselineByCol = new Map<number, number>();
      for (const a of assigned) {
        const col = a.colIdx >= 0 ? a.colIdx : 0;
        const existing = cells.get(col);
        if (existing) existing.push(a.seg);
        else cells.set(col, [a.seg]);
        lastBaselineByCol.set(col, a.seg.baselineY);
      }
      logicalRows.push({
        isSpanning: false,
        spanningSegs: [],
        cells,
        lastYBottom: rowYBottom,
        lastBaselineByCol,
        primaryColCount: cells.size,
      });
    }
  }

  const ordered: VisualSegment[] = [];
  for (let r = 0; r < logicalRows.length; r++) {
    const row = logicalRows[r];
    if (row.isSpanning) {
      const minX = Math.min(...row.spanningSegs.map((s) => s.x));
      const maxR = Math.max(...row.spanningSegs.map((s) => s.right));
      ordered.push(
        ...tagRegion(
          row.spanningSegs,
          `${regionId}/tbl-r${r}-span`,
          minX,
          Math.max(20, maxR - minX)
        )
      );
      continue;
    }

    for (let c = 0; c < tracks.length; c++) {
      const cellSegs = row.cells.get(c);
      if (!cellSegs || cellSegs.length === 0) continue;
      cellSegs.sort((a, b) => a.yTop - b.yTop || a.x - b.x);
      const tr = tracks[c];
      ordered.push(
        ...tagRegion(
          cellSegs,
          `${regionId}/tbl-r${r}-c${c}`,
          tr.minX,
          Math.max(20, tr.maxRight - tr.minX)
        )
      );
    }
  }

  return ordered;
}

/**
 * Recursively orders visual line segments using X-Y column-gutter detection so multi-column
 * academic papers and 2-column sub-pages follow true visual reading order
 * (Column 1 top-to-bottom, then Column 2 top-to-bottom), while embedded tables follow
 * natural row-by-row, left-to-right cell reading order.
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

  const candidates = collectGutterCandidates(byY, minX, maxX, 0.16, 0.84);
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
        verticalOverlap > 0 &&
        (hasProseWidth ||
          Math.abs(leftTop - rightTop) <= Math.max(6, medianFontH * 0.75)));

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
    const fallbackTable = evaluateTableBand(byY, [], regionWidth, medianFontH);
    if (fallbackTable.isTable) {
      return orderTableBandRowMajor(
        byY,
        fallbackTable.tracks,
        regionId,
        medianFontH
      );
    }
    return tagRegion(byY, regionId, regionX, regionWidth);
  }

  const resolvedSplit: ColumnSplit = bestSplit;
  const above = byY.slice(0, resolvedSplit.bandStartIdx);
  const band = byY.slice(
    resolvedSplit.bandStartIdx,
    resolvedSplit.bandEndIdx + 1
  );
  const below = byY.slice(resolvedSplit.bandEndIdx + 1);

  // If this multi-column band is a structured table, read strictly row-by-row, left-to-right
  // instead of splitting into column-by-column reading order.
  const tableCheck = evaluateTableBand(band, above, regionWidth, medianFontH);
  if (tableCheck.isTable) {
    return [
      ...orderSegmentsByColumns(
        above,
        regionX,
        regionWidth,
        `${regionId}/top`,
        medianFontH
      ),
      ...orderTableBandRowMajor(
        band,
        tableCheck.tracks,
        `${regionId}/table`,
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

  // Exhaustive midpoint partition guarantees no segment in `band` can ever be dropped
  const leftCol: VisualSegment[] = [];
  const rightCol: VisualSegment[] = [];
  for (const s of band) {
    if ((s.x + s.right) / 2 < resolvedSplit.gutterX) {
      leftCol.push(s);
    } else {
      rightCol.push(s);
    }
  }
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
          maxFont * 1.85,
          Math.min(18, minFont * 2.1)
        );
        if (!sameItemSingleSpace && gap > gapThreshold) {
          groups.push([tok]);
          continue;
        }
      }
      if (!prevGroup) groups.push([tok]);
      else prevGroup.push(tok);
    }

    const SPACING_ACCENT_TO_COMBINING: Record<string, string> = {
      '\u00B4': '\u0301', // ´ acute
      '\u0060': '\u0300', // ` grave
      '\u00A8': '\u0308', // ¨ diaeresis
      '\u02DC': '\u0303', // ˜ tilde
      '\u02C6': '\u0302', // ˆ circumflex
      '\u00B8': '\u0327', // ¸ cedilla
    };

    for (const grp of groups) {
      const merged: (PositionedToken & {
        trailingSpace: boolean;
        baselineY: number;
        pendingAccent?: string;
      })[] = [];

      for (const tok of grp) {
        const prevTok = merged[merged.length - 1];

        // Deduplicate fake-bold overprints where a PDF stamps identical text twice at ~same (x,y)
        if (
          prevTok &&
          prevTok.text === tok.text &&
          Math.abs(tok.x - prevTok.x) <= tok.fontH * 0.35 &&
          Math.abs(tok.baselineY - prevTok.baselineY) <= tok.fontH * 0.35
        ) {
          continue;
        }

        const kerningGap = prevTok ? tok.x - (prevTok.x + prevTok.w) : 999;

        // Handle legacy Type1 spacing accents placed BEFORE or AFTER the base vowel
        const spacingComb =
          tok.text.length === 1
            ? SPACING_ACCENT_TO_COMBINING[tok.text]
            : undefined;
        const isCombiningMark =
          /^[\u0300-\u036f]+$/.test(tok.text) || Boolean(spacingComb);
        const accentPayload = spacingComb || tok.text;

        // If previous token was a standalone leading spacing accent overlapping this base letter (e.g. "´" + "el" -> "él")
        if (
          prevTok?.pendingAccent &&
          kerningGap < tok.fontH * 0.35 &&
          kerningGap > -tok.fontH * 1.35 &&
          /^[a-zA-Z]/.test(tok.text)
        ) {
          const composedFirst = (tok.text[0] + prevTok.pendingAccent).normalize(
            'NFC'
          );
          prevTok.text = composedFirst + tok.text.slice(1);
          prevTok.pendingAccent = undefined;
          const newLeft = Math.min(prevTok.x, tok.x);
          const newRight = Math.max(prevTok.x + prevTok.w, tok.right);
          const newTop = Math.min(prevTok.yTop, tok.yTop);
          const newBottom = Math.max(prevTok.yTop + prevTok.h, tok.yBottom);
          prevTok.x = newLeft;
          prevTok.w = newRight - newLeft;
          prevTok.yTop = newTop;
          prevTok.h = newBottom - newTop;
          prevTok.trailingSpace = tok.trailingSpace;
          continue;
        }

        const isPunctOrLigatureJoin =
          prevTok &&
          (/^[.,;:!?'"’”)\]}]+$/.test(tok.text) ||
            /^[('"‘“\[{\-–—]$/.test(prevTok.text) ||
            /^(?:fi|fl|ff|ffi|ffl|[A-Z])$/.test(prevTok.text));
        const kerningLimit = isPunctOrLigatureJoin
          ? tok.fontH * 0.12
          : tok.fontH * 0.085;

        const shouldKerningMerge =
          prevTok &&
          ((isCombiningMark &&
            kerningGap < tok.fontH * 0.25 &&
            kerningGap > -tok.fontH * 1.35) ||
            (!prevTok.trailingSpace &&
              !tok.leadingSpace &&
              kerningGap < kerningLimit &&
              kerningGap > -tok.fontH * 0.55));

        if (shouldKerningMerge && prevTok) {
          prevTok.text = (
            prevTok.text + (isCombiningMark ? accentPayload : tok.text)
          ).normalize('NFC');
          prevTok.pendingAccent = undefined;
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
            baselineY: tok.baselineY,
            pendingAccent: spacingComb,
          });
        }
      }

      if (merged.length === 0) continue;

      // Trim any minor horizontal overlap between adjacent word boxes on the same line
      // so the yellow word marker never bleeds onto the neighboring word.
      for (let mi = 0; mi < merged.length - 1; mi++) {
        const curr = merged[mi];
        const next = merged[mi + 1];
        const currRight = curr.x + curr.w;
        if (currRight > next.x && next.x > curr.x + 1.5) {
          const mid = (currRight + next.x) / 2;
          const nextRight = next.x + next.w;
          curr.w = Math.max(1.8, mid - curr.x);
          const newNextX = Math.max(curr.x + curr.w, mid);
          if (nextRight - newNextX >= 1.8) {
            next.x = newNextX;
            next.w = nextRight - newNextX;
          }
        }
      }

      const positionedTokens: PositionedToken[] = merged.map(
        ({
          trailingSpace: _ts,
          baselineY: _by,
          pendingAccent: _pa,
          ...rest
        }) => rest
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

    // Enforce a strict 1-to-1 invariant between whitespace-delimited tokens in `cleanText`
    // and `wordBoxes` so no trailing word is ever dropped during exact-PDF rendering or TTS.
    const normalizedTokens: PositionedToken[] = [];
    for (const tok of mergedTokens) {
      const cleaned = tok.text
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
        .trim();
      if (!cleaned) continue;
      if (/\s/.test(cleaned)) {
        const rawParts = cleaned.split(/(\s+)/);
        const subSpans = computeProportionalPartSpans(
          rawParts,
          tok.w,
          Math.max(5, tok.h / 1.12),
          segs[0]?.fontCategory || 'serif',
          Boolean(segs[0]?.isBold),
          Boolean(segs[0]?.isItalic)
        );
        const nonSpaceIndices: number[] = [];
        for (let spi = 0; spi < rawParts.length; spi++) {
          if (rawParts[spi] && !/^\s+$/.test(rawParts[spi])) {
            nonSpaceIndices.push(spi);
          }
        }
        const lastNonSpace = nonSpaceIndices[nonSpaceIndices.length - 1] ?? -1;
        for (const spi of nonSpaceIndices) {
          const sp = rawParts[spi];
          const span = subSpans[spi];
          normalizedTokens.push({
            text: sp,
            x: tok.x + span.offsetX,
            yTop: tok.yTop,
            w: Math.max(1.8, span.width),
            h: tok.h,
            ...(spi === lastNonSpace && tok.cont ? { cont: tok.cont } : {}),
          });
        }
      } else {
        normalizedTokens.push({ ...tok, text: cleaned });
      }
    }

    const cleanText = normalizedTokens
      .map((t) => t.text)
      .join(' ')
      .trim();
    if (!cleanText || normalizedTokens.length === 0) continue;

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

    const wordBoxes: PdfWordRect[] = normalizedTokens.map((tok) => ({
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
