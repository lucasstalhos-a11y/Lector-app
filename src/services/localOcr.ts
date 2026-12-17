import type { PDFDocumentProxy } from 'pdfjs-dist';
import type {
  StudyPage,
  StudyParagraph,
  SupportedDocLang,
} from '../types/study.ts';
import {
  extractStructuredParagraphsFromItems,
  isGarbledPdfToken,
  type RawPdfTextItem,
} from './pdfLayout.ts';
import { detectDocumentLanguage } from './languageDetector.ts';

export interface OcrWordBox {
  text: string;
  x: number;
  yTop: number;
  w: number;
  h: number;
  /** Optional consistent line height from Tesseract Line.bbox so short x-height words stay on baseline */
  lineH?: number;
  /** Optional consistent baseline Y from Tesseract Line.baseline / Line.bbox */
  lineBaselineY?: number;
  confidence?: number;
}

export type PageOcrNeedReason =
  | 'empty_scanned'
  | 'garbled_text'
  | 'uncovered_ink'
  | 'sparse_page'
  | 'complete';

export interface PageOcrContextAnalysis {
  needsOcr: boolean;
  reason: PageOcrNeedReason;
  uncoveredTextRows: number;
}

/**
 * Pure RGBA blank-surface check: returns true if every sampled pixel is
 * effectively solid white (or fully transparent). Used both to verify PDF.js
 * renders and in unit tests.
 */
export function areRgbaPixelsVisuallyBlank(
  data: Uint8ClampedArray,
  whiteThreshold: number = 250
): boolean {
  if (!data || data.length < 4) return true;
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a < 8) continue;
    if (
      data[i] < whiteThreshold ||
      data[i + 1] < whiteThreshold ||
      data[i + 2] < whiteThreshold
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Fast low-memory blank-canvas detector. Downsamples the interior of `canvas`
 * onto a 96x96 scratch buffer (~36 KB) so thin text strokes still register as
 * non-white while genuinely white/failed renders return true immediately.
 */
export function isCanvasVisuallyBlank(canvas: HTMLCanvasElement): boolean {
  if (
    typeof document === 'undefined' ||
    !canvas ||
    canvas.width <= 0 ||
    canvas.height <= 0
  ) {
    return true;
  }

  const probeSize = 96;
  const scratch = document.createElement('canvas');
  scratch.width = probeSize;
  scratch.height = probeSize;
  try {
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    if (!ctx) return false;

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, probeSize, probeSize);

    // Sample the interior 96% to avoid 1px scanner borders
    const insetX = Math.floor(canvas.width * 0.02);
    const insetY = Math.floor(canvas.height * 0.02);
    const srcW = Math.max(1, canvas.width - insetX * 2);
    const srcH = Math.max(1, canvas.height - insetY * 2);

    ctx.drawImage(canvas, insetX, insetY, srcW, srcH, 0, 0, probeSize, probeSize);
    const img = ctx.getImageData(0, 0, probeSize, probeSize);
    return areRgbaPixelsVisuallyBlank(img.data, 250);
  } catch {
    // If cross-origin tainted or unavailable, assume non-blank so we never hide content
    return false;
  } finally {
    scratch.width = 0;
    scratch.height = 0;
  }
}

/**
 * Checks whether a page's extracted text layer contains broken / unmapped font
 * glyphs (Unicode replacement chars, Private Use Area glyphs, or cid placeholders).
 */
export function hasGarbledPdfText(paragraphs: StudyParagraph[]): boolean {
  if (!Array.isArray(paragraphs) || paragraphs.length === 0) return false;
  let garbledTokens = 0;
  for (const para of paragraphs) {
    if (!para?.text) continue;
    const words = para.text.trim().split(/\s+/);
    for (const w of words) {
      if (isGarbledPdfToken(w)) {
        garbledTokens++;
        if (garbledTokens >= 1) return true;
      }
    }
  }
  return false;
}

/**
 * Pure pixel-level analyzer for detecting uncovered printed text lines inside
 * an RGBA probe buffer AFTER existing native PDF `wordBoxes` have been masked white.
 * Distinguishes printed text (moderate row ink density + multiple sharp white↔ink
 * horizontal transitions across letter stems) from flat photos, solid borders, or blank paper.
 */
