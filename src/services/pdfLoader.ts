import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  StudyDocument,
  StudyPage,
  StudyParagraph,
} from '../types/study';
import { detectDocumentLanguage } from './languageDetector';
import {
  getPdfBinaryFromDb,
  saveDocumentToDb,
  savePdfBinaryToDb,
} from './db';
import {
  CURRENT_PDF_LAYOUT_VERSION,
  RawPdfTextItem,
  PdfExtractionOptions,
  PageTwoUpSignature,
  DocumentTwoUpHint,
  analyzePageTwoUpSignature,
  inferDocumentTwoUpConsensus,
  extractStructuredParagraphsFromItems,
} from './pdfLayout';

export {
  CURRENT_PDF_LAYOUT_VERSION,
  detectDocumentLanguage,
  extractStructuredParagraphsFromItems,
};
export type { RawPdfTextItem, PdfExtractionOptions };

// Configure local PDF.js worker via Vite ?url import
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Resolves a trailing-slash URL for locally bundled PDF.js v6 resources
 * (WASM JBIG2/OpenJPEG/QCMS decoders, CMaps, standard fonts, ICC profiles).
 * Using an absolute origin URL ensures PDF.js Web Workers resolve assets reliably
 * across web, PWA, iframe, and Capacitor WebView environments.
 */
export function resolvePdfjsAssetUrl(subpath: string): string {
  const clean = subpath.replace(/^\/+/, '');
  const normalized = clean.endsWith('/') ? clean : `${clean}/`;
  const rel = `/pdfjs/${normalized}`;
  if (
    typeof window !== 'undefined' &&
    window.location &&
    window.location.origin &&
    window.location.origin !== 'null'
  ) {
    try {
      return new URL(rel, window.location.origin).href;
    } catch {
      return rel;
    }
  }
  return rel;
}

/**
 * Builds standard PDF.js v6 document-loading parameters with all bundled
 * decoders, CMap tables, ICC profiles, and standard fonts enabled so JBIG2,
 * JPEG2000, CMYK/ICC, and CID/Type0 pages never render blank or lose glyphs.
 */
export function buildPdfDocumentParams(
  data: ArrayBuffer | Uint8Array
): Parameters<typeof pdfjsLib.getDocument>[0] {
  return {
    data,
    cMapUrl: resolvePdfjsAssetUrl('cmaps/'),
    cMapPacked: true,
    standardFontDataUrl: resolvePdfjsAssetUrl('standard_fonts/'),
    wasmUrl: resolvePdfjsAssetUrl('wasm/'),
    iccUrl: resolvePdfjsAssetUrl('iccs/'),
    useSystemFonts: true,
  };
}

/**
 * Safely merges visible FreeText / form-field annotations into raw PDF.js text items
 * when a PDF stores callouts, footnotes, or inserted prose inside annotations rather
 * than the primary page content stream.
 */
