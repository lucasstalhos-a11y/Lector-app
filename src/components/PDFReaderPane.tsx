import React, { useState, useEffect, useLayoutEffect, useRef, useMemo, useCallback } from 'react';
import {
  Volume2,
  Pause,
  Play,
  Square,
  SkipBack,
  SkipForward,
  Gauge,
  Globe,
  MessageSquarePlus,
  MessageSquareText,
  Trash2,
  Underline as UnderlineIcon,
  Check,
  X,
  Pencil,
  BookOpen,
  Minimize2,
  Loader2,
  ScanText,
  Minus,
  Plus,
  WrapText,
  FileText,
} from 'lucide-react';
import {
  StudyDocument,
  StudyPage,
  HighlightAnnotation,
  ReaderTheme,
  ActiveSearchTarget,
  SupportedDocLang,
  SupportedWordLang,
} from '../types/study';
import {
  ActiveSpeechState,
  SynthesizedWordTiming,
  SupportedNeuralVoice,
  ttsEngine,
  getSkippedCitationTokenMask,
  getVoicesForLang,
  hasSpeakableSpeechText,
} from '../services/ttsEngine';
import {
  buildMergedSpeechUnits,
  detectRepeatedRunningMarginTexts,
  isRunningMarginParagraph,
} from '../services/ttsReadingFlow';
import {
  detectDocumentLanguage,
  getPdfProxyForDocument,
} from '../services/pdfLoader';
import { isParagraphCornerPageNumber } from '../services/pdfLayout';
import {
  analyzePageOcrContext,
  isCanvasVisuallyBlank,
  runLocalOcrOnPdfPage,
} from '../services/localOcr';
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import {
  WordDefinitionSidebar,
  WordDefinitionTarget,
  ResolvedWordPayload,
  schedulePrefetchWordDefinition,
  cancelPrefetchWordDefinition,
  cleanWordToken,
} from './WordDefinitionSidebar';
import { notifyHoverPanelOpened } from './InputDiagnosticsOverlay';
import {
  HOVER_ENCYCLOPEDIA_DELAY_MS,
  HOVER_POINTER_MOVE_DEADZONE_PX,
  NATIVE_HOVER_EVENT_NAME,
  TOUCH_HOLD_ENCYCLOPEDIA_DELAY_MS,
  TOUCH_HOLD_MOVE_TOLERANCE_PX,
  NativeHoverEventDetail,
  WordSidebarMode,
  computeHoverPrefetchDelayMs,
  hasPointerMovedPastDeadzone,
  isHoverCapablePointerType,
  isHoverableWordToken,
  resolveWordSpanFromTarget,
  shouldAcceptHoverEvent,
  shouldAcceptNativeHoverEvent,
  shouldDismissSidebarOnPointerMove,
  shouldKeepHoverForSameWord,
} from '../services/hoverWordPolicy';
import {
  classifySelectionAgainstUnderlines,
  getCleanHighlightNote,
  resolveHighlightRangesInParagraph,
  snapRangeToWordBoundaries,
} from '../services/underlineUtils';
import {
  MIN_SPEED,
  MAX_SPEED,
  snapSpeedRate,
  stepSpeedRate,
  SPEED_SNAP_TARGETS,
  getMaxZoomForDevice,
  clampZoom,
  snapZoomLevel,
  computeWheelZoomTarget,
  computeTouchPinchDistance,
  computeTouchPinchMidpoint,
  computePinchZoomTarget,
  computeSafeCanvasRenderDimensions,
} from '../services/sliderUtils';
import {
  isNativeMobileShell,
  registerReaderMediaSessionActions,
  setReadingWakeLock,
  updateReaderMediaSession,
} from '../services/androidNative';
import {
  computePopoverBounds,
  computeScrubTargetPage,
  shouldToggleImmersiveOnTap,
} from '../services/mobileReaderUtils';
import type { DeviceType } from '../services/environmentDetector';
import {
  PdfViewMode,
  buildReflowCssVars,
  computeAdaptiveReflowStyle,
  pageHasExtractableText,
  resolveEffectivePageViewMode,
  stepFluidZoom,
} from '../services/zoomReflowPolicy';
import { useEnvironment } from '../hooks/useEnvironment';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';

function readSafeAreaInsetsPx(): {
  top: number;
  right: number;
  bottom: number;
  left: number;
} {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return { top: 0, right: 0, bottom: 0, left: 0 };
  }
  const style = window.getComputedStyle(document.documentElement);
  const parseVar = (name: string) => {
    const val = parseFloat(style.getPropertyValue(name) || '0');
    return Number.isFinite(val) && val > 0 ? val : 0;
  };
  return {
    top: parseVar('--sat'),
    right: parseVar('--sar'),
    bottom: parseVar('--sab'),
    left: parseVar('--sal'),
  };
}

export interface PDFReaderPaneProps {
  documents?: StudyDocument[];
  currentDocument: StudyDocument;
  currentPageNumber: number;
  pageJumpRequest?: { pageNumber: number; flash?: boolean; seq: number } | null;
  paragraphJumpRequest?: {
    pageNumber: number;
    paragraphId?: string;
    wordIdx?: number;
    flash?: boolean;
    seq: number;
  } | null;
  onSelectPage: (pageNumber: number) => void;
  highlights: HighlightAnnotation[];
  onAddHighlight: (
    pageNumber: number,
    paragraphId: string,
    selectedText: string,
    note?: string,
    charStart?: number,
    charEnd?: number
  ) => Promise<HighlightAnnotation> | HighlightAnnotation | void;
  onUpdateHighlightNote: (id: string, note?: string) => Promise<void> | void;
  onDeleteHighlight: (id: string) => Promise<void> | void;
  readerTheme: ReaderTheme;
  activeSearchTarget: ActiveSearchTarget | null;
  zoom: number;
  onZoomChange?: (nextZoom: number) => void;
  pdfViewMode?: PdfViewMode;
  onPdfViewModeChange?: (mode: PdfViewMode) => void;
  underlineMode: boolean;
  onToggleUnderlineMode: () => void;
  isFocusDimmed?: boolean;
  onExitFocusDimmed?: () => void;
  onToggleFocusDimmed?: () => void;
  onOverlayOpenChange?: (hasOpenOverlay: boolean) => void;
  disableGlobalShortcuts?: boolean;
  hoverLookupEnabled?: boolean;
  hoverDelayMs?: number;
  touchHoldDelayMs?: number;
  autoScrollWhileReading?: boolean;
  reflowFontSizePx?: number | null;
  reflowLineSpacingMultiplier?: number;
  onWordResolved?: (payload: ResolvedWordPayload) => void;
  onUpdateDocumentPage?: (
    docId: string,
    updatedPage: StudyPage,
    detectedLang?: SupportedDocLang
  ) => void | Promise<void>;
  onShowToast?: (message: string) => void;
  onRegisterBackHandler?: (handler: (() => boolean) | null) => void;
}

interface AnchorRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

type UnderlinePopoverState =
  | {
      kind: 'selection';
      pageNumber: number;
      paragraphId: string;
      selectedText: string;
      charStart: number;
      charEnd: number;
      anchorRect: AnchorRect;
    }
  | {
      kind: 'highlight';
      highlightId: string;
      pageNumber: number;
      paragraphId: string;
      selectedText: string;
      note: string;
      isEditingComment: boolean;
      wordIdx?: number;
      wordToken?: string;
      paragraphText?: string;
      anchorRect: AnchorRect;
    };

function getParagraphSelectionRange(
  paraEl: HTMLElement,
  paragraphText: string,
  range: Range
): { start: number; end: number } | null {
  if (
    !paraEl.contains(range.startContainer) ||
    !paraEl.contains(range.endContainer)
  ) {
    return null;
  }

  const measureOffset = (
    targetNode: Node,
    nodeOffset: number
  ): number | null => {
    let total = 0;
    let found: number | null = null;

    const walk = (node: Node): boolean => {
      if (node instanceof HTMLElement && node.dataset.underlineBadge === 'true') {
        return false;
      }

      if (node === targetNode) {
        if (node.nodeType === Node.TEXT_NODE) {
          found = total + Math.min(nodeOffset, node.textContent?.length ?? 0);
          return true;
        }
        const children = node.childNodes;
        const limit = Math.min(nodeOffset, children.length);
        for (let i = 0; i < limit; i++) {
          const child = children[i];
          if (
            child instanceof HTMLElement &&
            child.dataset.underlineBadge === 'true'
          ) {
            continue;
          }
          total += child.textContent?.length ?? 0;
        }
        found = total;
        return true;
      }

      if (node.nodeType === Node.TEXT_NODE) {
        total += node.textContent?.length ?? 0;
        return false;
      }

      const children = node.childNodes;
      for (let i = 0; i < children.length; i++) {
        if (walk(children[i])) return true;
      }
      return false;
    };

    walk(paraEl);
    if (found === null) return null;
    return Math.max(0, Math.min(paragraphText.length, found));
  };

  const start = measureOffset(range.startContainer, range.startOffset);
  const end = measureOffset(range.endContainer, range.endOffset);
  if (start === null || end === null) return null;

  return {
    start: Math.min(start, end),
    end: Math.max(start, end),
  };
}

interface PageArticleProps {
  page: StudyPage;
  docId: string;
  docTitle: string;
  docCourseCode: string;
  docPageCount: number;
  docLang: SupportedDocLang;
  zoom: number;
  portraitBaseWidthPx: number;
  landscapeBaseWidthPx: number;
  availableReaderWidthPx: number;
  reflowFontBasePx: number;
  reflowLineSpacingMultiplier: number;
  isPhoneViewport: boolean;
  deviceType: DeviceType;
  isLandscapeViewport: boolean;
  pdfViewMode: PdfViewMode;
  onSwitchToOriginalPdf?: (pageNumber: number) => void;
  onSwitchToReflow?: (pageNumber: number) => void;
  readerTheme: ReaderTheme;
  paperThemeClasses: string;
  pdfProxy: PDFDocumentProxy | null;
  skipCitations: boolean;
  pageHighlights: HighlightAnnotation[];
  activeUnderlineId: string | null;
  searchQuery: string | null;
  activeSearchParagraphId: string | null;
  activeSearchWordIndex: number;
  activeSearchCharStart: number;
  activeSearchCharEnd: number;
  activeSpeechParaId: string | null;
  activeSpeechIsPaused: boolean;
  activeSpeechIsSynthesizing: boolean;
  activeSpeechWords: SynthesizedWordTiming[];
  flashedParagraphId: string | null;
  flashedWordIdx: number;
  registerPageRef: (pageNumber: number, el: HTMLElement | null) => void;
  registerParagraphRef: (paraId: string, el: HTMLDivElement | null) => void;
  onStartReadingPage: (pageNumber: number) => void;
  onTextMouseUp: (
    pageNumber: number,
    paragraphId: string,
    paragraphText: string,
    trigger?: 'mouse' | 'touch' | 'selectionchange'
  ) => void;
  onWordClick: (
    e: React.MouseEvent,
    pageNumber: number,
    paragraphId: string,
    wordIdx: number,
    wordToken: string,
    paragraphText: string,
    matchingHighlight?: HighlightAnnotation
  ) => void;
  onOpenUnderlinePopover: (
    highlight: HighlightAnnotation,
    anchorEl: HTMLElement,
    options?: {
      editComment?: boolean;
      wordIdx?: number;
      wordToken?: string;
      paragraphText?: string;
    }
  ) => void;
  isOcrScanning?: boolean;
  medianDocChars?: number;
  onScanPageOcr?: (pageNumber: number) => void;
  onAutoEnqueuePageOcr?: (pageNumber: number) => void;
}

// Limit concurrent offscreen PDF.js canvas renders so settling after zoom or fast scrolling
// never saturates CPU cores or freezes interactive responsiveness.
const MAX_CONCURRENT_PDF_RENDERS = 2;
let activePdfRenderCount = 0;
const pendingPdfRenderQueue: Array<() => void> = [];

function acquirePdfRenderSlot(isCancelled: () => boolean): Promise<boolean> {
  if (isCancelled()) return Promise.resolve(false);
  if (activePdfRenderCount < MAX_CONCURRENT_PDF_RENDERS) {
    activePdfRenderCount++;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    pendingPdfRenderQueue.push(() => {
      if (isCancelled()) {
        resolve(false);
        return;
      }
      activePdfRenderCount++;
      resolve(true);
    });
  });
}

function releasePdfRenderSlot() {
  activePdfRenderCount = Math.max(0, activePdfRenderCount - 1);
  while (
    activePdfRenderCount < MAX_CONCURRENT_PDF_RENDERS &&
    pendingPdfRenderQueue.length > 0
  ) {
    const next = pendingPdfRenderQueue.shift();
    next?.();
  }
}