export function detectUncoveredTextInkInRgba(
  rgba: Uint8ClampedArray,
  width: number,
  height: number
): {
  hasUncoveredTextInk: boolean;
  uncoveredTextRows: number;
  darkInkRatio: number;
} {
  if (!rgba || width < 8 || height < 8) {
    return { hasUncoveredTextInk: false, uncoveredTextRows: 0, darkInkRatio: 0 };
  }

  let totalDarkPixels = 0;
  const totalPixels = width * height;
  let textLikeRows = 0;
  let totalTransitionsOnTextRows = 0;
  let consecutiveTextRows = 0;
  let maxConsecutiveBand = 0;

  // Skip outer 3% margin border to avoid scanner edges / binding shadows
  const xStart = Math.max(1, Math.floor(width * 0.03));
  const xEnd = Math.min(width - 1, Math.ceil(width * 0.97));
  const yStart = Math.max(1, Math.floor(height * 0.03));
  const yEnd = Math.min(height - 1, Math.ceil(height * 0.97));
  const spanX = Math.max(1, xEnd - xStart);

  for (let y = yStart; y < yEnd; y++) {
    let rowDark = 0;
    let transitions = 0;
    let prevDark = false;
    const rowOffset = y * width * 4;

    for (let x = xStart; x < xEnd; x++) {
      const idx = rowOffset + x * 4;
      const a = rgba[idx + 3];
      const luma =
        a < 16
          ? 255
          : 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
      const isDark = luma < 185;
      if (isDark) {
        rowDark++;
        totalDarkPixels++;
      }
      if (isDark !== prevDark) {
        transitions++;
        prevDark = isDark;
      }
    }

    const rowDensity = rowDark / spanX;
    // Printed text lines have multiple distinct letter strokes (>= 4 edges)
    // and moderate ink density (0.6%..58%) rather than a flat solid bar or empty paper.
    if (transitions >= 4 && rowDensity >= 0.006 && rowDensity <= 0.58) {
      textLikeRows++;
      totalTransitionsOnTextRows += transitions;
      consecutiveTextRows++;
      if (consecutiveTextRows > maxConsecutiveBand) {
        maxConsecutiveBand = consecutiveTextRows;
      }
    } else {
      consecutiveTextRows = 0;
    }
  }

  const darkInkRatio = totalDarkPixels / Math.max(1, totalPixels);
  const hasUncoveredTextInk =
    (maxConsecutiveBand >= 2 && totalTransitionsOnTextRows >= 10) ||
    (textLikeRows >= 3 && totalTransitionsOnTextRows >= 16);

  return {
    hasUncoveredTextInk,
    uncoveredTextRows: textLikeRows,
    darkInkRatio,
  };
}

/**
 * Context-aware fast analyzer (~1–2ms) that inspects a rendered PDF page canvas
 * together with its extracted paragraphs and document density to decide whether
 * background local OCR should run automatically on this page.
 */