async function collectPageTextItemsWithAnnotations(
  page: pdfjsLib.PDFPageProxy,
  textContent: { items: unknown[] }
): Promise<RawPdfTextItem[]> {
  const baseItems = (textContent.items as RawPdfTextItem[]) || [];
  try {
    const annotations = await page.getAnnotations({ intent: 'display' });
    if (!Array.isArray(annotations) || annotations.length === 0) {
      return baseItems;
    }

    const existingTextNorm = baseItems
      .map((it) => (typeof it?.str === 'string' ? it.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();

    const extraItems: RawPdfTextItem[] = [];
    for (const ann of annotations as Array<Record<string, unknown>>) {
      if (!ann || typeof ann !== 'object') continue;
      const subtype = String(ann.subtype || '');
      const isFreeText = subtype === 'FreeText';
      const isTextWidget = subtype === 'Widget' && ann.fieldType === 'Tx';
      if (!isFreeText && !isTextWidget) continue;

      const rawText =
        (typeof (ann.contentsObj as { str?: unknown } | undefined)?.str ===
          'string'
          ? String((ann.contentsObj as { str: string }).str)
          : '') ||
        (typeof ann.contents === 'string' ? ann.contents : '') ||
        (typeof ann.fieldValue === 'string' ? ann.fieldValue : '');
      const cleaned = rawText.replace(/\r\n?/g, '\n').trim();
      if (!cleaned) continue;

      const normCheck = cleaned.replace(/\s+/g, ' ').toLowerCase();
      if (normCheck.length >= 4 && existingTextNorm.includes(normCheck)) {
        continue;
      }

      const rect = Array.isArray(ann.rect) ? (ann.rect as number[]) : null;
      if (!rect || rect.length !== 4) continue;
      const x1 = Math.min(rect[0], rect[2]);
      const y1 = Math.min(rect[1], rect[3]);
      const x2 = Math.max(rect[0], rect[2]);
      const y2 = Math.max(rect[1], rect[3]);
      const rectW = Math.max(12, x2 - x1);
      const rectH = Math.max(10, y2 - y1);

      const lines = cleaned
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean);
      const fontSize = Math.max(
        7,
        Math.min(18, (rectH / Math.max(1, lines.length)) * 0.72)
      );
      const lineStep = rectH / Math.max(1, lines.length);

      for (let li = 0; li < lines.length; li++) {
        const lineY = y2 - lineStep * (li + 0.78);
        extraItems.push({
          str: lines[li],
          transform: [fontSize, 0, 0, fontSize, x1, lineY],
          width: Math.min(rectW, Math.max(fontSize, lines[li].length * fontSize * 0.48)),
          height: fontSize,
          fontName: 'Helvetica',
        });
      }
    }

    return extraItems.length > 0 ? [...baseItems, ...extraItems] : baseItems;
  } catch {
    return baseItems;
  }
}

// Cache parsed PDFDocumentProxy instances so page canvases render smoothly across scrolls & zoom
const MAX_PDF_PROXY_CACHE = 8;
const pdfProxyCache = new Map<string, pdfjsLib.PDFDocumentProxy>();
const inFlightPdfProxy = new Map<
  string,
  Promise<pdfjsLib.PDFDocumentProxy | null>
>();
const memoryPdfBinaryCache = new Map<string, ArrayBuffer>();

export function evictPdfProxyCache(docId: string): void {
  memoryPdfBinaryCache.delete(docId);
  inFlightPdfProxy.delete(docId);
  const existing = pdfProxyCache.get(docId);
  if (existing) {
    pdfProxyCache.delete(docId);
    try {
      void (existing as unknown as { destroy?: () => Promise<void> }).destroy?.();
    } catch {
      // Ignore cleanup errors
    }
  }
}

export async function getPdfProxyForDocument(
  docId: string
): Promise<pdfjsLib.PDFDocumentProxy | null> {
  if (!docId || typeof document === 'undefined') return null;

  const cached = pdfProxyCache.get(docId);
  if (cached) {
    pdfProxyCache.delete(docId);
    pdfProxyCache.set(docId, cached);
    return cached;
  }

  const inflight = inFlightPdfProxy.get(docId);
  if (inflight) return inflight;

  const loaderPromise = (async (): Promise<pdfjsLib.PDFDocumentProxy | null> => {
    try {
      const memBuf = memoryPdfBinaryCache.get(docId);
      const dbBuf = memBuf || (await getPdfBinaryFromDb(docId));
      if (!dbBuf) return null;

      if (!memBuf) {
        if (memoryPdfBinaryCache.size >= MAX_PDF_PROXY_CACHE) {
          const oldestMem = memoryPdfBinaryCache.keys().next().value;
          if (oldestMem !== undefined) memoryPdfBinaryCache.delete(oldestMem);
        }
        memoryPdfBinaryCache.set(docId, dbBuf);
      }

      const task = pdfjsLib.getDocument(buildPdfDocumentParams(dbBuf.slice(0)));
      const proxy = await task.promise;

      if (pdfProxyCache.size >= MAX_PDF_PROXY_CACHE) {
        const oldestKey = pdfProxyCache.keys().next().value;
        if (oldestKey !== undefined && oldestKey !== docId) {
          evictPdfProxyCache(oldestKey);
        }
      }
      pdfProxyCache.set(docId, proxy);
      return proxy;
    } catch {
      return null;
    } finally {
      inFlightPdfProxy.delete(docId);
    }
  })();

  inFlightPdfProxy.set(docId, loaderPromise);
  return loaderPromise;
}

/**
 * Generates a miniature page preview thumbnail (Data URL) for any StudyDocument
 * if it doesn't already have a rendered PDF canvas thumbnail.
 */
const MAX_THUMBNAIL_CACHE = 50;
const generatedThumbnailCache = new Map<string, string>();

export function evictDocumentThumbnail(docId: string): void {
  generatedThumbnailCache.delete(docId);
  evictPdfProxyCache(docId);
}

export function getDocumentThumbnail(doc: StudyDocument): string {
  if (
    typeof doc.thumbnailDataUrl === 'string' &&
    /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(doc.thumbnailDataUrl)
  ) {
    return doc.thumbnailDataUrl;
  }
  const cached = generatedThumbnailCache.get(doc.id);
  if (cached) return cached;

  if (typeof document === 'undefined') return '';

  const canvas = document.createElement('canvas');
  canvas.width = 120;
  canvas.height = 164;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const isMl =
    doc.courseCode.toLowerCase().includes('ml') ||
    doc.title.toLowerCase().includes('transformer') ||
    doc.title.toLowerCase().includes('attention');
  ctx.fillStyle = isMl ? '#0284C7' : '#0F172A';
  ctx.fillRect(0, 0, canvas.width, 6);

  ctx.fillStyle = '#64748B';
  ctx.font = 'bold 6px sans-serif';
  ctx.fillText(doc.courseCode.slice(0, 14), 10, 16);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 7.5px serif';
  const titleWords = doc.title.split(/\s+/);
  let line = '';
  let y = 28;
  for (const w of titleWords) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width > 100) {
      ctx.fillText(line, 10, y);
      line = w;
      y += 9;
      if (y > 46) break;
    } else {
      line = test;
    }
  }
  if (line && y <= 46) {
    ctx.fillText(line, 10, y);
    y += 8;
  }

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(10, y);
  ctx.lineTo(110, y);
  ctx.stroke();
  y += 8;

  const firstPage = doc.pages[0];
  const bodyText = firstPage
    ? firstPage.paragraphs.map((p) => p.text).join(' ')
    : '';
  ctx.fillStyle = '#475569';
  ctx.font = '5px serif';

  const bodyWords = bodyText.split(/\s+/).slice(0, 120);
  let bLine = '';
  for (const bw of bodyWords) {
    const test = bLine ? `${bLine} ${bw}` : bw;
    if (ctx.measureText(test).width > 100) {
      ctx.fillText(bLine, 10, y);
      bLine = bw;
      y += 6.5;
      if (y > 148) break;
    } else {
      bLine = test;
    }
  }
  if (bLine && y <= 148) {
    ctx.fillText(bLine, 10, y);
  }

  ctx.fillStyle = '#94A3B8';
  ctx.font = '5px sans-serif';
  ctx.fillText(`1 / ${doc.pageCount}`, 88, 157);

  const dataUrl = canvas.toDataURL('image/png');
  if (generatedThumbnailCache.size >= MAX_THUMBNAIL_CACHE) {
    const oldest = generatedThumbnailCache.keys().next().value;
    if (oldest !== undefined) generatedThumbnailCache.delete(oldest);
  }
  generatedThumbnailCache.set(doc.id, dataUrl);
  return dataUrl;
}