const MemoizedPageArticle = React.memo<PageArticleProps>(
  ({
    page,
    docTitle,
    docCourseCode,
    docPageCount,
    docLang,
    zoom,
    portraitBaseWidthPx,
    landscapeBaseWidthPx,
    availableReaderWidthPx,
    reflowFontBasePx,
    reflowLineSpacingMultiplier,
    isPhoneViewport,
    deviceType,
    isLandscapeViewport,
    pdfViewMode,
    onSwitchToOriginalPdf,
    onSwitchToReflow,
    readerTheme,
    paperThemeClasses,
    pdfProxy,
    skipCitations,
    pageHighlights,
    activeUnderlineId,
    searchQuery,
    activeSearchParagraphId,
    activeSearchWordIndex,
    activeSearchCharStart,
    activeSearchCharEnd,
    activeSpeechParaId,
    activeSpeechIsPaused,
    activeSpeechIsSynthesizing,
    activeSpeechWords,
    flashedParagraphId,
    flashedWordIdx,
    registerPageRef,
    registerParagraphRef,
    onStartReadingPage,
    onTextMouseUp,
    onWordClick,
    onOpenUnderlinePopover,
    isOcrScanning = false,
    medianDocChars = 0,
    onScanPageOcr,
    onAutoEnqueuePageOcr,
  }) => {
    const isActivelyPlaying =
      activeSpeechParaId !== null && !activeSpeechIsPaused;

    const hasExactLayout = Boolean(
      page.pageWidth &&
        page.pageHeight &&
        page.pageWidth > 0 &&
        page.pageHeight > 0 &&
        (page.hasExactLayout || Boolean(pdfProxy))
    );
    const hasExtractableText = useMemo(
      () => pageHasExtractableText(page.paragraphs),
      [page.paragraphs]
    );
    const effectiveViewMode = resolveEffectivePageViewMode({
      device: deviceType,
      preferredMode: pdfViewMode,
      hasExactLayout,
      hasExtractableText,
      isScannedOrDiagramPage: Boolean(page.hasScannedDiagram && !hasExtractableText),
    });
    const isExactPdfPage = effectiveViewMode === 'original' && hasExactLayout;

    const exactSheetRef = useRef<HTMLDivElement | null>(null);
    const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const hasPaintedOnceRef = useRef<boolean>(false);
    const autoContextCheckedRef = useRef<boolean>(false);
    const pageRef = useRef(page);
    pageRef.current = page;
    const medianDocCharsRef = useRef(medianDocChars);
    medianDocCharsRef.current = medianDocChars;
    const onAutoEnqueuePageOcrRef = useRef(onAutoEnqueuePageOcr);
    onAutoEnqueuePageOcrRef.current = onAutoEnqueuePageOcr;
    const lastRenderedSpecRef = useRef<{
      displayWidth: number;
      dpr: number;
    } | null>(null);
    const [canvasRendered, setCanvasRendered] = useState(false);
    const [isNearViewport, setIsNearViewport] = useState(false);

    const pageParagraphIds = useMemo(
      () => new Set(page.paragraphs.map((p) => p.id)),
      [page.paragraphs]
    );

    // Re-apply active .highlight-word marker synchronously after any page re-render
    // (e.g. zoom or highlight update) without causing per-word React re-renders.
    useLayoutEffect(() => {
      if (
        !activeSpeechParaId ||
        activeSpeechIsPaused ||
        activeSpeechIsSynthesizing ||
        !pageParagraphIds.has(activeSpeechParaId)
      ) {
        return;
      }
      const engine = ttsEngine as unknown as {
        reapplyActiveHighlight?: () => void;
        getState: () => ActiveSpeechState;
      };
      if (typeof engine.reapplyActiveHighlight === 'function') {
        engine.reapplyActiveHighlight();
        return;
      }
      if (typeof document === 'undefined') return;
      const st = engine.getState();
      if (!st.isPlaying || st.isPaused || st.isSynthesizing || st.wordIndex < 0) {
        return;
      }
      const targetId = `tts-word-${st.paragraphId}-${st.wordIndex}`;
      const targetEl = document.getElementById(targetId);
      if (targetEl && !targetEl.classList.contains('highlight-word')) {
        targetEl.classList.add('highlight-word');
      }
      if (targetEl?.dataset.hasCont === 'true') {
        document
          .querySelectorAll(`[data-cont-for="${targetId}"]`)
          .forEach((contEl) => {
            if (!contEl.classList.contains('highlight-word')) {
              contEl.classList.add('highlight-word');
            }
          });
      }
    });

    useEffect(() => {
      hasPaintedOnceRef.current = false;
      autoContextCheckedRef.current = false;
      lastRenderedSpecRef.current = null;
      setCanvasRendered(false);
    }, [pdfProxy, page.pageNumber]);

    useEffect(() => {
      if (!isExactPdfPage || !pdfProxy) {
        hasPaintedOnceRef.current = false;
        lastRenderedSpecRef.current = null;
        setCanvasRendered(false);
        return;
      }
      const el = exactSheetRef.current;
      if (!el || typeof IntersectionObserver === 'undefined') {
        setIsNearViewport(true);
        return;
      }
      const observer = new IntersectionObserver(
        (entries) => {
          const latest = entries[entries.length - 1];
          if (latest) {
            setIsNearViewport(latest.isIntersecting);
          }
        },
        { rootMargin: '1200px 0px' }
      );
      observer.observe(el);
      return () => observer.disconnect();
    }, [isExactPdfPage, pdfProxy, page.pageNumber]);

    // Release far-offscreen canvas GPU backing stores so long multi-page PDFs
    // never exhaust browser VRAM and silently blank pages to solid white.
    useEffect(() => {
      if (isNearViewport) return;
      if (!hasPaintedOnceRef.current) return;
      const visibleCanvas = pdfCanvasRef.current;
      if (visibleCanvas) {
        visibleCanvas.width = 0;
        visibleCanvas.height = 0;
      }
      hasPaintedOnceRef.current = false;
      lastRenderedSpecRef.current = null;
      setCanvasRendered(false);
    }, [isNearViewport]);

    useEffect(() => {
      if (!isExactPdfPage || !pdfProxy || !isNearViewport) return;

      const zoomScale = clampZoom(zoom, getMaxZoomForDevice(deviceType)) / 100;
      const aspect = (page.pageWidth || 595.28) / (page.pageHeight || 841.89);
      const envBaseWidth =
        aspect > 1.05 ? landscapeBaseWidthPx : portraitBaseWidthPx;
      const fitBaseWidth =
        availableReaderWidthPx > 0
          ? Math.min(envBaseWidth, Math.max(260, availableReaderWidthPx))
          : envBaseWidth;
      const displayWidth = Math.round(fitBaseWidth * zoomScale);
      const dpr =
        typeof window !== 'undefined'
          ? Math.min(2.25, Math.max(1.25, window.devicePixelRatio || 1))
          : 1.5;

      // Skip redundant re-render if this page already painted cleanly at the current width & DPR
      if (
        hasPaintedOnceRef.current &&
        lastRenderedSpecRef.current &&
        Math.abs(lastRenderedSpecRef.current.displayWidth - displayWidth) <= 2 &&
        Math.abs(lastRenderedSpecRef.current.dpr - dpr) < 0.05
      ) {
        return;
      }

      let cancelled = false;
      let activeRenderTask: { cancel?: () => void; promise: Promise<unknown> } | null = null;
      let debounceTimer: ReturnType<typeof setTimeout> | null = null;

      const executeDoubleBufferedRender = async () => {
        const acquired = await acquirePdfRenderSlot(() => cancelled);
        if (!acquired || cancelled) return;
        const offscreen = document.createElement('canvas');
        let renderedPdfPage: PDFPageProxy | null = null;
        try {
          renderedPdfPage = await pdfProxy.getPage(page.pageNumber);
          const pdfPage = renderedPdfPage;
          if (cancelled) return;

          const baseViewport = pdfPage.getViewport({ scale: 1.0 });
          const truePageW = baseViewport.width || page.pageWidth || 595.28;
          const truePageH = baseViewport.height || page.pageHeight || 841.89;

          const { renderScale, targetW, targetH } =
            computeSafeCanvasRenderDimensions(
              truePageW,
              truePageH,
              displayWidth,
              dpr
            );

          const viewport = pdfPage.getViewport({ scale: renderScale });

          // Render onto an isolated offscreen canvas so the visible canvas is NEVER wiped blank
          // or subject to PDF.js concurrent-render collisions during phone rotation or zoom.
          offscreen.width = targetW;
          offscreen.height = targetH;
          const offCtx = offscreen.getContext('2d');
          if (!offCtx) return;

          offCtx.fillStyle = '#FFFFFF';
          offCtx.fillRect(0, 0, targetW, targetH);

          const task = pdfPage.render({
            canvasContext: offCtx,
            viewport,
            canvas: offscreen,
          } as Parameters<typeof pdfPage.render>[0]);
          activeRenderTask = task;
          await task.promise;
          if (cancelled) return;

          // Guard against PDFs whose display OCG layers or broken image decoders paint an all-white canvas
          let renderedBlank = isCanvasVisuallyBlank(offscreen);
          if (renderedBlank) {
            offCtx.fillStyle = '#FFFFFF';
            offCtx.fillRect(0, 0, targetW, targetH);
            const printTask = pdfPage.render({
              canvasContext: offCtx,
              viewport,
              canvas: offscreen,
              intent: 'print',
            } as Parameters<typeof pdfPage.render>[0]);
            activeRenderTask = printTask;
            await printTask.promise;
            if (cancelled) return;
            renderedBlank = isCanvasVisuallyBlank(offscreen);
          }

          const latestPage = pageRef.current;
          const pageHasExtractedText = latestPage.paragraphs.some(
            (p) => !p.isPageNumber && p.text.trim().length > 0
          );

          if (renderedBlank && pageHasExtractedText) {
            // Keep positioned fallback text visible in dark ink instead of hiding it under a white sheet
            hasPaintedOnceRef.current = true;
            lastRenderedSpecRef.current = { displayWidth, dpr };
            setCanvasRendered(false);
            return;
          }

          const visibleCanvas = pdfCanvasRef.current;
          if (!visibleCanvas) return;
          const visibleCtx = visibleCanvas.getContext('2d');
          if (!visibleCtx) return;

          visibleCanvas.width = targetW;
          visibleCanvas.height = targetH;
          visibleCtx.drawImage(offscreen, 0, 0);

          hasPaintedOnceRef.current = true;
          lastRenderedSpecRef.current = { displayWidth, dpr };
          setCanvasRendered(true);

          // Automatically inspect rendered page context once to detect scanned pages,
          // garbled font encodings, or printed ink lines missing from the native PDF text layer.
          if (
            !renderedBlank &&
            !latestPage.isOcrScanned &&
            !autoContextCheckedRef.current &&
            onAutoEnqueuePageOcrRef.current
          ) {
            autoContextCheckedRef.current = true;
            const analysis = analyzePageOcrContext(
              offscreen,
              latestPage,
              medianDocCharsRef.current
            );
            if (analysis.needsOcr) {
              onAutoEnqueuePageOcrRef.current(latestPage.pageNumber);
            }
          }
        } catch {
          // Cancelled renders leave the previously painted bitmap intact on screen
        } finally {
          try {
            renderedPdfPage?.cleanup?.();
          } catch {}
          offscreen.width = 0;
          offscreen.height = 0;
          releasePdfRenderSlot();
        }
      };

      // First paint starts immediately; subsequent resizes/rotations/zooms debounce briefly while
      // CSS smoothly scales the existing crisp bitmap so text never flashes or lags.
      if (hasPaintedOnceRef.current) {
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          void executeDoubleBufferedRender();
        }, 120);
      } else {
        void executeDoubleBufferedRender();
      }

      return () => {
        cancelled = true;
        if (debounceTimer !== null) {
          clearTimeout(debounceTimer);
        }
        try {
          activeRenderTask?.cancel?.();
        } catch {
          // ignore
        }
      };
    }, [
      isExactPdfPage,
      pdfProxy,
      isNearViewport,
      page.pageNumber,
      page.pageWidth,
      page.pageHeight,
      zoom,
      portraitBaseWidthPx,
      landscapeBaseWidthPx,
      availableReaderWidthPx,
    ]);

    useEffect(() => {
      return () => {
        const c = pdfCanvasRef.current;
        if (c) {
          c.width = 0;
          c.height = 0;
        }
      };
    }, []);

    const renderParagraphWords = (paraId: string, text: string) => {
      const isSpeakingThis = activeSpeechParaId === paraId;

      const paraHighlights = pageHighlights.filter(
        (h) => h.paragraphId === paraId
      );

      const underlineRanges = resolveHighlightRangesInParagraph(
        text,
        paraHighlights
      );

      const searchRanges: { start: number; end: number }[] = [];
      if (searchQuery) {
        const lowerText = text.toLowerCase();
        const lowerSearch = searchQuery.toLowerCase();
        let fromIdx = 0;
        while (fromIdx < lowerText.length) {
          const found = lowerText.indexOf(lowerSearch, fromIdx);
          if (found === -1) break;
          searchRanges.push({
            start: found,
            end: found + searchQuery.length,
          });
          fromIdx = found + Math.max(1, searchQuery.length);
        }
      }

      const citationMask = skipCitations ? getSkippedCitationTokenMask(text) : [];

      const parts = String(text || '').split(/(\s+)/);
      const elements: React.ReactNode[] = [];
      let wordIdx = 0;
      let charCursor = 0;

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part) continue;

        const partStart = charCursor;
        const partEnd = charCursor + part.length;
        charCursor = partEnd;

        const matchedUnderline = underlineRanges.find(
          (r) => partStart < r.end && partEnd > r.start
        );
        const isActiveUnderline =
          Boolean(matchedUnderline) &&
          matchedUnderline?.id === activeUnderlineId;

        if (/^\s+$/.test(part)) {
          elements.push(
            <span
              key={`sep-${i}`}
              onClick={(e) => {
                if (!isActivelyPlaying && matchedUnderline) {
                  e.stopPropagation();
                  onOpenUnderlinePopover(
                    matchedUnderline.highlight,
                    e.currentTarget
                  );
                }
              }}
              className={
                matchedUnderline
                  ? `underline decoration-[2.5px] underline-offset-4 cursor-pointer ${
                      isActiveUnderline
                        ? 'decoration-amber-500 dark:decoration-yellow-300 bg-amber-300/45 dark:bg-yellow-400/30'
                        : 'decoration-amber-500/85 dark:decoration-yellow-400 bg-amber-300/25 dark:bg-yellow-400/15'
                    }`
                  : undefined
              }
            >
              {part}
            </span>
          );
        } else {
          const currentIdx = wordIdx;
          const wordObj = isSpeakingThis
            ? activeSpeechWords[currentIdx]
            : undefined;
          const startMs = wordObj?.start ?? 0;
          const endMs = wordObj?.end ?? 0;

          const isBrieflyFlashed =
            flashedParagraphId === paraId && flashedWordIdx === currentIdx;

          const isActiveSearchOccurrence =
            activeSearchParagraphId === paraId &&
            (activeSearchCharStart >= 0 &&
            activeSearchCharEnd > activeSearchCharStart
              ? partStart < activeSearchCharEnd &&
                partEnd > activeSearchCharStart
              : currentIdx === activeSearchWordIndex);

          const isPassiveSearchMatch =
            !isActiveSearchOccurrence &&
            searchRanges.some((r) => partStart < r.end && partEnd > r.start);

          const isSavedUnderline = Boolean(matchedUnderline);
          const isSkippedCitation = Boolean(citationMask[currentIdx]);

          let wordStyleClass =
            'hover:bg-amber-100/70 dark:hover:bg-yellow-500/20 rounded-[3px]';
          if (isBrieflyFlashed) {
            wordStyleClass =
              'bg-sky-200/85 dark:bg-sky-500/35 text-slate-950 dark:text-white rounded-[3px] ring-1 ring-sky-400/80 transition-colors duration-200';
          } else if (isActiveSearchOccurrence) {
            wordStyleClass =
              'bg-orange-500 text-white font-semibold rounded-[3px] ring-2 ring-orange-400 shadow-xs';
          } else if (isPassiveSearchMatch) {
            wordStyleClass =
              'bg-amber-200/85 dark:bg-amber-500/30 text-black dark:text-white rounded-[3px]';
          } else if (isSavedUnderline) {
            wordStyleClass = isActiveUnderline
              ? 'underline decoration-[2.5px] decoration-amber-500 dark:decoration-yellow-300 underline-offset-4 bg-amber-300/45 dark:bg-yellow-400/30'
              : 'underline decoration-[2.5px] decoration-amber-500/85 dark:decoration-yellow-400 underline-offset-4 bg-amber-300/25 dark:bg-yellow-400/15 hover:bg-amber-300/35 dark:hover:bg-yellow-400/25';
          } else if (isSpeakingThis && isSkippedCitation) {
            wordStyleClass = 'opacity-45';
          }

          const underlineComment = matchedUnderline
            ? getCleanHighlightNote(matchedUnderline.highlight.note)
            : undefined;

          elements.push(
            <span
              key={`word-${currentIdx}`}
              id={`tts-word-${paraId}-${currentIdx}`}
              data-para-id={paraId}
              data-word-idx={currentIdx}
              role="button"
              tabIndex={0}
              data-start={startMs}
              data-end={endMs}
              onClick={(e) => {
                if (e.currentTarget instanceof HTMLElement) {
                  e.currentTarget.blur();
                }
                onWordClick(
                  e,
                  page.pageNumber,
                  paraId,
                  currentIdx,
                  part,
                  text,
                  matchedUnderline?.highlight
                );
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  onWordClick(
                    e as unknown as React.MouseEvent,
                    page.pageNumber,
                    paraId,
                    currentIdx,
                    part,
                    text,
                    matchedUnderline?.highlight
                  );
                }
              }}
              title={
                isActivelyPlaying
                  ? `Click to jump and read from "${part}"`
                  : matchedUnderline
                    ? underlineComment
                      ? `Comment: ${underlineComment} (Click to edit or remove)`
                      : 'Click to add comment or remove underline'
                    : undefined
              }
              className={`inline cursor-pointer ${isSpeakingThis ? '' : 'transition-colors'} focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${wordStyleClass}`}
            >
              {part}
            </span>
          );

          // Show a subtle inline comment indicator right at the closing word of a commented underline
          if (
            matchedUnderline &&
            underlineComment &&
            partEnd >= matchedUnderline.end
          ) {
            elements.push(
              <button
                key={`hl-note-${matchedUnderline.id}-${currentIdx}`}
                type="button"
                data-underline-badge="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenUnderlinePopover(
                    matchedUnderline.highlight,
                    e.currentTarget
                  );
                }}
                title={`Comment: ${underlineComment}`}
                aria-label="View or edit underline comment"
                className="relative inline-flex items-center justify-center align-super ml-0.5 mr-0.5 px-1 py-0.5 rounded bg-amber-300/70 dark:bg-yellow-400/30 text-amber-950 dark:text-yellow-200 hover:bg-amber-400/80 dark:hover:bg-yellow-400/50 transition-colors cursor-pointer select-none after:content-[''] after:absolute after:-inset-2"
              >
                <MessageSquareText className="w-2.5 h-2.5" />
              </button>
            );
          }
          wordIdx++;
        }
      }

      return <>{elements}</>;
    };

    const renderExactPdfBlock = (para: StudyPage['paragraphs'][0]) => {
      const layout = para.layout;
      if (!layout || !layout.wordBoxes || layout.wordBoxes.length === 0) {
        return null;
      }
      // Corner / margin page numbers are already rendered crisply on the PDF canvas;
      // omit interactive overlay so they are never accidentally read aloud.
      if (canvasRendered && isParagraphCornerPageNumber(para)) {
        return null;
      }

      const isSpeakingThis = activeSpeechParaId === para.id;
      const paraHighlights = pageHighlights.filter(
        (h) => h.paragraphId === para.id
      );
      const underlineRanges = resolveHighlightRangesInParagraph(
        para.text,
        paraHighlights
      );

      const searchRanges: { start: number; end: number }[] = [];
      if (searchQuery) {
        const lowerText = para.text.toLowerCase();
        const lowerSearch = searchQuery.toLowerCase();
        let fromIdx = 0;
        while (fromIdx < lowerText.length) {
          const found = lowerText.indexOf(lowerSearch, fromIdx);
          if (found === -1) break;
          searchRanges.push({
            start: found,
            end: found + searchQuery.length,
          });
          fromIdx = found + Math.max(1, searchQuery.length);
        }
      }

      const citationMask = skipCitations
        ? getSkippedCitationTokenMask(para.text)
        : [];
      const parts = String(para.text || '').split(/(\s+)/);
      const blockWidth = Math.max(0.1, layout.wPct);
      const blockHeight = Math.max(0.1, layout.hPct);
      const fontCqw =
        ((layout.fontSizePt || 11) / (page.pageWidth || 595.28)) * 100;
      const fontCls =
        layout.fontCategory === 'mono'
          ? 'font-mono'
          : layout.fontCategory === 'sans'
            ? 'font-sans'
            : 'font-reader';

      if (!canvasRendered) {
        return (
          <div
            key={para.id}
            data-para-id={para.id}
            data-page-number={page.pageNumber}
            ref={(el) => registerParagraphRef(para.id, el)}
            onMouseUp={() =>
              onTextMouseUp(page.pageNumber, para.id, para.text, 'mouse')
            }
            onTouchEnd={() =>
              onTextMouseUp(page.pageNumber, para.id, para.text, 'touch')
            }
            style={{
              left: `${layout.xPct}%`,
              top: `${layout.yPct}%`,
              width: `${Math.min(100 - layout.xPct, blockWidth + 1.2)}%`,
              fontSize: `${fontCqw.toFixed(3)}cqw`,
              lineHeight: layout.lineHeightRatio || 1.3,
              textAlign: layout.align || 'left',
              fontWeight: layout.isBold ? 700 : 400,
              fontStyle: layout.isItalic ? 'italic' : 'normal',
            }}
            className={`absolute ${fontCls} ${
              para.isHeading ? 'text-black dark:text-white' : ''
            }`}
          >
            {renderParagraphWords(para.id, para.text)}
          </div>
        );
      }

      const wordElements: React.ReactNode[] = [];
      let wordIdx = 0;
      let charCursor = 0;

      for (let i = 0; i < parts.length; i++) {
        const part = parts[i];
        if (!part) continue;
        const partStart = charCursor;
        const partEnd = charCursor + part.length;
        charCursor = partEnd;

        if (/^\s+$/.test(part)) {
          wordElements.push(
            <span
              key={`sep-${i}`}
              className="sr-only select-text"
            >
              {part}
            </span>
          );
          continue;
        }

        const currentIdx = wordIdx;
        const wb = layout.wordBoxes[currentIdx];
        wordIdx++;
        if (!wb) continue;

        const matchedUnderline = underlineRanges.find(
          (r) => partStart < r.end && partEnd > r.start
        );
        const isActiveUnderline =
          Boolean(matchedUnderline) &&
          matchedUnderline?.id === activeUnderlineId;

        const wordObj = isSpeakingThis
          ? activeSpeechWords[currentIdx]
          : undefined;
        const startMs = wordObj?.start ?? 0;
        const endMs = wordObj?.end ?? 0;

        const isBrieflyFlashed =
          flashedParagraphId === para.id && flashedWordIdx === currentIdx;
        const isActiveSearchOccurrence =
          activeSearchParagraphId === para.id &&
          (activeSearchCharStart >= 0 &&
          activeSearchCharEnd > activeSearchCharStart
            ? partStart < activeSearchCharEnd && partEnd > activeSearchCharStart
            : currentIdx === activeSearchWordIndex);
        const isPassiveSearchMatch =
          !isActiveSearchOccurrence &&
          searchRanges.some((r) => partStart < r.end && partEnd > r.start);
        const isSavedUnderline = Boolean(matchedUnderline);
        const isSkippedCitation = Boolean(citationMask[currentIdx]);

        const relLeft = ((wb.xPct - layout.xPct) / blockWidth) * 100;
        const relTop = ((wb.yPct - layout.yPct) / blockHeight) * 100;
        const relWidth = (wb.wPct / blockWidth) * 100;
        const relHeight = (wb.hPct / blockHeight) * 100;

        let overlayClass =
          'text-transparent hover:bg-amber-300/35 dark:hover:bg-yellow-400/25 rounded-[2px]';
        if (isBrieflyFlashed) {
          overlayClass =
            'bg-sky-300/60 dark:bg-sky-500/45 text-transparent rounded-[2px] ring-1 ring-sky-400';
        } else if (isActiveSearchOccurrence) {
          overlayClass =
            'bg-orange-400/85 text-transparent mix-blend-multiply dark:mix-blend-normal dark:bg-orange-500 dark:text-white rounded-[2px] ring-2 ring-orange-500';
        } else if (isPassiveSearchMatch) {
          overlayClass =
            'bg-amber-300/55 dark:bg-amber-500/35 text-transparent rounded-[2px]';
        } else if (isSavedUnderline) {
          overlayClass = isActiveUnderline
            ? 'text-transparent border-b-[2.5px] border-amber-500 dark:border-yellow-300 bg-amber-300/40 dark:bg-yellow-400/30'
            : 'text-transparent border-b-[2.5px] border-amber-500/85 dark:border-yellow-400 bg-amber-300/25 dark:bg-yellow-400/20';
        } else if (isSpeakingThis && isSkippedCitation) {
          overlayClass = 'text-transparent opacity-45';
        }

        const underlineComment = matchedUnderline
          ? getCleanHighlightNote(matchedUnderline.highlight.note)
          : undefined;

        wordElements.push(
          <span
            key={`word-${currentIdx}`}
            id={`tts-word-${para.id}-${currentIdx}`}
            data-para-id={para.id}
            data-word-idx={currentIdx}
            data-exact-pdf-word="true"
            data-has-cont={wb.cont ? 'true' : undefined}
            role="button"
            tabIndex={0}
            data-start={startMs}
            data-end={endMs}
            style={{
              left: `${relLeft}%`,
              top: `${relTop}%`,
              width: `${Math.max(0.1, relWidth)}%`,
              height: `${Math.max(0.1, relHeight)}%`,
              fontSize: `${fontCqw.toFixed(3)}cqw`,
              lineHeight: 1,
              fontWeight: layout.isBold ? 700 : 400,
              fontStyle: layout.isItalic ? 'italic' : 'normal',
            }}
            onClick={(e) => {
              if (e.currentTarget instanceof HTMLElement) {
                e.currentTarget.blur();
              }
              onWordClick(
                e,
                page.pageNumber,
                para.id,
                currentIdx,
                part,
                para.text,
                matchedUnderline?.highlight
              );
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onWordClick(
                  e as unknown as React.MouseEvent,
                  page.pageNumber,
                  para.id,
                  currentIdx,
                  part,
                  para.text,
                  matchedUnderline?.highlight
                );
              }
            }}
            title={
              isActivelyPlaying
                ? `Click to jump and read from "${part}"`
                : matchedUnderline
                  ? underlineComment
                    ? `Comment: ${underlineComment} (Click to edit or remove)`
                    : 'Click to add comment or remove underline'
                  : undefined
            }
            className={`pointer-events-auto absolute flex items-center whitespace-nowrap overflow-hidden select-text cursor-pointer focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-400 ${fontCls} ${overlayClass}`}
          >
            {part}
          </span>
        );

        if (wb.cont) {
          const contLeft = ((wb.cont.xPct - layout.xPct) / blockWidth) * 100;
          const contTop = ((wb.cont.yPct - layout.yPct) / blockHeight) * 100;
          const contWidth = (wb.cont.wPct / blockWidth) * 100;
          const contHeight = (wb.cont.hPct / blockHeight) * 100;
          wordElements.push(
            <span
              key={`word-cont-${currentIdx}`}
              data-cont-for={`tts-word-${para.id}-${currentIdx}`}
              data-para-id={para.id}
              data-word-idx={currentIdx}
              data-exact-pdf-word="true"
              role="button"
              style={{
                left: `${contLeft}%`,
                top: `${contTop}%`,
                width: `${Math.max(0.1, contWidth)}%`,
                height: `${Math.max(0.1, contHeight)}%`,
              }}
              onClick={(e) => {
                onWordClick(
                  e,
                  page.pageNumber,
                  para.id,
                  currentIdx,
                  part,
                  para.text,
                  matchedUnderline?.highlight
                );
              }}
              title={
                isActivelyPlaying
                  ? `Click to jump and read from "${part}"`
                  : undefined
              }
              className={`pointer-events-auto cursor-pointer absolute ${overlayClass}`}
            />
          );
        }

        if (
          matchedUnderline &&
          underlineComment &&
          partEnd >= matchedUnderline.end
        ) {
          wordElements.push(
            <button
              key={`hl-note-${matchedUnderline.id}-${currentIdx}`}
              type="button"
              data-underline-badge="true"
              style={{
                left: `${Math.min(98, relLeft + relWidth)}%`,
                top: `${Math.max(0, relTop - 1.5)}%`,
              }}
              onClick={(e) => {
                e.stopPropagation();
                onOpenUnderlinePopover(
                  matchedUnderline.highlight,
                  e.currentTarget
                );
              }}
              title={`Comment: ${underlineComment}`}
              aria-label="View or edit underline comment"
              className="pointer-events-auto absolute z-10 inline-flex items-center justify-center px-1 py-0.5 rounded bg-amber-300/85 dark:bg-yellow-400/45 text-amber-950 dark:text-yellow-100 hover:bg-amber-400 transition-colors cursor-pointer select-none shadow-xs after:content-[''] after:absolute after:-inset-2"
            >
              <MessageSquareText className="w-2.5 h-2.5" />
            </button>
          );
        }
      }

      return (
        <div
          key={para.id}
          data-para-id={para.id}
          data-page-number={page.pageNumber}
          ref={(el) => registerParagraphRef(para.id, el)}
          onMouseUp={() =>
            onTextMouseUp(page.pageNumber, para.id, para.text, 'mouse')
          }
          onTouchEnd={() =>
            onTextMouseUp(page.pageNumber, para.id, para.text, 'touch')
          }
          style={{
            left: `${layout.xPct}%`,
            top: `${layout.yPct}%`,
            width: `${blockWidth}%`,
            height: `${blockHeight}%`,
          }}
          className="absolute pointer-events-none"
        >
          {wordElements}
        </div>
      );
    };

    const zoomScale = clampZoom(zoom, getMaxZoomForDevice(deviceType)) / 100;

    if (isExactPdfPage) {
      const pW = page.pageWidth || 595.28;
      const pH = page.pageHeight || 841.89;
      const isLandscapePage = pW / pH > 1.05;
      const envBaseWidth = isLandscapePage
        ? landscapeBaseWidthPx
        : portraitBaseWidthPx;
      const fitBaseWidth =
        availableReaderWidthPx > 0
          ? Math.min(envBaseWidth, Math.max(260, availableReaderWidthPx))
          : envBaseWidth;
      const scaledSheetWidth = Math.round(fitBaseWidth * zoomScale);
      const shouldAllowZoomOverflow =
        zoom > 100 &&
        availableReaderWidthPx > 0 &&
        scaledSheetWidth > availableReaderWidthPx;

      return (
        <article
          lang={docLang.slice(0, 2)}
          ref={(el) => registerPageRef(page.pageNumber, el)}
          style={
            shouldAllowZoomOverflow
              ? {
                  width: `${scaledSheetWidth}px`,
                }
              : {
                  width: '100%',
                  maxWidth: `${scaledSheetWidth}px`,
                }
          }
          className="lector-page-contain mx-auto flex flex-col gap-1.5"
        >
          {/* Compact strip outside the 1-to-1 PDF frame so internal page coordinates match 100% */}
          <div
            className={`flex items-center justify-between gap-2 px-1 font-sans text-neutral-500 dark:text-neutral-400 ${
              isPhoneViewport ? 'text-[11px]' : 'text-[11px]'
            }`}
          >
            <span className="truncate font-medium">
              {isPhoneViewport
                ? `Page ${page.pageNumber} of ${docPageCount}`
                : `${docTitle} · Page ${page.pageNumber}/${docPageCount}`}
            </span>
            <div className="flex items-center gap-1.5 shrink-0">
              {hasExtractableText && onSwitchToReflow && (
                <button
                  type="button"
                  onClick={() => onSwitchToReflow(page.pageNumber)}
                  title="Switch to adaptive wrapped text that fits the screen on zoom"
                  className={`inline-flex items-center justify-center gap-1 font-medium border border-neutral-300 dark:border-neutral-700 bg-white/90 dark:bg-neutral-900/90 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 rounded-lg lector-press cursor-pointer ${
                    isPhoneViewport
                      ? 'min-h-[34px] px-2.5 py-1 text-[11px]'
                      : 'px-2 py-1 text-[11px]'
                  }`}
                >
                  <WrapText className="w-3.5 h-3.5" />
                  <span>Wrap</span>
                </button>
              )}
              {pdfProxy && onScanPageOcr && (
                <button
                  type="button"
                  disabled={isOcrScanning}
                  onClick={() => onScanPageOcr(page.pageNumber)}
                  title="Scan this page locally to pick up any missing or image-only text"
                  className={`inline-flex items-center justify-center gap-1 font-medium border border-neutral-300 dark:border-neutral-700 bg-white/90 dark:bg-neutral-900/90 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 rounded-lg lector-press cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                    isPhoneViewport
                      ? 'min-h-[34px] px-2.5 py-1 text-[11px]'
                      : 'px-2 py-1 text-[11px]'
                  }`}
                >
                  {isOcrScanning ? (
                    <Loader2
                      className={`${isPhoneViewport ? 'w-3.5 h-3.5' : 'w-3.5 h-3.5'} animate-spin`}
                    />
                  ) : (
                    <ScanText className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isOcrScanning
                      ? 'Scanning…'
                      : page.paragraphs.length === 0
                        ? 'Scan text'
                        : 'OCR'}
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onStartReadingPage(page.pageNumber)}
                className={`inline-flex items-center justify-center gap-1 font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-lg lector-press cursor-pointer shrink-0 ${
                  isPhoneViewport
                    ? 'min-h-[34px] px-2.5 py-1 text-[11px]'
                    : 'px-2.5 py-1 text-[11px]'
                }`}
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Read</span>
              </button>
            </div>
          </div>

          <div
            ref={exactSheetRef}
            style={{
              aspectRatio: `${pW} / ${pH}`,
            }}
            className={`relative w-full rounded-md border shadow-md overflow-hidden ${paperThemeClasses}`}
          >
            {pdfProxy && (
              <canvas
                ref={pdfCanvasRef}
                style={{
                  filter:
                    readerTheme === 'dark'
                      ? 'invert(0.93) hue-rotate(180deg)'
                      : readerTheme === 'sepia'
                        ? 'sepia(0.32) brightness(0.96) contrast(0.98)'
                        : undefined,
                }}
                className={`w-full h-full block pointer-events-none select-none transition-opacity duration-150 ${
                  canvasRendered ? 'opacity-100' : 'opacity-0'
                }`}
              />
            )}

            {/* Decouple containerType from the outer aspect-ratio box so mobile WebKit/Blink never collapses height on rotation */}
            <div
              style={{ containerType: 'inline-size' }}
              className="absolute inset-0"
            >
              {page.paragraphs.map((para) =>
                para.layout?.wordBoxes?.length ? (
                  renderExactPdfBlock(para)
                ) : (
                  <div
                    key={para.id}
                    data-para-id={para.id}
                    data-page-number={page.pageNumber}
                    ref={(el) => registerParagraphRef(para.id, el)}
                    onMouseUp={() =>
                      onTextMouseUp(page.pageNumber, para.id, para.text, 'mouse')
                    }
                    onTouchEnd={() =>
                      onTextMouseUp(page.pageNumber, para.id, para.text, 'touch')
                    }
                    className={`${
                      isPhoneViewport ? 'p-3.5 text-[13.5px]' : 'p-6'
                    } font-reader leading-relaxed`}
                  >
                    {renderParagraphWords(para.id, para.text)}
                  </div>
                )
              )}
            </div>
          </div>
        </article>
      );
    }

    const trimmedPageTitle = (page.title || '').trim();
    const isSyntheticPageNumberTitle =
      !trimmedPageTitle ||
      /^(?:sida|page)\s*\d+/i.test(trimmedPageTitle) ||
      trimmedPageTitle === 'Untitled Page' ||
      docCourseCode === 'PDF' ||
      docCourseCode === 'TEXT' ||
      page.paragraphs.some((p) => p.text.trim() === trimmedPageTitle);

    const reflowStyle = computeAdaptiveReflowStyle({
      device: deviceType,
      isLandscape: isLandscapeViewport,
      availableWidthPx:
        availableReaderWidthPx > 0 ? availableReaderWidthPx : portraitBaseWidthPx,
      baseColumnWidthPx: portraitBaseWidthPx,
      baseFontPx: reflowFontBasePx,
      zoom,
      lineSpacingMultiplier: reflowLineSpacingMultiplier,
    });
    const isEdgeToEdgePhone = reflowStyle.isEdgeToEdge;
    const useLeftAlign = isPhoneViewport || zoom > 140;

    return (
      <article
        lang={docLang.slice(0, 2)}
        ref={(el) => registerPageRef(page.pageNumber, el)}
        style={
          isEdgeToEdgePhone
            ? {
                fontSize: `var(--lector-reflow-font, ${reflowStyle.fontSizePx}px)`,
                width: '100%',
                maxWidth: '100%',
                paddingBlock: `var(--lector-reflow-pad-y, ${reflowStyle.paddingBlockPx}px)`,
                paddingInline: `var(--lector-reflow-pad-x, ${reflowStyle.paddingInlinePx}px)`,
              }
            : {
                fontSize: `var(--lector-reflow-font, ${reflowStyle.fontSizePx}px)`,
                width: '100%',
                maxWidth: `var(--lector-reflow-max-w, ${reflowStyle.maxWidthPx}px)`,
                minHeight: isPhoneViewport
                  ? undefined
                  : `${Math.round(720 * Math.min(1.4, zoomScale))}px`,
                paddingBlock: `var(--lector-reflow-pad-y, ${reflowStyle.paddingBlockPx}px)`,
                paddingInline: `var(--lector-reflow-pad-x, ${reflowStyle.paddingInlinePx}px)`,
              }
        }
        className={
          isEdgeToEdgePhone
            ? 'lector-reflow-page w-full border-0 shadow-none rounded-none bg-transparent flex flex-col transition-colors'
            : `lector-reflow-page mx-auto rounded-md border shadow-md flex flex-col justify-between transition-colors ${paperThemeClasses}`
        }
      >
        <div>
          {/* Clean minimal page top bar / hairline page divider on full-bleed phone */}
          <div
            className={`flex items-center justify-between gap-2 border-b ${
              readerTheme === 'sepia'
                ? 'border-[#3A2E21]/15 text-[#5A4834]'
                : 'border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400'
            } font-sans ${
              isEdgeToEdgePhone
                ? 'pb-2 mb-2.5 text-[11px]'
                : isPhoneViewport
                  ? 'pb-2 mb-3 text-[11px]'
                  : 'pb-3 mb-6 text-[11px]'
            }`}
          >
            <span className="truncate font-medium">
              {isPhoneViewport
                ? `Page ${page.pageNumber} of ${docPageCount}`
                : docTitle}
            </span>

            <div className="flex items-center gap-1.5 shrink-0">
              {hasExactLayout && onSwitchToOriginalPdf && (
                <button
                  type="button"
                  onClick={() => onSwitchToOriginalPdf(page.pageNumber)}
                  title="View original PDF page layout (tables, figures & exact formatting)"
                  className={`inline-flex items-center justify-center gap-1 font-medium border ${
                    readerTheme === 'sepia'
                      ? 'border-[#3A2E21]/20 bg-[#FAF5E8]/80 text-[#4A3823] hover:bg-[#EFE6D0]'
                      : 'border-neutral-300 dark:border-neutral-700 bg-white/85 dark:bg-neutral-900/85 hover:bg-neutral-100 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200'
                  } rounded-lg lector-press cursor-pointer ${
                    isPhoneViewport
                      ? 'min-h-[32px] px-2 py-1 text-[11px]'
                      : 'px-2 py-1 text-[11px]'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Original</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => onStartReadingPage(page.pageNumber)}
                className={`inline-flex items-center justify-center gap-1 font-medium bg-sky-600 hover:bg-sky-500 text-white rounded-lg lector-press cursor-pointer shrink-0 ${
                  isPhoneViewport
                    ? 'min-h-[32px] px-2.5 py-1 text-[11px]'
                    : 'px-2.5 py-1 text-[11px]'
                }`}
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Read</span>
              </button>
            </div>
          </div>

          {hasExactLayout && page.hasScannedDiagram && onSwitchToOriginalPdf && (
            <button
              type="button"
              onClick={() => onSwitchToOriginalPdf(page.pageNumber)}
              className={`mb-3 inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[11px] font-sans font-medium border cursor-pointer lector-press ${
                readerTheme === 'sepia'
                  ? 'bg-[#EFE6D0] border-[#3A2E21]/20 text-[#4A3823]'
                  : 'bg-sky-50 dark:bg-sky-500/15 border-sky-200 dark:border-sky-400/30 text-sky-800 dark:text-sky-200'
              }`}
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span>Includes diagram · View original page</span>
            </button>
          )}

          {/* Only render chapter heading if it is a genuine non-duplicated chapter title */}
          {!isSyntheticPageNumberTitle && (
            <h2
              className={`${
                isPhoneViewport ? 'w-full' : 'w-full max-w-[62ch] mx-auto'
              } font-bold tracking-tight leading-snug text-balance text-black dark:text-white lector-reflow-paragraph ${
                isPhoneViewport
                  ? 'text-[1.16em] mb-[0.7em]'
                  : 'text-[1.35em] mb-[1.15em]'
              }`}
            >
              {trimmedPageTitle}
            </h2>
          )}

          {/* Paragraphs — adaptive zoom wrapping, hyphenation & full width on phones */}
          <div
            className={`${
              isPhoneViewport ? 'space-y-3 w-full' : 'space-y-4 w-full max-w-[62ch] mx-auto'
            } font-reader`}
          >
            {page.paragraphs
              .filter((para) => !isParagraphCornerPageNumber(para))
              .map((para) => (
                <div
                  key={para.id}
                  data-para-id={para.id}
                  data-page-number={page.pageNumber}
                  ref={(el) => registerParagraphRef(para.id, el)}
                  onMouseUp={() =>
                    onTextMouseUp(page.pageNumber, para.id, para.text, 'mouse')
                  }
                  onTouchEnd={() =>
                    onTextMouseUp(page.pageNumber, para.id, para.text, 'touch')
                  }
                  style={{
                    lineHeight: `var(--lector-reflow-lh, ${reflowStyle.lineHeight})`,
                  }}
                  className={`lector-reflow-paragraph ${
                    useLeftAlign ? 'text-left' : 'text-justify'
                  } transition-colors duration-150 ${
                    para.isHeading
                      ? 'font-bold text-[1.1em] tracking-tight pt-1.5 font-display text-black dark:text-white'
                      : ''
                  }`}
                >
                  {renderParagraphWords(para.id, para.text)}
                </div>
              ))}
          </div>
        </div>

        {/* Page footer (omitted on full-bleed phone where progress scrubber & hairline top strip show page info) */}
        {!isEdgeToEdgePhone && (
          <div
            className={`border-t border-neutral-200 dark:border-neutral-800 flex items-center justify-end font-sans text-neutral-500 dark:text-neutral-400 ${
              isPhoneViewport
                ? 'pt-3 mt-4 text-[10px]'
                : 'pt-8 mt-8 text-[11px]'
            }`}
          >
            <span className="font-mono-num font-semibold shrink-0">
              {page.pageNumber} / {docPageCount}
            </span>
          </div>
        )}
      </article>
    );
  },
  (prev, next) => {
    // Only re-render a page if speech is/was on this page or page props changed
    const prevHasSpeech =
      prev.activeSpeechParaId !== null &&
      prev.page.paragraphs.some((p) => p.id === prev.activeSpeechParaId);
    const nextHasSpeech =
      next.activeSpeechParaId !== null &&
      next.page.paragraphs.some((p) => p.id === next.activeSpeechParaId);

    const prevHasFlash =
      prev.flashedParagraphId !== null &&
      prev.page.paragraphs.some((p) => p.id === prev.flashedParagraphId);
    const nextHasFlash =
      next.flashedParagraphId !== null &&
      next.page.paragraphs.some((p) => p.id === next.flashedParagraphId);

    if (prevHasSpeech || nextHasSpeech) {
      if (
        prev.activeSpeechParaId !== next.activeSpeechParaId ||
        prev.activeSpeechIsPaused !== next.activeSpeechIsPaused ||
        prev.activeSpeechIsSynthesizing !== next.activeSpeechIsSynthesizing ||
        prev.activeSpeechWords !== next.activeSpeechWords
      ) {
        return false;
      }
    }

    if (prevHasFlash || nextHasFlash) {
      if (
        prev.flashedParagraphId !== next.flashedParagraphId ||
        prev.flashedWordIdx !== next.flashedWordIdx
      ) {
        return false;
      }
    }

    return (
      prev.page === next.page &&
      prev.docId === next.docId &&
      prev.docTitle === next.docTitle &&
      prev.docPageCount === next.docPageCount &&
      prev.docLang === next.docLang &&
      prev.zoom === next.zoom &&
      prev.portraitBaseWidthPx === next.portraitBaseWidthPx &&
      prev.landscapeBaseWidthPx === next.landscapeBaseWidthPx &&
      prev.availableReaderWidthPx === next.availableReaderWidthPx &&
      prev.reflowFontBasePx === next.reflowFontBasePx &&
      prev.reflowLineSpacingMultiplier === next.reflowLineSpacingMultiplier &&
      prev.isPhoneViewport === next.isPhoneViewport &&
      prev.deviceType === next.deviceType &&
      prev.isLandscapeViewport === next.isLandscapeViewport &&
      prev.pdfViewMode === next.pdfViewMode &&
      prev.readerTheme === next.readerTheme &&
      prev.paperThemeClasses === next.paperThemeClasses &&
      prev.pdfProxy === next.pdfProxy &&
      prev.skipCitations === next.skipCitations &&
      prev.searchQuery === next.searchQuery &&
      prev.activeSearchParagraphId === next.activeSearchParagraphId &&
      prev.activeSearchWordIndex === next.activeSearchWordIndex &&
      prev.activeSearchCharStart === next.activeSearchCharStart &&
      prev.activeSearchCharEnd === next.activeSearchCharEnd &&
      prev.pageHighlights === next.pageHighlights &&
      prev.isOcrScanning === next.isOcrScanning &&
      (prev.activeUnderlineId === next.activeUnderlineId ||
        (!prev.pageHighlights.some((h) => h.id === prev.activeUnderlineId) &&
          !next.pageHighlights.some((h) => h.id === next.activeUnderlineId)))
    );
  }
);

export const PDFReaderPane = React.memo<PDFReaderPaneProps>(({
  currentDocument,
  currentPageNumber,
  pageJumpRequest,
  paragraphJumpRequest,
  onSelectPage,
  highlights,
  onAddHighlight,
  onUpdateHighlightNote,
  onDeleteHighlight,
  readerTheme,
  activeSearchTarget,
  zoom,
  onZoomChange,
  pdfViewMode = 'auto',
  onPdfViewModeChange,
  underlineMode,
  isFocusDimmed = false,
  onExitFocusDimmed,
  onToggleFocusDimmed,
  onOverlayOpenChange,
  disableGlobalShortcuts = false,
  hoverLookupEnabled = true,
  hoverDelayMs = HOVER_ENCYCLOPEDIA_DELAY_MS,
  touchHoldDelayMs = TOUCH_HOLD_ENCYCLOPEDIA_DELAY_MS,
  autoScrollWhileReading = true,
  reflowFontSizePx = null,
  reflowLineSpacingMultiplier = 1,
  onWordResolved,
  onUpdateDocumentPage,
  onShowToast,
  onRegisterBackHandler,
}) => {
  const env = useEnvironment();
  const maxZoom = getMaxZoomForDevice(env.device);
  const maxZoomRef = useRef<number>(maxZoom);
  maxZoomRef.current = maxZoom;
  const hoverLookupEnabledRef = useRef<boolean>(hoverLookupEnabled);
  hoverLookupEnabledRef.current = hoverLookupEnabled;
  const hoverDelayMsRef = useRef<number>(hoverDelayMs);
  hoverDelayMsRef.current = hoverDelayMs;
  const touchHoldDelayMsRef = useRef<number>(touchHoldDelayMs);
  touchHoldDelayMsRef.current = touchHoldDelayMs;
  const autoScrollWhileReadingRef = useRef<boolean>(autoScrollWhileReading);
  autoScrollWhileReadingRef.current = autoScrollWhileReading;
  const lastTouchEventMsRef = useRef<number>(0);
  const lastHoverPointerEventMsRef = useRef<number>(0);
  const lastRealMousePointerEventMsRef = useRef<number>(0);
  const effectiveReflowFontBasePx =
    typeof reflowFontSizePx === 'number' && Number.isFinite(reflowFontSizePx)
      ? reflowFontSizePx
      : env.layout.reflowFontBasePx;
  const isCompactLandscape = env.layout.isCompactLandscape;
  const isPhoneAudioBar = env.isPhone || isCompactLandscape || env.width < 780;
  const canDockWordInline = env.layout.canDockWordSidebarInline;

  const underlineModeRef = useRef<boolean>(underlineMode);
  underlineModeRef.current = underlineMode;
  const highlightsRef = useRef<HighlightAnnotation[]>(highlights);
  highlightsRef.current = highlights;
  const lastSelectionMouseUpMsRef = useRef<number>(0);
  const lastPinchEndMsRef = useRef<number>(0);
  const lastOverlayDismissMsRef = useRef<number>(0);
  const dismissHoverSidebarRef = useRef<() => void>(() => {});
  const touchSelectionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tapStartRef = useRef<{
    x: number;
    y: number;
    time: number;
    interactive: boolean;
  } | null>(null);
  const popoverScrollOriginRef = useRef<number | null>(null);
  const [scrubState, setScrubState] = useState<{
    pageNumber: number;
    pct: number;
  } | null>(null);
  const scrubPointerIdRef = useRef<number | null>(null);

  const [isAudioSettingsOpen, setIsAudioSettingsOpen] =
    useState<boolean>(false);
  const isAudioSettingsOpenRef = useRef<boolean>(false);
  isAudioSettingsOpenRef.current = isAudioSettingsOpen;
  const [measuredReaderWidth, setMeasuredReaderWidth] = useState<number>(0);

  const [speechState, setSpeechState] = useState<ActiveSpeechState>(() =>
    ttsEngine.getState()
  );

  const [selectedWordTarget, setSelectedWordTarget] =
    useState<WordDefinitionTarget | null>(null);
  const [wordSidebarMode, setWordSidebarMode] =
    useState<WordSidebarMode>('pinned');
  const selectedWordTargetRef = useRef<WordDefinitionTarget | null>(null);
  selectedWordTargetRef.current = selectedWordTarget;
  const wordSidebarModeRef = useRef<WordSidebarMode>('pinned');
  wordSidebarModeRef.current = wordSidebarMode;
  const hoverDwellTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hoverAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const hoverWordKeyRef = useRef<string | null>(null);
  const touchHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchHoldAnchorRef = useRef<{
    x: number;
    y: number;
    wordKey: string;
  } | null>(null);
  const lastTouchHoldOpenMsRef = useRef<number>(0);
  const touchHoldScrollTopRef = useRef<number>(0);
  const touchHoldCleanupRef = useRef<(() => void) | null>(null);
  const followMeasureRafRef = useRef<number | null>(null);
  const [cuedWordTarget, setCuedWordTarget] = useState<{
    pageNumber: number;
    paragraphId: string;
    wordIdx: number;
    wordText: string;
  } | null>(null);
  const [underlinePopover, setUnderlinePopover] =
    useState<UnderlinePopoverState | null>(null);
  const [ocrScanningPages, setOcrScanningPages] = useState<
    Record<number, boolean>
  >({});
  const underlinePopoverRef = useRef<HTMLDivElement | null>(null);
  const underlinePopoverStateRef = useRef<UnderlinePopoverState | null>(null);
  underlinePopoverStateRef.current = underlinePopover;
  const commentTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const hasPinnedWord =
      selectedWordTarget !== null && wordSidebarMode === 'pinned';
    onOverlayOpenChange?.(
      Boolean(isAudioSettingsOpen || underlinePopover !== null || hasPinnedWord)
    );
  }, [
    isAudioSettingsOpen,
    underlinePopover,
    selectedWordTarget,
    wordSidebarMode,
    onOverlayOpenChange,
  ]);

  useEffect(() => {
    if (!onRegisterBackHandler) return;
    const handler = () => {
      if (underlinePopoverStateRef.current !== null) {
        setUnderlinePopover(null);
        return true;
      }
      if (isAudioSettingsOpenRef.current) {
        setIsAudioSettingsOpen(false);
        return true;
      }
      if (selectedWordTargetRef.current !== null) {
        wordSidebarModeRef.current = 'pinned';
        hoverWordKeyRef.current = null;
        hoverAnchorRef.current = null;
        setWordSidebarMode('pinned');
        setSelectedWordTarget(null);
        return true;
      }
      return false;
    };
    onRegisterBackHandler(handler);
    return () => {
      onRegisterBackHandler(null);
    };
  }, [onRegisterBackHandler]);

  // Brief blue flash ONLY when pressing a word (disappears after ~420ms or once word is played/passed)
  const [pressedWordFlash, setPressedWordFlash] = useState<{
    paragraphId: string;
    wordIdx: number;
  } | null>(null);
  const pressedWordTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const zoomContentRef = useRef<HTMLDivElement | null>(null);
  const pageColumnRef = useRef<HTMLDivElement | null>(null);
  const zoomHudRef = useRef<HTMLDivElement | null>(null);
  const zoomLayoutMetricsRef = useRef<{
    fitColumnBaseWidth: number;
    effectiveAvailableWidth: number;
    hasAnyExactPage: boolean;
  }>({
    fitColumnBaseWidth: 760,
    effectiveAvailableWidth: 1024,
    hasAnyExactPage: false,
  });
  const reflowLayoutParamsRef = useRef<{
    device: DeviceType;
    isLandscape: boolean;
    availableWidthPx: number;
    baseColumnWidthPx: number;
    baseFontPx: number;
    lineSpacingMultiplier: number;
  }>({
    device: env.device,
    isLandscape: env.isLandscape,
    availableWidthPx: env.width,
    baseColumnWidthPx: env.layout.portraitPageBaseWidthPx,
    baseFontPx: effectiveReflowFontBasePx,
    lineSpacingMultiplier: reflowLineSpacingMultiplier,
  });
  const hasAnyRenderedExactPageRef = useRef<boolean>(false);
  const onZoomChangeRef = useRef(onZoomChange);
  onZoomChangeRef.current = onZoomChange;
  const liveFluidAnchorRef = useRef<{
    el: HTMLElement;
    fracY: number;
    clientY: number;
  } | null>(null);
  const fluidZoomRafRef = useRef<number | null>(null);
  const fluidTargetZoomRef = useRef<number>(zoom);
  const fluidLastFrameMsRef = useRef<number>(0);
  const isFluidReflowAnimatingRef = useRef<boolean>(false);
  const isFluidPinchGestureRef = useRef<boolean>(false);
  const audioSettingsPresence = useAnimatedPresence(
    isPhoneAudioBar && isAudioSettingsOpen && !isFocusDimmed,
    190
  );
  const underlinePopoverPresence = useAnimatedPresence(
    underlinePopover !== null,
    150
  );
  const lastUnderlinePopoverRef = useRef(underlinePopover);
  if (underlinePopover !== null) {
    lastUnderlinePopoverRef.current = underlinePopover;
  }
  const committedZoomRef = useRef<number>(zoom);
  const liveZoomTargetRef = useRef<number>(zoom);
  const displayedZoomRef = useRef<number>(zoom);
  const zoomAnimRafRef = useRef<number | null>(null);
  const zoomCommitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const zoomHudHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isWheelZoomingRef = useRef<boolean>(false);
  const zoomOriginRef = useRef<{
    originX: number;
    originY: number;
    clientX: number;
    clientY: number;
    lockedCenterX: boolean;
  } | null>(null);
  const pendingZoomAnchorRef = useRef<{
    pageNumber: number;
    paragraphId?: string;
    fracX: number;
    fracY: number;
    clientX: number;
    clientY: number;
  } | null>(null);
  const pageRefs = useRef<Record<number, HTMLElement | null>>({});
  const paragraphRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const scrollRafRef = useRef<number | null>(null);
  const lastReportedPageRef = useRef<number>(currentPageNumber);
  const readingAnchorRef = useRef<{ pageNumber: number; fraction: number }>({
    pageNumber: currentPageNumber,
    fraction: 0,
  });
  const isRestoringRotationRef = useRef<boolean>(false);
  const prevOrientationRef = useRef<string>(env.orientation);
  const lastManualWheelMsRef = useRef<number>(0);
  const speechStartSeedRef = useRef<{ paragraphId: string; wordIndex: number } | null>(null);
  const progressBarTrackRef = useRef<HTMLDivElement | null>(null);
  const progressBarFillRef = useRef<HTMLDivElement | null>(null);
  const lastProgressPercentRef = useRef<number>(0);
  const statusWordTextRef = useRef<HTMLSpanElement | null>(null);
  const pressedWordFlashRef = useRef(pressedWordFlash);
  pressedWordFlashRef.current = pressedWordFlash;
  const [activePdfProxy, setActivePdfProxy] =
    useState<PDFDocumentProxy | null>(null);
  const prevDocIdRef = useRef<string>(currentDocument.id);

  // Clear stale popovers, cued word targets, hover timers, and active speech when switching documents
  useEffect(() => {
    if (prevDocIdRef.current === currentDocument.id) return;
    prevDocIdRef.current = currentDocument.id;
    if (hoverDwellTimerRef.current !== null) {
      clearTimeout(hoverDwellTimerRef.current);
      hoverDwellTimerRef.current = null;
    }
    if (touchHoldTimerRef.current !== null) {
      clearTimeout(touchHoldTimerRef.current);
      touchHoldTimerRef.current = null;
    }
    if (touchHoldCleanupRef.current) {
      const cleanup = touchHoldCleanupRef.current;
      touchHoldCleanupRef.current = null;
      cleanup();
    }
    touchHoldAnchorRef.current = null;
    hoverAnchorRef.current = null;
    hoverWordKeyRef.current = null;
    cancelPrefetchWordDefinition();
    setSelectedWordTarget(null);
    setWordSidebarMode('pinned');
    setCuedWordTarget(null);
    setUnderlinePopover(null);
    setPressedWordFlash(null);
    if (ttsEngine.getState().isPlaying) {
      ttsEngine.stop();
    }
  }, [currentDocument.id]);

  // O(1) lookup map from paragraphId -> pageNumber, full text, and whitespace-split word tokens
  // used by delegated hover-encyclopedia tracking with zero per-word React closures.
  const paragraphTokenLookup = useMemo(() => {
    const map = new Map<
      string,
      { pageNumber: number; text: string; tokens: string[] }
    >();
    for (const pg of currentDocument.pages) {
      for (const para of pg.paragraphs) {
        const trimmed = para.text.trim();
        map.set(para.id, {
          pageNumber: pg.pageNumber,
          text: para.text,
          tokens: trimmed ? trimmed.split(/\s+/) : [],
        });
      }
    }
    return map;
  }, [currentDocument.pages]);
  const paragraphTokenLookupRef = useRef(paragraphTokenLookup);
  paragraphTokenLookupRef.current = paragraphTokenLookup;

  const hasAnyExactLayout = useMemo(
    () => currentDocument.pages.some((p) => p.hasExactLayout),
    [currentDocument.pages]
  );

  const hasAnyRenderedExactPage = useMemo(
    () =>
      currentDocument.pages.some((p) => {
        const pageHasExact = Boolean(
          p.pageWidth &&
            p.pageHeight &&
            p.pageWidth > 0 &&
            p.pageHeight > 0 &&
            (p.hasExactLayout || Boolean(activePdfProxy))
        );
        if (!pageHasExact) return false;
        const extractable = pageHasExtractableText(p.paragraphs);
        return (
          resolveEffectivePageViewMode({
            device: env.device,
            preferredMode: pdfViewMode,
            hasExactLayout: pageHasExact,
            hasExtractableText: extractable,
            isScannedOrDiagramPage: Boolean(p.hasScannedDiagram && !extractable),
          }) === 'original'
        );
      }),
    [currentDocument.pages, activePdfProxy, env.device, pdfViewMode]
  );

  hasAnyRenderedExactPageRef.current = hasAnyRenderedExactPage;

  const isPhoneEdgeToEdgeReflow =
    env.isPhone && !env.isLandscape && !hasAnyRenderedExactPage;

  const docTextStats = useMemo(() => {
    const counts = currentDocument.pages.map((p) =>
      p.paragraphs
        .filter((para) => !para.isPageNumber)
        .reduce((sum, para) => sum + para.text.trim().length, 0)
    );
    const totalDocChars = counts.reduce((sum, c) => sum + c, 0);
    const nonZero = counts.filter((c) => c > 0).sort((a, b) => a - b);
    const medianDocChars =
      nonZero.length > 0 ? nonZero[Math.floor(nonZero.length / 2)] : 0;
    return { medianDocChars, totalDocChars };
  }, [currentDocument.pages]);

  useEffect(() => {
    let cancelled = false;
    setActivePdfProxy(null);
    if (!hasAnyExactLayout) {
      return;
    }
    void getPdfProxyForDocument(currentDocument.id).then((proxy) => {
      if (!cancelled) {
        setActivePdfProxy(proxy);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [currentDocument.id, hasAnyExactLayout]);

  useEffect(() => {
    lastReportedPageRef.current = currentPageNumber;
  }, [currentPageNumber]);

  // Measure live scroll container width so pages & exact PDF canvases refit smoothly on rotation, resize, or notch safe-areas
  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;

    const updateWidth = () => {
      const safe = readSafeAreaInsetsPx();
      const pad = isPhoneEdgeToEdgeReflow
        ? safe.left + safe.right
        : env.layout.readerHorizontalPaddingPx * 2 + safe.left + safe.right;
      const next = Math.max(260, Math.floor(el.clientWidth - pad));
      setMeasuredReaderWidth((prev) => (Math.abs(prev - next) >= 4 ? next : prev));
    };

    updateWidth();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateWidth, { passive: true });
      return () => window.removeEventListener('resize', updateWidth);
    }

    const observer = new ResizeObserver(() => {
      updateWidth();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [env.layout.readerHorizontalPaddingPx, env.orientation, isPhoneEdgeToEdgeReflow]);

  useEffect(() => {
    if ((!isPhoneAudioBar || isFocusDimmed) && isAudioSettingsOpen) {
      setIsAudioSettingsOpen(false);
    }
  }, [isPhoneAudioBar, isFocusDimmed, isAudioSettingsOpen]);

  const registerPageRef = useCallback(
    (pageNumber: number, el: HTMLElement | null) => {
      pageRefs.current[pageNumber] = el;
    },
    []
  );

  const registerParagraphRef = useCallback(
    (paraId: string, el: HTMLDivElement | null) => {
      paragraphRefs.current[paraId] = el;
    },
    []
  );

  const jumpFlashTimersRef = useRef<WeakMap<HTMLElement, ReturnType<typeof setTimeout>>>(
    new WeakMap()
  );

  const flashDomElement = useCallback((el: HTMLElement | null) => {
    if (!el) return;
    const prevTimer = jumpFlashTimersRef.current.get(el);
    if (prevTimer !== undefined) {
      clearTimeout(prevTimer);
    }
    el.classList.remove('lector-jump-flash');
    void el.offsetWidth;
    el.classList.add('lector-jump-flash');
    const timer = setTimeout(() => {
      el.classList.remove('lector-jump-flash');
      jumpFlashTimersRef.current.delete(el);
    }, 1150);
    jumpFlashTimersRef.current.set(el, timer);
  }, []);

  const triggerBriefWordFlash = useCallback(
    (paragraphId: string, wordIdx: number, durationMs = 420) => {
      if (pressedWordTimerRef.current !== null) {
        clearTimeout(pressedWordTimerRef.current);
      }
      setPressedWordFlash({ paragraphId, wordIdx });
      pressedWordTimerRef.current = setTimeout(() => {
        setPressedWordFlash(null);
        pressedWordTimerRef.current = null;
      }, durationMs);
    },
    []
  );

  const followCameraRafRef = useRef<number | null>(null);
  const followTargetTopRef = useRef<number | null>(null);
  const followVirtualTopRef = useRef<number | null>(null);
  const followLastAppliedTopRef = useRef<number | null>(null);
  const followLastTimeMsRef = useRef<number>(0);
  const followRateRef = useRef<number>(1.0);
  followRateRef.current = speechState.rate;

  const cancelFollowCamera = useCallback(() => {
    if (followCameraRafRef.current !== null) {
      cancelAnimationFrame(followCameraRafRef.current);
      followCameraRafRef.current = null;
    }
    followTargetTopRef.current = null;
    followVirtualTopRef.current = null;
    followLastAppliedTopRef.current = null;
  }, []);

  const glideFollowCameraTo = useCallback(
    (targetTop: number) => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const maxScroll = Math.max(
        0,
        container.scrollHeight - container.clientHeight
      );
      const clampedTarget = Math.max(0, Math.min(maxScroll, targetTop));

      const currentReference =
        followTargetTopRef.current !== null
          ? followTargetTopRef.current
          : container.scrollTop;

      // Ignore tiny sub-line jitter (< 2px) so horizontal scanning across the same line stays rock-steady
      if (
        followCameraRafRef.current === null &&
        Math.abs(clampedTarget - container.scrollTop) < 2
      ) {
        return;
      }
      if (
        followTargetTopRef.current !== null &&
        Math.abs(clampedTarget - currentReference) < 1.5
      ) {
        return;
      }

      followTargetTopRef.current = clampedTarget;

      if (followCameraRafRef.current !== null) {
        return;
      }

      followVirtualTopRef.current = container.scrollTop;
      followLastAppliedTopRef.current = container.scrollTop;
      followLastTimeMsRef.current =
        typeof performance !== 'undefined' ? performance.now() : Date.now();

      const step = (now: number) => {
        const scroller = scrollContainerRef.current;
        const target = followTargetTopRef.current;
        if (!scroller || target === null) {
          followCameraRafRef.current = null;
          followVirtualTopRef.current = null;
          followLastAppliedTopRef.current = null;
          return;
        }

        // Yield immediately if user dragged scrollbar externally
        if (
          followLastAppliedTopRef.current !== null &&
          Math.abs(scroller.scrollTop - followLastAppliedTopRef.current) > 4
        ) {
          lastManualWheelMsRef.current = Date.now();
          cancelFollowCamera();
          return;
        }

        const dtSec = Math.min(
          0.05,
          Math.max(0.004, (now - followLastTimeMsRef.current) / 1000)
        );
        followLastTimeMsRef.current = now;

        const currentVirtual =
          followVirtualTopRef.current !== null
            ? followVirtualTopRef.current
            : scroller.scrollTop;
        const diff = target - currentVirtual;

        if (Math.abs(diff) <= 0.5) {
          scroller.scrollTop = target;
          followCameraRafRef.current = null;
          followTargetTopRef.current = null;
          followVirtualTopRef.current = null;
          followLastAppliedTopRef.current = null;
          return;
        }

        // Smooth, unhurried exponential glide scaled gently with speed
        const rateBoost = Math.max(0.75, followRateRef.current);
        const lambda = 5.2 + (rateBoost - 1.0) * 2.0;
        const alpha = 1 - Math.exp(-lambda * dtSec);
        const nextVirtual = currentVirtual + diff * alpha;

        followVirtualTopRef.current = nextVirtual;
        scroller.scrollTop = nextVirtual;
        followLastAppliedTopRef.current = scroller.scrollTop;
        followCameraRafRef.current = requestAnimationFrame(step);
      };

      followCameraRafRef.current = requestAnimationFrame(step);
    },
    [cancelFollowCamera]
  );

  useEffect(() => {
    return () => {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current);
      }
      if (followMeasureRafRef.current !== null) {
        cancelAnimationFrame(followMeasureRafRef.current);
      }
      if (pressedWordTimerRef.current !== null) {
        clearTimeout(pressedWordTimerRef.current);
      }
      if (hoverDwellTimerRef.current !== null) {
        clearTimeout(hoverDwellTimerRef.current);
      }
      if (touchHoldTimerRef.current !== null) {
        clearTimeout(touchHoldTimerRef.current);
        touchHoldTimerRef.current = null;
      }
      if (touchHoldCleanupRef.current) {
        const cleanup = touchHoldCleanupRef.current;
        touchHoldCleanupRef.current = null;
        cleanup();
      }
      touchHoldAnchorRef.current = null;
      cancelPrefetchWordDefinition();
      cancelFollowCamera();
    };
  }, [cancelFollowCamera]);

  const isFocusDimmedRef = useRef(isFocusDimmed);
  isFocusDimmedRef.current = isFocusDimmed;
  const headerHeightRef = useRef(env.layout.headerHeightPx);
  headerHeightRef.current = env.layout.headerHeightPx;
  const footerHeightRef = useRef(env.layout.footerHeightPx);
  footerHeightRef.current = env.layout.footerHeightPx;
  const isPhoneAudioBarRef = useRef(isPhoneAudioBar);
  isPhoneAudioBarRef.current = isPhoneAudioBar;

  /**
   * Smoothly scrolls ONLY the internal PDF reader scroll container (never window/body)
   * while accounting for the floating top header and floating bottom audio player.
   */
  const scrollElementIntoReaderView = useCallback(
    (
      el: HTMLElement | null,
      mode: 'start' | 'center' | 'follow' = 'center',
      smooth: boolean = true
    ) => {
      const container = scrollContainerRef.current;
      if (!container || !el) return;

      const containerRect = container.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const isPhoneBar = isPhoneAudioBarRef.current;
      const safe = readSafeAreaInsetsPx();
      const topSafeInset =
        safe.top +
        (isFocusDimmedRef.current
          ? 20
          : headerHeightRef.current + (isPhoneBar ? 14 : 24));
      const bottomSafeInset =
        safe.bottom +
        (isFocusDimmedRef.current
          ? isPhoneBar
            ? 64
            : 84
          : footerHeightRef.current + (isPhoneBar ? 20 : 32));
      const usableHeight = Math.max(
        120,
        containerRect.height - topSafeInset - bottomSafeInset
      );

      const elTopRelative = elRect.top - containerRect.top;
      const currentScrollTop = container.scrollTop;

      if (mode === 'start') {
        cancelFollowCamera();
        const targetTop = Math.max(
          0,
          currentScrollTop + elTopRelative - topSafeInset
        );
        container.scrollTo({
          top: targetTop,
          behavior: smooth ? 'smooth' : 'auto',
        });
        return;
      }

      // Compute true visual vertical center of the target block inside the unobstructed viewport
      const elCenterRelative = elTopRelative + elRect.height / 2;
      const centerOffset = topSafeInset + usableHeight * 0.48;
      const centeredTargetTop = Math.max(
        0,
        currentScrollTop + (elCenterRelative - centerOffset)
      );

      if (!smooth) {
        cancelFollowCamera();
        container.scrollTo({ top: centeredTargetTop, behavior: 'auto' });
        return;
      }

      glideFollowCameraTo(centeredTargetTop);
    },
    [cancelFollowCamera, glideFollowCameraTo]
  );

  const scrollWordOrParagraphIntoView = useCallback(
    (
      paragraphId: string,
      wordIdx: number,
      mode: 'center' | 'follow' = 'center'
    ) => {
      const container = scrollContainerRef.current;
      const paraEl = paragraphRefs.current[paragraphId] || null;
      const wordEl =
        typeof document !== 'undefined'
          ? document.getElementById(`tts-word-${paragraphId}-${wordIdx}`)
          : null;

      if (container && paraEl) {
        const containerRect = container.getBoundingClientRect();
        const paraRect = paraEl.getBoundingClientRect();
        const isPhoneBar = isPhoneAudioBarRef.current;
        const safe = readSafeAreaInsetsPx();
        const topSafeInset =
          safe.top +
          (isFocusDimmedRef.current
            ? 20
            : headerHeightRef.current + (isPhoneBar ? 14 : 24));
        const bottomSafeInset =
          safe.bottom +
          (isFocusDimmedRef.current
            ? isPhoneBar
              ? 64
              : 84
            : footerHeightRef.current + (isPhoneBar ? 20 : 32));
        const usableHeight = Math.max(
          120,
          containerRect.height - topSafeInset - bottomSafeInset
        );

        // Keep the entire active paragraph calmly centered whenever it fits comfortably in view
        if (paraRect.height <= usableHeight * 0.72) {
          scrollElementIntoReaderView(paraEl, mode, true);
          return;
        }

        // For unusually tall paragraphs (>72% viewport), keep active word within comfortable middle band without constant micro-jumps
        if (wordEl && mode === 'follow') {
          const wordRect = wordEl.getBoundingClientRect();
          const safeCenterY = topSafeInset + usableHeight * 0.48;
          const wordCenterY =
            wordRect.top + wordRect.height / 2 - containerRect.top;
          if (Math.abs(wordCenterY - safeCenterY) <= usableHeight * 0.22) {
            return;
          }
        }
      }

      const targetEl = wordEl || paraEl || null;
      if (targetEl) {
        scrollElementIntoReaderView(targetEl, mode, true);
      }
    },
    [scrollElementIntoReaderView]
  );

  const currentDocLang = useMemo(
    () => detectDocumentLanguage(currentDocument),
    [currentDocument]
  );

  // Explicit page jump ONLY when user picks a page from the top dropdown or changes document
  useEffect(() => {
    if (!pageJumpRequest) return;
    const el = pageRefs.current[pageJumpRequest.pageNumber];
    if (el) {
      scrollElementIntoReaderView(
        el,
        'start',
        pageJumpRequest.pageNumber !== 1 || scrollContainerRef.current?.scrollTop !== 0
      );
      if (pageJumpRequest.flash) {
        flashDomElement(el);
      }
    }
  }, [pageJumpRequest, scrollElementIntoReaderView, flashDomElement]);

  // Explicit paragraph/page/word jump from external navigation (e.g. annotations, notes, or saved words)
  useEffect(() => {
    if (!paragraphJumpRequest) return;
    const paraEl = paragraphJumpRequest.paragraphId
      ? paragraphRefs.current[paragraphJumpRequest.paragraphId]
      : null;
    const hasWordIdx =
      typeof paragraphJumpRequest.wordIdx === 'number' &&
      Number.isFinite(paragraphJumpRequest.wordIdx) &&
      Boolean(paragraphJumpRequest.paragraphId);
    const wordEl = hasWordIdx
      ? (document.getElementById(
          `tts-word-${paragraphJumpRequest.paragraphId}-${paragraphJumpRequest.wordIdx}`
        ) as HTMLElement | null)
      : null;
    const pageEl = pageRefs.current[paragraphJumpRequest.pageNumber] || null;
    const targetEl = wordEl || paraEl || pageEl;
    if (targetEl) {
      scrollElementIntoReaderView(targetEl, wordEl || paraEl ? 'center' : 'start', true);
    }
    if (paragraphJumpRequest.flash) {
      if (
        wordEl &&
        paragraphJumpRequest.paragraphId &&
        typeof paragraphJumpRequest.wordIdx === 'number'
      ) {
        triggerBriefWordFlash(
          paragraphJumpRequest.paragraphId,
          paragraphJumpRequest.wordIdx,
          1200
        );
        flashDomElement(paraEl);
      } else {
        flashDomElement(paraEl || pageEl);
      }
    }
    lastReportedPageRef.current = paragraphJumpRequest.pageNumber;
    onSelectPage(paragraphJumpRequest.pageNumber);
  }, [
    paragraphJumpRequest,
    scrollElementIntoReaderView,
    onSelectPage,
    triggerBriefWordFlash,
    flashDomElement,
  ]);

  // Cancel follow-camera whenever playback stops or pauses
  useEffect(() => {
    if (!speechState.isPlaying || speechState.isPaused) {
      cancelFollowCamera();
    }
  }, [speechState.isPlaying, speechState.isPaused, cancelFollowCamera]);

  const allDocumentParagraphs = useMemo(() => {
    const list: {
      pageNumber: number;
      id: string;
      text: string;
      isHeading?: boolean;
      isPageNumber?: boolean;
      layout?: { yPct: number; hPct: number };
    }[] = [];
    for (const page of currentDocument.pages) {
      for (const para of page.paragraphs) {
        list.push({
          pageNumber: page.pageNumber,
          id: para.id,
          text: para.text,
          isHeading: para.isHeading,
          isPageNumber: isParagraphCornerPageNumber(para),
          layout: para.layout
            ? { yPct: para.layout.yPct, hPct: para.layout.hPct }
            : undefined,
        });
      }
    }
    return list;
  }, [currentDocument]);

  const allDocumentParagraphsRef = useRef(allDocumentParagraphs);
  allDocumentParagraphsRef.current = allDocumentParagraphs;

  const runningMarginTexts = useMemo(
    () => detectRepeatedRunningMarginTexts(currentDocument.pages),
    [currentDocument.pages]
  );
  const runningMarginTextsRef = useRef(runningMarginTexts);
  runningMarginTextsRef.current = runningMarginTexts;

  const mergedSpeechPlan = useMemo(
    () =>
      buildMergedSpeechUnits(
        allDocumentParagraphs,
        speechState.skipCitations,
        hasSpeakableSpeechText,
        runningMarginTexts
      ),
    [allDocumentParagraphs, speechState.skipCitations, runningMarginTexts]
  );
  const mergedSpeechUnitsRef = useRef(mergedSpeechPlan.units);
  mergedSpeechUnitsRef.current = mergedSpeechPlan.units;
  const speechUnitLookupRef = useRef(mergedSpeechPlan.lookupByParagraphId);
  speechUnitLookupRef.current = mergedSpeechPlan.lookupByParagraphId;

  // Group highlights by pageNumber so MemoizedPageArticle receives stable per-page references
  const highlightsByPage = useMemo(() => {
    const map = new Map<number, HighlightAnnotation[]>();
    for (const h of highlights) {
      if (h.documentId !== currentDocument.id) continue;
      const arr = map.get(h.pageNumber);
      if (arr) {
        arr.push(h);
      } else {
        map.set(h.pageNumber, [h]);
      }
    }
    return map;
  }, [highlights, currentDocument.id]);

  const EMPTY_HIGHLIGHTS: HighlightAnnotation[] = useMemo(() => [], []);

  // Pre-compute cumulative word offsets across the entire PDF for whole-document speech progress
  const wholeDocWordProgressMap = useMemo(() => {
    const map = new Map<string, { docOffsetWords: number; paraWords: number }>();
    let runningTotalWords = 0;

    for (const page of currentDocument.pages) {
      for (const para of page.paragraphs) {
        const wCount = para.text.trim().split(/\s+/).filter(Boolean).length;
        map.set(para.id, {
          docOffsetWords: runningTotalWords,
          paraWords: wCount,
        });
        runningTotalWords += wCount;
      }
    }
    return {
      map,
      totalDocWords: Math.max(1, runningTotalWords),
    };
  }, [currentDocument]);

  const updateProgressBarDom = useCallback((pct: number) => {
    const clamped = Math.min(100, Math.max(0, pct));
    lastProgressPercentRef.current = clamped;
    if (progressBarFillRef.current) {
      progressBarFillRef.current.style.transform = `scaleX(${(clamped / 100).toFixed(4)})`;
    }
    if (progressBarTrackRef.current) {
      progressBarTrackRef.current.setAttribute(
        'aria-valuenow',
        String(Math.round(clamped))
      );
    }
  }, []);

  const wholeDocWordProgressMapRef = useRef(wholeDocWordProgressMap);
  wholeDocWordProgressMapRef.current = wholeDocWordProgressMap;

  const computeWholeDocScrollPercent = useCallback(() => {
    const container = scrollContainerRef.current;
    if (!container) return 0;

    const lastPageNum =
      currentDocument.pages[currentDocument.pages.length - 1]?.pageNumber;
    const lastPageEl = lastPageNum ? pageRefs.current[lastPageNum] : null;
    const footerClearance =
      env.layout.footerHeightPx + (isPhoneAudioBar ? 16 : 24);

    let maxReadingScroll = container.scrollHeight - container.clientHeight;
    if (lastPageEl) {
      const containerRect = container.getBoundingClientRect();
      const lastRect = lastPageEl.getBoundingClientRect();
      const lastPageBottomInScroll =
        container.scrollTop + (lastRect.bottom - containerRect.top);
      maxReadingScroll =
        lastPageBottomInScroll -
        Math.max(120, container.clientHeight - footerClearance);
    }

    if (maxReadingScroll <= 4) {
      return 0;
    }

    const rawPercent = (container.scrollTop / maxReadingScroll) * 100;
    return Math.min(100, Math.max(0, rawPercent));
  }, [currentDocument.pages, env.layout.footerHeightPx, isPhoneAudioBar]);

  const computeWholeDocScrollPercentRef = useRef(computeWholeDocScrollPercent);
  computeWholeDocScrollPercentRef.current = computeWholeDocScrollPercent;

  const scrollWordOrParagraphIntoViewRef = useRef(scrollWordOrParagraphIntoView);
  scrollWordOrParagraphIntoViewRef.current = scrollWordOrParagraphIntoView;

  const cancelFollowCameraRef = useRef(cancelFollowCamera);
  cancelFollowCameraRef.current = cancelFollowCamera;

  const onSelectPageRef = useRef(onSelectPage);
  onSelectPageRef.current = onSelectPage;

  const onShowToastRef = useRef(onShowToast);
  onShowToastRef.current = onShowToast;

  const lastShownTtsErrorSeqRef = useRef<number>(0);

  const lastFollowedWordKeyRef = useRef<string>('');

  useEffect(() => {
    ttsEngine.subscribe((st) => {
      if (
        st.lastError &&
        st.lastError.message &&
        st.lastError.seq > lastShownTtsErrorSeqRef.current
      ) {
        lastShownTtsErrorSeqRef.current = st.lastError.seq;
        onShowToastRef.current?.(st.lastError.message);
      }

      // 1. Direct DOM update for bottom status word pill (zero React re-render)
      if (statusWordTextRef.current) {
        const nextWordLabel = st.isSynthesizing
          ? 'Preparing…'
          : st.isPlaying && !st.isPaused
            ? st.currentWordText || 'Reading…'
            : st.isPaused
              ? 'Paused'
              : 'Ready';
        if (statusWordTextRef.current.textContent !== nextWordLabel) {
          statusWordTextRef.current.textContent = nextWordLabel;
        }
      }

      // 2. Direct DOM update for whole-document progress bar + cross-page indicator sync
      if (st.isPlaying) {
        if (st.paragraphId) {
          const segInfo = speechUnitLookupRef.current.get(st.paragraphId);
          if (
            segInfo &&
            segInfo.segment.pageNumber !== lastReportedPageRef.current
          ) {
            lastReportedPageRef.current = segInfo.segment.pageNumber;
            onSelectPageRef.current(segInfo.segment.pageNumber);
          }
        }
        const progressMap = wholeDocWordProgressMapRef.current;
        const activeInfo = st.paragraphId
          ? progressMap.map.get(st.paragraphId)
          : undefined;
        if (activeInfo) {
          let effectiveWordIdx = st.wordIndex;
          if (
            effectiveWordIdx < 0 &&
            speechStartSeedRef.current?.paragraphId === st.paragraphId
          ) {
            effectiveWordIdx = speechStartSeedRef.current.wordIndex;
          }
          const segWordTotal = activeInfo.paraWords || st.totalWords;
          const paraFraction =
            segWordTotal > 0 && effectiveWordIdx >= 0
              ? Math.min(1, (effectiveWordIdx + 1) / segWordTotal)
              : 0;
          const completedInDoc =
            activeInfo.docOffsetWords + paraFraction * activeInfo.paraWords;
          const speechPct = Math.min(
            100,
            Math.max(0.4, (completedInDoc / progressMap.totalDocWords) * 100)
          );
          updateProgressBarDom(speechPct);
        }
      } else {
        updateProgressBarDom(computeWholeDocScrollPercentRef.current());
      }

      // 3. Clear any brief word flash immediately if TTS advances past that word
      const flash = pressedWordFlashRef.current;
      if (
        flash &&
        st.isPlaying &&
        !st.isPaused &&
        (st.paragraphId !== flash.paragraphId || st.wordIndex > flash.wordIdx)
      ) {
        if (pressedWordTimerRef.current !== null) {
          clearTimeout(pressedWordTimerRef.current);
          pressedWordTimerRef.current = null;
        }
        setPressedWordFlash(null);
      }

      // 4. Smooth follow-camera scrolling coalesced onto next rAF to prevent read-after-write layout thrash
      if (!st.isPlaying || st.isPaused) {
        lastFollowedWordKeyRef.current = '';
        if (followMeasureRafRef.current !== null) {
          cancelAnimationFrame(followMeasureRafRef.current);
          followMeasureRafRef.current = null;
        }
        cancelFollowCameraRef.current();
      } else if (st.paragraphId && st.wordIndex >= 0) {
        const followKey = `${st.paragraphId}:${st.wordIndex}`;
        if (followKey !== lastFollowedWordKeyRef.current) {
          lastFollowedWordKeyRef.current = followKey;
          if (
            autoScrollWhileReadingRef.current &&
            Date.now() - lastManualWheelMsRef.current >= 2200
          ) {
            const targetParaId = st.paragraphId;
            const targetWordIndex = st.wordIndex;
            if (followMeasureRafRef.current !== null) {
              cancelAnimationFrame(followMeasureRafRef.current);
            }
            followMeasureRafRef.current = requestAnimationFrame(() => {
              followMeasureRafRef.current = null;
              scrollWordOrParagraphIntoViewRef.current(
                targetParaId,
                targetWordIndex,
                'follow'
              );
            });
          }
        }
      }

      // 5. Only trigger React state updates on structural TTS changes (never per-word ticks)
      setSpeechState((prev) => {
        if (
          prev.isPlaying === st.isPlaying &&
          prev.isPaused === st.isPaused &&
          prev.isSynthesizing === st.isSynthesizing &&
          prev.isUpdatingRate === st.isUpdatingRate &&
          prev.paragraphId === st.paragraphId &&
          prev.rate === st.rate &&
          prev.lang === st.lang &&
          prev.voice === st.voice &&
          prev.skipCitations === st.skipCitations &&
          prev.totalWords === st.totalWords &&
          prev.words === st.words
        ) {
          return prev;
        }
        return {
          ...st,
          words: st.words,
        };
      });
    });
    return () => {
      ttsEngine.stop();
    };
  }, [updateProgressBarDom]);

  // Auto-detect language of current PDF (English, Swedish, Italian, or Spanish) and switch voice automatically
  const lastAutoDetectedLangKeyRef = useRef<string>('');
  useEffect(() => {
    const autoKey = `${currentDocument.id}::${currentDocLang}`;
    if (lastAutoDetectedLangKeyRef.current === autoKey) return;
    lastAutoDetectedLangKeyRef.current = autoKey;
    if (ttsEngine.getState().lang !== currentDocLang) {
      ttsEngine.setLang(currentDocLang);
    }
  }, [currentDocument.id, currentDocLang]);

  // Scroll smoothly directly to the exact matched word (or paragraph/page fallback)
  useEffect(() => {
    if (!activeSearchTarget) return;
    if (
      activeSearchTarget.paragraphId &&
      typeof activeSearchTarget.wordIndex === 'number' &&
      activeSearchTarget.wordIndex >= 0
    ) {
      scrollWordOrParagraphIntoView(
        activeSearchTarget.paragraphId,
        activeSearchTarget.wordIndex,
        'center'
      );
      return;
    }
    if (activeSearchTarget.paragraphId) {
      const el = paragraphRefs.current[activeSearchTarget.paragraphId];
      if (el) {
        scrollElementIntoReaderView(el, 'center', true);
        return;
      }
    }
    const pageEl = pageRefs.current[activeSearchTarget.pageNumber];
    if (pageEl) {
      scrollElementIntoReaderView(pageEl, 'start', true);
    }
  }, [
    activeSearchTarget,
    scrollWordOrParagraphIntoView,
    scrollElementIntoReaderView,
  ]);

  const captureReadingAnchorAtPoint = useCallback(
    (clientX: number, clientY: number, lockedCenterX: boolean) => {
      let bestParaId: string | undefined;
      let bestParaPageNum: number | null = null;
      let bestParaRect: DOMRect | null = null;
      let bestParaDist = Infinity;

      for (const [paraId, el] of Object.entries(paragraphRefs.current)) {
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const dist =
          clientY >= rect.top && clientY <= rect.bottom
            ? 0
            : Math.min(Math.abs(clientY - rect.top), Math.abs(clientY - rect.bottom));
        if (dist < bestParaDist) {
          bestParaDist = dist;
          bestParaId = paraId;
          const rawPage = Number(el.dataset.pageNumber);
          bestParaPageNum = Number.isFinite(rawPage) && rawPage > 0 ? rawPage : null;
          bestParaRect = rect;
          if (dist === 0) break;
        }
      }

      if (bestParaId && bestParaRect && bestParaDist <= 160 && bestParaPageNum !== null) {
        return {
          pageNumber: bestParaPageNum,
          paragraphId: bestParaId,
          fracX: lockedCenterX
            ? 0.5
            : (clientX - bestParaRect.left) / Math.max(1, bestParaRect.width),
          fracY: (clientY - bestParaRect.top) / Math.max(1, bestParaRect.height),
          clientX,
          clientY,
        };
      }

      let bestPageNum: number | null = null;
      let bestRect: DOMRect | null = null;
      let bestDist = Infinity;

      for (const [pageKey, el] of Object.entries(pageRefs.current)) {
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.height <= 0) continue;
        const dist =
          clientY >= rect.top && clientY <= rect.bottom
            ? 0
            : Math.min(Math.abs(clientY - rect.top), Math.abs(clientY - rect.bottom));
        if (dist < bestDist) {
          bestDist = dist;
          bestPageNum = Number(pageKey);
          bestRect = rect;
          if (dist === 0) break;
        }
      }

      if (bestPageNum !== null && bestRect) {
        return {
          pageNumber: bestPageNum,
          fracX: lockedCenterX
            ? 0.5
            : (clientX - bestRect.left) / Math.max(1, bestRect.width),
          fracY: (clientY - bestRect.top) / Math.max(1, bestRect.height),
          clientX,
          clientY,
        };
      }

      return null;
    },
    []
  );

  const handleSwitchToOriginalPdf = useCallback(
    (pageNumber: number) => {
      if (!onPdfViewModeChange) return;
      const container = scrollContainerRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        const midY = rect.top + Math.min(rect.height * 0.35, 220);
        pendingZoomAnchorRef.current =
          captureReadingAnchorAtPoint(midX, midY, true) ?? {
            pageNumber,
            fracX: 0.5,
            fracY: 0,
            clientX: midX,
            clientY: midY,
          };
      }
      onPdfViewModeChange('original');
    },
    [captureReadingAnchorAtPoint, onPdfViewModeChange]
  );

  const handleSwitchToReflow = useCallback(
    (pageNumber: number) => {
      if (!onPdfViewModeChange) return;
      const container = scrollContainerRef.current;
      if (container) {
        const rect = container.getBoundingClientRect();
        const midX = rect.left + rect.width / 2;
        const midY = rect.top + Math.min(rect.height * 0.35, 220);
        pendingZoomAnchorRef.current =
          captureReadingAnchorAtPoint(midX, midY, true) ?? {
            pageNumber,
            fracX: 0.5,
            fracY: 0,
            clientX: midX,
            clientY: midY,
          };
      }
      onPdfViewModeChange('reflow');
    },
    [captureReadingAnchorAtPoint, onPdfViewModeChange]
  );

  const prevPdfViewModeRef = useRef<PdfViewMode>(pdfViewMode);

  const applyFluidReflowZoomDom = useCallback((targetZoom: number) => {
    const colEl = pageColumnRef.current;
    if (!colEl) return;
    const params = reflowLayoutParamsRef.current;
    const style = computeAdaptiveReflowStyle({
      device: params.device,
      isLandscape: params.isLandscape,
      availableWidthPx: params.availableWidthPx,
      baseColumnWidthPx: params.baseColumnWidthPx,
      baseFontPx: params.baseFontPx,
      zoom: targetZoom,
      lineSpacingMultiplier: params.lineSpacingMultiplier,
    });
    const vars = buildReflowCssVars(style);
    colEl.style.setProperty('--lector-reflow-font', vars['--lector-reflow-font']);
    colEl.style.setProperty('--lector-reflow-lh', vars['--lector-reflow-lh']);
    colEl.style.setProperty('--lector-reflow-pad-x', vars['--lector-reflow-pad-x']);
    colEl.style.setProperty('--lector-reflow-pad-y', vars['--lector-reflow-pad-y']);
    colEl.style.setProperty('--lector-reflow-max-w', vars['--lector-reflow-max-w']);
  }, []);

  const captureLiveFluidAnchor = useCallback((clientX: number, clientY: number) => {
    if (typeof document !== 'undefined' && typeof document.elementFromPoint === 'function') {
      const hit = document.elementFromPoint(clientX, clientY);
      if (hit instanceof HTMLElement) {
        const wordEl = hit.closest('[data-para-id][data-word-idx]');
        if (wordEl instanceof HTMLElement) {
          const rect = wordEl.getBoundingClientRect();
          if (rect.height > 0) {
            return {
              el: wordEl,
              fracY: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
              clientY,
            };
          }
        }
      }
    }

    let bestEl: HTMLElement | null = null;
    let bestRect: DOMRect | null = null;
    let bestDist = Infinity;
    for (const el of Object.values(paragraphRefs.current)) {
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) continue;
      const dist =
        clientY >= rect.top && clientY <= rect.bottom
          ? 0
          : Math.min(Math.abs(clientY - rect.top), Math.abs(clientY - rect.bottom));
      if (dist < bestDist) {
        bestDist = dist;
        bestEl = el;
        bestRect = rect;
        if (dist === 0) break;
      }
    }
    if (bestEl && bestRect && bestDist <= 220) {
      return {
        el: bestEl,
        fracY: Math.max(0, Math.min(1, (clientY - bestRect.top) / bestRect.height)),
        clientY,
      };
    }

    for (const el of Object.values(pageRefs.current)) {
      if (!el) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height <= 0) continue;
      if (clientY >= rect.top && clientY <= rect.bottom) {
        return {
          el,
          fracY: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
          clientY,
        };
      }
    }
    return null;
  }, []);

  const pinLiveFluidAnchor = useCallback(() => {
    const container = scrollContainerRef.current;
    const anchor = liveFluidAnchorRef.current;
    if (!container || !anchor || !anchor.el.isConnected) return;
    const rect = anchor.el.getBoundingClientRect();
    if (rect.height <= 0) return;
    const deltaY = rect.top + anchor.fracY * rect.height - anchor.clientY;
    if (Math.abs(deltaY) > 0.25) {
      container.scrollTop += deltaY;
    }
  }, []);

  const showZoomHudNow = useCallback((targetZoom: number) => {
    if (zoomHudHideTimerRef.current !== null) {
      clearTimeout(zoomHudHideTimerRef.current);
      zoomHudHideTimerRef.current = null;
    }
    const hud = zoomHudRef.current;
    if (hud) {
      hud.textContent = `${snapZoomLevel(targetZoom, maxZoomRef.current)}%`;
      hud.style.opacity = '1';
      hud.style.transform = 'translate3d(-50%, 0, 0) scale3d(1, 1, 1)';
    }
  }, []);

  const scheduleZoomHudFade = useCallback(() => {
    if (zoomHudHideTimerRef.current !== null) {
      clearTimeout(zoomHudHideTimerRef.current);
    }
    zoomHudHideTimerRef.current = setTimeout(() => {
      zoomHudHideTimerRef.current = null;
      const hud = zoomHudRef.current;
      if (hud) {
        hud.style.opacity = '0';
        hud.style.transform = 'translate3d(-50%, 0, 0) scale3d(0.95, 0.95, 1)';
      }
    }, 520);
  }, []);

  const stopFluidZoomLoop = useCallback(() => {
    if (fluidZoomRafRef.current !== null) {
      cancelAnimationFrame(fluidZoomRafRef.current);
      fluidZoomRafRef.current = null;
    }
    isFluidReflowAnimatingRef.current = false;
  }, []);

  const runFluidZoomToTarget = useCallback(
    (
      targetZoom: number,
      responsiveness: number,
      keepAliveWhilePinching: boolean,
      onSettled?: (finalZoom: number) => void
    ) => {
      fluidTargetZoomRef.current = clampZoom(targetZoom, maxZoomRef.current);
      isFluidReflowAnimatingRef.current = true;
      if (fluidZoomRafRef.current !== null) {
        return;
      }
      fluidLastFrameMsRef.current = performance.now();

      const step = (now: number) => {
        fluidZoomRafRef.current = null;
        const dtMs = Math.max(1, now - fluidLastFrameMsRef.current);
        fluidLastFrameMsRef.current = now;

        const target = fluidTargetZoomRef.current;
        const current = displayedZoomRef.current;
        const { nextZoom, settled } = stepFluidZoom(
          current,
          target,
          dtMs,
          responsiveness,
          maxZoomRef.current
        );

        displayedZoomRef.current = nextZoom;
        liveZoomTargetRef.current = target;
        applyFluidReflowZoomDom(nextZoom);
        pinLiveFluidAnchor();

        if (zoomHudRef.current) {
          zoomHudRef.current.textContent = `${snapZoomLevel(nextZoom, maxZoomRef.current)}%`;
        }

        if (!settled || (keepAliveWhilePinching && isFluidPinchGestureRef.current)) {
          fluidZoomRafRef.current = requestAnimationFrame(step);
          return;
        }

        isFluidReflowAnimatingRef.current = false;
        liveFluidAnchorRef.current = null;
        scheduleZoomHudFade();
        onSettled?.(nextZoom);
      };

      fluidZoomRafRef.current = requestAnimationFrame(step);
    },
    [applyFluidReflowZoomDom, pinLiveFluidAnchor, scheduleZoomHudFade]
  );

  // Stop any running fluid zoom rAF loop on unmount
  useEffect(() => {
    return () => {
      stopFluidZoomLoop();
    };
  }, [stopFluidZoomLoop]);

  // Synchronously handle zoom commits and Wrap ↔ Original PDF transitions.
  // In Reflow mode, button/slider/keyboard zoom glides seamlessly via CSS custom properties
  // at 60/120fps with live word/paragraph anchor pinning and zero frame-0 flash.
  useLayoutEffect(() => {
    committedZoomRef.current = zoom;
    const viewModeChanged = prevPdfViewModeRef.current !== pdfViewMode;
    prevPdfViewModeRef.current = pdfViewMode;

    const contentEl = zoomContentRef.current;
    const colEl = pageColumnRef.current;
    const container = scrollContainerRef.current;
    const anchor = pendingZoomAnchorRef.current;
    pendingZoomAnchorRef.current = null;

    if (viewModeChanged) {
      stopFluidZoomLoop();
      isFluidPinchGestureRef.current = false;
      liveFluidAnchorRef.current = null;
      displayedZoomRef.current = zoom;
      liveZoomTargetRef.current = zoom;
      fluidTargetZoomRef.current = zoom;
      if (contentEl) {
        contentEl.style.transform = '';
        contentEl.style.transformOrigin = '';
        contentEl.style.willChange = '';
      }
      if (!hasAnyRenderedExactPageRef.current) {
        applyFluidReflowZoomDom(zoom);
      }
      if (colEl) {
        colEl.classList.remove('lector-mode-settle');
        void colEl.offsetWidth;
        colEl.classList.add('lector-mode-settle');
      }
      if (anchor && container) {
        const anchorEl =
          (anchor.paragraphId ? paragraphRefs.current[anchor.paragraphId] : null) ??
          pageRefs.current[anchor.pageNumber];
        if (anchorEl) {
          const newRect = anchorEl.getBoundingClientRect();
          const deltaY = newRect.top + anchor.fracY * newRect.height - anchor.clientY;
          if (Math.abs(deltaY) > 0.5) {
            container.scrollTop += deltaY;
          }
        }
      } else if (container) {
        const saved = readingAnchorRef.current;
        const targetEl = pageRefs.current[saved.pageNumber];
        if (targetEl) {
          const targetTop =
            targetEl.offsetTop + saved.fraction * targetEl.offsetHeight;
          container.scrollTop = Math.max(0, targetTop - 16);
        }
      }
      return;
    }

    // Fluid zoom path for Reflow / Wrap mode (buttons, slider, Reset, Ctrl +/-/0)
    if (
      !hasAnyRenderedExactPageRef.current &&
      !isFluidPinchGestureRef.current &&
      !isWheelZoomingRef.current
    ) {
      if (contentEl) {
        contentEl.style.transform = '';
        contentEl.style.transformOrigin = '';
        contentEl.style.willChange = '';
      }
      if (Math.abs(displayedZoomRef.current - zoom) > 0.2) {
        const prefersReduced =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        if (!isFluidReflowAnimatingRef.current && container) {
          const rect = container.getBoundingClientRect();
          liveFluidAnchorRef.current = captureLiveFluidAnchor(
            rect.left + rect.width / 2,
            rect.top + Math.min(rect.height * 0.34, 260)
          );
        }

        if (prefersReduced) {
          stopFluidZoomLoop();
          displayedZoomRef.current = zoom;
          liveZoomTargetRef.current = zoom;
          fluidTargetZoomRef.current = zoom;
          applyFluidReflowZoomDom(zoom);
          pinLiveFluidAnchor();
          liveFluidAnchorRef.current = null;
          return;
        }

        // Guarantee zero frame-0 flash before the fluid rAF interpolation starts
        applyFluidReflowZoomDom(displayedZoomRef.current);
        showZoomHudNow(zoom);
        runFluidZoomToTarget(zoom, 15, false);
        return;
      }

      // Already converged (e.g. settled from pinch or Ctrl+Wheel commit)
      displayedZoomRef.current = zoom;
      liveZoomTargetRef.current = zoom;
      fluidTargetZoomRef.current = zoom;
      applyFluidReflowZoomDom(zoom);
      return;
    }

    // Exact PDF canvas mode path
    if (!isWheelZoomingRef.current) {
      liveZoomTargetRef.current = zoom;
      displayedZoomRef.current = zoom;
      if (contentEl) {
        contentEl.style.transform = '';
        contentEl.style.transformOrigin = '';
        contentEl.style.willChange = '';
      }
    } else if (contentEl) {
      const ratio = displayedZoomRef.current / Math.max(1, zoom);
      contentEl.style.transform = `scale3d(${ratio.toFixed(4)}, ${ratio.toFixed(4)}, 1)`;
    }

    if (anchor && container) {
      const anchorEl =
        (anchor.paragraphId ? paragraphRefs.current[anchor.paragraphId] : null) ??
        pageRefs.current[anchor.pageNumber];
      if (anchorEl) {
        const newRect = anchorEl.getBoundingClientRect();
        const newPointY = newRect.top + anchor.fracY * newRect.height;
        const newPointX = newRect.left + anchor.fracX * newRect.width;
        const deltaY = newPointY - anchor.clientY;
        const deltaX = newPointX - anchor.clientX;
        if (Math.abs(deltaY) > 0.5) {
          container.scrollTop += deltaY;
        }
        if (Math.abs(deltaX) > 0.5 && container.scrollWidth > container.clientWidth) {
          container.scrollLeft += deltaX;
        }
      }
    }
  }, [
    zoom,
    pdfViewMode,
    applyFluidReflowZoomDom,
    captureLiveFluidAnchor,
    pinLiveFluidAnchor,
    runFluidZoomToTarget,
    showZoomHudNow,
    stopFluidZoomLoop,
  ]);

  // Unified 60/120fps pinch & Ctrl+Wheel zoom:
  // - In Reflow/Wrap mode: live fluid CSS-variable text wrapping right under fingers/cursor!
  // - In Exact PDF mode: GPU scale3d preview with crisp settle commit so canvas never flickers.
  useEffect(() => {
    if (!onZoomChange) return;

    const clearZoomTransformStyles = () => {
      const contentEl = zoomContentRef.current;
      if (contentEl) {
        contentEl.style.transform = '';
        contentEl.style.transformOrigin = '';
        contentEl.style.willChange = '';
      }
    };

    const commitLiveExactWheelZoom = () => {
      if (zoomAnimRafRef.current !== null) {
        cancelAnimationFrame(zoomAnimRafRef.current);
        zoomAnimRafRef.current = null;
      }

      const contentEl = zoomContentRef.current;
      const finalZoom = snapZoomLevel(liveZoomTargetRef.current, maxZoomRef.current);
      displayedZoomRef.current = finalZoom;

      if (contentEl && isWheelZoomingRef.current) {
        const ratio = finalZoom / Math.max(1, committedZoomRef.current);
        contentEl.style.transform = `scale3d(${ratio.toFixed(4)}, ${ratio.toFixed(4)}, 1)`;
      }

      const origin = zoomOriginRef.current;
      if (origin) {
        pendingZoomAnchorRef.current = captureReadingAnchorAtPoint(
          origin.clientX,
          origin.clientY,
          origin.lockedCenterX
        );
      }

      isWheelZoomingRef.current = false;
      zoomOriginRef.current = null;

      if (zoomHudRef.current) {
        zoomHudRef.current.textContent = `${finalZoom}%`;
      }
      scheduleZoomHudFade();

      if (finalZoom === committedZoomRef.current) {
        pendingZoomAnchorRef.current = null;
        clearZoomTransformStyles();
        return;
      }

      onZoomChange(finalZoom);
    };

    const commitLiveFluidWheelZoom = () => {
      const finalZoom = snapZoomLevel(fluidTargetZoomRef.current, maxZoomRef.current);
      isWheelZoomingRef.current = false;
      stopFluidZoomLoop();
      runFluidZoomToTarget(finalZoom, 18, false, (settledZoom) => {
        const rounded = snapZoomLevel(settledZoom, maxZoomRef.current);
        displayedZoomRef.current = rounded;
        fluidTargetZoomRef.current = rounded;
        liveZoomTargetRef.current = rounded;
        applyFluidReflowZoomDom(rounded);
        if (rounded !== committedZoomRef.current) {
          onZoomChangeRef.current?.(rounded);
        }
      });
    };

    const runExactZoomFrame = () => {
      zoomAnimRafRef.current = null;
      const contentEl = zoomContentRef.current;
      if (!isWheelZoomingRef.current || !contentEl) return;

      const target = liveZoomTargetRef.current;
      const current = displayedZoomRef.current;
      const diff = target - current;

      if (Math.abs(diff) < 0.12) {
        displayedZoomRef.current = target;
      } else {
        displayedZoomRef.current = current + diff * 0.34;
      }

      const ratio =
        displayedZoomRef.current / Math.max(1, committedZoomRef.current);
      contentEl.style.transform = `scale3d(${ratio.toFixed(4)}, ${ratio.toFixed(4)}, 1)`;

      if (zoomHudRef.current) {
        zoomHudRef.current.textContent = `${snapZoomLevel(displayedZoomRef.current, maxZoomRef.current)}%`;
      }

      if (Math.abs(target - displayedZoomRef.current) >= 0.12) {
        zoomAnimRafRef.current = requestAnimationFrame(runExactZoomFrame);
      }
    };

    const beginGpuZoomAtPoint = (
      clientX: number,
      clientY: number,
      nextTarget: number
    ) => {
      const contentEl = zoomContentRef.current;
      if (!isWheelZoomingRef.current && contentEl) {
        isWheelZoomingRef.current = true;
        displayedZoomRef.current = committedZoomRef.current;
        const rect = contentEl.getBoundingClientRect();
        const container = scrollContainerRef.current;
        const containerRect = container?.getBoundingClientRect() ?? null;
        const colRect = pageColumnRef.current?.getBoundingClientRect() ?? rect;
        const metrics = zoomLayoutMetricsRef.current;
        const willOverflowX =
          metrics.hasAnyExactPage &&
          nextTarget > 100 &&
          metrics.fitColumnBaseWidth * (nextTarget / 100) >
            metrics.effectiveAvailableWidth;

        const lockedCenterX = !willOverflowX;
        const centeredOriginX = colRect.left + colRect.width / 2 - rect.left;
        const clampedCursorOriginX = Math.max(
          colRect.left - rect.left,
          Math.min(colRect.right - rect.left, clientX - rect.left)
        );
        const originX = lockedCenterX ? centeredOriginX : clampedCursorOriginX;
        const originY = Math.max(0, Math.min(rect.height, clientY - rect.top));
        const anchorClientX = lockedCenterX
          ? containerRect
            ? containerRect.left + containerRect.width / 2
            : colRect.left + colRect.width / 2
          : clientX;

        zoomOriginRef.current = {
          originX,
          originY,
          clientX: anchorClientX,
          clientY,
          lockedCenterX,
        };
        contentEl.style.transformOrigin = `${originX}px ${originY}px`;
        contentEl.style.willChange = 'transform';
      }
    };

    const handleCtrlWheelZoom = (e: WheelEvent) => {
      if (!e.ctrlKey || disableGlobalShortcuts) return;

      e.preventDefault();
      e.stopPropagation();

      lastManualWheelMsRef.current = Date.now();
      cancelFollowCamera();

      if (!hasAnyRenderedExactPageRef.current) {
        const nextTarget = computeWheelZoomTarget(
          liveZoomTargetRef.current,
          e.deltaY,
          e.deltaMode,
          maxZoomRef.current
        );
        liveZoomTargetRef.current = nextTarget;
        if (!isWheelZoomingRef.current) {
          isWheelZoomingRef.current = true;
          liveFluidAnchorRef.current = captureLiveFluidAnchor(e.clientX, e.clientY);
        }
        showZoomHudNow(nextTarget);
        runFluidZoomToTarget(nextTarget, 22, false);

        if (zoomCommitTimerRef.current !== null) {
          clearTimeout(zoomCommitTimerRef.current);
        }
        zoomCommitTimerRef.current = setTimeout(() => {
          zoomCommitTimerRef.current = null;
          commitLiveFluidWheelZoom();
        }, 150);
        return;
      }

      const nextTarget = computeWheelZoomTarget(
        liveZoomTargetRef.current,
        e.deltaY,
        e.deltaMode,
        maxZoomRef.current
      );
      liveZoomTargetRef.current = nextTarget;

      beginGpuZoomAtPoint(e.clientX, e.clientY, nextTarget);
      showZoomHudNow(nextTarget);

      if (zoomAnimRafRef.current === null) {
        zoomAnimRafRef.current = requestAnimationFrame(runExactZoomFrame);
      }

      if (zoomCommitTimerRef.current !== null) {
        clearTimeout(zoomCommitTimerRef.current);
      }
      zoomCommitTimerRef.current = setTimeout(() => {
        zoomCommitTimerRef.current = null;
        commitLiveExactWheelZoom();
      }, 145);
    };

    let isPinchActive = false;
    let isFluidPinchMode = false;
    let pinchStartDist = 0;
    let pinchStartZoom = committedZoomRef.current;
    let pinchOriginInitialized = false;
    let pinchStartMid = { x: 0, y: 0 };

    const handleTouchStart = (e: TouchEvent) => {
      if (disableGlobalShortcuts || e.touches.length !== 2) return;
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = computeTouchPinchDistance(
        t0.clientX,
        t0.clientY,
        t1.clientX,
        t1.clientY
      );
      if (dist < 12) return;

      e.preventDefault();
      if (zoomCommitTimerRef.current !== null) {
        clearTimeout(zoomCommitTimerRef.current);
        zoomCommitTimerRef.current = null;
      }
      if (zoomAnimRafRef.current !== null) {
        cancelAnimationFrame(zoomAnimRafRef.current);
        zoomAnimRafRef.current = null;
      }

      cancelFollowCamera();
      dismissHoverSidebarRef.current();
      lastManualWheelMsRef.current = Date.now();

      const mid = computeTouchPinchMidpoint(
        t0.clientX,
        t0.clientY,
        t1.clientX,
        t1.clientY
      );
      isPinchActive = true;
      isFluidPinchMode = !hasAnyRenderedExactPageRef.current;
      pinchStartDist = dist;
      pinchStartZoom =
        isWheelZoomingRef.current || isFluidReflowAnimatingRef.current
          ? displayedZoomRef.current
          : committedZoomRef.current;
      pinchOriginInitialized = false;
      pinchStartMid = mid;
      liveZoomTargetRef.current = pinchStartZoom;
      fluidTargetZoomRef.current = pinchStartZoom;

      if (isFluidPinchMode) {
        isFluidPinchGestureRef.current = true;
        liveFluidAnchorRef.current = captureLiveFluidAnchor(mid.x, mid.y);
        clearZoomTransformStyles();
        runFluidZoomToTarget(pinchStartZoom, 26, true);
      }

      showZoomHudNow(pinchStartZoom);
    };

    const handleTouchMove = (e: TouchEvent) => {
      if (!isPinchActive || e.touches.length !== 2) return;
      e.preventDefault();
      lastManualWheelMsRef.current = Date.now();

      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = computeTouchPinchDistance(
        t0.clientX,
        t0.clientY,
        t1.clientX,
        t1.clientY
      );
      const nextTarget = computePinchZoomTarget(
        pinchStartZoom,
        pinchStartDist,
        dist,
        maxZoomRef.current
      );

      if (isFluidPinchMode) {
        liveZoomTargetRef.current = nextTarget;
        fluidTargetZoomRef.current = nextTarget;
        if (zoomHudRef.current) {
          zoomHudRef.current.textContent = `${snapZoomLevel(nextTarget, maxZoomRef.current)}%`;
        }
        return;
      }

      if (!pinchOriginInitialized) {
        beginGpuZoomAtPoint(pinchStartMid.x, pinchStartMid.y, nextTarget);
        pinchOriginInitialized = true;
      }
      liveZoomTargetRef.current = nextTarget;
      displayedZoomRef.current = nextTarget;

      const contentEl = zoomContentRef.current;
      if (contentEl) {
        const ratio = nextTarget / Math.max(1, committedZoomRef.current);
        contentEl.style.transform = `scale3d(${ratio.toFixed(4)}, ${ratio.toFixed(4)}, 1)`;
      }
      if (zoomHudRef.current) {
        zoomHudRef.current.textContent = `${snapZoomLevel(nextTarget, maxZoomRef.current)}%`;
      }
    };

    const handleTouchEndOrCancel = (e: TouchEvent) => {
      if (!isPinchActive || e.touches.length >= 2) return;
      isPinchActive = false;
      lastPinchEndMsRef.current = Date.now();

      if (isFluidPinchMode) {
        isFluidPinchMode = false;
        isFluidPinchGestureRef.current = false;
        const snappedTarget = snapZoomLevel(
          fluidTargetZoomRef.current,
          maxZoomRef.current
        );
        stopFluidZoomLoop();
        runFluidZoomToTarget(snappedTarget, 18, false, (settledZoom) => {
          const finalZoom = snapZoomLevel(settledZoom, maxZoomRef.current);
          displayedZoomRef.current = finalZoom;
          liveZoomTargetRef.current = finalZoom;
          fluidTargetZoomRef.current = finalZoom;
          applyFluidReflowZoomDom(finalZoom);
          if (finalZoom !== committedZoomRef.current) {
            onZoomChangeRef.current?.(finalZoom);
          }
        });
        return;
      }

      commitLiveExactWheelZoom();
    };

    const handleGestureStart = (e: Event) => {
      if (!disableGlobalShortcuts) {
        e.preventDefault();
      }
    };

    const container = scrollContainerRef.current;
    window.addEventListener('wheel', handleCtrlWheelZoom, { passive: false });
    if (container) {
      container.addEventListener('touchstart', handleTouchStart, {
        passive: false,
      });
      container.addEventListener('touchmove', handleTouchMove, {
        passive: false,
      });
      container.addEventListener('touchend', handleTouchEndOrCancel, {
        passive: true,
      });
      container.addEventListener('touchcancel', handleTouchEndOrCancel, {
        passive: true,
      });
      container.addEventListener('gesturestart', handleGestureStart, {
        passive: false,
      });
    }
    return () => {
      window.removeEventListener('wheel', handleCtrlWheelZoom);
      if (container) {
        container.removeEventListener('touchstart', handleTouchStart);
        container.removeEventListener('touchmove', handleTouchMove);
        container.removeEventListener('touchend', handleTouchEndOrCancel);
        container.removeEventListener('touchcancel', handleTouchEndOrCancel);
        container.removeEventListener('gesturestart', handleGestureStart);
      }
      isPinchActive = false;
      isFluidPinchMode = false;
      isFluidPinchGestureRef.current = false;
      if (zoomAnimRafRef.current !== null) {
        cancelAnimationFrame(zoomAnimRafRef.current);
        zoomAnimRafRef.current = null;
      }
      if (zoomCommitTimerRef.current !== null) {
        clearTimeout(zoomCommitTimerRef.current);
        zoomCommitTimerRef.current = null;
      }
      if (zoomHudHideTimerRef.current !== null) {
        clearTimeout(zoomHudHideTimerRef.current);
        zoomHudHideTimerRef.current = null;
      }
      isWheelZoomingRef.current = false;
      zoomOriginRef.current = null;
      pendingZoomAnchorRef.current = null;
      clearZoomTransformStyles();
    };
  }, [
    onZoomChange,
    disableGlobalShortcuts,
    cancelFollowCamera,
    captureReadingAnchorAtPoint,
    captureLiveFluidAnchor,
    applyFluidReflowZoomDom,
    runFluidZoomToTarget,
    stopFluidZoomLoop,
    showZoomHudNow,
    scheduleZoomHudFade,
    currentDocument.id,
  ]);

  useEffect(() => {
    const updateScrollProgress = () => {
      if (!ttsEngine.getState().isPlaying) {
        updateProgressBarDom(computeWholeDocScrollPercent());
      }
    };
    const rafId = requestAnimationFrame(updateScrollProgress);

    const container = scrollContainerRef.current;
    if (!container || typeof ResizeObserver === 'undefined') {
      return () => cancelAnimationFrame(rafId);
    }

    const observer = new ResizeObserver(() => {
      updateScrollProgress();
    });
    observer.observe(container);
    return () => {
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [computeWholeDocScrollPercent, updateProgressBarDom, zoom, currentDocument.id]);

  const handleScrollContainer = useCallback(() => {
    if (scrollRafRef.current !== null) return;
    scrollRafRef.current = requestAnimationFrame(() => {
      scrollRafRef.current = null;
      const container = scrollContainerRef.current;
      if (!container) return;

      if (
        underlinePopoverStateRef.current &&
        !(
          underlinePopoverStateRef.current.kind === 'highlight' &&
          underlinePopoverStateRef.current.isEditingComment
        )
      ) {
        if (popoverScrollOriginRef.current === null) {
          popoverScrollOriginRef.current = container.scrollTop;
        } else if (Math.abs(container.scrollTop - popoverScrollOriginRef.current) >= 16) {
          popoverScrollOriginRef.current = null;
          setUnderlinePopover(null);
        }
      } else {
        popoverScrollOriginRef.current = null;
      }

      if (!ttsEngine.getState().isPlaying) {
        const nextScrollPct = computeWholeDocScrollPercent();
        if (Math.abs(lastProgressPercentRef.current - nextScrollPct) >= 0.05) {
          updateProgressBarDom(nextScrollPct);
        }
      }

      const containerTop = container.getBoundingClientRect().top;
      const probeOffset = env.layout.readerTopPaddingPx + 24;

      let closestPage = lastReportedPageRef.current;
      let closestRect: DOMRect | null = null;
      let minDistance = Infinity;

      for (const page of currentDocument.pages) {
        const el = pageRefs.current[page.pageNumber];
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        // If the page spans across the reading probe line, select it immediately
        if (
          rect.top <= containerTop + probeOffset &&
          rect.bottom >= containerTop + probeOffset
        ) {
          closestPage = page.pageNumber;
          closestRect = rect;
          minDistance = 0;
          break;
        }
        const distance = Math.abs(rect.top - (containerTop + probeOffset));
        if (distance < minDistance) {
          minDistance = distance;
          closestPage = page.pageNumber;
          closestRect = rect;
        }
      }

      if (!isRestoringRotationRef.current && closestRect && closestRect.height > 10) {
        const frac =
          (containerTop + probeOffset - closestRect.top) / closestRect.height;
        readingAnchorRef.current = {
          pageNumber: closestPage,
          fraction: Math.max(0, Math.min(1, frac)),
        };
      }

      if (closestPage !== lastReportedPageRef.current) {
        lastReportedPageRef.current = closestPage;
        onSelectPage(closestPage);
      }
    });
  }, [
    currentDocument.pages,
    onSelectPage,
    computeWholeDocScrollPercent,
    updateProgressBarDom,
    env.layout.readerTopPaddingPx,
  ]);

  // Preserve exact reading position when rotating phone/tablet between portrait and landscape
  useEffect(() => {
    if (prevOrientationRef.current === env.orientation) return;
    prevOrientationRef.current = env.orientation;

    const anchor = { ...readingAnchorRef.current };
    isRestoringRotationRef.current = true;
    cancelFollowCamera();

    const restoreReadingPosition = () => {
      const container = scrollContainerRef.current;
      if (!container) return;

      const latestSpeech = ttsEngine.getState();
      if (latestSpeech.isPlaying && latestSpeech.paragraphId) {
        scrollWordOrParagraphIntoView(
          latestSpeech.paragraphId,
          Math.max(0, latestSpeech.wordIndex),
          'center'
        );
        return;
      }

      const pageEl = pageRefs.current[anchor.pageNumber];
      if (!pageEl) return;
      const containerRect = container.getBoundingClientRect();
      const pageRect = pageEl.getBoundingClientRect();
      if (pageRect.height <= 4) return;

      const probeOffset = env.layout.readerTopPaddingPx + 24;
      const pageTopInScroll =
        container.scrollTop + (pageRect.top - containerRect.top);
      const targetScrollTop =
        pageTopInScroll + anchor.fraction * pageRect.height - probeOffset;
      const maxScroll = Math.max(
        0,
        container.scrollHeight - container.clientHeight
      );
      container.scrollTop = Math.max(0, Math.min(maxScroll, targetScrollTop));
    };

    let raf2: number | null = null;
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => {
        restoreReadingPosition();
      });
    });

    const settleTimer = setTimeout(() => {
      restoreReadingPosition();
      isRestoringRotationRef.current = false;
    }, 240);

    return () => {
      cancelAnimationFrame(raf1);
      if (raf2 !== null) cancelAnimationFrame(raf2);
      clearTimeout(settleTimer);
      isRestoringRotationRef.current = false;
    };
  }, [
    env.orientation,
    env.layout.readerTopPaddingPx,
    cancelFollowCamera,
    scrollWordOrParagraphIntoView,
    speechState.isPlaying,
    speechState.paragraphId,
    speechState.wordIndex,
  ]);

  const startReadingFromUnitIndex = useCallback(
    (
      unitIndex: number,
      mergedStartWordIndex: number = 0,
      scrollMode: 'center' | 'follow' | 'none' = 'center'
    ) => {
      const units = mergedSpeechUnitsRef.current;
      if (unitIndex < 0 || unitIndex >= units.length) {
        ttsEngine.stop();
        return;
      }

      const unit = units[unitIndex];
      const latestEngineState = ttsEngine.getState();
      const clampedMergedWord = Math.max(0, mergedStartWordIndex);

      let targetSeg = unit.segments[0];
      for (const seg of unit.segments) {
        if (
          clampedMergedWord >= seg.startTokenIndex &&
          clampedMergedWord < seg.endTokenIndex
        ) {
          targetSeg = seg;
          break;
        }
      }
      const localWordIdx = Math.max(
        0,
        clampedMergedWord - targetSeg.startTokenIndex
      );

      lastManualWheelMsRef.current = 0;
      speechStartSeedRef.current =
        localWordIdx > 0
          ? { paragraphId: targetSeg.paragraphId, wordIndex: localWordIdx }
          : null;
      if (lastReportedPageRef.current !== targetSeg.pageNumber) {
        lastReportedPageRef.current = targetSeg.pageNumber;
        onSelectPage(targetSeg.pageNumber);
      }

      if (scrollMode !== 'none') {
        requestAnimationFrame(() => {
          scrollWordOrParagraphIntoView(
            targetSeg.paragraphId,
            localWordIdx,
            scrollMode
          );
        });
      }

      void ttsEngine.speakParagraph(
        unit.id,
        unit.text,
        latestEngineState.rate,
        latestEngineState.lang,
        () => {
          const latestUnits = mergedSpeechUnitsRef.current;
          let resolvedIdx = latestUnits.findIndex((u) => u.id === unit.id);
          if (resolvedIdx === -1 && unit.segments.length > 0) {
            const lastSegId =
              unit.segments[unit.segments.length - 1].paragraphId;
            resolvedIdx = latestUnits.findIndex((u) =>
              u.segments.some((s) => s.paragraphId === lastSegId)
            );
          }
          const nextIdx =
            resolvedIdx >= 0 ? resolvedIdx + 1 : unitIndex + 1;
          if (nextIdx < latestUnits.length) {
            startReadingFromUnitIndex(nextIdx, 0, 'follow');
          }
        },
        clampedMergedWord,
        unit.isHeading,
        unit.segments,
        unit.suppressTrailingBreath
      );
    },
    [onSelectPage, scrollWordOrParagraphIntoView]
  );

  const startReadingFromGlobalIndex = useCallback(
    (
      globalIndex: number,
      startWordIndex: number = 0,
      scrollMode: 'center' | 'follow' | 'none' = 'center'
    ) => {
      const paragraphs = allDocumentParagraphsRef.current;
      const latestEngineState = ttsEngine.getState();

      // Automatically skip corner/margin page numbers, repeated running headers/footers,
      // empty, decorative, symbol-only, or pure-citation blocks.
      let targetIdx = globalIndex;
      let effectiveStartWord = startWordIndex;
      while (targetIdx >= 0 && targetIdx < paragraphs.length) {
        const cand = paragraphs[targetIdx];
        if (speechUnitLookupRef.current.has(cand.id)) {
          break;
        }
        if (
          !cand.isPageNumber &&
          !isRunningMarginParagraph(cand, runningMarginTextsRef.current) &&
          hasSpeakableSpeechText(cand.text, latestEngineState.skipCitations)
        ) {
          break;
        }
        targetIdx++;
        effectiveStartWord = 0;
      }

      if (targetIdx < 0 || targetIdx >= paragraphs.length) {
        ttsEngine.stop();
        return;
      }

      const item = paragraphs[targetIdx];
      const unitEntry = speechUnitLookupRef.current.get(item.id);
      if (unitEntry) {
        const mergedStart =
          unitEntry.segment.startTokenIndex + Math.max(0, effectiveStartWord);
        const unit = mergedSpeechUnitsRef.current[unitEntry.unitIndex];
        if (
          latestEngineState.isPlaying &&
          unit &&
          ttsEngine.getActiveUnitId() === unit.id
        ) {
          ttsEngine.seekToWordIndex(mergedStart, true);
          if (scrollMode !== 'none') {
            requestAnimationFrame(() => {
              scrollWordOrParagraphIntoView(
                item.id,
                effectiveStartWord,
                scrollMode
              );
            });
          }
          return;
        }
        startReadingFromUnitIndex(unitEntry.unitIndex, mergedStart, scrollMode);
        return;
      }

      lastManualWheelMsRef.current = 0;
      speechStartSeedRef.current =
        effectiveStartWord > 0
          ? { paragraphId: item.id, wordIndex: effectiveStartWord }
          : null;
      if (lastReportedPageRef.current !== item.pageNumber) {
        lastReportedPageRef.current = item.pageNumber;
        onSelectPage(item.pageNumber);
      }

      if (scrollMode !== 'none') {
        requestAnimationFrame(() => {
          scrollWordOrParagraphIntoView(item.id, effectiveStartWord, scrollMode);
        });
      }

      void ttsEngine.speakParagraph(
        item.id,
        item.text,
        latestEngineState.rate,
        latestEngineState.lang,
        () => {
          const latestList = allDocumentParagraphsRef.current;
          if (targetIdx + 1 < latestList.length) {
            startReadingFromGlobalIndex(targetIdx + 1, 0, 'follow');
          }
        },
        effectiveStartWord,
        Boolean(item.isHeading)
      );
    },
    [onSelectPage, scrollWordOrParagraphIntoView, startReadingFromUnitIndex]
  );

  const currentPageNumberRef = useRef(currentPageNumber);
  currentPageNumberRef.current = currentPageNumber;

  // Automatically pre-warm the entire opened PDF (using exact merged cross-page utterances)
  // on the TTS server in the background so reading & page transitions stay gapless.
  useEffect(() => {
    if (mergedSpeechPlan.units.length === 0) return;

    const timer = window.setTimeout(() => {
      const startPage = currentPageNumberRef.current;
      const forward: string[] = [];
      const earlier: string[] = [];
      for (const unit of mergedSpeechPlan.units) {
        if (unit.pageNumber >= startPage) {
          forward.push(unit.text);
        } else {
          earlier.push(unit.text);
        }
      }
      const orderedUnits = [...forward, ...earlier];
      if (orderedUnits.length > 0) {
        ttsEngine.prewarmDocumentOnServer(
          currentDocument.id,
          orderedUnits,
          speechState.rate,
          speechState.lang,
          speechState.voice
        );
      }
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    currentDocument.id,
    mergedSpeechPlan,
    speechState.rate,
    speechState.lang,
    speechState.voice,
  ]);

  // Sequentially prefetch the next 4 merged speech units (including across page boundaries)
  // once current playback is underway so page-to-page jumps stay gapless.
  useEffect(() => {
    if (
      !speechState.isPlaying ||
      speechState.isSynthesizing ||
      !speechState.paragraphId
    ) {
      return;
    }
    const activeUnitId = ttsEngine.getActiveUnitId();
    const lookupEntry = speechUnitLookupRef.current.get(speechState.paragraphId);
    const unitIdx = activeUnitId
      ? mergedSpeechPlan.units.findIndex((u) => u.id === activeUnitId)
      : lookupEntry?.unitIndex ?? -1;
    if (unitIdx === -1) return;

    const nextTexts = mergedSpeechPlan.units
      .slice(unitIdx + 1, unitIdx + 5)
      .map((u) => u.text);
    if (nextTexts.length > 0) {
      ttsEngine.prefetchParagraphs(
        nextTexts,
        speechState.rate,
        speechState.lang,
        speechState.voice
      );
    }
  }, [
    speechState.isPlaying,
    speechState.isSynthesizing,
    speechState.paragraphId,
    speechState.rate,
    speechState.lang,
    speechState.voice,
    mergedSpeechPlan,
  ]);

  const startReadingByParagraphId = useCallback(
    (
      paragraphId: string,
      startWordIndex: number = 0,
      scrollMode: 'center' | 'follow' | 'none' = 'center'
    ) => {
      const idx = allDocumentParagraphs.findIndex((p) => p.id === paragraphId);
      if (idx !== -1) {
        startReadingFromGlobalIndex(idx, startWordIndex, scrollMode);
      }
    },
    [allDocumentParagraphs, startReadingFromGlobalIndex]
  );

  // Dismiss underline popover cleanly on Escape or tapping/clicking outside
  useEffect(() => {
    if (!underlinePopover) {
      popoverScrollOriginRef.current = null;
      return;
    }
    popoverScrollOriginRef.current = scrollContainerRef.current?.scrollTop ?? null;

    const handlePointerDown = (e: PointerEvent) => {
      if (
        underlinePopoverRef.current &&
        e.target instanceof Node &&
        underlinePopoverRef.current.contains(e.target)
      ) {
        return;
      }
      setUnderlinePopover(null);
    };

    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setUnderlinePopover(null);
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        underlinePopover.kind === 'highlight' &&
        !underlinePopover.isEditingComment
      ) {
        e.preventDefault();
        onDeleteHighlight(underlinePopover.highlightId);
        setUnderlinePopover(null);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [underlinePopover, onDeleteHighlight]);

  // Dismiss phone/compact audio settings dialog on Escape
  useEffect(() => {
    if (!isAudioSettingsOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setIsAudioSettingsOpen(false);
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [isAudioSettingsOpen]);

  // Focus comment textarea whenever editing opens
  useEffect(() => {
    if (
      underlinePopover?.kind === 'highlight' &&
      underlinePopover.isEditingComment
    ) {
      const t = setTimeout(() => {
        const ta = commentTextareaRef.current;
        if (ta) {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        }
      }, 20);
      return () => clearTimeout(t);
    }
  }, [
    underlinePopover?.kind,
    underlinePopover?.kind === 'highlight'
      ? underlinePopover.highlightId
      : null,
    underlinePopover?.kind === 'highlight'
      ? underlinePopover.isEditingComment
      : false,
  ]);

  const handleOpenUnderlinePopover = useCallback(
    (
      highlight: HighlightAnnotation,
      anchorEl: HTMLElement,
      options?: {
        editComment?: boolean;
        wordIdx?: number;
        wordToken?: string;
        paragraphText?: string;
      }
    ) => {
      const rect = anchorEl.getBoundingClientRect();
      setSelectedWordTarget(null);
      setUnderlinePopover({
        kind: 'highlight',
        highlightId: highlight.id,
        pageNumber: highlight.pageNumber,
        paragraphId: highlight.paragraphId,
        selectedText: highlight.selectedText,
        note: getCleanHighlightNote(highlight.note) ?? '',
        isEditingComment: Boolean(options?.editComment),
        wordIdx: options?.wordIdx,
        wordToken: options?.wordToken,
        paragraphText: options?.paragraphText,
        anchorRect: {
          top: rect.top,
          left: rect.left,
          bottom: rect.bottom,
          right: rect.right,
        },
      });
    },
    []
  );

  const handleWordClick = useCallback(
    (
      e: React.MouseEvent,
      pageNumber: number,
      paragraphId: string,
      wordIdx: number,
      wordToken: string,
      paragraphText: string,
      matchingHighlight?: HighlightAnnotation
    ) => {
      e.stopPropagation();

      if (Date.now() - lastSelectionMouseUpMsRef.current < 140) return;
      if (Date.now() - lastPinchEndMsRef.current < 260) return;
      if (Date.now() - lastTouchHoldOpenMsRef.current < 450) return;

      const selection = window.getSelection();
      const selectedStr = selection ? selection.toString().trim() : '';
      if (selectedStr.length >= 2) {
        return;
      }

      const latestSpeech = ttsEngine.getState();
      const isActivelyPlaying =
        latestSpeech.isPlaying && !latestSpeech.isPaused;

      // Cancel any pending hover dwell whenever the user explicitly clicks a word
      if (hoverDwellTimerRef.current !== null) {
        clearTimeout(hoverDwellTimerRef.current);
        hoverDwellTimerRef.current = null;
      }
      hoverAnchorRef.current = null;
      hoverWordKeyRef.current = null;
      cancelPrefetchWordDefinition();

      // While TTS is actively reading, clicking any word jumps playback directly there
      if (isActivelyPlaying) {
        setUnderlinePopover(null);
        triggerBriefWordFlash(paragraphId, wordIdx);
        lastManualWheelMsRef.current = 0;
        setSelectedWordTarget(null);
        setWordSidebarMode('pinned');
        setCuedWordTarget(null);
        const unitEntry = speechUnitLookupRef.current.get(paragraphId);
        const activeUnitId = ttsEngine.getActiveUnitId();
        const targetUnit = unitEntry
          ? mergedSpeechUnitsRef.current[unitEntry.unitIndex]
          : undefined;
        if (unitEntry && targetUnit && activeUnitId === targetUnit.id) {
          ttsEngine.seekToWordIndex(
            unitEntry.segment.startTokenIndex + wordIdx,
            true
          );
          scrollWordOrParagraphIntoView(paragraphId, wordIdx, 'center');
        } else if (latestSpeech.paragraphId === paragraphId && !activeUnitId) {
          ttsEngine.seekToWordIndex(wordIdx, true);
          scrollWordOrParagraphIntoView(paragraphId, wordIdx, 'center');
        } else {
          startReadingByParagraphId(paragraphId, wordIdx, 'center');
        }
        return;
      }

      // Clicking any existing yellow underline opens the Underline & Comment popover right there
      if (matchingHighlight && e.currentTarget instanceof HTMLElement) {
        handleOpenUnderlinePopover(matchingHighlight, e.currentTarget, {
          wordIdx,
          wordToken,
          paragraphText,
        });
        return;
      }

      setUnderlinePopover(null);

      const cleanToken = cleanWordToken(wordToken);
      const hasLexicalChars = /[a-zA-Z0-9\u00C0-\u024F]/.test(cleanToken);
      if (!hasLexicalChars) {
        return;
      }

      // Show a brief blue tap flash on the pressed word (~420ms)
      triggerBriefWordFlash(paragraphId, wordIdx);
      lastManualWheelMsRef.current = 0;

      setCuedWordTarget({
        pageNumber,
        paragraphId,
        wordIdx,
        wordText: cleanToken || wordToken,
      });

      if (latestSpeech.isPlaying) {
        const unitEntry = speechUnitLookupRef.current.get(paragraphId);
        const targetUnit = unitEntry
          ? mergedSpeechUnitsRef.current[unitEntry.unitIndex]
          : undefined;
        if (
          unitEntry &&
          targetUnit &&
          ttsEngine.getActiveUnitId() === targetUnit.id
        ) {
          ttsEngine.seekToWordIndex(
            unitEntry.segment.startTokenIndex + wordIdx,
            false
          );
        } else if (latestSpeech.paragraphId === paragraphId) {
          ttsEngine.seekToWordIndex(wordIdx, false);
        }
      }

      // Smoothly bring the selected word into comfortable reading view
      scrollWordOrParagraphIntoView(paragraphId, wordIdx, 'center');

      setWordSidebarMode('pinned');
      setSelectedWordTarget({
        word: cleanToken || wordToken,
        paragraphId,
        pageNumber,
        wordIdx,
        sentenceContext: paragraphText,
      });
    },
    [
      handleOpenUnderlinePopover,
      triggerBriefWordFlash,
      scrollWordOrParagraphIntoView,
      startReadingByParagraphId,
    ]
  );

  // Delegated 60 FPS hover-encyclopedia controller:
  // Works anytime (playing or paused) for mouse & stylus/pen, preloads at 280ms,
  // opens side encyclopedia at 1.7s, keeps working after scroll/zoom/close,
  // and dismisses smoothly when moving off the hovered word past the deadzone.
  const cancelHoverDwell = useCallback(() => {
    if (hoverDwellTimerRef.current !== null) {
      clearTimeout(hoverDwellTimerRef.current);
      hoverDwellTimerRef.current = null;
    }
    hoverWordKeyRef.current = null;
    cancelPrefetchWordDefinition();
  }, []);

  const dismissHoverSidebar = useCallback(() => {
    if (hoverDwellTimerRef.current !== null) {
      clearTimeout(hoverDwellTimerRef.current);
      hoverDwellTimerRef.current = null;
    }
    hoverWordKeyRef.current = null;
    hoverAnchorRef.current = null;
    cancelPrefetchWordDefinition();
    if (
      wordSidebarModeRef.current === 'hover' &&
      selectedWordTargetRef.current !== null
    ) {
      wordSidebarModeRef.current = 'pinned';
      setSelectedWordTarget(null);
      setWordSidebarMode('pinned');
    }
  }, []);
  dismissHoverSidebarRef.current = dismissHoverSidebar;

  useEffect(() => {
    if (!hoverLookupEnabled) {
      cancelHoverDwell();
      dismissHoverSidebar();
    }
  }, [hoverLookupEnabled, cancelHoverDwell, dismissHoverSidebar]);

  const armHoverForWordSpan = useCallback(
    (wordEl: HTMLElement, clientX: number, clientY: number) => {
      if (!hoverLookupEnabledRef.current) {
        cancelHoverDwell();
        return;
      }
      const paraId = wordEl.dataset.paraId;
      const rawIdx = wordEl.dataset.wordIdx;
      if (!paraId || rawIdx === undefined) {
        cancelHoverDwell();
        return;
      }
      const wordIdx = Number(rawIdx);
      if (!Number.isFinite(wordIdx) || wordIdx < 0) {
        cancelHoverDwell();
        return;
      }

      // Never hijack an explicitly clicked/pinned encyclopedia panel or open underline popover
      if (
        (selectedWordTargetRef.current !== null &&
          wordSidebarModeRef.current === 'pinned') ||
        underlinePopoverStateRef.current !== null
      ) {
        cancelHoverDwell();
        return;
      }

      const paraInfo = paragraphTokenLookupRef.current.get(paraId);
      const rawToken =
        paraInfo?.tokens[wordIdx] || (wordEl.textContent || '').trim();
      if (!paraInfo || !isHoverableWordToken(rawToken)) {
        cancelHoverDwell();
        return;
      }

      const wordKey = `${paraId}:${wordIdx}`;
      if (hoverDwellTimerRef.current !== null) {
        clearTimeout(hoverDwellTimerRef.current);
        hoverDwellTimerRef.current = null;
      }

      hoverWordKeyRef.current = wordKey;
      hoverAnchorRef.current = { x: clientX, y: clientY };

      const hoverDelay = hoverDelayMsRef.current;
      const docLangPrefix = currentDocLangRef.current.slice(
        0,
        2
      ) as SupportedWordLang;
      schedulePrefetchWordDefinition(
        rawToken,
        paraInfo.text,
        currentDocumentRef.current.title,
        computeHoverPrefetchDelayMs(hoverDelay),
        docLangPrefix
      );

      hoverDwellTimerRef.current = setTimeout(() => {
        hoverDwellTimerRef.current = null;
        if (!hoverLookupEnabledRef.current) return;
        if (hoverWordKeyRef.current !== wordKey) return;
        if (
          (selectedWordTargetRef.current !== null &&
            wordSidebarModeRef.current === 'pinned') ||
          underlinePopoverStateRef.current !== null
        ) {
          hoverWordKeyRef.current = null;
          hoverAnchorRef.current = null;
          return;
        }

        const cleanTok = cleanWordToken(rawToken) || rawToken;
        wordSidebarModeRef.current = 'hover';
        setWordSidebarMode('hover');
        setSelectedWordTarget({
          word: cleanTok,
          paragraphId: paraId,
          pageNumber: paraInfo.pageNumber,
          wordIdx,
          sentenceContext: paraInfo.text,
        });
        notifyHoverPanelOpened();
      }, hoverDelay);
    },
    [cancelHoverDwell]
  );

  const cancelTouchHold = useCallback(() => {
    if (touchHoldTimerRef.current !== null) {
      clearTimeout(touchHoldTimerRef.current);
      touchHoldTimerRef.current = null;
    }
    if (touchHoldCleanupRef.current) {
      const cleanup = touchHoldCleanupRef.current;
      touchHoldCleanupRef.current = null;
      cleanup();
    }
    touchHoldAnchorRef.current = null;
  }, []);

  const armTouchHoldForWordSpan = useCallback(
    (wordEl: HTMLElement, clientX: number, clientY: number) => {
      cancelTouchHold();
      const paraId = wordEl.dataset.paraId;
      const rawIdx = wordEl.dataset.wordIdx;
      if (!paraId || rawIdx === undefined) return;
      const wordIdx = Number(rawIdx);
      if (!Number.isFinite(wordIdx) || wordIdx < 0) return;

      const paraInfo = paragraphTokenLookupRef.current.get(paraId);
      const rawToken =
        paraInfo?.tokens[wordIdx] || (wordEl.textContent || '').trim();
      if (!paraInfo || !isHoverableWordToken(rawToken)) return;

      const wordKey = `${paraId}:${wordIdx}`;
      const startScrollTop = scrollContainerRef.current?.scrollTop ?? 0;
      touchHoldScrollTopRef.current = startScrollTop;
      touchHoldAnchorRef.current = { x: clientX, y: clientY, wordKey };

      // Attach temporary release/scroll listeners so even if Android/iOS emits
      // `touchcancel` around ~450ms when starting OS long-press selection, holding
      // the finger still completes the lookup, while lifting or scrolling cancels it.
      const scrollEl = scrollContainerRef.current;
      const onWindowTouchEnd = () => cancelTouchHold();
      const onWindowPointerUp = (ev: PointerEvent) => {
        if (ev.pointerType === 'touch') {
          cancelTouchHold();
        }
      };
      const onContainerScroll = () => {
        const curTop = scrollEl?.scrollTop ?? 0;
        if (Math.abs(curTop - startScrollTop) >= 6) {
          cancelTouchHold();
        }
      };

      window.addEventListener('touchend', onWindowTouchEnd, { passive: true });
      window.addEventListener('pointerup', onWindowPointerUp, { passive: true });
      scrollEl?.addEventListener('scroll', onContainerScroll, { passive: true });
      touchHoldCleanupRef.current = () => {
        window.removeEventListener('touchend', onWindowTouchEnd);
        window.removeEventListener('pointerup', onWindowPointerUp);
        scrollEl?.removeEventListener('scroll', onContainerScroll);
      };

      const touchHoldDelay = touchHoldDelayMsRef.current;
      const docLangPrefix = currentDocLangRef.current.slice(
        0,
        2
      ) as SupportedWordLang;
      schedulePrefetchWordDefinition(
        rawToken,
        paraInfo.text,
        currentDocumentRef.current.title,
        computeHoverPrefetchDelayMs(touchHoldDelay),
        docLangPrefix
      );

      touchHoldTimerRef.current = setTimeout(() => {
        touchHoldTimerRef.current = null;
        if (touchHoldAnchorRef.current?.wordKey !== wordKey) return;
        if (touchHoldCleanupRef.current) {
          const cleanup = touchHoldCleanupRef.current;
          touchHoldCleanupRef.current = null;
          cleanup();
        }
        touchHoldAnchorRef.current = null;

        if (touchSelectionTimerRef.current !== null) {
          clearTimeout(touchSelectionTimerRef.current);
          touchSelectionTimerRef.current = null;
        }
        try {
          window.getSelection()?.removeAllRanges();
        } catch {
          // Ignore selection clear failures
        }
        setUnderlinePopover(null);

        const cleanTok = cleanWordToken(rawToken) || rawToken;
        lastTouchHoldOpenMsRef.current = Date.now();
        wordSidebarModeRef.current = 'pinned';
        setWordSidebarMode('pinned');
        setSelectedWordTarget({
          word: cleanTok,
          paragraphId: paraId,
          pageNumber: paraInfo.pageNumber,
          wordIdx,
          sentenceContext: paraInfo.text,
        });
      }, touchHoldDelay);
    },
    [cancelTouchHold]
  );

  const handleHoverOverAt = useCallback(
    (
      target: EventTarget | null,
      clientX: number,
      clientY: number,
      buttons: number,
      source: 'pointer' | 'mouse',
      pointerType?: string
    ) => {
      const nowMs = Date.now();
      if (
        !shouldAcceptHoverEvent({
          kind: source,
          pointerType,
          buttons,
          hoverEnabled: hoverLookupEnabledRef.current,
          nowMs,
          lastTouchMs: lastTouchEventMsRef.current,
          lastPointerHoverMs: lastHoverPointerEventMsRef.current,
        })
      ) {
        return;
      }
      if (source === 'pointer') {
        lastHoverPointerEventMsRef.current = nowMs;
      }
      if ((buttons & 1) !== 0) {
        dismissHoverSidebar();
        return;
      }
      const wordEl = resolveWordSpanFromTarget(target, clientX, clientY);
      if (!wordEl) {
        if (wordSidebarModeRef.current === 'hover') {
          dismissHoverSidebar();
        } else if (
          hoverDwellTimerRef.current !== null &&
          hoverAnchorRef.current &&
          !hasPointerMovedPastDeadzone(
            hoverAnchorRef.current.x,
            hoverAnchorRef.current.y,
            clientX,
            clientY,
            HOVER_POINTER_MOVE_DEADZONE_PX
          )
        ) {
          // Tolerate tiny 1px gaps between inline word spans while dwelling
          return;
        } else {
          cancelHoverDwell();
          hoverAnchorRef.current = null;
        }
        return;
      }

      const wordKey = `${wordEl.dataset.paraId}:${wordEl.dataset.wordIdx}`;
      if (
        wordSidebarModeRef.current === 'hover' &&
        selectedWordTargetRef.current !== null &&
        !shouldKeepHoverForSameWord(hoverWordKeyRef.current, wordKey)
      ) {
        dismissHoverSidebar();
      }
      if (
        shouldKeepHoverForSameWord(hoverWordKeyRef.current, wordKey) &&
        (hoverDwellTimerRef.current !== null ||
          (wordSidebarModeRef.current === 'hover' &&
            selectedWordTargetRef.current !== null))
      ) {
        return;
      }
      armHoverForWordSpan(wordEl, clientX, clientY);
    },
    [armHoverForWordSpan, cancelHoverDwell, dismissHoverSidebar]
  );

  const handleHoverMoveAt = useCallback(
    (
      target: EventTarget | null,
      clientX: number,
      clientY: number,
      buttons: number,
      source: 'pointer' | 'mouse',
      pointerType?: string
    ) => {
      const nowMs = Date.now();
      if (
        !shouldAcceptHoverEvent({
          kind: source,
          pointerType,
          buttons,
          hoverEnabled: hoverLookupEnabledRef.current,
          nowMs,
          lastTouchMs: lastTouchEventMsRef.current,
          lastPointerHoverMs: lastHoverPointerEventMsRef.current,
        })
      ) {
        return;
      }
      if (source === 'pointer') {
        lastHoverPointerEventMsRef.current = nowMs;
      }
      if ((buttons & 1) !== 0) {
        dismissHoverSidebar();
        return;
      }
      const wordEl = resolveWordSpanFromTarget(target, clientX, clientY);
      const wordKey = wordEl
        ? `${wordEl.dataset.paraId}:${wordEl.dataset.wordIdx}`
        : null;

      // 1. Temporary hover preview is already open
      if (
        wordSidebarModeRef.current === 'hover' &&
        selectedWordTargetRef.current !== null
      ) {
        if (shouldKeepHoverForSameWord(hoverWordKeyRef.current, wordKey)) {
          hoverAnchorRef.current = { x: clientX, y: clientY };
          return;
        }
        if (wordEl) {
          dismissHoverSidebar();
          armHoverForWordSpan(wordEl, clientX, clientY);
          return;
        }
        if (
          shouldDismissSidebarOnPointerMove(
            wordSidebarModeRef.current,
            true,
            hoverAnchorRef.current,
            clientX,
            clientY
          )
        ) {
          dismissHoverSidebar();
        }
        return;
      }

      // 2. Dwell timer is currently running: never reset on slight drift within the same word
      //    or across a 1px inline gap inside the deadzone.
      if (hoverDwellTimerRef.current !== null) {
        if (shouldKeepHoverForSameWord(hoverWordKeyRef.current, wordKey)) {
          hoverAnchorRef.current = { x: clientX, y: clientY };
          return;
        }
        if (wordEl) {
          armHoverForWordSpan(wordEl, clientX, clientY);
        } else if (
          hoverAnchorRef.current &&
          !hasPointerMovedPastDeadzone(
            hoverAnchorRef.current.x,
            hoverAnchorRef.current.y,
            clientX,
            clientY,
            HOVER_POINTER_MOVE_DEADZONE_PX
          )
        ) {
          return;
        } else {
          cancelHoverDwell();
          hoverAnchorRef.current = null;
        }
        return;
      }

      // 3. No dwell timer running (e.g., after scroll, pinch zoom, or closing pinned panel): re-arm
      if (wordEl) {
        armHoverForWordSpan(wordEl, clientX, clientY);
      }
    },
    [armHoverForWordSpan, cancelHoverDwell, dismissHoverSidebar]
  );

  const handleReaderPointerOver = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      handleHoverOverAt(e.target, e.clientX, e.clientY, e.buttons, 'pointer', e.pointerType);
    },
    [handleHoverOverAt]
  );

  const handleReaderPointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      handleHoverMoveAt(e.target, e.clientX, e.clientY, e.buttons, 'pointer', e.pointerType);
    },
    [handleHoverMoveAt]
  );

  const handleReaderMouseOver = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      handleHoverOverAt(e.target, e.clientX, e.clientY, e.buttons, 'mouse');
    },
    [handleHoverOverAt]
  );

  const handleReaderMouseMove = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      handleHoverMoveAt(e.target, e.clientX, e.clientY, e.buttons, 'mouse');
    },
    [handleHoverMoveAt]
  );

  const handleReaderPointerLeave = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isHoverCapablePointerType(e.pointerType)) {
        dismissHoverSidebar();
      }
    },
    [dismissHoverSidebar]
  );

  const handleReaderMouseLeave = useCallback(() => {
    const nowMs = Date.now();
    if (
      shouldAcceptHoverEvent({
        kind: 'mouse',
        hoverEnabled: hoverLookupEnabledRef.current,
        nowMs,
        lastTouchMs: lastTouchEventMsRef.current,
        lastPointerHoverMs: lastHoverPointerEventMsRef.current,
      })
    ) {
      dismissHoverSidebar();
    }
  }, [dismissHoverSidebar]);

  // Global pointermove / mousemove / blur safety net ONLY while temporary hover encyclopedia is open
  // so moving the cursor away from the word immediately dismisses the temporary hover panel.
  const isHoverWordPreview =
    wordSidebarMode === 'hover' && selectedWordTarget !== null;

  useEffect(() => {
    if (!isHoverWordPreview) return;
    const handleGlobalMove = (
      target: EventTarget | null,
      clientX: number,
      clientY: number,
      source: 'pointer' | 'mouse',
      pointerType?: string
    ) => {
      const nowMs = Date.now();
      if (
        !shouldAcceptHoverEvent({
          kind: source,
          pointerType,
          hoverEnabled: hoverLookupEnabledRef.current,
          nowMs,
          lastTouchMs: lastTouchEventMsRef.current,
          lastPointerHoverMs: lastHoverPointerEventMsRef.current,
        })
      ) {
        return;
      }
      if (source === 'pointer') {
        lastHoverPointerEventMsRef.current = nowMs;
      }
      const wordEl = resolveWordSpanFromTarget(target, clientX, clientY);
      const wordKey = wordEl
        ? `${wordEl.dataset.paraId}:${wordEl.dataset.wordIdx}`
        : null;
      if (shouldKeepHoverForSameWord(hoverWordKeyRef.current, wordKey)) {
        hoverAnchorRef.current = { x: clientX, y: clientY };
        return;
      }
      if (
        shouldDismissSidebarOnPointerMove(
          wordSidebarModeRef.current,
          selectedWordTargetRef.current !== null,
          hoverAnchorRef.current,
          clientX,
          clientY
        )
      ) {
        dismissHoverSidebar();
      }
    };
    const onWindowPointerMove = (ev: PointerEvent) => {
      handleGlobalMove(ev.target, ev.clientX, ev.clientY, 'pointer', ev.pointerType);
    };
    const onWindowMouseMove = (ev: MouseEvent) => {
      handleGlobalMove(ev.target, ev.clientX, ev.clientY, 'mouse');
    };
    const onWindowBlur = () => dismissHoverSidebar();
    window.addEventListener('pointermove', onWindowPointerMove, {
      passive: true,
    });
    window.addEventListener('mousemove', onWindowMouseMove, {
      passive: true,
    });
    window.addEventListener('blur', onWindowBlur);
    return () => {
      window.removeEventListener('pointermove', onWindowPointerMove);
      window.removeEventListener('mousemove', onWindowMouseMove);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [isHoverWordPreview, dismissHoverSidebar]);

  // Native Android hover bridge: receive hover enter/move/exit events dispatched directly
  // from MainActivity when the WebView does not pass mouse/stylus hover events through.
  useEffect(() => {
    if (!isNativeMobileShell()) return;

    const onRealPointerMove = (ev: PointerEvent) => {
      if (ev.pointerType === 'mouse') {
        lastRealMousePointerEventMsRef.current = Date.now();
      }
    };
    const onNativeTouch = () => {
      lastTouchEventMsRef.current = Date.now();
    };
    const onNativeHover = (ev: Event) => {
      const detail = (ev as CustomEvent<NativeHoverEventDetail>).detail;
      if (
        !detail ||
        (detail.action !== 'enter' &&
          detail.action !== 'move' &&
          detail.action !== 'exit')
      ) {
        return;
      }
      if (
        !shouldAcceptNativeHoverEvent({
          action: detail.action,
          hoverEnabled: hoverLookupEnabledRef.current,
          nowMs: Date.now(),
          lastRealMousePointerMs: lastRealMousePointerEventMsRef.current,
          lastTouchMs: lastTouchEventMsRef.current,
        })
      ) {
        return;
      }
      if (detail.action === 'exit') {
        dismissHoverSidebar();
        return;
      }
      if (!Number.isFinite(detail.x) || !Number.isFinite(detail.y)) {
        return;
      }
      const target = document.elementFromPoint(detail.x, detail.y);
      handleHoverMoveAt(target, detail.x, detail.y, 0, 'pointer', 'mouse');
    };

    window.addEventListener('pointermove', onRealPointerMove, {
      passive: true,
      capture: true,
    });
    window.addEventListener('touchstart', onNativeTouch, {
      passive: true,
      capture: true,
    });
    window.addEventListener('touchend', onNativeTouch, {
      passive: true,
      capture: true,
    });
    window.addEventListener(NATIVE_HOVER_EVENT_NAME, onNativeHover);

    return () => {
      window.removeEventListener('pointermove', onRealPointerMove, true);
      window.removeEventListener('touchstart', onNativeTouch, true);
      window.removeEventListener('touchend', onNativeTouch, true);
      window.removeEventListener(NATIVE_HOVER_EVENT_NAME, onNativeHover);
    };
  }, [handleHoverMoveAt, dismissHoverSidebar]);

  const currentDocumentRef = useRef(currentDocument);
  currentDocumentRef.current = currentDocument;
  const currentDocLangRef = useRef(currentDocLang);
  currentDocLangRef.current = currentDocLang;
  const activePdfProxyRef = useRef(activePdfProxy);
  activePdfProxyRef.current = activePdfProxy;
  const onUpdateDocumentPageRef = useRef(onUpdateDocumentPage);
  onUpdateDocumentPageRef.current = onUpdateDocumentPage;
  const docTextStatsRef = useRef(docTextStats);
  docTextStatsRef.current = docTextStats;

  const autoOcrQueueRef = useRef<number[]>([]);
  const autoOcrHandledPagesRef = useRef<Set<number>>(new Set());
  const autoOcrRunningRef = useRef<boolean>(false);
  const autoOcrSessionRef = useRef<number>(0);

  useEffect(() => {
    autoOcrSessionRef.current += 1;
    autoOcrQueueRef.current = [];
    autoOcrHandledPagesRef.current = new Set();
    autoOcrRunningRef.current = false;
    setOcrScanningPages({});
    return () => {
      autoOcrSessionRef.current += 1;
    };
  }, [currentDocument.id]);

  const drainAutoOcrQueue = useCallback(async () => {
    if (autoOcrRunningRef.current) return;
    const session = autoOcrSessionRef.current;
    autoOcrRunningRef.current = true;

    try {
      while (
        autoOcrSessionRef.current === session &&
        autoOcrQueueRef.current.length > 0
      ) {
        const proxy = activePdfProxyRef.current;
        const updatePage = onUpdateDocumentPageRef.current;
        if (!proxy || !updatePage) break;

        // Prioritize the queued page closest to the user's current reading position
        const focusPage = currentPageNumberRef.current;
        let bestIdx = 0;
        let bestDist = Infinity;
        for (let i = 0; i < autoOcrQueueRef.current.length; i++) {
          const dist = Math.abs(autoOcrQueueRef.current[i] - focusPage);
          if (dist < bestDist) {
            bestDist = dist;
            bestIdx = i;
          }
        }
        const [pageNum] = autoOcrQueueRef.current.splice(bestIdx, 1);
        if (pageNum === undefined) continue;

        const doc = currentDocumentRef.current;
        const targetPage = doc.pages.find((p) => p.pageNumber === pageNum);
        if (!targetPage || targetPage.isOcrScanned) continue;

        setOcrScanningPages((prev) =>
          prev[pageNum] ? prev : { ...prev, [pageNum]: true }
        );

        try {
          const allowAutoLanguageRefine =
            docTextStatsRef.current.totalDocChars < 120;
          const { updatedPage, detectedLang } = await runLocalOcrOnPdfPage(
            proxy,
            targetPage,
            doc.id,
            currentDocLangRef.current,
            { allowAutoLanguageRefine }
          );
          if (autoOcrSessionRef.current !== session) break;
          if (currentDocumentRef.current.id !== doc.id) break;
          await updatePage(doc.id, updatedPage, detectedLang);
        } catch {
          // Fail quietly on background auto-scan; manual OCR button remains available
        } finally {
          setOcrScanningPages((prev) => {
            if (!prev[pageNum]) return prev;
            const next = { ...prev };
            delete next[pageNum];
            return next;
          });
        }

        await new Promise<void>((resolve) => setTimeout(resolve, 60));
      }
    } finally {
      if (autoOcrSessionRef.current === session) {
        autoOcrRunningRef.current = false;
      }
    }
  }, []);

  const handleAutoEnqueuePageOcr = useCallback(
    (pageNum: number) => {
      if (autoOcrHandledPagesRef.current.has(pageNum)) return;
      autoOcrHandledPagesRef.current.add(pageNum);
      autoOcrQueueRef.current.push(pageNum);
      void drainAutoOcrQueue();
    },
    [drainAutoOcrQueue]
  );

  const handleScanPageOcr = useCallback(
    async (pageNum: number) => {
      if (!activePdfProxy || !onUpdateDocumentPage) return;
      const targetPage = currentDocumentRef.current.pages.find(
        (p) => p.pageNumber === pageNum
      );
      if (!targetPage) return;

      autoOcrHandledPagesRef.current.add(pageNum);

      let alreadyScanning = false;
      setOcrScanningPages((prev) => {
        if (prev[pageNum]) {
          alreadyScanning = true;
          return prev;
        }
        return { ...prev, [pageNum]: true };
      });
      if (alreadyScanning) return;

      const scanDocId = currentDocumentRef.current.id;
      const scanSession = autoOcrSessionRef.current;

      try {
        onShowToast?.(`Scanning page ${pageNum} locally for missing text…`);
        const allowAutoLanguageRefine =
          docTextStatsRef.current.totalDocChars < 120;
        const { updatedPage, addedWordCount, detectedLang } =
          await runLocalOcrOnPdfPage(
            activePdfProxy,
            targetPage,
            scanDocId,
            currentDocLang,
            { allowAutoLanguageRefine }
          );
        if (
          autoOcrSessionRef.current !== scanSession ||
          currentDocumentRef.current.id !== scanDocId
        ) {
          return;
        }
        await onUpdateDocumentPage(
          scanDocId,
          updatedPage,
          detectedLang
        );
        if (
          autoOcrSessionRef.current !== scanSession ||
          currentDocumentRef.current.id !== scanDocId
        ) {
          return;
        }
        if (addedWordCount > 0) {
          onShowToast?.(
            `Recovered ${addedWordCount} missing word${addedWordCount === 1 ? '' : 's'} on page ${pageNum}.`
          );
        } else {
          onShowToast?.(`All readable text on page ${pageNum} is already captured.`);
        }
      } catch {
        if (
          autoOcrSessionRef.current !== scanSession ||
          currentDocumentRef.current.id !== scanDocId
        ) {
          return;
        }
        onShowToast?.(
          `Could not scan page ${pageNum}. Please check your connection for the first-time OCR language pack.`
        );
      } finally {
        if (
          autoOcrSessionRef.current === scanSession &&
          currentDocumentRef.current.id === scanDocId
        ) {
          setOcrScanningPages((prev) => {
            if (!prev[pageNum]) return prev;
            const next = { ...prev };
            delete next[pageNum];
            return next;
          });
        }
      }
    },
    [
      activePdfProxy,
      currentDocument.id,
      currentDocLang,
      onUpdateDocumentPage,
      onShowToast,
    ]
  );

  const startReadingFromPage = useCallback(
    (pageNum: number) => {
      setSelectedWordTarget(null);
      setCuedWordTarget(null);
      const idx = allDocumentParagraphs.findIndex(
        (p) => p.pageNumber === pageNum
      );
      if (idx !== -1) {
        startReadingFromGlobalIndex(idx, 0, 'center');
      } else if (activePdfProxy && onUpdateDocumentPage) {
        void handleScanPageOcr(pageNum);
      }
    },
    [
      allDocumentParagraphs,
      startReadingFromGlobalIndex,
      activePdfProxy,
      onUpdateDocumentPage,
      handleScanPageOcr,
    ]
  );

  const handleTogglePlayPause = () => {
    if (speechState.isPlaying && !speechState.isPaused) {
      ttsEngine.pause();
      return;
    }

    lastManualWheelMsRef.current = 0;

    if (cuedWordTarget) {
      const target = cuedWordTarget;
      setCuedWordTarget(null);
      setSelectedWordTarget(null);
      const unitEntry = speechUnitLookupRef.current.get(target.paragraphId);
      const targetUnit = unitEntry
        ? mergedSpeechUnitsRef.current[unitEntry.unitIndex]
        : undefined;
      if (
        speechState.isPlaying &&
        speechState.isPaused &&
        unitEntry &&
        targetUnit &&
        ttsEngine.getActiveUnitId() === targetUnit.id
      ) {
        ttsEngine.seekToWordIndex(
          unitEntry.segment.startTokenIndex + target.wordIdx,
          true
        );
        scrollWordOrParagraphIntoView(
          target.paragraphId,
          target.wordIdx,
          'center'
        );
      } else if (
        speechState.isPlaying &&
        speechState.isPaused &&
        speechState.paragraphId === target.paragraphId
      ) {
        ttsEngine.seekToWordIndex(target.wordIdx, true);
        scrollWordOrParagraphIntoView(
          target.paragraphId,
          target.wordIdx,
          'center'
        );
      } else {
        startReadingByParagraphId(target.paragraphId, target.wordIdx, 'center');
      }
      return;
    }

    if (!speechState.isPlaying) {
      startReadingFromPage(currentPageNumber);
    } else if (speechState.isPaused) {
      ttsEngine.resume();
      const latestSpeech = ttsEngine.getState();
      if (latestSpeech.paragraphId && latestSpeech.wordIndex >= 0) {
        scrollWordOrParagraphIntoView(
          latestSpeech.paragraphId,
          latestSpeech.wordIndex,
          'center'
        );
      }
    }
  };

  const handleStepParagraph = (direction: -1 | 1) => {
    lastManualWheelMsRef.current = 0;
    const units = mergedSpeechUnitsRef.current;
    if (units.length > 0) {
      const activeUnitId = ttsEngine.getActiveUnitId();
      const lookup = speechState.paragraphId
        ? speechUnitLookupRef.current.get(speechState.paragraphId)
        : undefined;
      const currentUnitIdx = activeUnitId
        ? units.findIndex((u) => u.id === activeUnitId)
        : lookup?.unitIndex ?? -1;

      if (currentUnitIdx === -1) {
        const startIdx = units.findIndex((u) => u.pageNumber >= currentPageNumber);
        if (startIdx !== -1) {
          startReadingFromUnitIndex(startIdx, 0, 'center');
          return;
        }
      } else {
        const nextUnitIdx = currentUnitIdx + direction;
        if (nextUnitIdx >= 0 && nextUnitIdx < units.length) {
          startReadingFromUnitIndex(nextUnitIdx, 0, 'center');
        }
        return;
      }
    }

    const latestSkipCitations = ttsEngine.getState().skipCitations;
    const idx = allDocumentParagraphs.findIndex(
      (p) => p.id === speechState.paragraphId
    );
    let nextIdx =
      idx === -1
        ? allDocumentParagraphs.findIndex(
            (p) => p.pageNumber === currentPageNumber && !p.isPageNumber
          )
        : idx + direction;
    while (
      nextIdx >= 0 &&
      nextIdx < allDocumentParagraphs.length &&
      (allDocumentParagraphs[nextIdx].isPageNumber ||
        !hasSpeakableSpeechText(
          allDocumentParagraphs[nextIdx].text,
          latestSkipCitations
        ))
    ) {
      nextIdx += direction;
    }
    if (nextIdx >= 0 && nextIdx < allDocumentParagraphs.length) {
      startReadingFromGlobalIndex(nextIdx, 0, 'center');
    }
  };

  const handleChangeSpeed = (newRate: number) => {
    ttsEngine.setRate(newRate);
  };

  const handleTogglePlayPauseRef = useRef(handleTogglePlayPause);
  handleTogglePlayPauseRef.current = handleTogglePlayPause;

  const handleStepParagraphRef = useRef(handleStepParagraph);
  handleStepParagraphRef.current = handleStepParagraph;

  // Register Android lock-screen / headset media controls (play, pause, stop, prev, next paragraph)
  useEffect(() => {
    return registerReaderMediaSessionActions({
      onPlay: () => {
        if (!ttsEngine.getState().isPlaying || ttsEngine.getState().isPaused) {
          handleTogglePlayPauseRef.current();
        }
      },
      onPause: () => {
        ttsEngine.pause();
      },
      onStop: () => {
        ttsEngine.stop();
      },
      onPrevParagraph: () => {
        handleStepParagraphRef.current(-1);
      },
      onNextParagraph: () => {
        handleStepParagraphRef.current(1);
      },
    });
  }, []);

  // Sync MediaSession metadata and Android Wake Lock with active TTS playback
  useEffect(() => {
    const isActivelyPlaying = speechState.isPlaying && !speechState.isPaused;
    void setReadingWakeLock(isActivelyPlaying);
    updateReaderMediaSession({
      title: currentDocument.title,
      subtitle: `Page ${currentPageNumber} of ${currentDocument.pageCount}`,
      playbackState: isActivelyPlaying
        ? 'playing'
        : speechState.isPaused
          ? 'paused'
          : 'none',
    });
  }, [
    speechState.isPlaying,
    speechState.isPaused,
    currentDocument.title,
    currentDocument.pageCount,
    currentPageNumber,
  ]);

  useEffect(() => {
    return () => {
      void setReadingWakeLock(false);
    };
  }, []);

  useEffect(() => {
    const handleReaderShortcuts = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isAudioSettingsOpenRef.current) {
        e.preventDefault();
        setIsAudioSettingsOpen(false);
        lastOverlayDismissMsRef.current = Date.now();
        return;
      }

      if (disableGlobalShortcuts) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }

      if (e.code === 'Space' || e.key === ' ') {
        if (target?.closest('button, a, [role="button"]')) {
          return;
        }
        if (
          underlinePopover?.kind === 'highlight' &&
          underlinePopover.isEditingComment
        ) {
          return;
        }
        e.preventDefault();
        handleTogglePlayPauseRef.current();
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        if (target && target.getAttribute('role') === 'slider') {
          return;
        }
        if (underlinePopover) return;
        e.preventDefault();
        const dir: -1 | 1 = e.key === 'ArrowLeft' ? -1 : 1;
        if (ttsEngine.getState().isPlaying) {
          handleStepParagraphRef.current(dir);
        } else {
          const nextPage = Math.max(
            1,
            Math.min(currentDocument.pageCount, currentPageNumber + dir)
          );
          if (nextPage !== currentPageNumber) {
            lastReportedPageRef.current = nextPage;
            onSelectPage(nextPage);
            const el = pageRefs.current[nextPage];
            if (el) {
              scrollElementIntoReaderView(el, 'start', true);
            }
          }
        }
      }
    };

    window.addEventListener('keydown', handleReaderShortcuts);
    return () => window.removeEventListener('keydown', handleReaderShortcuts);
  }, [
    disableGlobalShortcuts,
    underlinePopover,
    currentDocument.pageCount,
    currentPageNumber,
    onSelectPage,
    scrollElementIntoReaderView,
  ]);

  /**
   * Word-snapped underline selection logic:
   * - Dragging over un-underlined text in Underline mode creates a clean yellow underline immediately and shows quick Comment/Remove options.
   * - Dragging over already-underlined text removes it cleanly (equal ease creating & deleting).
   * - Dragging while Underline mode is OFF offers a quick floating Underline / Comment bar.
   */
  const processTextSelection = useCallback(
    async (
      pageNumber: number,
      paragraphId: string,
      paragraphText: string,
      fromTouchOrSelectionChange: boolean
    ) => {
      if (Date.now() - lastTouchHoldOpenMsRef.current < 650) {
        return;
      }
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        return;
      }

      const range = selection.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      const paraEl = paragraphRefs.current[paragraphId];
      if (!paraEl || (rect.width === 0 && rect.height === 0)) return;

      const domOffsets = getParagraphSelectionRange(paraEl, paragraphText, range);
      const snapped = domOffsets
        ? snapRangeToWordBoundaries(paragraphText, domOffsets.start, domOffsets.end)
        : null;

      const anchorRect: AnchorRect = {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
      };

      if (!snapped || snapped.text.length < 2) {
        return;
      }

      lastSelectionMouseUpMsRef.current = Date.now();

      const paraHighlights = highlightsRef.current.filter(
        (h) =>
          h.documentId === currentDocument.id &&
          h.pageNumber === pageNumber &&
          h.paragraphId === paragraphId
      );
      const existingRanges = resolveHighlightRangesInParagraph(
        paragraphText,
        paraHighlights
      );
      const decision = classifySelectionAgainstUnderlines(
        paragraphText,
        snapped.start,
        snapped.end,
        existingRanges
      );

      if (underlineModeRef.current && !fromTouchOrSelectionChange) {
        try {
          selection.removeAllRanges();
        } catch {}

        if (decision.action === 'remove') {
          for (const id of decision.removeIds) {
            await onDeleteHighlight(id);
          }
          setUnderlinePopover(null);
          return;
        }

        if (decision.action === 'merge') {
          for (const id of decision.removeIds) {
            await onDeleteHighlight(id);
          }
          const created = await onAddHighlight(
            pageNumber,
            paragraphId,
            decision.text,
            decision.preservedNote,
            decision.start,
            decision.end
          );
          if (created) {
            setUnderlinePopover({
              kind: 'highlight',
              highlightId: created.id,
              pageNumber,
              paragraphId,
              selectedText: created.selectedText,
              note: getCleanHighlightNote(created.note) ?? '',
              isEditingComment: false,
              anchorRect,
            });
          }
          return;
        }

        const created = await onAddHighlight(
          pageNumber,
          paragraphId,
          decision.text,
          undefined,
          decision.start,
          decision.end
        );
        if (created) {
          setUnderlinePopover({
            kind: 'highlight',
            highlightId: created.id,
            pageNumber,
            paragraphId,
            selectedText: created.selectedText,
            note: '',
            isEditingComment: false,
            anchorRect,
          });
        }
        return;
      }

      // On touch selection (or when underline mode is OFF), offer floating Underline / Comment bar
      // without destroying native selection handles mid-drag.
      if (!underlineModeRef.current && decision.action === 'remove' && !fromTouchOrSelectionChange) {
        const target = paraHighlights.find((h) => h.id === decision.removeIds[0]);
        if (target) {
          try {
            selection.removeAllRanges();
          } catch {}
          setUnderlinePopover({
            kind: 'highlight',
            highlightId: target.id,
            pageNumber,
            paragraphId,
            selectedText: target.selectedText,
            note: getCleanHighlightNote(target.note) ?? '',
            isEditingComment: false,
            anchorRect,
          });
          return;
        }
      }

      setUnderlinePopover({
        kind: 'selection',
        pageNumber,
        paragraphId,
        selectedText: snapped.text,
        charStart: snapped.start,
        charEnd: snapped.end,
        anchorRect,
      });
    },
    [
      currentDocument.id,
      onAddHighlight,
      onDeleteHighlight,
    ]
  );

  const handleTextMouseUp = useCallback(
    (
      pageNumber: number,
      paragraphId: string,
      paragraphText: string,
      trigger: 'mouse' | 'touch' | 'selectionchange' = 'mouse'
    ) => {
      if (trigger === 'mouse') {
        if (touchSelectionTimerRef.current !== null) {
          clearTimeout(touchSelectionTimerRef.current);
          touchSelectionTimerRef.current = null;
        }
        void processTextSelection(pageNumber, paragraphId, paragraphText, false);
        return;
      }

      if (touchSelectionTimerRef.current !== null) {
        clearTimeout(touchSelectionTimerRef.current);
      }
      touchSelectionTimerRef.current = setTimeout(() => {
        touchSelectionTimerRef.current = null;
        void processTextSelection(pageNumber, paragraphId, paragraphText, true);
      }, trigger === 'touch' ? 50 : 200);
    },
    [processTextSelection]
  );

  // Live-track native mobile selection handles via debounced document selectionchange
  useEffect(() => {
    if (!env.layout.isTouchFriendly) return;

    const handleSelectionChange = () => {
      const selection = window.getSelection();
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        if (underlinePopoverStateRef.current?.kind === 'selection') {
          if (touchSelectionTimerRef.current !== null) {
            clearTimeout(touchSelectionTimerRef.current);
          }
          touchSelectionTimerRef.current = setTimeout(() => {
            touchSelectionTimerRef.current = null;
            const latestSel = window.getSelection();
            if (
              (!latestSel || latestSel.isCollapsed) &&
              underlinePopoverStateRef.current?.kind === 'selection'
            ) {
              setUnderlinePopover(null);
            }
          }, 160);
        }
        return;
      }

      const range = selection.getRangeAt(0);
      if (
        underlinePopoverRef.current &&
        underlinePopoverRef.current.contains(range.startContainer)
      ) {
        return;
      }

      const startEl =
        range.startContainer instanceof Element
          ? range.startContainer
          : range.startContainer.parentElement;
      const paraEl = startEl?.closest<HTMLElement>('[data-para-id]');
      if (!paraEl || !scrollContainerRef.current?.contains(paraEl)) {
        return;
      }

      const paraId = paraEl.dataset.paraId;
      if (!paraId) return;
      const meta = paragraphTokenLookupRef.current.get(paraId);
      if (!meta) return;

      if (touchHoldTimerRef.current !== null) {
        const selStr = selection.toString().trim();
        if (!selStr || !/\s/.test(selStr)) {
          return;
        }
        cancelTouchHold();
      }

      handleTextMouseUp(meta.pageNumber, paraId, meta.text, 'selectionchange');
    };

    document.addEventListener('selectionchange', handleSelectionChange);
    return () => {
      document.removeEventListener('selectionchange', handleSelectionChange);
      if (touchSelectionTimerRef.current !== null) {
        clearTimeout(touchSelectionTimerRef.current);
        touchSelectionTimerRef.current = null;
      }
    };
  }, [env.layout.isTouchFriendly, handleTextMouseUp, cancelTouchHold]);

  const handleSavePopoverComment = async (closeAfter: boolean = true) => {
    if (!underlinePopover || underlinePopover.kind !== 'highlight') return;
    const trimmed = underlinePopover.note.trim();
    await onUpdateHighlightNote(
      underlinePopover.highlightId,
      trimmed || undefined
    );
    if (closeAfter) {
      setUnderlinePopover(null);
    } else {
      setUnderlinePopover((prev) =>
        prev && prev.kind === 'highlight'
          ? { ...prev, note: trimmed, isEditingComment: false }
          : prev
      );
    }
  };

  const paperThemeClasses =
    readerTheme === 'sepia'
      ? 'bg-[#FAF3E3] text-[#3A2E21] border-[#E4D5B7]'
      : readerTheme === 'dark'
        ? 'bg-black text-white border-neutral-800 shadow-2xl'
        : 'bg-white text-black border-neutral-200 shadow-sm';

  const formattedRateLabel = speechState.rate.toFixed(2).replace(/\.?0+$/, '');
  const hasLandscapeExactPage = currentDocument.pages.some(
    (p) =>
      p.hasExactLayout &&
      p.pageWidth &&
      p.pageHeight &&
      p.pageWidth / p.pageHeight > 1.05
  );
  const effectiveAvailableWidth =
    measuredReaderWidth > 0
      ? measuredReaderWidth
      : Math.max(
          280,
          env.width - env.layout.readerHorizontalPaddingPx * 2
        );
  const envColumnBaseWidth = hasLandscapeExactPage
    ? env.layout.landscapePageBaseWidthPx
    : env.layout.portraitPageBaseWidthPx;
  const fitColumnBaseWidth = Math.min(
    envColumnBaseWidth,
    Math.max(280, effectiveAvailableWidth)
  );
  const scaledPageColumnWidth = Math.round(
    fitColumnBaseWidth * (clampZoom(zoom, maxZoomRef.current) / 100)
  );
  const hasAnyExactPage = hasAnyRenderedExactPage;
  const allowHorizontalZoomPan =
    hasAnyExactPage &&
    zoom > 100 &&
    scaledPageColumnWidth > effectiveAvailableWidth;
  zoomLayoutMetricsRef.current = {
    fitColumnBaseWidth,
    effectiveAvailableWidth,
    hasAnyExactPage,
  };
  reflowLayoutParamsRef.current = {
    device: env.device,
    isLandscape: env.isLandscape,
    availableWidthPx: effectiveAvailableWidth,
    baseColumnWidthPx: env.layout.portraitPageBaseWidthPx,
    baseFontPx: effectiveReflowFontBasePx,
    lineSpacingMultiplier: reflowLineSpacingMultiplier,
  };
  const initialReflowCssVars = buildReflowCssVars(
    computeAdaptiveReflowStyle({
      device: env.device,
      isLandscape: env.isLandscape,
      availableWidthPx: effectiveAvailableWidth,
      baseColumnWidthPx: env.layout.portraitPageBaseWidthPx,
      baseFontPx: effectiveReflowFontBasePx,
      zoom: displayedZoomRef.current,
      lineSpacingMultiplier: reflowLineSpacingMultiplier,
    })
  );
  const activeColumnWidthForSidebar = hasAnyExactPage
    ? scaledPageColumnWidth
    : computeAdaptiveReflowStyle({
        device: env.device,
        isLandscape: env.isLandscape,
        availableWidthPx: effectiveAvailableWidth,
        baseColumnWidthPx: env.layout.portraitPageBaseWidthPx,
        baseFontPx: effectiveReflowFontBasePx,
        zoom,
        lineSpacingMultiplier: reflowLineSpacingMultiplier,
      }).maxWidthPx;
  const sidebarPanelWidthPx = env.width >= 1536 ? 410 : 370;
  const wordSidebarRightPx = Math.max(
    16,
    Math.round((env.width - activeColumnWidthForSidebar) / 2 - sidebarPanelWidthPx - 24)
  );
  const isTabletPortrait = env.isTablet && env.isPortrait;

  return (
    <div
      className={`flex flex-col h-full min-h-0 relative overflow-hidden transition-colors ${
        readerTheme === 'sepia'
          ? 'bg-[#F4EEDC]/75 text-[#3A2E21]'
          : readerTheme === 'dark'
            ? 'bg-black text-white'
            : 'bg-white text-black'
      }`}
    >
      {/* Zero-React-render live zoom badge shown briefly during Ctrl + Scroll / Pinch zooming */}
      <div
        ref={zoomHudRef}
        aria-hidden="true"
        style={{
          bottom: `calc(var(--sab) + ${env.layout.footerHeightPx + 24}px)`,
          opacity: 0,
          transform: 'translate3d(-50%, 0, 0) scale3d(0.95, 0.95, 1)',
          transition: 'opacity 150ms ease, transform 180ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
        className="pointer-events-none fixed left-1/2 z-50 px-3 py-1.5 rounded-xl bg-neutral-900/90 dark:bg-neutral-100/95 text-white dark:text-black text-xs font-mono-num font-bold shadow-lg border border-white/15 dark:border-black/10 backdrop-blur-md"
      >
        {zoom}%
      </div>

      {/* Vertical PDF pages with smooth container scrolling and orientation-aware safe-area padding */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScrollContainer}
        onPointerOver={handleReaderPointerOver}
        onPointerMove={handleReaderPointerMove}
        onPointerLeave={handleReaderPointerLeave}
        onMouseOver={handleReaderMouseOver}
        onMouseMove={handleReaderMouseMove}
        onMouseLeave={handleReaderMouseLeave}
        onPointerDown={() => {
          if (
            underlinePopoverStateRef.current ||
            isAudioSettingsOpenRef.current ||
            (selectedWordTargetRef.current &&
              wordSidebarModeRef.current === 'pinned')
          ) {
            lastOverlayDismissMsRef.current = Date.now();
          }
          dismissHoverSidebar();
        }}
        onWheel={() => {
          lastManualWheelMsRef.current = Date.now();
          cancelFollowCamera();
          dismissHoverSidebar();
        }}
        onTouchStart={(e) => {
          lastTouchEventMsRef.current = Date.now();
          if (e.touches.length !== 1) {
            tapStartRef.current = null;
            cancelTouchHold();
            return;
          }
          const touch = e.touches[0];
          const wordEl = resolveWordSpanFromTarget(
            e.target,
            touch.clientX,
            touch.clientY
          );
          if (wordEl) {
            armTouchHoldForWordSpan(wordEl, touch.clientX, touch.clientY);
          } else {
            cancelTouchHold();
          }
          if (!onToggleFocusDimmed) {
            tapStartRef.current = null;
            return;
          }
          const targetEl = e.target instanceof Element ? e.target : null;
          const interactive = Boolean(
            wordEl ||
              targetEl?.closest(
                '[data-tts-word="true"], button, a, input, select, textarea, [role="button"], [role="dialog"], [data-underline-badge="true"]'
              )
          );
          tapStartRef.current = {
            x: touch.clientX,
            y: touch.clientY,
            time: Date.now(),
            interactive,
          };
        }}
        onTouchMove={(e) => {
          lastTouchEventMsRef.current = Date.now();
          lastManualWheelMsRef.current = Date.now();
          cancelFollowCamera();
          dismissHoverSidebar();
          if (touchHoldAnchorRef.current) {
            const touch = e.touches[0];
            if (
              e.touches.length !== 1 ||
              !touch ||
              hasPointerMovedPastDeadzone(
                touchHoldAnchorRef.current.x,
                touchHoldAnchorRef.current.y,
                touch.clientX,
                touch.clientY,
                TOUCH_HOLD_MOVE_TOLERANCE_PX
              )
            ) {
              cancelTouchHold();
            }
          }
        }}
        onTouchEnd={(e) => {
          lastTouchEventMsRef.current = Date.now();
          cancelTouchHold();
          const start = tapStartRef.current;
          tapStartRef.current = null;
          if (!start || !onToggleFocusDimmed || e.changedTouches.length !== 1) {
            return;
          }
          const touch = e.changedTouches[0];
          const selText = window.getSelection()?.toString().trim() ?? '';
          const hasOpenReaderOverlay = Boolean(
            underlinePopoverStateRef.current ||
              isAudioSettingsOpenRef.current ||
              (selectedWordTargetRef.current && wordSidebarModeRef.current === 'pinned')
          );
          const nowMs = Date.now();
          if (nowMs - lastTouchHoldOpenMsRef.current < 450) {
            return;
          }
          if (
            shouldToggleImmersiveOnTap({
              touchCount: 1,
              deltaX: touch.clientX - start.x,
              deltaY: touch.clientY - start.y,
              elapsedMs: nowMs - start.time,
              nowMs,
              lastPinchEndMs: lastPinchEndMsRef.current,
              lastSelectionMs: lastSelectionMouseUpMsRef.current,
              lastOverlayDismissMs: lastOverlayDismissMsRef.current,
              hasActiveSelection: selText.length > 0,
              isInteractiveTarget: start.interactive,
              hasOpenReaderOverlay,
            })
          ) {
            onToggleFocusDimmed();
          }
        }}
        onTouchCancel={() => {
          tapStartRef.current = null;
          const currentScrollTop = scrollContainerRef.current?.scrollTop ?? 0;
          if (Math.abs(currentScrollTop - touchHoldScrollTopRef.current) >= 6) {
            cancelTouchHold();
          }
        }}
        onContextMenu={(e) => {
          if (
            touchHoldTimerRef.current !== null ||
            Date.now() - lastTouchHoldOpenMsRef.current < 800
          ) {
            e.preventDefault();
          }
        }}
        style={{
          paddingTop:
            env.isPhone && isFocusDimmed
              ? 'calc(var(--sat) + 12px)'
              : `calc(var(--sat) + ${env.layout.readerTopPaddingPx}px)`,
          paddingBottom: `calc(var(--sab) + ${env.layout.readerBottomPaddingPx}px)`,
          paddingLeft: isPhoneEdgeToEdgeReflow
            ? 'calc(var(--sal) + 0px)'
            : `calc(var(--sal) + ${env.layout.readerHorizontalPaddingPx}px)`,
          paddingRight: isPhoneEdgeToEdgeReflow
            ? 'calc(var(--sar) + 0px)'
            : `calc(var(--sar) + ${env.layout.readerHorizontalPaddingPx}px)`,
        }}
        className={`flex-1 min-h-0 overflow-y-auto ${
          allowHorizontalZoomPan ? 'overflow-x-auto' : 'overflow-x-hidden'
        } overscroll-contain`}
      >
        <div
          ref={zoomContentRef}
          className={`${
            allowHorizontalZoomPan ? 'min-w-max' : 'w-full max-w-[1600px]'
          } mx-auto flex flex-col ${
            allowHorizontalZoomPan ? 'items-start' : 'items-center'
          } gap-4 ${isPhoneEdgeToEdgeReflow ? 'pb-6' : 'pb-12 sm:pb-16'}`}
        >
          <div
            ref={pageColumnRef}
            style={
              allowHorizontalZoomPan
                ? { width: `${scaledPageColumnWidth}px` }
                : ({
                    maxWidth: '100%',
                    ...initialReflowCssVars,
                  } as React.CSSProperties)
            }
            className={`${
              allowHorizontalZoomPan ? 'shrink-0 mx-0' : 'w-full min-w-0 mx-auto'
            } ${
              isPhoneEdgeToEdgeReflow
                ? 'space-y-1'
                : env.isPhone
                  ? 'space-y-4'
                  : 'space-y-8'
            }`}
          >
            {currentDocument.pages.map((page) => {
              const pageHighlights =
                highlightsByPage.get(page.pageNumber) || EMPTY_HIGHLIGHTS;
              const isTargetPage =
                activeSearchTarget !== null &&
                activeSearchTarget.pageNumber === page.pageNumber;

              return (
                <MemoizedPageArticle
                  key={page.pageNumber}
                  page={page}
                  docId={currentDocument.id}
                  docTitle={currentDocument.title}
                  docCourseCode={currentDocument.courseCode}
                  docPageCount={currentDocument.pageCount}
                  docLang={currentDocLang}
                  zoom={zoom}
                  portraitBaseWidthPx={env.layout.portraitPageBaseWidthPx}
                  landscapeBaseWidthPx={env.layout.landscapePageBaseWidthPx}
                  availableReaderWidthPx={effectiveAvailableWidth}
                  reflowFontBasePx={effectiveReflowFontBasePx}
                  reflowLineSpacingMultiplier={reflowLineSpacingMultiplier}
                  isPhoneViewport={env.isPhone}
                  deviceType={env.device}
                  isLandscapeViewport={env.isLandscape}
                  pdfViewMode={pdfViewMode}
                  onSwitchToOriginalPdf={
                    onPdfViewModeChange ? handleSwitchToOriginalPdf : undefined
                  }
                  onSwitchToReflow={
                    onPdfViewModeChange ? handleSwitchToReflow : undefined
                  }
                  readerTheme={readerTheme}
                  paperThemeClasses={paperThemeClasses}
                  pdfProxy={activePdfProxy}
                  skipCitations={speechState.skipCitations}
                  pageHighlights={pageHighlights}
                  activeUnderlineId={
                    underlinePopover?.kind === 'highlight'
                      ? underlinePopover.highlightId
                      : null
                  }
                  searchQuery={activeSearchTarget?.query ?? null}
                  activeSearchParagraphId={
                    isTargetPage
                      ? (activeSearchTarget.paragraphId ?? null)
                      : null
                  }
                  activeSearchWordIndex={
                    isTargetPage ? (activeSearchTarget.wordIndex ?? -1) : -1
                  }
                  activeSearchCharStart={
                    isTargetPage ? (activeSearchTarget.charStart ?? -1) : -1
                  }
                  activeSearchCharEnd={
                    isTargetPage ? (activeSearchTarget.charEnd ?? -1) : -1
                  }
                  activeSpeechParaId={
                    speechState.isPlaying ? speechState.paragraphId : null
                  }
                  activeSpeechIsPaused={speechState.isPaused}
                  activeSpeechIsSynthesizing={speechState.isSynthesizing}
                  activeSpeechWords={speechState.words}
                  flashedParagraphId={pressedWordFlash?.paragraphId ?? null}
                  flashedWordIdx={pressedWordFlash?.wordIdx ?? -1}
                  registerPageRef={registerPageRef}
                  registerParagraphRef={registerParagraphRef}
                  onStartReadingPage={startReadingFromPage}
                  onTextMouseUp={handleTextMouseUp}
                  onWordClick={handleWordClick}
                  onOpenUnderlinePopover={handleOpenUnderlinePopover}
                  isOcrScanning={Boolean(ocrScanningPages[page.pageNumber])}
                  medianDocChars={docTextStats.medianDocChars}
                  onScanPageOcr={handleScanPageOcr}
                  onAutoEnqueuePageOcr={handleAutoEnqueuePageOcr}
                />
              );
            })}
            <div
              className={
                isCompactLandscape
                  ? 'h-10 pointer-events-none'
                  : env.isPhone
                    ? 'h-12 pointer-events-none'
                    : 'h-28 sm:h-36 pointer-events-none'
              }
              aria-hidden="true"
            />
          </div>
        </div>
      </div>

      <WordDefinitionSidebar
        target={selectedWordTarget}
        documentTitle={currentDocument.title}
        docLang={currentDocLang}
        readerTheme={readerTheme}
        dockInline={false}
        anchorRightPx={wordSidebarRightPx}
        isHoverPreview={isHoverWordPreview}
        onClose={() => {
          wordSidebarModeRef.current = 'pinned';
          hoverWordKeyRef.current = null;
          hoverAnchorRef.current = null;
          setSelectedWordTarget(null);
          setWordSidebarMode('pinned');
        }}
        onPlayFromWord={(paraId, wIdx) => {
          setSelectedWordTarget(null);
          setWordSidebarMode('pinned');
          setCuedWordTarget(null);
          startReadingByParagraphId(paraId, wIdx, 'center');
        }}
        onWordResolved={onWordResolved}
      />

      {/* Anchored Underline & Comment Popover */}
      {underlinePopoverPresence.shouldRender &&
        lastUnderlinePopoverRef.current &&
        ((underlinePopover) => {
        const vw = typeof window !== 'undefined' ? window.innerWidth : env.width;
        const vh = typeof window !== 'undefined' ? window.innerHeight : env.height;
        const vvHeight =
          typeof window !== 'undefined' && window.visualViewport
            ? window.visualViewport.height
            : undefined;
        const safe = readSafeAreaInsetsPx();
        const isTouch = env.layout.isTouchFriendly;
        const popWidth = Math.min(
          vw - safe.left - safe.right - 24,
          underlinePopover.kind === 'highlight' &&
            (underlinePopover.isEditingComment || underlinePopover.note.trim())
            ? isTouch
              ? 320
              : 300
            : isTouch
              ? 288
              : 256
        );
        const estimatedPopHeight =
          underlinePopover.kind === 'selection'
            ? isTouch
              ? 64
              : 52
            : underlinePopover.isEditingComment
              ? isTouch
                ? 200
                : 176
              : underlinePopover.note.trim()
                ? 156
                : 104;

        const bounds = computePopoverBounds({
          anchorRect: underlinePopover.anchorRect,
          viewportWidth: vw,
          viewportHeight: vh,
          visualViewportHeight: vvHeight,
          popWidth,
          estimatedPopHeight,
          safeTopPx: safe.top,
          safeBottomPx: safe.bottom,
          safeLeftPx: safe.left,
          safeRightPx: safe.right,
          headerClearancePx: env.layout.headerHeightPx + 18,
          footerClearancePx: env.layout.footerHeightPx + 24,
          isFocusDimmed,
        });
        const popBtnCls = isTouch ? 'min-h-[40px]' : 'py-1.5';

        return (
          <div
            ref={underlinePopoverPresence.isExiting ? undefined : underlinePopoverRef}
            role="dialog"
            aria-label="Underline actions and comment"
            data-presence={underlinePopoverPresence.isExiting ? 'exiting' : 'open'}
            style={{
              left: `${bounds.left}px`,
              top: `${bounds.top}px`,
              width: `${popWidth}px`,
              transform: bounds.useAboveTransform
                ? 'translate3d(0, -100%, 0)'
                : 'translate3d(0, 0, 0)',
            }}
            className={`fixed z-50 ${underlinePopoverPresence.isExiting ? 'pointer-events-none' : ''}`}
          >
            <div
              style={{
                maxHeight: `${bounds.maxHeight}px`,
              }}
              className={`${
                underlinePopoverPresence.isExiting
                  ? 'lector-popover-exit'
                  : 'lector-popover-enter'
              } overflow-y-auto overscroll-contain rounded-xl border shadow-2xl p-2.5 text-xs ${
                readerTheme === 'sepia'
                  ? 'bg-[#FDF9F0] border-[#E4D5B7] text-[#2F2418]'
                  : 'bg-white dark:bg-neutral-950 border-neutral-200 dark:border-neutral-800 text-black dark:text-white'
              }`}
            >
            {underlinePopover.kind === 'selection' ? (
              <div className="flex items-center justify-between gap-1.5">
                {(() => {
                  const applySelectionHighlight = async (
                    openCommentEditor: boolean
                  ) => {
                    const page = currentDocumentRef.current.pages.find(
                      (p) => p.pageNumber === underlinePopover.pageNumber
                    );
                    const para = page?.paragraphs.find(
                      (p) => p.id === underlinePopover.paragraphId
                    );
                    const paraHighlights = highlightsRef.current.filter(
                      (h) =>
                        h.documentId === currentDocument.id &&
                        h.pageNumber === underlinePopover.pageNumber &&
                        h.paragraphId === underlinePopover.paragraphId
                    );

                    try {
                      window.getSelection()?.removeAllRanges();
                    } catch {}

                    if (para) {
                      const existingRanges = resolveHighlightRangesInParagraph(
                        para.text,
                        paraHighlights
                      );
                      const decision = classifySelectionAgainstUnderlines(
                        para.text,
                        underlinePopover.charStart,
                        underlinePopover.charEnd,
                        existingRanges
                      );

                      if (decision.action === 'remove') {
                        const existing = paraHighlights.find(
                          (h) => h.id === decision.removeIds[0]
                        );
                        if (existing) {
                          setUnderlinePopover({
                            kind: 'highlight',
                            highlightId: existing.id,
                            pageNumber: underlinePopover.pageNumber,
                            paragraphId: underlinePopover.paragraphId,
                            selectedText: existing.selectedText,
                            note: getCleanHighlightNote(existing.note) ?? '',
                            isEditingComment: openCommentEditor,
                            anchorRect: underlinePopover.anchorRect,
                          });
                          return;
                        }
                      }

                      if (decision.action === 'merge') {
                        for (const id of decision.removeIds) {
                          await onDeleteHighlight(id);
                        }
                        const created = await onAddHighlight(
                          underlinePopover.pageNumber,
                          underlinePopover.paragraphId,
                          decision.text,
                          decision.preservedNote,
                          decision.start,
                          decision.end
                        );
                        if (created) {
                          setUnderlinePopover({
                            kind: 'highlight',
                            highlightId: created.id,
                            pageNumber: underlinePopover.pageNumber,
                            paragraphId: underlinePopover.paragraphId,
                            selectedText: created.selectedText,
                            note: getCleanHighlightNote(created.note) ?? '',
                            isEditingComment: openCommentEditor,
                            anchorRect: underlinePopover.anchorRect,
                          });
                        } else {
                          setUnderlinePopover(null);
                        }
                        return;
                      }
                    }

                    const created = await onAddHighlight(
                      underlinePopover.pageNumber,
                      underlinePopover.paragraphId,
                      underlinePopover.selectedText,
                      undefined,
                      underlinePopover.charStart,
                      underlinePopover.charEnd
                    );
                    if (created) {
                      setUnderlinePopover({
                        kind: 'highlight',
                        highlightId: created.id,
                        pageNumber: underlinePopover.pageNumber,
                        paragraphId: underlinePopover.paragraphId,
                        selectedText: created.selectedText,
                        note: '',
                        isEditingComment: openCommentEditor,
                        anchorRect: underlinePopover.anchorRect,
                      });
                    } else {
                      setUnderlinePopover(null);
                    }
                  };

                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => void applySelectionHighlight(false)}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 ${popBtnCls} rounded-lg bg-amber-300/60 dark:bg-yellow-400/25 hover:bg-amber-300/85 dark:hover:bg-yellow-400/40 text-amber-950 dark:text-yellow-100 font-semibold lector-press cursor-pointer`}
                      >
                        <UnderlineIcon className="w-3.5 h-3.5" />
                        <span>Underline</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void applySelectionHighlight(true)}
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 ${popBtnCls} rounded-lg bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-900 dark:text-neutral-100 font-medium lector-press cursor-pointer`}
                      >
                        <MessageSquarePlus className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                        <span>Comment</span>
                      </button>
                    </>
                  );
                })()}
                <button
                  type="button"
                  aria-label="Close"
                  onClick={() => setUnderlinePopover(null)}
                  className={`${
                    isTouch
                      ? 'min-w-[40px] min-h-[40px] inline-flex items-center justify-center'
                      : 'p-1.5'
                  } rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 lector-press cursor-pointer`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <p className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300 line-clamp-1 italic border-b-2 border-amber-400/80 dark:border-yellow-400/70 pb-0.5 pt-1">
                    “{underlinePopover.selectedText}”
                  </p>
                  <button
                    type="button"
                    aria-label="Close"
                    onClick={() => setUnderlinePopover(null)}
                    className={`${
                      isTouch
                        ? 'min-w-[36px] min-h-[36px] inline-flex items-center justify-center'
                        : 'p-0.5'
                    } rounded-lg text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 lector-press cursor-pointer shrink-0`}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {underlinePopover.isEditingComment ? (
                  <div className="space-y-2">
                    <textarea
                      ref={commentTextareaRef}
                      rows={2}
                      value={underlinePopover.note}
                      onChange={(e) =>
                        setUnderlinePopover((prev) =>
                          prev && prev.kind === 'highlight'
                            ? { ...prev, note: e.target.value }
                            : prev
                        )
                      }
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && !e.shiftKey) {
                          e.preventDefault();
                          void handleSavePopoverComment(true);
                        }
                      }}
                      placeholder="Write a comment for this underline…"
                      className={`w-full rounded-lg border border-neutral-300 dark:border-neutral-700 bg-neutral-50 dark:bg-neutral-900 px-2.5 py-2 ${
                        isTouch ? 'text-base sm:text-xs' : 'text-xs'
                      } text-black dark:text-white placeholder:text-neutral-400 focus:outline-none focus:ring-1 focus:ring-amber-400 resize-none`}
                    />
                    <div className="flex items-center justify-between gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteHighlight(underlinePopover.highlightId);
                          setUnderlinePopover(null);
                        }}
                        className={`inline-flex items-center gap-1 px-2.5 ${
                          isTouch ? 'min-h-[38px] text-xs' : 'py-1 text-[11px]'
                        } rounded-lg font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/50 lector-press cursor-pointer`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setUnderlinePopover((prev) =>
                              prev && prev.kind === 'highlight'
                                ? { ...prev, isEditingComment: false }
                                : prev
                            )
                          }
                          className={`px-2.5 ${
                            isTouch ? 'min-h-[38px] text-xs' : 'py-1 text-[11px]'
                          } rounded-lg font-medium text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 lector-press cursor-pointer`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSavePopoverComment(true)}
                          className={`inline-flex items-center gap-1 px-3 ${
                            isTouch ? 'min-h-[38px] text-xs' : 'py-1 text-[11px]'
                          } rounded-lg bg-black dark:bg-sky-600 hover:bg-neutral-800 dark:hover:bg-sky-500 text-white font-semibold lector-press cursor-pointer`}
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Save</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {underlinePopover.note.trim() && (
                      <div className="rounded-lg bg-amber-50/80 dark:bg-yellow-400/10 border border-amber-200/80 dark:border-yellow-500/30 px-2.5 py-1.5 text-[11px] text-neutral-800 dark:text-neutral-100 whitespace-pre-wrap break-words">
                        {underlinePopover.note}
                      </div>
                    )}

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() =>
                          setUnderlinePopover((prev) =>
                            prev && prev.kind === 'highlight'
                              ? { ...prev, isEditingComment: true }
                              : prev
                          )
                        }
                        className={`flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 ${popBtnCls} rounded-lg bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-900 dark:text-neutral-100 font-medium lector-press cursor-pointer`}
                      >
                        {underlinePopover.note.trim() ? (
                          <>
                            <Pencil className="w-3.5 h-3.5 text-amber-600 dark:text-yellow-400" />
                            <span>Edit comment</span>
                          </>
                        ) : (
                          <>
                            <MessageSquarePlus className="w-3.5 h-3.5 text-amber-600 dark:text-yellow-400" />
                            <span>Add comment</span>
                          </>
                        )}
                      </button>

                      {underlinePopover.wordToken &&
                        underlinePopover.paragraphText &&
                        typeof underlinePopover.wordIdx === 'number' && (
                          <button
                            type="button"
                            onClick={() => {
                              const cleanToken = cleanWordToken(
                                underlinePopover.wordToken!
                              );
                              setSelectedWordTarget({
                                word: cleanToken || underlinePopover.wordToken!,
                                paragraphId: underlinePopover.paragraphId,
                                pageNumber: underlinePopover.pageNumber,
                                wordIdx: underlinePopover.wordIdx!,
                                sentenceContext: underlinePopover.paragraphText!,
                              });
                              setUnderlinePopover(null);
                            }}
                            title={`Define "${cleanWordToken(underlinePopover.wordToken)}"`}
                            className={`${
                              isTouch
                                ? 'min-w-[40px] min-h-[40px] inline-flex items-center justify-center'
                                : 'p-1.5'
                            } rounded-lg bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200 dark:hover:bg-neutral-800 text-neutral-700 dark:text-neutral-200 lector-press cursor-pointer`}
                          >
                            <BookOpen className="w-3.5 h-3.5" />
                          </button>
                        )}

                      <button
                        type="button"
                        onClick={() => {
                          onDeleteHighlight(underlinePopover.highlightId);
                          setUnderlinePopover(null);
                        }}
                        title="Remove underline (Delete)"
                        className={`inline-flex items-center justify-center gap-1 px-2.5 ${popBtnCls} rounded-lg bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/60 text-rose-600 dark:text-rose-400 font-semibold lector-press cursor-pointer`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Remove</span>
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}
            </div>
          </div>
        );
      })(underlinePopover ?? lastUnderlinePopoverRef.current)}

      {/* Phone & Compact-Landscape Audio Settings Popover (Speed, Citation Skip, Language & Narrator) */}
      {audioSettingsPresence.shouldRender && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Audio speed and voice settings"
          data-presence={audioSettingsPresence.isExiting ? 'exiting' : 'open'}
          style={
            env.isPhone && !isCompactLandscape
              ? {
                  padding: 0,
                }
              : {
                  paddingBottom: `calc(var(--sab) + ${env.layout.footerHeightPx + (isCompactLandscape ? 14 : 20)}px)`,
                  paddingLeft: 'calc(var(--sal) + 0.75rem)',
                  paddingRight: 'calc(var(--sar) + 0.75rem)',
                  paddingTop: 'calc(var(--sat) + 0.75rem)',
                }
          }
          className={`fixed inset-0 z-50 flex items-end justify-center ${
            audioSettingsPresence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'
          }`}
        >
          <div
            className={`fixed inset-0 bg-neutral-900/35 cursor-pointer ${
              audioSettingsPresence.isExiting ? 'lector-backdrop-exit' : 'lector-backdrop-enter'
            }`}
            onClick={() => setIsAudioSettingsOpen(false)}
          />
          <div
            style={
              env.isPhone && !isCompactLandscape
                ? {
                    maxHeight:
                      'calc(100dvh - var(--sat) - var(--env-kb-inset, 0px) - 3.5rem)',
                    paddingBottom: 'calc(var(--sab) + 1rem)',
                  }
                : {
                    maxHeight:
                      'calc(100dvh - var(--sat) - var(--sab) - var(--env-kb-inset, 0px) - 5rem)',
                  }
            }
            className={`relative z-10 w-full overflow-y-auto overscroll-contain ${
              env.isPhone && !isCompactLandscape
                ? 'max-w-none rounded-t-[24px] rounded-b-none px-4 pt-3.5'
                : `${isCompactLandscape ? 'max-w-[520px]' : 'max-w-[380px]'} rounded-2xl p-3.5`
            } liquid-glass-bar text-xs text-black dark:text-white space-y-3 ${
              audioSettingsPresence.isExiting ? 'lector-sheet-exit' : 'lector-sheet-enter'
            }`}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-900/10 dark:border-white/12">
              <div className="flex items-center gap-2 min-w-0">
                <Volume2
                  className={`w-4 h-4 shrink-0 ${
                    speechState.isPlaying && !speechState.isPaused
                      ? 'text-amber-500'
                      : 'text-sky-600 dark:text-sky-400'
                  }`}
                />
                <span className="font-display font-bold text-sm truncate">
                  Voice &amp; Speed
                </span>
              </div>
              <button
                type="button"
                aria-label="Close audio settings"
                onClick={() => setIsAudioSettingsOpen(false)}
                className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-neutral-500 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 lector-press cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Speed slider with magnetic snap detents and - / + preset buttons */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
                  Playback Speed
                </span>
                <button
                  type="button"
                  onClick={() => handleChangeSpeed(1.0)}
                  className="text-xs font-mono-num font-semibold text-sky-700 dark:text-sky-300 py-1 px-1.5 rounded lector-press cursor-pointer"
                >
                  {formattedRateLabel}x (Reset)
                </button>
              </div>
              <div className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12">
                <Gauge className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <button
                  type="button"
                  aria-label="Decrease playback speed"
                  disabled={speechState.rate <= MIN_SPEED + 0.001}
                  onClick={() =>
                    handleChangeSpeed(stepSpeedRate(speechState.rate, -1))
                  }
                  className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0"
                >
                  <Minus className="w-4 h-4" />
                </button>
                <div className="relative flex items-center flex-1">
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute left-[6px] right-[6px] bottom-[-5px] h-[3px]"
                  >
                    {SPEED_SNAP_TARGETS.map((target) => {
                      const pct =
                        ((target - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) * 100;
                      const isActive =
                        Math.abs(speechState.rate - target) < 0.005;
                      return (
                        <span
                          key={target}
                          style={{ left: `${pct}%` }}
                          className={`absolute top-0 -translate-x-1/2 w-[2.5px] h-[2.5px] rounded-full transition-colors ${
                            isActive
                              ? 'bg-sky-600 dark:bg-sky-400'
                              : 'bg-slate-900/25 dark:bg-white/30'
                          }`}
                        />
                      );
                    })}
                  </div>
                  <input
                    type="range"
                    aria-label="Playback speed"
                    min={MIN_SPEED}
                    max={MAX_SPEED}
                    step={0.01}
                    value={speechState.rate}
                    onChange={(e) =>
                      handleChangeSpeed(snapSpeedRate(parseFloat(e.target.value)))
                    }
                    onKeyDown={(e) => {
                      if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                        e.preventDefault();
                        handleChangeSpeed(stepSpeedRate(speechState.rate, 1));
                      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                        e.preventDefault();
                        handleChangeSpeed(stepSpeedRate(speechState.rate, -1));
                      }
                    }}
                    style={
                      {
                        '--slider-pct': `${((speechState.rate - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) * 100}%`,
                      } as React.CSSProperties
                    }
                    className="lector-slider relative z-10 w-full"
                  />
                </div>
                <button
                  type="button"
                  aria-label="Increase playback speed"
                  disabled={speechState.rate >= MAX_SPEED - 0.001}
                  onClick={() =>
                    handleChangeSpeed(stepSpeedRate(speechState.rate, 1))
                  }
                  className="w-10 h-10 inline-flex items-center justify-center rounded-xl text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0"
                >
                  <Plus className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div
              className={
                isCompactLandscape
                  ? 'grid grid-cols-2 gap-2.5 items-center'
                  : 'space-y-2.5'
              }
            >
              {/* Language & Neural Voice */}
              <div className="flex items-center gap-2 px-3 min-h-[42px] rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12">
                <Globe className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <select
                  aria-label="Voice language"
                  value={speechState.lang}
                  onChange={(e) =>
                    ttsEngine.setLang(e.target.value as SupportedDocLang)
                  }
                  className="text-xs font-semibold bg-transparent text-neutral-900 dark:text-neutral-100 focus:outline-none cursor-pointer"
                >
                  <option
                    value="en-US"
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    English
                  </option>
                  <option
                    value="sv-SE"
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    Svenska
                  </option>
                  <option
                    value="it-IT"
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    Italiano
                  </option>
                  <option
                    value="es-ES"
                    className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                  >
                    Español
                  </option>
                </select>
                <span className="text-slate-900/25 dark:text-white/25">·</span>
                <select
                  aria-label="Neural narrator voice"
                  value={speechState.voice}
                  onChange={(e) =>
                    ttsEngine.setVoice(e.target.value as SupportedNeuralVoice)
                  }
                  className="flex-1 min-w-0 text-xs font-medium bg-transparent text-neutral-800 dark:text-neutral-200 focus:outline-none cursor-pointer"
                >
                  {getVoicesForLang(speechState.lang).map((opt) => (
                    <option
                      key={opt.id}
                      value={opt.id}
                      className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                    >
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Citation skip toggle */}
              <button
                type="button"
                aria-pressed={speechState.skipCitations}
                onClick={() =>
                  ttsEngine.setSkipCitations(!speechState.skipCitations)
                }
                className={`w-full min-h-[42px] inline-flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border lector-press cursor-pointer ${
                  speechState.skipCitations
                    ? 'bg-sky-500/18 dark:bg-sky-400/20 text-sky-900 dark:text-sky-200 border-sky-500/40 dark:border-sky-400/35'
                    : 'bg-slate-900/[0.05] dark:bg-white/[0.07] text-neutral-700 dark:text-neutral-300 border-slate-900/10 dark:border-white/12'
                }`}
              >
                <span className="font-mono-num text-[11px]">(ref)</span>
                <span>
                  {speechState.skipCitations
                    ? 'Skip Citations: ON'
                    : 'Skip Citations: OFF'}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Bottom Audio Menu (Liquid Glass) — dedicated compact dock on phones, full bar on tablet & desktop */}
      {(() => {
        const hideDockForKeyboard =
          env.isKeyboardOpen && (isPhoneAudioBar || env.isPhone || env.isTablet);
        const scrubberWidthPct = scrubState
          ? scrubState.pct
          : lastProgressPercentRef.current;

        const updateScrubFromClientX = (clientX: number) => {
          const track = progressBarTrackRef.current;
          if (!track) return null;
          const rect = track.getBoundingClientRect();
          if (rect.width <= 4) return null;
          const frac = Math.min(
            1,
            Math.max(0, (clientX - rect.left) / rect.width)
          );
          const pageCount = Math.max(1, currentDocument.pages.length);
          const targetPage = computeScrubTargetPage(frac, pageCount);
          const next = { pageNumber: targetPage, pct: frac * 100 };
          setScrubState(next);
          return next;
        };

        const totalSpeechUnits = mergedSpeechUnitsRef.current.length;
        const activeSpeechUnitIdx =
          speechState.paragraphId && totalSpeechUnits > 0
            ? mergedSpeechUnitsRef.current.findIndex(
                (u) =>
                  u.id === speechState.paragraphId ||
                  u.segments.some(
                    (s) => s.paragraphId === speechState.paragraphId
                  )
              )
            : -1;
        const canStepPrev =
          activeSpeechUnitIdx >= 0
            ? activeSpeechUnitIdx > 0
            : totalSpeechUnits > 0 && currentPageNumber > 1;
        const canStepNext =
          activeSpeechUnitIdx >= 0
            ? activeSpeechUnitIdx < totalSpeechUnits - 1
            : totalSpeechUnits > 0 &&
              currentPageNumber < currentDocument.pageCount;
        const playPauseAriaLabel =
          speechState.isPlaying && !speechState.isPaused
            ? speechState.isSynthesizing
              ? 'Preparing audio'
              : 'Pause reading'
            : speechState.isPaused
              ? 'Resume reading'
              : cuedWordTarget
                ? `Play from ${cuedWordTarget.wordText}`
                : `Read page ${currentPageNumber}`;

        return (
          <div
            aria-hidden={hideDockForKeyboard}
            style={{
              bottom: isCompactLandscape
                ? 'calc(var(--sab) + 0.25rem)'
                : isPhoneAudioBar
                  ? 'calc(var(--sab) + 0.45rem)'
                  : 'calc(var(--sab) + 0.85rem)',
              left: 'calc(var(--sal) + 0.5rem)',
              right: 'calc(var(--sar) + 0.5rem)',
            }}
            className={`pointer-events-none fixed z-40 flex flex-col items-center [transform:translateZ(0)] transition-[transform,opacity] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              hideDockForKeyboard
                ? 'opacity-0 translate-y-4 pointer-events-none'
                : 'opacity-100 translate-y-0'
            }`}
          >
            {/* Floating live page pill while dragging the bottom progress scrubber */}
            {scrubState && !isFocusDimmed && (
              <div
                role="status"
                aria-live="polite"
                className="mb-2 px-3 py-1 rounded-full bg-neutral-900/90 dark:bg-sky-600/95 text-white text-xs font-mono-num font-semibold shadow-lg border border-white/15 backdrop-blur-md"
              >
                Page {scrubState.pageNumber} / {currentDocument.pageCount}
              </div>
            )}

            <div
              role="region"
              aria-label="Audio playback controls"
              className={`${
                hideDockForKeyboard ? 'pointer-events-none' : 'pointer-events-auto'
              } ${
                isPhoneAudioBar && !isCompactLandscape && !isFocusDimmed
                  ? 'w-full max-w-[440px]'
                  : 'max-w-full'
              } liquid-glass-bar relative rounded-2xl text-xs sm:text-sm overflow-hidden text-black dark:text-white transition-[transform,opacity] ${
                isFocusDimmed
                  ? 'duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] shadow-lg'
                  : 'duration-150 ease-out'
              }`}
            >
              {isPhoneAudioBar ? (
                /* Dedicated Phone Dock: 40-44px touch targets that fit cleanly on 320px+ screens */
                <div
                  className={`flex items-center ${
                    !isCompactLandscape && !isFocusDimmed
                      ? 'justify-between gap-1 px-2.5'
                      : 'justify-center gap-1 px-2'
                  } transition-[padding] ${
                    isFocusDimmed
                      ? 'py-1 duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                      : isCompactLandscape
                        ? 'pt-1 pb-2 min-h-[42px] duration-150 ease-out'
                        : 'pt-1.5 pb-3 min-h-[48px] duration-150 ease-out'
                  }`}
                >
                  {/* Previous paragraph */}
                  <button
                    type="button"
                    aria-label="Previous paragraph"
                    disabled={!canStepPrev}
                    tabIndex={hideDockForKeyboard ? -1 : 0}
                    onClick={() => handleStepParagraph(-1)}
                    title="Previous paragraph"
                    className={`${
                      isCompactLandscape ? 'w-9 h-9' : 'w-10 h-10'
                    } inline-flex items-center justify-center rounded-xl text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0`}
                  >
                    <SkipBack className="w-4 h-4" />
                  </button>

                  {/* Compact Play / Pause */}
                  <button
                    type="button"
                    aria-label={playPauseAriaLabel}
                    tabIndex={hideDockForKeyboard ? -1 : 0}
                    onClick={handleTogglePlayPause}
                    className={`inline-flex items-center justify-center gap-1.5 ${
                      isCompactLandscape
                        ? 'h-9 px-3 text-xs min-w-[78px]'
                        : 'h-10 px-3.5 text-xs min-w-[84px]'
                    } max-w-[116px] rounded-xl bg-slate-900/90 dark:bg-sky-500/85 hover:bg-slate-900 dark:hover:bg-sky-500 text-white font-semibold shadow-xs lector-press whitespace-nowrap shrink-0 cursor-pointer`}
                  >
                    {speechState.isPlaying && !speechState.isPaused ? (
                      speechState.isSynthesizing ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                          <span>Loading</span>
                        </>
                      ) : (
                        <>
                          <Pause className="w-4 h-4 fill-current shrink-0" />
                          <span>Pause</span>
                        </>
                      )
                    ) : (
                      <>
                        <Play className="w-4 h-4 fill-current shrink-0" />
                        <span className="truncate">
                          {speechState.isPaused
                            ? 'Resume'
                            : cuedWordTarget
                              ? cuedWordTarget.wordText
                              : 'Read'}
                        </span>
                      </>
                    )}
                  </button>

                  {/* Next paragraph */}
                  <button
                    type="button"
                    aria-label="Next paragraph"
                    disabled={!canStepNext}
                    tabIndex={hideDockForKeyboard ? -1 : 0}
                    onClick={() => handleStepParagraph(1)}
                    title="Next paragraph"
                    className={`${
                      isCompactLandscape ? 'w-9 h-9' : 'w-10 h-10'
                    } inline-flex items-center justify-center rounded-xl text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0`}
                  >
                    <SkipForward className="w-4 h-4" />
                  </button>

                  {/* Stop — slides in only while audio is active so idle phone dock stays compact */}
                  {speechState.isPlaying && !isFocusDimmed && (
                    <button
                      type="button"
                      aria-label="Stop reading"
                      tabIndex={hideDockForKeyboard ? -1 : 0}
                      onClick={() => ttsEngine.stop()}
                      title="Stop reading"
                      className={`${
                        isCompactLandscape ? 'w-9 h-9' : 'w-10 h-10'
                      } inline-flex items-center justify-center rounded-xl text-rose-600 dark:text-rose-400 hover:bg-rose-500/15 lector-press cursor-pointer shrink-0`}
                    >
                      <Square className="w-4 h-4 fill-current" />
                    </button>
                  )}

                  {/* Exit Immersive Mode button */}
                  {onExitFocusDimmed && isFocusDimmed && (
                    <>
                      <div className="h-4 w-px bg-slate-900/15 dark:bg-white/15 shrink-0 mx-0.5" />
                      <button
                        type="button"
                        tabIndex={hideDockForKeyboard ? -1 : 0}
                        onClick={onExitFocusDimmed}
                        aria-label="Exit focus mode"
                        title="Exit focus mode"
                        className={`${
                          isCompactLandscape ? 'w-9 h-9' : 'w-10 h-10'
                        } inline-flex items-center justify-center rounded-xl text-neutral-600 dark:text-neutral-300 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 lector-press cursor-pointer shrink-0`}
                      >
                        <Minimize2 className="w-4 h-4" />
                      </button>
                    </>
                  )}

                  {/* Voice/Speed pill */}
                  {!isFocusDimmed && (
                    <>
                      <div className="h-4 w-px bg-slate-900/15 dark:bg-white/15 shrink-0 mx-0.5" />
                      <button
                        type="button"
                        tabIndex={hideDockForKeyboard ? -1 : 0}
                        aria-expanded={isAudioSettingsOpen}
                        aria-haspopup="dialog"
                        aria-label="Voice speed, language and citation skip settings"
                        onClick={() => setIsAudioSettingsOpen((prev) => !prev)}
                        className={`inline-flex items-center gap-1 px-2.5 ${
                          isCompactLandscape ? 'h-9 text-xs' : 'h-10 text-xs'
                        } rounded-xl border font-mono-num font-semibold lector-press whitespace-nowrap shrink-0 cursor-pointer ${
                          isAudioSettingsOpen
                            ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 text-sky-900 dark:text-sky-200'
                            : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100'
                        }`}
                      >
                        {speechState.isUpdatingRate && (
                          <Loader2 className="w-3 h-3 animate-spin text-sky-600 dark:text-sky-400 shrink-0" />
                        )}
                        <span>
                          {formattedRateLabel}x·{speechState.lang.slice(0, 2).toUpperCase()}
                        </span>
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div
                  className={`flex items-center overflow-x-auto no-scrollbar lg:overflow-visible transition-[padding] ${
                    isFocusDimmed
                      ? 'px-3 py-2.5 duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                      : isTabletPortrait
                        ? 'px-3.5 pt-2 pb-3.5 min-h-[58px] duration-150 ease-out'
                        : 'px-4 sm:px-5 pt-2.5 pb-3.5 min-h-[60px] duration-150 ease-out'
                  }`}
                >
                  {/* Primary playback controls — always visible in active reading focus mode */}
                  <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                    {/* Previous paragraph */}
                    <button
                      type="button"
                      aria-label="Previous paragraph"
                      disabled={!canStepPrev}
                      onClick={() => handleStepParagraph(-1)}
                      title="Previous paragraph"
                      className={`${
                        env.layout.isTouchFriendly
                          ? 'p-2 min-w-[44px] min-h-[44px]'
                          : 'p-2'
                      } inline-flex items-center justify-center rounded-xl text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0`}
                    >
                      <SkipBack className="w-4 h-4" />
                    </button>

                    {/* Play / Pause — fixed width so state labels never shift neighboring controls */}
                    <button
                      type="button"
                      aria-label={playPauseAriaLabel}
                      onClick={handleTogglePlayPause}
                      className={`inline-flex items-center justify-center gap-2 w-[134px] sm:w-[146px] px-4 ${
                        env.layout.isTouchFriendly ? 'min-h-[42px]' : 'py-2'
                      } text-xs sm:text-[13px] rounded-xl bg-slate-900/90 dark:bg-sky-500/85 hover:bg-slate-900 dark:hover:bg-sky-500 text-white font-semibold shadow-xs lector-press whitespace-nowrap shrink-0 cursor-pointer`}
                    >
                      {speechState.isPlaying && !speechState.isPaused ? (
                        speechState.isSynthesizing ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                            <span>Preparing…</span>
                          </>
                        ) : (
                          <>
                            <Pause className="w-4 h-4 fill-current shrink-0" />
                            <span>Pause</span>
                          </>
                        )
                      ) : (
                        <>
                          <Play className="w-4 h-4 fill-current shrink-0" />
                          <span className="truncate font-mono-num">
                            {cuedWordTarget
                              ? `From "${cuedWordTarget.wordText}"`
                              : speechState.isPaused
                                ? 'Resume'
                                : `Read Page ${currentPageNumber}`}
                          </span>
                        </>
                      )}
                    </button>

                    {/* Next paragraph */}
                    <button
                      type="button"
                      aria-label="Next paragraph"
                      disabled={!canStepNext}
                      onClick={() => handleStepParagraph(1)}
                      title="Next paragraph"
                      className={`${
                        env.layout.isTouchFriendly
                          ? 'p-2 min-w-[44px] min-h-[44px]'
                          : 'p-2'
                      } inline-flex items-center justify-center rounded-xl text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0`}
                    >
                      <SkipForward className="w-4 h-4" />
                    </button>
                  </div>

                  {/* Exit Immersive Mode button — appears cleanly inside the minimal capsule */}
                  {onExitFocusDimmed && (
                    <div
                      aria-hidden={!isFocusDimmed}
                      className={`grid transition-[grid-template-columns,margin,opacity] ${
                        isFocusDimmed
                          ? 'grid-cols-[1fr] ml-1.5 opacity-100 duration-200 ease-out'
                          : 'grid-cols-[0fr] ml-0 opacity-0 pointer-events-none duration-150 ease-out'
                      }`}
                    >
                      <div className="min-w-0 overflow-hidden flex items-center gap-1.5">
                        <div className="h-4 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />
                        <button
                          type="button"
                          tabIndex={isFocusDimmed ? 0 : -1}
                          onClick={onExitFocusDimmed}
                          aria-label="Exit immersive mode"
                          title="Exit immersive mode (Esc)"
                          className={`${
                            env.layout.isTouchFriendly
                              ? 'min-w-[44px] min-h-[44px] inline-flex items-center justify-center'
                              : 'p-2'
                          } rounded-xl text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-slate-900/[0.07] dark:hover:bg-white/12 lector-press cursor-pointer shrink-0`}
                        >
                          <Minimize2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Secondary controls — full inline controls on tablet & desktop */}
                  <div
                    aria-hidden={isFocusDimmed}
                    className={`grid transition-[grid-template-columns,margin,opacity] ${
                      isFocusDimmed
                        ? 'grid-cols-[0fr] ml-0 opacity-0 pointer-events-none duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
                        : 'grid-cols-[1fr] ml-1.5 sm:ml-2 opacity-100 duration-150 ease-out'
                    }`}
                  >
                    <div className="min-w-0 overflow-hidden flex items-center gap-1.5 sm:gap-2 py-0.5">
                      {/* Stop — always occupies a fixed slot when expanded */}
                      <button
                        type="button"
                        aria-label="Stop reading"
                        disabled={!speechState.isPlaying}
                        tabIndex={isFocusDimmed ? -1 : 0}
                        onClick={() => ttsEngine.stop()}
                        title="Stop reading"
                        className={`${
                          env.layout.isTouchFriendly
                            ? 'p-2 min-w-[44px] min-h-[44px]'
                            : 'p-2'
                        } inline-flex items-center justify-center rounded-xl lector-press shrink-0 ${
                          speechState.isPlaying
                            ? 'text-neutral-700 dark:text-neutral-200 hover:text-rose-600 hover:bg-rose-500/15 dark:hover:bg-rose-500/20 cursor-pointer'
                            : 'text-neutral-400/50 dark:text-neutral-600/60 cursor-default'
                        }`}
                      >
                        <Square className="w-4 h-4" />
                      </button>

                      <>
                        {/* Fixed-width spoken status slot — hidden on narrower portrait tablets so all controls fit cleanly */}
                        {!isTabletPortrait && (
                          <div
                            aria-live="off"
                            className="hidden lg:flex items-center gap-2 w-[142px] px-2.5 py-1.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/10 overflow-hidden shrink-0"
                          >
                            {speechState.isSynthesizing || speechState.isUpdatingRate ? (
                              <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin text-sky-600 dark:text-sky-400" />
                            ) : (
                              <Volume2
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  speechState.isPlaying && !speechState.isPaused
                                    ? 'text-amber-500'
                                    : 'text-neutral-500 dark:text-neutral-400'
                                }`}
                              />
                            )}
                            <span
                              ref={statusWordTextRef}
                              className="min-w-0 flex-1 truncate text-xs font-medium text-neutral-800 dark:text-neutral-100"
                            >
                              {speechState.isSynthesizing
                                ? 'Preparing…'
                                : speechState.isUpdatingRate
                                  ? 'Updating…'
                                  : speechState.isPlaying && !speechState.isPaused
                                    ? ttsEngine.getCurrentWordText() || 'Reading…'
                                    : speechState.isPaused
                                      ? 'Paused'
                                      : 'Ready'}
                            </span>
                          </div>
                        )}

                        <div className="h-5 w-px bg-slate-900/15 dark:bg-white/15 mx-0.5 shrink-0" />

                        {/* Skip parenthetical citations toggle */}
                        <button
                          type="button"
                          aria-pressed={speechState.skipCitations}
                          tabIndex={isFocusDimmed ? -1 : 0}
                          onClick={() =>
                            ttsEngine.setSkipCitations(!speechState.skipCitations)
                          }
                          title={
                            speechState.skipCitations
                              ? 'Smart citation skip active: skips author/year references while keeping quotes — click to read everything'
                              : 'Reading all citations — click to skip author/year references'
                          }
                          className={`inline-flex items-center justify-center gap-1.5 ${
                            isTabletPortrait ? 'w-[80px] px-1.5' : 'w-[96px] px-2.5'
                          } ${
                            env.layout.isTouchFriendly ? 'min-h-[38px]' : 'py-1.5'
                          } rounded-xl text-xs font-semibold border lector-press whitespace-nowrap shrink-0 cursor-pointer ${
                            speechState.skipCitations
                              ? 'bg-sky-500/18 dark:bg-sky-400/20 text-sky-900 dark:text-sky-200 border-sky-500/40 dark:border-sky-400/35'
                              : 'bg-slate-900/[0.05] dark:bg-white/[0.07] text-neutral-700 dark:text-neutral-300 border-slate-900/10 dark:border-white/12 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          <span className="font-mono-num text-[11px]">(ref)</span>
                          <span>
                            {speechState.skipCitations ? 'Skip ON' : 'Skip OFF'}
                          </span>
                        </button>

                        <div className="h-5 w-px bg-slate-900/15 dark:bg-white/15 mx-0.5 shrink-0" />

                        {/* Smooth Magnetic Speed Controls (0.5x–2x, -/+ presets, magnetic detents on 0.5x, 0.75x, 1x, 1.25x, 1.5x, 1.75x, 2x) */}
                        <div
                          title={`Playback speed (${formattedRateLabel}x) — use -/+ buttons, drag slider (snaps to 0.5x, 0.75x, 1x, 1.25x, 1.5x, 1.75x, 2x), or click speed to reset`}
                          className="flex items-center gap-1 px-1.5 py-1 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 shrink-0"
                        >
                          <Gauge className="hidden sm:block w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 ml-0.5" />
                          <button
                            type="button"
                            aria-label="Decrease playback speed"
                            title="Slower playback speed"
                            disabled={speechState.rate <= MIN_SPEED + 0.001}
                            tabIndex={isFocusDimmed ? -1 : 0}
                            onClick={() =>
                              handleChangeSpeed(stepSpeedRate(speechState.rate, -1))
                            }
                            className={`${
                              env.layout.isTouchFriendly ? 'w-8 h-8' : 'w-6 h-6'
                            } inline-flex items-center justify-center rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 hover:text-black dark:hover:text-white disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0`}
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <div
                            className={`relative flex items-center ${
                              isTabletPortrait ? 'w-14' : 'w-16 sm:w-22'
                            }`}
                          >
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute left-[6px] right-[6px] bottom-[-4px] h-[3px]"
                            >
                              {SPEED_SNAP_TARGETS.map((target) => {
                                const pct =
                                  ((target - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) *
                                  100;
                                const isActive =
                                  Math.abs(speechState.rate - target) < 0.005;
                                return (
                                  <span
                                    key={target}
                                    style={{ left: `${pct}%` }}
                                    className={`absolute top-0 -translate-x-1/2 w-[2px] h-[2px] rounded-full transition-colors ${
                                      isActive
                                        ? 'bg-sky-600 dark:bg-sky-400'
                                        : 'bg-slate-900/25 dark:bg-white/30'
                                    }`}
                                  />
                                );
                              })}
                            </div>
                            <input
                              type="range"
                              aria-label="Playback speed"
                              tabIndex={isFocusDimmed ? -1 : 0}
                              min={MIN_SPEED}
                              max={MAX_SPEED}
                              step={0.01}
                              value={speechState.rate}
                              onChange={(e) =>
                                handleChangeSpeed(
                                  snapSpeedRate(parseFloat(e.target.value))
                                )
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  handleChangeSpeed(
                                    stepSpeedRate(speechState.rate, 1)
                                  );
                                } else if (
                                  e.key === 'ArrowLeft' ||
                                  e.key === 'ArrowDown'
                                ) {
                                  e.preventDefault();
                                  handleChangeSpeed(
                                    stepSpeedRate(speechState.rate, -1)
                                  );
                                }
                              }}
                              style={
                                {
                                  '--slider-pct': `${((speechState.rate - MIN_SPEED) / (MAX_SPEED - MIN_SPEED)) * 100}%`,
                                } as React.CSSProperties
                              }
                              className="lector-slider relative z-10 w-full"
                            />
                          </div>
                          <button
                            type="button"
                            aria-label="Increase playback speed"
                            title="Faster playback speed"
                            disabled={speechState.rate >= MAX_SPEED - 0.001}
                            tabIndex={isFocusDimmed ? -1 : 0}
                            onClick={() =>
                              handleChangeSpeed(stepSpeedRate(speechState.rate, 1))
                            }
                            className={`${
                              env.layout.isTouchFriendly ? 'w-8 h-8' : 'w-6 h-6'
                            } inline-flex items-center justify-center rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 hover:text-black dark:hover:text-white disabled:opacity-35 disabled:pointer-events-none lector-press cursor-pointer shrink-0`}
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            aria-label="Reset playback speed to 1x"
                            tabIndex={isFocusDimmed ? -1 : 0}
                            onClick={() => handleChangeSpeed(1.0)}
                            title="Click to reset speed to 1x"
                            className="w-[38px] text-right text-xs font-mono-num font-semibold text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer lector-press shrink-0"
                          >
                            {formattedRateLabel}x
                          </button>
                        </div>

                        <div className="h-5 w-px bg-slate-900/15 dark:bg-white/15 mx-0.5 shrink-0" />

                        {/* Voice / Language & Native Narrator selector (EN / SV / IT / ES, auto-detected per PDF) */}
                        <div
                          title="Voice language & native narrator (auto-detected per PDF: English / Swedish / Italian / Spanish)"
                          className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl hover:bg-slate-900/[0.07] dark:hover:bg-white/12 shrink-0 transition-colors"
                        >
                          <Globe className="w-4 h-4 text-neutral-600 dark:text-neutral-300 shrink-0" />
                          <select
                            aria-label="Voice language"
                            tabIndex={isFocusDimmed ? -1 : 0}
                            value={speechState.lang}
                            onChange={(e) =>
                              ttsEngine.setLang(e.target.value as SupportedDocLang)
                            }
                            className="text-xs font-semibold bg-transparent text-neutral-800 dark:text-neutral-100 focus:outline-none cursor-pointer"
                          >
                            <option
                              value="en-US"
                              className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                            >
                              EN
                            </option>
                            <option
                              value="sv-SE"
                              className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                            >
                              SV
                            </option>
                            <option
                              value="it-IT"
                              className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                            >
                              IT
                            </option>
                            <option
                              value="es-ES"
                              className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                            >
                              ES
                            </option>
                          </select>
                          <span
                            aria-hidden="true"
                            className="text-slate-900/25 dark:text-white/25 text-xs select-none"
                          >
                            ·
                          </span>
                          <select
                            aria-label="Neural narrator voice"
                            tabIndex={isFocusDimmed ? -1 : 0}
                            value={speechState.voice}
                            onChange={(e) =>
                              ttsEngine.setVoice(
                                e.target.value as SupportedNeuralVoice
                              )
                            }
                            className="text-xs font-medium bg-transparent text-neutral-700 dark:text-neutral-200 focus:outline-none cursor-pointer max-w-[76px]"
                          >
                            {getVoicesForLang(speechState.lang).map((opt) => (
                              <option
                                key={opt.id}
                                value={opt.id}
                                className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                              >
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </>
                    </div>
                  </div>
                </div>
              )}

              {/* Interactive page scrubber along the bottom edge of the floating dock */}
              {!isFocusDimmed && currentDocument.pages.length > 1 && (
                <div
                  role="slider"
                  tabIndex={hideDockForKeyboard ? -1 : 0}
                  aria-label="Scrub through document pages"
                  aria-valuemin={1}
                  aria-valuemax={currentDocument.pageCount}
                  aria-valuenow={scrubState ? scrubState.pageNumber : currentPageNumber}
                  onKeyDown={(e) => {
                    let targetPage: number | null = null;
                    if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                      targetPage = Math.max(1, currentPageNumber - 1);
                    } else if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                      targetPage = Math.min(
                        currentDocument.pageCount,
                        currentPageNumber + 1
                      );
                    } else if (e.key === 'Home') {
                      targetPage = 1;
                    } else if (e.key === 'End') {
                      targetPage = currentDocument.pageCount;
                    }
                    if (targetPage !== null) {
                      e.preventDefault();
                      e.stopPropagation();
                      if (targetPage !== currentPageNumber) {
                        lastReportedPageRef.current = targetPage;
                        onSelectPage(targetPage);
                        const el = pageRefs.current[targetPage];
                        if (el) {
                          scrollElementIntoReaderView(el, 'start', false);
                        }
                      }
                    }
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    scrubPointerIdRef.current = e.pointerId;
                    try {
                      e.currentTarget.setPointerCapture(e.pointerId);
                    } catch {}
                    updateScrubFromClientX(e.clientX);
                  }}
                  onPointerMove={(e) => {
                    if (scrubPointerIdRef.current !== e.pointerId) return;
                    updateScrubFromClientX(e.clientX);
                  }}
                  onPointerUp={(e) => {
                    if (scrubPointerIdRef.current !== e.pointerId) return;
                    scrubPointerIdRef.current = null;
                    try {
                      e.currentTarget.releasePointerCapture(e.pointerId);
                    } catch {}
                    const finalScrub = updateScrubFromClientX(e.clientX) || scrubState;
                    setScrubState(null);
                    if (finalScrub) {
                      lastReportedPageRef.current = finalScrub.pageNumber;
                      onSelectPage(finalScrub.pageNumber);
                      const el = pageRefs.current[finalScrub.pageNumber];
                      if (el) {
                        scrollElementIntoReaderView(el, 'start', false);
                      }
                    }
                  }}
                  onPointerCancel={(e) => {
                    if (scrubPointerIdRef.current === e.pointerId) {
                      scrubPointerIdRef.current = null;
                      setScrubState(null);
                    }
                  }}
                  title="Drag or tap to scrub pages"
                  className="absolute left-2.5 right-2.5 -bottom-1.5 h-7 touch-none cursor-ew-resize z-20"
                />
              )}

              {/* Inset smooth reading progress line inside the lower floating menu */}
              <div
                ref={progressBarTrackRef}
                role="progressbar"
                aria-label="Document reading progress"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={Math.round(scrubberWidthPct)}
                className={`pointer-events-none absolute left-3.5 right-3.5 bottom-[4px] ${
                  scrubState ? 'h-[6px]' : 'h-[3.5px]'
                } rounded-full overflow-hidden bg-slate-900/10 dark:bg-white/15 transition-[transform,opacity] ${
                  isFocusDimmed
                    ? 'opacity-0 duration-200 ease-out'
                    : 'opacity-100 duration-150 ease-out'
                }`}
              >
                <div
                  ref={progressBarFillRef}
                  className={`w-full h-full origin-left bg-sky-600/90 dark:bg-sky-400/90 rounded-full ${
                    scrubState
                      ? 'transition-none'
                      : speechState.isPlaying
                        ? 'transition-transform duration-200 ease-out'
                        : 'transition-transform duration-75 ease-linear'
                  }`}
                  style={{
                    transform: `scaleX(${(Math.min(100, Math.max(0, scrubberWidthPct)) / 100).toFixed(4)})`,
                  }}
                />
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
});
PDFReaderPane.displayName = 'PDFReaderPane';