export function analyzePageOcrContext(
  canvas: HTMLCanvasElement,
  page: StudyPage,
  medianDocChars: number = 0
): PageOcrContextAnalysis {
  if (
    typeof document === 'undefined' ||
    !canvas ||
    canvas.width <= 0 ||
    canvas.height <= 0
  ) {
    return { needsOcr: false, reason: 'complete', uncoveredTextRows: 0 };
  }

  const realParagraphs = (page.paragraphs || []).filter(
    (p) =>
      !p.isPageNumber &&
      !p.text
        .toLowerCase()
        .startsWith(
          'this pdf page contains a scanned image or figure without an embedded text layer'
        )
  );
  const nonPageNumChars = realParagraphs.reduce(
    (sum, p) => sum + p.text.trim().length,
    0
  );

  // 1. Garbled / broken font CMap encoding always warrants OCR recovery
  if (hasGarbledPdfText(realParagraphs)) {
    return { needsOcr: true, reason: 'garbled_text', uncoveredTextRows: 0 };
  }

  // 2. Downsample rendered page onto a compact probe buffer and inspect raw & masked ink
  const probeW = 240;
  const probeH = Math.max(
    140,
    Math.min(340, Math.round((canvas.height / Math.max(1, canvas.width)) * probeW))
  );
  const scratch = document.createElement('canvas');
  scratch.width = probeW;
  scratch.height = probeH;

  try {
    const ctx = scratch.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      return { needsOcr: false, reason: 'complete', uncoveredTextRows: 0 };
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, probeW, probeH);
    ctx.drawImage(canvas, 0, 0, probeW, probeH);

    // Check unmasked ink first for empty / scanned / suspiciously sparse pages
    if (nonPageNumChars < 45) {
      const rawImg = ctx.getImageData(0, 0, probeW, probeH);
      const rawAnalysis = detectUncoveredTextInkInRgba(
        rawImg.data,
        probeW,
        probeH
      );
      if (rawAnalysis.hasUncoveredTextInk || rawAnalysis.darkInkRatio >= 0.008) {
        return {
          needsOcr: true,
          reason: 'empty_scanned',
          uncoveredTextRows: rawAnalysis.uncoveredTextRows,
        };
      }
      return { needsOcr: false, reason: 'complete', uncoveredTextRows: 0 };
    }

    // Mask out every valid, non-garbled native wordBox (with tight edge padding so
    // adjacent missing words right next to native text are never accidentally masked out).
    ctx.fillStyle = '#FFFFFF';
    const padX = probeW * 0.003;
    const padY = probeH * 0.004;

    for (const para of page.paragraphs || []) {
      const boxes = para.layout?.wordBoxes;
      if (!boxes?.length) continue;
      const words = String(para.text || '')
        .trim()
        .split(/\s+/);
      for (let i = 0; i < boxes.length; i++) {
        if (words[i] && isGarbledPdfToken(words[i])) continue;
        const wb = boxes[i];
        const rx = (wb.xPct / 100) * probeW - padX;
        const ry = (wb.yPct / 100) * probeH - padY;
        const rw = (wb.wPct / 100) * probeW + padX * 2;
        const rh = (wb.hPct / 100) * probeH + padY * 2;
        ctx.fillRect(rx, ry, Math.max(2, rw), Math.max(2, rh));
        if (wb.cont) {
          const cx = (wb.cont.xPct / 100) * probeW - padX;
          const cy = (wb.cont.yPct / 100) * probeH - padY;
          const cw = (wb.cont.wPct / 100) * probeW + padX * 2;
          const ch = (wb.cont.hPct / 100) * probeH + padY * 2;
          ctx.fillRect(cx, cy, Math.max(2, cw), Math.max(2, ch));
        }
      }
    }

    const maskedImg = ctx.getImageData(0, 0, probeW, probeH);
    const maskedAnalysis = detectUncoveredTextInkInRgba(
      maskedImg.data,
      probeW,
      probeH
    );

    if (maskedAnalysis.hasUncoveredTextInk) {
      return {
        needsOcr: true,
        reason: 'uncovered_ink',
        uncoveredTextRows: maskedAnalysis.uncoveredTextRows,
      };
    }

    if (
      medianDocChars >= 350 &&
      nonPageNumChars < 140 &&
      maskedAnalysis.darkInkRatio >= 0.015
    ) {
      return {
        needsOcr: true,
        reason: 'sparse_page',
        uncoveredTextRows: maskedAnalysis.uncoveredTextRows,
      };
    }

    return { needsOcr: false, reason: 'complete', uncoveredTextRows: 0 };
  } catch {
    return { needsOcr: false, reason: 'complete', uncoveredTextRows: 0 };
  } finally {
    scratch.width = 0;
    scratch.height = 0;
  }
}

/**
 * Gentle contrast stretch for OCR-only offscreen canvases: pushes cream/yellowed
 * or gray scanned paper backgrounds cleanly to white (255) and sharpens faint ink
 * toward black (0) while preserving smooth anti-aliasing for Tesseract LSTM.
 */