export async function parseUploadedPdfFile(
  file: File,
  options?: { onBinaryStorageWarning?: (fileName: string) => void }
): Promise<StudyDocument> {
  const now = new Date().toISOString();
  const docId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const isPlainTextFile =
    /\.(txt|md)$/i.test(file.name) ||
    file.type === 'text/plain' ||
    file.type === 'text/markdown';

  if (isPlainTextFile) {
    const rawText = (await file.text()).trim();
    if (!rawText) {
      throw new Error(`The text file "${file.name}" is empty.`);
    }
    const paragraphs: StudyParagraph[] = rawText
      .split(/\n\s*\n/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t, idx) => ({
        id: `${docId}-p1-${idx + 1}`,
        text: t.replace(/^#{1,6}\s+/, ''),
        isHeading: /^#{1,3}\s+/.test(t) || (idx === 0 && t.length < 90),
      }));

    const detectedLang = detectDocumentLanguage(rawText);
    return {
      id: docId,
      title: file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '),
      fileName: file.name,
      author: 'Uploaded Text Document',
      courseCode: 'TEXT',
      addedAt: now,
      lastOpenedAt: now,
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          title: '',
          paragraphs,
        },
      ],
      syncStatus: 'cached_offline',
      workspaceFolder: 'StudieLäsare AI Workspace',
      detectedLang,
    };
  }

  const arrayBuffer = await file.arrayBuffer();
  const cachedCopy = arrayBuffer.slice(0);

  const loadingTask = pdfjsLib.getDocument(buildPdfDocumentParams(arrayBuffer));
  let pdf: pdfjsLib.PDFDocumentProxy | null = null;

  try {
    pdf = await loadingTask.promise;
    if (pdf.numPages < 1) {
      throw new Error(`"${file.name}" contains no readable pages.`);
    }

    memoryPdfBinaryCache.set(docId, cachedCopy);
    const binarySaved = await savePdfBinaryToDb(docId, cachedCopy);
    if (!binarySaved) {
      options?.onBinaryStorageWarning?.(file.name);
    }

    let thumbnailDataUrl: string | undefined;

    try {
      const firstPage = await pdf.getPage(1);
      try {
        const viewport = firstPage.getViewport({ scale: 0.35 });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          await firstPage.render({
            canvasContext: ctx,
            viewport,
            canvas,
          } as Parameters<typeof firstPage.render>[0]).promise;
          thumbnailDataUrl = canvas.toDataURL('image/png');
        }
      } finally {
        firstPage.cleanup();
      }
    } catch {
      // Fallback handled automatically by getDocumentThumbnail
    }

    // Pass 1: Sample up to 12 pages to detect a consistent document-wide 2-up spread spine
    const documentTwoUpHint = await detectDocumentTwoUpHintFromPdf(pdf);

    const pages: StudyPage[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      try {
        const viewport = page.getViewport({ scale: 1.0 });
        const textContent = await page.getTextContent();
        const combinedItems = await collectPageTextItemsWithAnnotations(
          page,
          textContent
        );
        const {
          paragraphs: extractedParagraphs,
          totalCharCount,
          pageWidth,
          pageHeight,
        } = extractStructuredParagraphsFromItems(
          combinedItems,
          docId,
          i,
          {
            pageWidth: viewport.width,
            pageHeight: viewport.height,
            viewportTransform: viewport.transform,
            styles: textContent.styles as Record<
              string,
              { fontFamily?: string }
            >,
            documentTwoUpHint,
          }
        );

        const isScannedOrDiagramPage = totalCharCount < 40;
        let pageImageDataUrl: string | undefined;

        if (isScannedOrDiagramPage && typeof document !== 'undefined') {
          try {
            const ocrViewport = page.getViewport({ scale: 1.35 });
            const ocrCanvas = document.createElement('canvas');
            ocrCanvas.width = ocrViewport.width;
            ocrCanvas.height = ocrViewport.height;
            const ocrCtx = ocrCanvas.getContext('2d');
            if (ocrCtx) {
              ocrCtx.fillStyle = '#FFFFFF';
              ocrCtx.fillRect(0, 0, ocrCanvas.width, ocrCanvas.height);
              await page.render({
                canvasContext: ocrCtx,
                viewport: ocrViewport,
                canvas: ocrCanvas,
              } as Parameters<typeof page.render>[0]).promise;
              pageImageDataUrl = ocrCanvas.toDataURL('image/jpeg', 0.82);
            }
            ocrCanvas.width = 0;
            ocrCanvas.height = 0;
          } catch {
            // Ignore canvas error in headless environment
          }
        }

        const paragraphs: StudyParagraph[] = extractedParagraphs;

        const firstHeading = paragraphs.find(
          (p) => p.isHeading && !p.isPageNumber
        );
        const pageTitle = firstHeading ? firstHeading.text.slice(0, 90) : '';

        pages.push({
          pageNumber: i,
          title: pageTitle,
          paragraphs,
          pageWidth,
          pageHeight,
          hasExactLayout:
            extractedParagraphs.length > 0 || (pageWidth > 0 && pageHeight > 0),
          hasScannedDiagram: isScannedOrDiagramPage,
          pageImageDataUrl,
        });
      } finally {
        page.cleanup();
      }
    }

    const combinedSample = pages
      .slice(0, 8)
      .flatMap((p) =>
        p.paragraphs
          .filter((para) => !para.isPageNumber)
          .map((para) => para.text)
      )
      .filter(
        (t) =>
          !t
            .toLowerCase()
            .startsWith(
              'this pdf page contains a scanned image or figure without an embedded text layer'
            )
      )
      .join(' ');
    const detectedLang = detectDocumentLanguage(combinedSample);

    return {
      id: docId,
      title: file.name.replace(/\.[^/.]+$/, '').replace(/[_-]+/g, ' '),
      fileName: file.name,
      author: 'Uploaded Study Document',
      courseCode: 'PDF',
      addedAt: now,
      lastOpenedAt: now,
      pageCount: pages.length,
      pages,
      syncStatus: 'cached_offline',
      workspaceFolder: 'StudieLäsare AI Workspace',
      thumbnailDataUrl,
      detectedLang,
      layoutEngineVersion: CURRENT_PDF_LAYOUT_VERSION,
    };
  } catch (err: unknown) {
    evictPdfProxyCache(docId);
    const rawMsg = err instanceof Error ? err.message : String(err || '');
    if (/password/i.test(rawMsg)) {
      throw new Error(
        `Could not open "${file.name}": password-protected PDFs are not supported.`
      );
    }
    throw new Error(
      `Could not parse "${file.name}". Please ensure it is a valid, unencrypted PDF or text file.`
    );
  } finally {
    if (pdf) {
      try {
        await (pdf as { destroy?: () => Promise<void> }).destroy?.();
      } catch {
        // ignore cleanup error
      }
    }
    try {
      await loadingTask.destroy();
    } catch {
      // ignore cleanup error
    }
  }
}