function preprocessCanvasForOcr(canvas: HTMLCanvasElement): void {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx || canvas.width <= 0 || canvas.height <= 0) return;

  try {
    const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
    const data = img.data;
    const hist = new Uint32Array(256);
    let sampleCount = 0;

    // Sample every 4th pixel to estimate paper background & ink quantiles fast
    for (let i = 0; i < data.length; i += 16) {
      const luma = Math.round(
        0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2]
      );
      hist[luma]++;
      sampleCount++;
    }
    if (sampleCount === 0) return;

    // Find 85th percentile (paper background) and 2nd percentile (ink floor)
    let accum = 0;
    let blackPoint = 20;
    let whitePoint = 240;
    const lowTarget = sampleCount * 0.02;
    const highTarget = sampleCount * 0.85;
    let foundLow = false;

    for (let v = 0; v < 256; v++) {
      accum += hist[v];
      if (!foundLow && accum >= lowTarget) {
        blackPoint = v;
        foundLow = true;
      }
      if (accum >= highTarget) {
        whitePoint = v;
        break;
      }
    }

    // Only stretch if the page actually has tinted/gray background or low contrast
    if (whitePoint >= 246 && blackPoint <= 28) return;
    const low = Math.min(blackPoint, 110);
    const high = Math.max(low + 40, Math.min(248, whitePoint - 4));
    const scale = 255 / (high - low);

    for (let i = 0; i < data.length; i += 4) {
      const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      const stretched = Math.max(
        0,
        Math.min(255, Math.round((luma - low) * scale))
      );
      data[i] = stretched;
      data[i + 1] = stretched;
      data[i + 2] = stretched;
      data[i + 3] = 255;
    }

    ctx.putImageData(img, 0, 0);
  } catch {
    // Keep original canvas pixels if manipulation fails
  }
}

interface NativeWordRect {
  x: number;
  y: number;
  w: number;
  h: number;
  normText: string;
}