async function detectDocumentTwoUpHintFromPdf(
  pdf: pdfjsLib.PDFDocumentProxy
): Promise<DocumentTwoUpHint | null> {
  if (pdf.numPages < 2) return null;
  const maxSamples = Math.min(pdf.numPages, 12);
  const sampleIndices: number[] = [];
  if (pdf.numPages <= maxSamples) {
    for (let i = 1; i <= pdf.numPages; i++) sampleIndices.push(i);
  } else {
    for (let k = 0; k < maxSamples; k++) {
      const pageIdx = Math.max(
        1,
        Math.min(
          pdf.numPages,
          Math.round(1 + (k * (pdf.numPages - 1)) / (maxSamples - 1))
        )
      );
      if (!sampleIndices.includes(pageIdx)) sampleIndices.push(pageIdx);
    }
  }

  const signatures: PageTwoUpSignature[] = [];
  for (const pageNum of sampleIndices) {
    const page = await pdf.getPage(pageNum);
    try {
      const viewport = page.getViewport({ scale: 1.0 });
      const textContent = await page.getTextContent();
      signatures.push(
        analyzePageTwoUpSignature(textContent.items as RawPdfTextItem[], {
          pageWidth: viewport.width,
          pageHeight: viewport.height,
          viewportTransform: viewport.transform,
          styles: textContent.styles as Record<string, { fontFamily?: string }>,
        })
      );
    } finally {
      page.cleanup();
    }
  }

  return inferDocumentTwoUpConsensus(signatures);
}