function normalizeOcrCompareKey(text: string): string {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function overlapRatioAgainst(
  candidate: { x: number; y: number; w: number; h: number },
  existing: { x: number; y: number; w: number; h: number }
): number {
  const xOverlap = Math.max(
    0,
    Math.min(candidate.x + candidate.w, existing.x + existing.w) -
      Math.max(candidate.x, existing.x)
  );
  if (xOverlap <= 0) return 0;
  const yOverlap = Math.max(
    0,
    Math.min(candidate.y + candidate.h, existing.y + existing.h) -
      Math.max(candidate.y, existing.y)
  );
  if (yOverlap <= 0) return 0;
  const interArea = xOverlap * yOverlap;
  const candArea = Math.max(1, candidate.w * candidate.h);
  return interArea / candArea;
}

function isCoveredByExistingRects(
  candidate: { x: number; y: number; w: number; h: number; normText: string },
  existingRects: NativeWordRect[]
): boolean {
  const cx = candidate.x + candidate.w / 2;
  const cy = candidate.y + candidate.h / 2;

  for (const ex of existingRects) {
    const ratio = overlapRatioAgainst(candidate, ex);
    if (ratio >= 0.5) {
      return true;
    }

    // Center sits strictly inside the inset core of an existing native word
    const insetX = Math.min(2, ex.w * 0.1);
    const insetY = Math.min(1.5, ex.h * 0.12);
    const centerInsideCore =
      cx >= ex.x + insetX &&
      cx <= ex.x + ex.w - insetX &&
      cy >= ex.y + insetY &&
      cy <= ex.y + ex.h - insetY;

    if (centerInsideCore && ratio >= 0.28) {
      return true;
    }

    // Moderate overlap + matching letters -> same word shifted slightly by OCR vs native metrics
    if (
      ratio >= 0.22 &&
      candidate.normText.length >= 2 &&
      ex.normText.length >= 2 &&
      (ex.normText === candidate.normText ||
        ex.normText.includes(candidate.normText) ||
        candidate.normText.includes(ex.normText))
    ) {
      return true;
    }
  }
  return false;
}

function fontNameFromBlockStyle(
  fontCategory?: 'serif' | 'sans' | 'mono',
  isBold?: boolean,
  isItalic?: boolean
): string {
  const base =
    fontCategory === 'mono'
      ? 'Courier'
      : fontCategory === 'sans'
        ? 'Helvetica'
        : 'Times';
  const suffix =
    isBold && isItalic
      ? '-BoldItalic'
      : isBold
        ? '-Bold'
        : isItalic
          ? '-Italic'
          : '';
  return `${base}${suffix}`;
}

/**
 * Merges newly recognized OCR words into an existing PDF page's layout without
 * duplicating valid native words, while replacing garbled/broken font tokens
 * and recovering every missing word or region in exact visual reading order.
 */
export function mergeOcrWordsWithExistingLayout(
  ocrWords: OcrWordBox[],
  existingParagraphs: StudyParagraph[],
  pageWidth: number,
  pageHeight: number,
  docId: string,
  pageNumber: number
): {
  paragraphs: StudyParagraph[];
  addedWordCount: number;
  totalCharCount: number;
} {
  const safeW = pageWidth > 0 ? pageWidth : 595.28;
  const safeH = pageHeight > 0 ? pageHeight : 841.89;

  // 1. Collect valid native PDF word rectangles (excluding garbled tokens so OCR can repair them!)
  const existingRects: NativeWordRect[] = [];
  const nativeEntries: {
    item: RawPdfTextItem;
    rect: NativeWordRect;
    isGarbled: boolean;
  }[] = [];

  for (const para of existingParagraphs) {
    const layout = para.layout;
    if (!layout?.wordBoxes?.length) continue;

    const words = String(para.text || '')
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    const fontName = fontNameFromBlockStyle(
      layout.fontCategory,
      layout.isBold,
      layout.isItalic
    );

    const pairCount = Math.min(words.length, layout.wordBoxes.length);
    for (let i = 0; i < pairCount; i++) {
      const wb = layout.wordBoxes[i];
      const wx = (wb.xPct / 100) * safeW;
      const wy = (wb.yPct / 100) * safeH;
      const ww = Math.max(2, (wb.wPct / 100) * safeW);
      const wh = Math.max(4, (wb.hPct / 100) * safeH);
      const garbled = isGarbledPdfToken(words[i]);
      const normText = normalizeOcrCompareKey(words[i]);
      const rect: NativeWordRect = { x: wx, y: wy, w: ww, h: wh, normText };

      if (!garbled) {
        existingRects.push(rect);
        if (wb.cont) {
          existingRects.push({
            x: (wb.cont.xPct / 100) * safeW,
            y: (wb.cont.yPct / 100) * safeH,
            w: Math.max(2, (wb.cont.wPct / 100) * safeW),
            h: Math.max(4, (wb.cont.hPct / 100) * safeH),
            normText,
          });
        }
      }

      const fontH = Math.max(5, layout.fontSizePt || wh / 1.12);
      const baselineY = wy + fontH * 0.84;
      nativeEntries.push({
        isGarbled: garbled,
        rect,
        item: {
          str: words[i],
          transform: [fontH, 0, 0, fontH, wx, safeH - baselineY],
          width: ww,
          height: fontH,
          fontName,
        },
      });
    }
  }

  // 2. Keep all high-recall OCR words that do not overlap valid native PDF text
  const addedOcrItems: RawPdfTextItem[] = [];
  const addedOcrRects: { x: number; y: number; w: number; h: number }[] = [];

  for (const ow of ocrWords) {
    const cleanText = String(ow.text || '').trim();
    if (!cleanText) continue;
    if (ow.w <= 1.2 || ow.h <= 2.0) continue;

    const hasAlphaNum = /[\p{L}\p{N}]/u.test(cleanText);
    // Short / accented / faded words often score 12–30 in Tesseract LSTM — keep them!
    const minConf = hasAlphaNum ? 10 : 45;
    if (typeof ow.confidence === 'number' && ow.confidence < minConf) continue;

    const candRect = {
      x: ow.x,
      y: ow.yTop,
      w: ow.w,
      h: ow.h,
      normText: normalizeOcrCompareKey(cleanText),
    };
    if (isCoveredByExistingRects(candRect, existingRects)) {
      continue;
    }

    // Prefer consistent line-level fontH & baselineY so x-height words ("en", "no", "con")
    // stay glued to the exact same baseline as tall words, while clamping outlier tall line
    // boxes caused by drop-caps or stray scan specks.
    const clampedLineH =
      typeof ow.lineH === 'number' && ow.lineH > ow.h * 0.85
        ? Math.min(ow.lineH, ow.h * 1.75)
        : ow.h;
    const fontH = Math.max(5, Math.min(72, clampedLineH / 1.12));
    const baselineY =
      typeof ow.lineBaselineY === 'number' &&
      ow.lineBaselineY >= ow.yTop &&
      ow.lineBaselineY <= ow.yTop + clampedLineH * 1.45
        ? ow.lineBaselineY
        : ow.yTop + fontH * 0.84;

    addedOcrRects.push({ x: ow.x, y: ow.yTop, w: ow.w, h: ow.h });
    addedOcrItems.push({
      str: cleanText,
      transform: [fontH, 0, 0, fontH, ow.x, safeH - baselineY],
      width: ow.w,
      height: fontH,
      fontName: 'Times',
    });
  }

  if (addedOcrItems.length === 0) {
    const totalCharCount = existingParagraphs
      .filter((p) => !p.isPageNumber)
      .reduce((acc, p) => acc + p.text.length, 0);
    return {
      paragraphs: existingParagraphs,
      addedWordCount: 0,
      totalCharCount,
    };
  }

  // Drop garbled native tokens that have now been replaced by clean OCR words
  const keptNativeItems = nativeEntries
    .filter((entry) => {
      if (!entry.isGarbled) return true;
      const replaced = addedOcrRects.some(
        (ocrRect) => overlapRatioAgainst(entry.rect, ocrRect) >= 0.2
      );
      return !replaced;
    })
    .map((e) => e.item);

  const combinedItems = [...keptNativeItems, ...addedOcrItems];
  const { paragraphs, totalCharCount } = extractStructuredParagraphsFromItems(
    combinedItems,
    docId,
    pageNumber,
    {
      pageWidth: safeW,
      pageHeight: safeH,
    }
  );

  return {
    paragraphs,
    addedWordCount: addedOcrItems.length,
    totalCharCount,
  };
}

export function mapDocLangToTesseractLang(lang?: SupportedDocLang): string {
  switch (lang) {
    case 'es-ES':
      return 'spa';
    case 'sv-SE':
      return 'swe';
    case 'it-IT':
      return 'ita';
    case 'en-US':
    default:
      return 'eng';
  }
}

type TesseractWorkerInstance = Awaited<
  ReturnType<(typeof import('tesseract.js'))['createWorker']>
>;

const ocrWorkerByLang = new Map<string, Promise<TesseractWorkerInstance>>();

async function getCachedOcrWorker(
  tessLang: string
): Promise<TesseractWorkerInstance> {
  const existing = ocrWorkerByLang.get(tessLang);
  if (existing) return existing;

  const initPromise = (async () => {
    const { createWorker } = await import('tesseract.js');
    return createWorker(tessLang);
  })();

  ocrWorkerByLang.set(tessLang, initPromise);
  try {
    return await initPromise;
  } catch (err) {
    ocrWorkerByLang.delete(tessLang);
    throw err;
  }
}

function extractOcrWordBoxesFromResult(
  result: Awaited<ReturnType<TesseractWorkerInstance['recognize']>>,
  scaleX: number,
  scaleY: number
): OcrWordBox[] {
  const ocrWords: OcrWordBox[] = [];
  const blocks = result.data?.blocks || [];

  for (const block of blocks) {
    for (const para of block.paragraphs || []) {
      for (const line of para.lines || []) {
        const lineH = line.bbox
          ? Math.max(4, (line.bbox.y1 - line.bbox.y0) * scaleY)
          : undefined;
        const lineBaselineY = line.baseline
          ? ((line.baseline.y0 + line.baseline.y1) / 2) * scaleY
          : line.bbox
            ? (line.bbox.y0 + (line.bbox.y1 - line.bbox.y0) * 0.82) * scaleY
            : undefined;

        for (const word of line.words || []) {
          const text = String(word.text || '').trim();
          if (!text || !word.bbox) continue;
          const x = word.bbox.x0 * scaleX;
          const yTop = word.bbox.y0 * scaleY;
          const w = Math.max(1, (word.bbox.x1 - word.bbox.x0) * scaleX);
          const h = Math.max(2, (word.bbox.y1 - word.bbox.y0) * scaleY);
          ocrWords.push({
            text,
            x,
            yTop,
            w,
            h,
            lineH,
            lineBaselineY,
            confidence: word.confidence,
          });
        }
      }
    }
  }

  return ocrWords;
}

/**
 * Runs 100% local in-browser WebAssembly OCR on a single PDF page with adaptive
 * paper-contrast normalization, line-consistent baseline alignment, automatic
 * language refinement on fully scanned books, and deduplicated merging into
 * existing native PDF text.
 */
export async function runLocalOcrOnPdfPage(
  pdfProxy: PDFDocumentProxy,
  page: StudyPage,
  docId: string,
  docLang?: SupportedDocLang,
  options?: { allowAutoLanguageRefine?: boolean }
): Promise<{
  updatedPage: StudyPage;
  addedWordCount: number;
  detectedLang?: SupportedDocLang;
}> {
  if (typeof document === 'undefined') {
    return { updatedPage: page, addedWordCount: 0 };
  }

  const pdfPage = await pdfProxy.getPage(page.pageNumber);
  const ocrCanvas = document.createElement('canvas');

  try {
    const baseViewport = pdfPage.getViewport({ scale: 1.0 });
    const pageWidth = baseViewport.width || page.pageWidth || 595.28;
    const pageHeight = baseViewport.height || page.pageHeight || 841.89;

    // Render at crisp ~1850px wide (capped at 2350px) for accurate accent & small-print recognition
    const desiredWidth = Math.min(2350, Math.max(1500, pageWidth * 2.5));
    const scale = Math.min(
      3.2,
      Math.max(1.6, desiredWidth / Math.max(1, pageWidth))
    );
    const viewport = pdfPage.getViewport({ scale });

    ocrCanvas.width = Math.max(1, Math.round(viewport.width));
    ocrCanvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = ocrCanvas.getContext('2d');
    if (!ctx) {
      return { updatedPage: page, addedWordCount: 0 };
    }

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, ocrCanvas.width, ocrCanvas.height);

    await pdfPage.render({
      canvasContext: ctx,
      viewport,
      canvas: ocrCanvas,
    } as Parameters<typeof pdfPage.render>[0]).promise;

    if (isCanvasVisuallyBlank(ocrCanvas)) {
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, ocrCanvas.width, ocrCanvas.height);
      await pdfPage.render({
        canvasContext: ctx,
        viewport,
        canvas: ocrCanvas,
        intent: 'print',
      } as Parameters<typeof pdfPage.render>[0]).promise;
    }

    // Normalize yellowed/gray paper & faint ink for sharper OCR word recall
    preprocessCanvasForOcr(ocrCanvas);

    const initialLang = docLang || 'en-US';
    let activeLang = initialLang;
    let tessLang = mapDocLangToTesseractLang(activeLang);
    let worker = await getCachedOcrWorker(tessLang);
    let result = await worker.recognize(ocrCanvas, {}, { blocks: true });

    // If a fully scanned document defaulted to en-US, inspect the recognized text;
    // if it's clearly Spanish/Swedish/Italian, re-recognize with the exact language pack
    // so accented characters (á, é, í, ó, ú, ñ, ¿, ¡, å, ä, ö) are captured accurately.
    const rawOcrText = result.data?.text?.trim() || '';
    if (
      options?.allowAutoLanguageRefine &&
      rawOcrText.length >= 60
    ) {
      const inferred = detectDocumentLanguage(rawOcrText);
      if (inferred !== activeLang) {
        activeLang = inferred;
        tessLang = mapDocLangToTesseractLang(inferred);
        worker = await getCachedOcrWorker(tessLang);
        result = await worker.recognize(ocrCanvas, {}, { blocks: true });
      }
    }

    const scaleX = pageWidth / Math.max(1, ocrCanvas.width);
    const scaleY = pageHeight / Math.max(1, ocrCanvas.height);
    const ocrWords = extractOcrWordBoxesFromResult(result, scaleX, scaleY);

    const existingRealParagraphs = (page.paragraphs || []).filter(
      (p) =>
        !p.text
          .toLowerCase()
          .startsWith(
            'this pdf page contains a scanned image or figure without an embedded text layer'
          )
    );

    const { paragraphs, addedWordCount, totalCharCount } =
      mergeOcrWordsWithExistingLayout(
        ocrWords,
        existingRealParagraphs,
        pageWidth,
        pageHeight,
        docId,
        page.pageNumber
      );

    if (addedWordCount === 0) {
      return {
        updatedPage: {
          ...page,
          isOcrScanned: true,
        },
        addedWordCount: 0,
        detectedLang: activeLang !== initialLang ? activeLang : undefined,
      };
    }

    const firstHeading = paragraphs.find(
      (p) => p.isHeading && !p.isPageNumber
    );
    const updatedPage: StudyPage = {
      ...page,
      title: firstHeading ? firstHeading.text.slice(0, 90) : page.title,
      paragraphs,
      pageWidth,
      pageHeight,
      hasExactLayout: true,
      hasScannedDiagram: totalCharCount < 40,
      isOcrScanned: true,
      ocrText: result.data?.text?.trim() || page.ocrText,
    };

    return {
      updatedPage,
      addedWordCount,
      detectedLang: activeLang !== initialLang ? activeLang : undefined,
    };
  } finally {
    ocrCanvas.width = 0;
    ocrCanvas.height = 0;
    pdfPage.cleanup();
  }
}