/**
 * Automatically upgrades an already-stored PDF in IndexedDB using its cached PDF binary
 * whenever `CURRENT_PDF_LAYOUT_VERSION` advances (e.g. improved 2-page reading order &
 * corner page-number filtering), preserving title, folder, Drive links, and OCR notes.
 */
export async function reextractStoredPdfLayout(
  doc: StudyDocument,
  options?: { shouldAbortSave?: () => boolean }
): Promise<StudyDocument | null> {
  if (doc.layoutEngineVersion === CURRENT_PDF_LAYOUT_VERSION) return null;
  if (doc.courseCode === 'TEXT') return null;

  const pdfBuffer =
    memoryPdfBinaryCache.get(doc.id) || (await getPdfBinaryFromDb(doc.id));
  if (!pdfBuffer) return null;

  const loadingTask = pdfjsLib.getDocument(
    buildPdfDocumentParams(pdfBuffer.slice(0))
  );
  let pdf: pdfjsLib.PDFDocumentProxy | null = null;

  try {
    pdf = await loadingTask.promise;
    if (pdf.numPages < 1) return null;

    const documentTwoUpHint = await detectDocumentTwoUpHintFromPdf(pdf);
    const existingByPage = new Map<number, StudyPage>(
      doc.pages.map((p) => [p.pageNumber, p])
    );

    const pages: StudyPage[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      if (options?.shouldAbortSave?.()) return null;
      const page = await pdf.getPage(i);
      const prevPage = existingByPage.get(i);
      try {
        const viewport = page.getViewport({ scale: 1.0 });
        const textContent = await page.getTextContent();
        const combinedItems = await collectPageTextItemsWithAnnotations(
          page,
          textContent
        );
        const {
          paragraphs: extractedParagraphs,
          totalCharCount,
          pageWidth,
          pageHeight,
        } = extractStructuredParagraphsFromItems(
          combinedItems,
          doc.id,
          i,
          {
            pageWidth: viewport.width,
            pageHeight: viewport.height,
            viewportTransform: viewport.transform,
            styles: textContent.styles as Record<
              string,
              { fontFamily?: string }
            >,
            documentTwoUpHint,
          }
        );

        const isScannedOrDiagramPage = totalCharCount < 40;
        const prevRealParagraphs = (prevPage?.paragraphs || []).filter(
          (p) =>
            !p.text
              .toLowerCase()
              .startsWith(
                'this pdf page contains a scanned image or figure without an embedded text layer'
              )
        );
        const paragraphs: StudyParagraph[] =
          extractedParagraphs.length > 0
            ? extractedParagraphs
            : prevPage?.isOcrScanned && prevRealParagraphs.length > 0
              ? prevRealParagraphs
              : [];

        const firstHeading = paragraphs.find(
          (p) => p.isHeading && !p.isPageNumber
        );
        const pageTitle = firstHeading ? firstHeading.text.slice(0, 90) : '';

        pages.push({
          pageNumber: i,
          title: pageTitle,
          paragraphs,
          pageWidth,
          pageHeight,
          hasExactLayout:
            paragraphs.length > 0 || (pageWidth > 0 && pageHeight > 0),
          hasScannedDiagram: isScannedOrDiagramPage,
          pageImageDataUrl: prevPage?.pageImageDataUrl,
          ocrText: prevPage?.ocrText,
          isOcrScanned: false,
          diagramCaption: prevPage?.diagramCaption,
        });
      } finally {
        page.cleanup();
      }
    }

    const upgraded: StudyDocument = {
      ...doc,
      pageCount: pages.length,
      pages,
      layoutEngineVersion: CURRENT_PDF_LAYOUT_VERSION,
    };

    if (options?.shouldAbortSave?.()) return null;
    await saveDocumentToDb(upgraded);
    return upgraded;
  } catch {
    return null;
  } finally {
    if (pdf) {
      try {
        await (pdf as { destroy?: () => Promise<void> }).destroy?.();
      } catch {
        // ignore cleanup error
      }
    }
    try {
      await loadingTask.destroy();
    } catch {
      // ignore cleanup error
    }
  }
}

export function renderPageToCanvasBase64(
  page: StudyPage,
  docTitle: string
): string {
  if (
    page.pageImageDataUrl &&
    /^data:image\/(png|jpeg|jpg|webp);base64,/i.test(page.pageImageDataUrl)
  ) {
    return page.pageImageDataUrl;
  }

  if (typeof document === 'undefined') return '';

  const canvas = document.createElement('canvas');
  canvas.width = 900;
  canvas.height = 620;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48);

  ctx.fillStyle = '#0F172A';
  ctx.font = 'bold 20px sans-serif';
  ctx.fillText(`${docTitle} — Page ${page.pageNumber}`, 48, 68);

  ctx.fillStyle = '#334155';
  ctx.font = 'bold 16px sans-serif';
  ctx.fillText(page.title, 48, 102);

  ctx.font = '14px serif';
  ctx.fillStyle = '#1E293B';

  let y = 142;
  const linesToRender = [
    ...page.paragraphs.map((p) => p.text),
    ...(page.ocrText ? [page.ocrText] : []),
  ];

  for (const block of linesToRender) {
    const words = block.split(' ');
    let currentLine = '';
    for (const w of words) {
      const testLine = currentLine ? `${currentLine} ${w}` : w;
      if (ctx.measureText(testLine).width > 780) {
        ctx.fillText(currentLine, 48, y);
        currentLine = w;
        y += 24;
        if (y > 560) break;
      } else {
        currentLine = testLine;
      }
    }
    if (currentLine && y <= 560) {
      ctx.fillText(currentLine, 48, y);
      y += 32;
    }
  }

  return canvas.toDataURL('image/png');
}
