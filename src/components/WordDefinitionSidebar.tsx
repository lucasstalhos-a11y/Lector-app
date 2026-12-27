import React, { useState, useEffect, useRef } from 'react';
import { Play, X } from 'lucide-react';
import type { ReaderTheme } from '../types/study';
import {
  detectWordLanguage,
  guessLemmaAndPos,
  getVerifiedInstantExplanation,
  buildInstantRichWordExplanation,
  RichWordExplanation,
  SupportedWordLang,
} from '../services/wordLexicon';
import { resolveApiUrl } from '../services/apiClient';
import {
  isDesktopAppShell,
  isNativeMobileShell,
} from '../services/androidNative';
import {
  isGenericWordMeaning,
  resolveWordExplanation,
} from '../services/wordLookup';
import { useEnvironment } from '../hooks/useEnvironment';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { shouldDismissSheetSwipe } from '../services/mobileReaderUtils';

export interface WordDefinitionTarget {
  word: string;
  paragraphId: string;
  pageNumber: number;
  wordIdx: number;
  sentenceContext: string;
}

export interface ResolvedWordPayload {
  target: WordDefinitionTarget;
  explanation: RichWordExplanation;
  isHoverPreview: boolean;
}

interface WordDefinitionSidebarProps {
  target: WordDefinitionTarget | null;
  documentTitle: string;
  docLang?: string;
  readerTheme?: ReaderTheme;
  dockInline?: boolean;
  anchorRightPx?: number;
  isHoverPreview?: boolean;
  onClose: () => void;
  onPlayFromWord: (paragraphId: string, wordIdx: number) => void;
  onWordResolved?: (payload: ResolvedWordPayload) => void;
}

// Lokal klient-cache i minnet + localStorage med LRU-gräns (max 300 ord) för 0 ms svarstid helt lokalt
const LOCAL_WORD_CACHE_STORAGE_KEY = 'studielasare_local_word_cache_v1';
const MAX_CLIENT_WORD_CACHE = 300;
const clientWordCache = new Map<string, RichWordExplanation>();
interface FetchedWordResult {
  explanation: RichWordExplanation | null;
  errorMessage?: string;
}
const inFlightRequests = new Map<string, Promise<FetchedWordResult>>();
let hoverPrefetchTimer: ReturnType<typeof setTimeout> | null = null;

function loadPersistedWordCache(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(LOCAL_WORD_CACHE_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;
    for (const entry of parsed.slice(-MAX_CLIENT_WORD_CACHE)) {
      if (
        Array.isArray(entry) &&
        typeof entry[0] === 'string' &&
        entry[1] &&
        typeof entry[1] === 'object' &&
        typeof (entry[1] as RichWordExplanation).meaning === 'string'
      ) {
        clientWordCache.set(entry[0], entry[1] as RichWordExplanation);
      }
    }
  } catch {
    // Ignore storage quota or malformed JSON errors
  }
}

function persistWordCache(): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const entries = Array.from(clientWordCache.entries()).slice(
      -MAX_CLIENT_WORD_CACHE
    );
    window.localStorage.setItem(
      LOCAL_WORD_CACHE_STORAGE_KEY,
      JSON.stringify(entries)
    );
  } catch {
    // Ignore storage quota / private mode errors
  }
}

loadPersistedWordCache();

function setClientWordCache(key: string, value: RichWordExplanation): void {
  if (clientWordCache.has(key)) {
    clientWordCache.delete(key);
  } else if (clientWordCache.size >= MAX_CLIENT_WORD_CACHE) {
    const oldestKey = clientWordCache.keys().next().value;
    if (oldestKey !== undefined) {
      clientWordCache.delete(oldestKey);
    }
  }
  clientWordCache.set(key, value);
  persistWordCache();
}

function getCacheKey(
  cleanWord: string,
  lang: SupportedWordLang,
  sentenceContext: string = ''
): string {
  const ctx = sentenceContext
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 70);
  return `${lang}::${cleanWord.toLowerCase()}::${ctx}`;
}

export function cleanWordToken(rawWord: string): string {
  return String(rawWord || '')
    .replace(
      /^[\u201C\u201D\u2018\u2019"'«»¿¡(\[{—–]+|[.,!?;:\u201C\u201D\u2018\u2019"'«»)\]}—–]+$/g,
      ''
    )
    .trim();
}

function desktopProxyFetch(
  input: RequestInfo | URL,
  init?: RequestInit
): Promise<Response> {
  const urlStr = typeof input === 'string' ? input : input.toString();
  const proxyUrl = resolveApiUrl(
    `/api/dict-proxy?url=${encodeURIComponent(urlStr)}`
  );
  return fetch(proxyUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: init?.signal,
  });
}

function raceWithAbortSignal<T>(
  promise: Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (err) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

/**
 * Hämtar Google-verifierad definition från API:et med kontextuell caching och deduplicering.
 */
async function fetchVerifiedWordExplanation(
  cleanWord: string,
  sentenceContext: string,
  documentTitle: string,
  lang: SupportedWordLang,
  signal?: AbortSignal,
  isPrefetch: boolean = false,
  docLangHint?: SupportedWordLang
): Promise<FetchedWordResult> {
  if (!cleanWord) return { explanation: null };

  const key = getCacheKey(cleanWord, lang, sentenceContext);
  const cached = clientWordCache.get(key);
  if (cached) return { explanation: cached };

  // Reuse an already in-flight hover prefetch promise even when the caller passes an AbortSignal
  // so hovering/clicking opens immediately without launching duplicate requests.
  const existingPromise = inFlightRequests.get(key);
  if (existingPromise) {
    return raceWithAbortSignal(existingPromise, signal).catch(() => ({
      explanation: null,
    }));
  }

  const requestPromise = (async (): Promise<FetchedWordResult> => {
    try {
      // Native Capacitor APK: run lookup directly on device (CapacitorHttp bypasses CORS)
      if (isNativeMobileShell()) {
        const result = await resolveWordExplanation(
          {
            word: cleanWord,
            sentenceContext,
            preferredLanguage: lang,
            docLang: docLangHint,
          },
          { signal }
        );
        if (!result) {
          return {
            explanation: null,
            errorMessage: 'Could not look up this word.',
          };
        }
        const data = result.explanation;
        if (result.source === 'curated' || result.source === 'live') {
          const finalLang = data.language || lang;
          const finalKey = getCacheKey(cleanWord, finalLang, sentenceContext);
          setClientWordCache(finalKey, data);
          setClientWordCache(key, data);
        }
        return {
          explanation: data,
          errorMessage: result.lookupError,
        };
      }

      // Standard web browser / PWA / Electron: try Express /api/word-explain first
      let serverFailedMessage: string | undefined;
      try {
        const res = await fetch(resolveApiUrl('/api/word-explain'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            word: cleanWord,
            sentenceContext,
            documentTitle,
            preferredLanguage: lang,
            docLang: docLangHint,
            isPrefetch,
          }),
          signal,
        });

        if (res.ok) {
          const rawText = await res.text();
          const data = rawText ? (JSON.parse(rawText) as RichWordExplanation) : null;
          if (data && data.meaning) {
            const generic = isGenericWordMeaning(data.meaning);
            if (!isPrefetch || !generic) {
              const finalLang = data.language || lang;
              const finalKey = getCacheKey(cleanWord, finalLang, sentenceContext);
              setClientWordCache(finalKey, data);
              setClientWordCache(key, data);
            }
            return {
              explanation: data,
              errorMessage: generic
                ? 'No full dictionary entry found — showing basic info.'
                : undefined,
            };
          }
          serverFailedMessage = 'Definition lookup failed — showing basic info.';
        } else {
          serverFailedMessage = 'Definition lookup failed — showing basic info.';
        }
      } catch (err) {
        if (signal?.aborted) {
          throw err;
        }
        serverFailedMessage =
          'Could not reach dictionary — showing basic offline info.';
      }

      // Electron desktop fallback: if Render's /api/word-explain is sleeping or returned an error,
      // resolve directly through the local lector:// /api/dict-proxy allowlist endpoint.
      if (isDesktopAppShell() && !signal?.aborted) {
        const fallbackResult = await resolveWordExplanation(
          {
            word: cleanWord,
            sentenceContext,
            preferredLanguage: lang,
            docLang: docLangHint,
          },
          { signal, fetchImpl: desktopProxyFetch }
        );
        if (fallbackResult) {
          const data = fallbackResult.explanation;
          if (
            fallbackResult.source === 'curated' ||
            fallbackResult.source === 'live'
          ) {
            const finalLang = data.language || lang;
            const finalKey = getCacheKey(cleanWord, finalLang, sentenceContext);
            setClientWordCache(finalKey, data);
            setClientWordCache(key, data);
          }
          return {
            explanation: data,
            errorMessage: fallbackResult.lookupError,
          };
        }
      }

      return {
        explanation: null,
        errorMessage:
          serverFailedMessage || 'Definition lookup failed — showing basic info.',
      };
    } catch {
      return {
        explanation: null,
        errorMessage: 'Could not reach dictionary — showing basic offline info.',
      };
    } finally {
      inFlightRequests.delete(key);
    }
  })();

  if (!signal) {
    inFlightRequests.set(key, requestPromise);
  }

  return requestPromise;
}

/**
 * Förladdar (prefetch) ordförklaring i bakgrunden när användaren hovrar över ett ord i pausat läge
 * så att klicket blir omedelbart (0 ms) utan väntetid!
 */
export function prefetchWordDefinition(
  rawWord: string,
  sentenceContext: string,
  documentTitle: string,
  docLangHint?: SupportedWordLang
): void {
  const cleanWord = cleanWordToken(rawWord);
  if (!cleanWord || cleanWord.length < 2) return;
  const detectedLang = detectWordLanguage(
    cleanWord,
    sentenceContext,
    undefined,
    docLangHint
  );
  if (getVerifiedInstantExplanation(cleanWord, sentenceContext, detectedLang)) {
    return;
  }
  const key = getCacheKey(cleanWord, detectedLang, sentenceContext);
  if (clientWordCache.has(key) || inFlightRequests.has(key)) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  void fetchVerifiedWordExplanation(
    cleanWord,
    sentenceContext,
    documentTitle,
    detectedLang,
    undefined,
    true,
    docLangHint
  );
}

/**
 * Debounced hover-prefetch (standard 280 ms) som förhindrar hundratals nätverksanrop
 * när muspekaren rör sig snabbt över en sida.
 */
export function schedulePrefetchWordDefinition(
  rawWord: string,
  sentenceContext: string,
  documentTitle: string,
  delayMs: number = 280,
  docLangHint?: SupportedWordLang
): void {
  if (hoverPrefetchTimer !== null) {
    clearTimeout(hoverPrefetchTimer);
  }
  hoverPrefetchTimer = setTimeout(() => {
    hoverPrefetchTimer = null;
    prefetchWordDefinition(rawWord, sentenceContext, documentTitle, docLangHint);
  }, delayMs);
}

export function cancelPrefetchWordDefinition(): void {
  if (hoverPrefetchTimer !== null) {
    clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTimer = null;
  }
}

export const WordDefinitionSidebar: React.FC<WordDefinitionSidebarProps> = ({
  target,
  documentTitle,
  docLang,
  readerTheme = 'light',
  dockInline,
  anchorRightPx,
  isHoverPreview = false,
  onClose,
  onPlayFromWord,
  onWordResolved,
}) => {
  const env = useEnvironment();
  const shouldDockInline = isHoverPreview
    ? false
    : (dockInline ?? false);
  const docLangPrefix = docLang ? docLang.slice(0, 2).toLowerCase() : undefined;
  const docLangHint: SupportedWordLang | undefined =
    docLangPrefix === 'sv' ||
    docLangPrefix === 'en' ||
    docLangPrefix === 'it' ||
    docLangPrefix === 'es'
      ? (docLangPrefix as SupportedWordLang)
      : undefined;

  const [explanation, setExplanation] = useState<RichWordExplanation | null>(
    null
  );
  const [activeLang, setActiveLang] = useState<SupportedWordLang>(
    docLangHint || 'en'
  );
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [lookupNotice, setLookupNotice] = useState<string | null>(null);
  const [sheetDragY, setSheetDragY] = useState<number>(0);
  const sheetSwipeRef = useRef<{ startY: number; startTime: number } | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const onWordResolvedRef = useRef(onWordResolved);
  onWordResolvedRef.current = onWordResolved;
  const isHoverPreviewRef = useRef(isHoverPreview);
  isHoverPreviewRef.current = isHoverPreview;
  const lastEmittedWordKeyRef = useRef<string | null>(null);

  const emitResolvedWord = (
    resolvedTarget: WordDefinitionTarget,
    resolvedExplanation: RichWordExplanation
  ) => {
    const cb = onWordResolvedRef.current;
    if (!cb || !resolvedExplanation.meaning) return;
    const dedupeKey = `${resolvedTarget.paragraphId}::${resolvedTarget.wordIdx}::${resolvedTarget.word.toLowerCase()}::${resolvedExplanation.language}::${resolvedExplanation.meaning}`;
    if (lastEmittedWordKeyRef.current === dedupeKey) return;
    lastEmittedWordKeyRef.current = dedupeKey;
    cb({
      target: resolvedTarget,
      explanation: resolvedExplanation,
      isHoverPreview: isHoverPreviewRef.current,
    });
  };

  useEffect(() => {
    setSheetDragY(0);
    sheetSwipeRef.current = null;
  }, [target]);

  const loadExplanation = async (
    currentTarget: WordDefinitionTarget,
    forcedLang?: SupportedWordLang
  ) => {
    const cleanWord = cleanWordToken(currentTarget.word) || currentTarget.word;
    const detected = detectWordLanguage(
      cleanWord,
      currentTarget.sentenceContext,
      forcedLang,
      docLangHint
    );
    setActiveLang(detected);
    setLookupNotice(null);

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }

    // Avoid sending punctuation/symbol-only tokens to /api/ai/word-explain (which returns 400)
    if (!/[a-zA-Z0-9\u00C0-\u024F]/.test(cleanWord)) {
      const fallback = buildInstantRichWordExplanation(
        cleanWord,
        currentTarget.sentenceContext,
        detected
      );
      setExplanation(fallback);
      setActiveLang(fallback.language);
      setIsLoading(false);
      return;
    }

    // 1. Kontrollera lokalt kurerat lexikon först (0 ms, 0 nätverksanrop!)
    const instantVerified = getVerifiedInstantExplanation(
      cleanWord,
      currentTarget.sentenceContext,
      detected
    );
    if (instantVerified) {
      setExplanation(instantVerified);
      setActiveLang(instantVerified.language);
      setIsLoading(false);
      emitResolvedWord(currentTarget, instantVerified);
      return;
    }

    const cacheKey = getCacheKey(
      cleanWord,
      detected,
      currentTarget.sentenceContext
    );

    const cached = clientWordCache.get(cacheKey);

    if (cached) {
      setExplanation(cached);
      setIsLoading(false);
      emitResolvedWord(currentTarget, cached);
      return;
    }

    // 2. Offline-skydd: använd lokal morfologisk analys direkt utan nätverksanrop
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      const offlineFallback = buildInstantRichWordExplanation(
        cleanWord,
        currentTarget.sentenceContext,
        detected
      );
      setExplanation(offlineFallback);
      setActiveLang(offlineFallback.language);
      setLookupNotice('Offline — showing basic word info.');
      setIsLoading(false);
      emitResolvedWord(currentTarget, offlineFallback);
      return;
    }

    // 3. Om ordet inte finns lokalt: visa ren laddningsstruktur under gratis ordboksuppslagning
    setExplanation(null);
    setIsLoading(true);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const fetched = await fetchVerifiedWordExplanation(
      cleanWord,
      currentTarget.sentenceContext,
      documentTitle,
      detected,
      controller.signal,
      false,
      docLangHint
    );

    if (controller.signal.aborted) return;

    if (fetched.explanation) {
      setExplanation(fetched.explanation);
      setActiveLang(fetched.explanation.language || detected);
      setLookupNotice(fetched.errorMessage || null);
      emitResolvedWord(currentTarget, fetched.explanation);
    } else {
      // Fallback till morfologisk/kontextuell basanalys vid offline/nätverksfel så sidopanelen aldrig fastnar i evig skeleton-laddning
      const fallback = buildInstantRichWordExplanation(
        cleanWord,
        currentTarget.sentenceContext,
        detected
      );
      setExplanation(fallback);
      setActiveLang(fallback.language);
      setLookupNotice(
        fetched.errorMessage ||
          'Could not fetch definition — showing basic offline info.'
      );
      emitResolvedWord(currentTarget, fallback);
    }
    setIsLoading(false);
  };

  useEffect(() => {
    if (!target) {
      setExplanation(null);
      setLookupNotice(null);
      setIsLoading(false);
      return;
    }
    void loadExplanation(target);

    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [target?.paragraphId, target?.wordIdx, target?.word]);

  // Stäng på Escape-tangenten (capture phase so Esc closes sidebar before exiting immersive mode)
  useEffect(() => {
    if (!target) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [target, onClose]);

  const presence = useAnimatedPresence(target !== null, isHoverPreview ? 130 : 190);
  const lastTargetRef = useRef<WordDefinitionTarget | null>(target);
  if (target !== null) {
    lastTargetRef.current = target;
  }

  const activeTarget = target ?? lastTargetRef.current;
  if (!presence.shouldRender || !activeTarget) return null;

  const cleanWord = cleanWordToken(activeTarget.word) || activeTarget.word;
  const displayLang = explanation?.language || activeLang;
  const { lemma: fallbackLemma, partOfSpeech: fallbackPos } = guessLemmaAndPos(
    cleanWord,
    displayLang
  );

  const displayLemma = explanation?.lemma || fallbackLemma;
  const displayPos = explanation?.partOfSpeech || fallbackPos;

  const uiCopy: Record<
    SupportedWordLang,
    {
      asideAria: string;
      baseLabel: string;
      transPrefix: string;
      switchAria: string;
      closeLabel: string;
      closeTitle: string;
      fetching: string;
      similar: string;
      playFrom: string;
    }
  > = {
    en: {
      asideAria: 'AI Definition & Contextual Examples',
      baseLabel: 'base: ',
      transPrefix: 'tr: ',
      switchAria: 'Switch explanation language (SV / EN / IT / ES)',
      closeLabel: 'Close sidebar',
      closeTitle: 'Close sidebar (Esc)',
      fetching: `Fetching definition for "${cleanWord}"`,
      similar: 'Similar:',
      playFrom: `Play audio from "${cleanWord}"`,
    },
    sv: {
      asideAria: 'AI-definition & kontextuella exempel',
      baseLabel: 'grundform: ',
      transPrefix: 'en: ',
      switchAria: 'Växla förklaringsspråk (SV / EN / IT / ES)',
      closeLabel: 'Stäng sidopanel',
      closeTitle: 'Stäng sidopanel (Esc)',
      fetching: `Hämtar definition för "${cleanWord}"`,
      similar: 'Synonymer:',
      playFrom: `Spela upp ljud från "${cleanWord}"`,
    },
    it: {
      asideAria: 'Definizione AI ed esempi contestuali',
      baseLabel: 'forma base: ',
      transPrefix: 'en: ',
      switchAria: 'Cambia lingua spiegazione (SV / EN / IT / ES)',
      closeLabel: 'Chiudi pannello',
      closeTitle: 'Chiudi pannello (Esc)',
      fetching: `Caricamento definizione per "${cleanWord}"`,
      similar: 'Sinonimi:',
      playFrom: `Riproduci audio da "${cleanWord}"`,
    },
    es: {
      asideAria: 'Definición IA y ejemplos contextuales',
      baseLabel: 'lema: ',
      transPrefix: 'en: ',
      switchAria: 'Cambiar idioma de explicación (SV / EN / IT / ES)',
      closeLabel: 'Cerrar panel',
      closeTitle: 'Cerrar panel (Esc)',
      fetching: `Buscando definición para "${cleanWord}"`,
      similar: 'Sinónimos:',
      playFrom: `Reproducir audio desde "${cleanWord}"`,
    },
  };

  const labels = uiCopy[displayLang];

  const langOptions: { code: SupportedWordLang; label: string; aria: string }[] = [
    { code: 'sv', label: 'SV', aria: 'Visa ordförklaring på svenska' },
    { code: 'en', label: 'EN', aria: 'Show word explanation in English' },
    { code: 'it', label: 'IT', aria: 'Mostra spiegazione in italiano' },
    { code: 'es', label: 'ES', aria: 'Mostrar explicación en español' },
  ];

  const isCompactLandscape = env.layout.isCompactLandscape;
  const isPhoneBottomSheet = !shouldDockInline && env.isPhone && !isCompactLandscape;
  const bottomClearancePx = env.layout.footerHeightPx + (isCompactLandscape ? 12 : 16);
  const topClearancePx = env.layout.headerHeightPx + (isCompactLandscape ? 12 : 20);

  const resolvedRightPx =
    typeof anchorRightPx === 'number' && Number.isFinite(anchorRightPx)
      ? Math.max(12, Math.round(anchorRightPx))
      : 16;

  const asidePositionClass = shouldDockInline
    ? `static z-auto w-[370px] 2xl:w-[410px] shrink-0 sticky self-start rounded-xl shadow-lg ${
        presence.isExiting ? 'lector-sidebar-exit' : 'lector-sidebar-enter'
      }`
    : isCompactLandscape
      ? `fixed z-[55] w-[360px] max-w-[60vw] rounded-2xl shadow-2xl ${
          presence.isExiting ? 'lector-sidebar-exit' : 'lector-sidebar-enter'
        }`
      : isPhoneBottomSheet
        ? `fixed inset-x-0 bottom-0 z-[55] rounded-t-[24px] rounded-b-none shadow-2xl ${
            presence.isExiting ? 'lector-sheet-exit' : 'lector-sheet-enter'
          }`
        : `fixed z-[55] w-[370px] 2xl:w-[410px] max-w-[calc(100vw-2rem)] rounded-xl shadow-lg ${
            presence.isExiting ? 'lector-sidebar-exit' : 'lector-sidebar-enter'
          }`;

  const asideInlineStyle: React.CSSProperties = shouldDockInline
    ? {
        top: `calc(var(--sat) + ${topClearancePx}px)`,
        maxHeight: `calc(100dvh - var(--sat) - var(--sab) - ${topClearancePx + bottomClearancePx}px)`,
      }
    : isCompactLandscape
      ? {
          top: `calc(var(--sat) + ${topClearancePx}px)`,
          right: 'calc(var(--sar) + 0.75rem)',
          maxHeight: `calc(100dvh - var(--sat) - var(--sab) - ${topClearancePx + bottomClearancePx}px)`,
        }
      : isPhoneBottomSheet
        ? {
            bottom: 0,
            paddingBottom: 'calc(var(--sab) + 0.75rem)',
            maxHeight: 'calc(100dvh - var(--sat) - var(--env-kb-inset, 0px) - 3.5rem)',
            transform: sheetDragY > 0 ? `translate3d(0, ${sheetDragY}px, 0)` : undefined,
            transition: sheetSwipeRef.current ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
          }
        : {
            top: `calc(var(--sat) + ${topClearancePx}px)`,
            right: `calc(var(--sar) + ${resolvedRightPx}px)`,
            maxHeight: `calc(100dvh - var(--sat) - var(--sab) - ${topClearancePx + bottomClearancePx}px)`,
          };

  const isSepia = readerTheme === 'sepia';

  const sidebarThemeClass = isSepia
    ? 'bg-[#FDF9F0] text-[#2F2418] border-[#E4D5B7]'
    : 'bg-white dark:bg-black text-black dark:text-white border-neutral-200 dark:border-neutral-800';

  const handleSheetTouchStart = (e: React.TouchEvent) => {
    if (!isPhoneBottomSheet || isHoverPreview || e.touches.length !== 1) return;
    sheetSwipeRef.current = {
      startY: e.touches[0].clientY,
      startTime: Date.now(),
    };
  };

  const handleSheetTouchMove = (e: React.TouchEvent) => {
    if (!sheetSwipeRef.current || e.touches.length !== 1) return;
    const dy = Math.max(0, e.touches[0].clientY - sheetSwipeRef.current.startY);
    setSheetDragY(dy);
  };

  const handleSheetTouchEnd = (e: React.TouchEvent) => {
    const start = sheetSwipeRef.current;
    sheetSwipeRef.current = null;
    if (!start) return;
    const endY = e.changedTouches[0]?.clientY ?? start.startY;
    const dy = Math.max(0, endY - start.startY);
    const dt = Math.max(1, Date.now() - start.startTime);
    if (shouldDismissSheetSwipe(dy, dy / dt)) {
      setSheetDragY(0);
      onClose();
      return;
    }
    setSheetDragY(0);
  };

  return (
    <>
      {isPhoneBottomSheet && !isHoverPreview && (
        <div
          aria-hidden="true"
          onClick={onClose}
          className={`fixed inset-0 z-[54] bg-neutral-900/30 cursor-pointer ${
            presence.isExiting ? 'lector-backdrop-exit' : 'lector-backdrop-enter'
          }`}
        />
      )}
      <aside
        aria-label={labels.asideAria}
        data-hover-preview={isHoverPreview ? 'true' : undefined}
        data-presence={presence.isExiting ? 'exiting' : 'open'}
        style={asideInlineStyle}
        className={`${asidePositionClass} ${sidebarThemeClass} ${
          isHoverPreview || presence.isExiting ? 'pointer-events-none select-none' : ''
        } flex flex-col border overflow-hidden font-sans`}
      >
        {/* Top swipe drag handle on phone bottom sheet */}
        {isPhoneBottomSheet && !isHoverPreview && (
          <div
            onTouchStart={handleSheetTouchStart}
            onTouchMove={handleSheetTouchMove}
            onTouchEnd={handleSheetTouchEnd}
            onTouchCancel={() => {
              sheetSwipeRef.current = null;
              setSheetDragY(0);
            }}
            className="flex justify-center pt-2 pb-0.5 shrink-0 touch-none cursor-grab active:cursor-grabbing"
          >
            <div
              className={`w-10 h-1 rounded-full ${
                isSepia ? 'bg-[#C9B38A]' : 'bg-neutral-300 dark:bg-neutral-700'
              }`}
            />
          </div>
        )}

        {/* Clean, understated word header */}
        <div
          onTouchStart={isPhoneBottomSheet && !isHoverPreview ? handleSheetTouchStart : undefined}
          onTouchMove={isPhoneBottomSheet && !isHoverPreview ? handleSheetTouchMove : undefined}
          onTouchEnd={isPhoneBottomSheet && !isHoverPreview ? handleSheetTouchEnd : undefined}
          className={`${
            isPhoneBottomSheet && !isHoverPreview ? 'touch-none ' : ''
          }${
            isCompactLandscape
              ? 'px-3.5 pt-2.5 pb-2'
              : isPhoneBottomSheet
                ? 'px-4 pt-2 pb-3'
                : 'px-5 pt-4 pb-3.5'
          } border-b ${
            isSepia
              ? 'border-[#E8DBC0]'
              : 'border-neutral-100 dark:border-neutral-800/80'
          } shrink-0`}
        >
          <div
            className={`flex items-start justify-between gap-2 ${
              isCompactLandscape ? 'flex-wrap' : ''
            }`}
          >
            <div className="min-w-0 flex-1">
              <h3
                className={`font-display ${
                  isCompactLandscape ? 'text-base' : 'text-xl'
                } font-bold tracking-tight ${
                  isSepia ? 'text-[#2F2418]' : 'text-black dark:text-white'
                } leading-tight break-words`}
              >
                {cleanWord}
              </h3>
              <p
                className={`text-xs ${
                  isSepia
                    ? 'text-[#6B5740]'
                    : 'text-neutral-500 dark:text-neutral-400'
                } mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5`}
              >
                <span>{displayPos}</span>
                {displayLemma.toLowerCase() !== cleanWord.toLowerCase() && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>
                      {labels.baseLabel}
                      <span
                        className={`${
                          isSepia
                            ? 'text-[#2F2418]'
                            : 'text-neutral-700 dark:text-neutral-300'
                        } font-medium`}
                      >
                        {displayLemma}
                      </span>
                    </span>
                  </>
                )}
                {explanation?.translationEquivalent && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="text-sky-700 dark:text-sky-400 font-medium">
                      {labels.transPrefix}
                      {explanation.translationEquivalent}
                    </span>
                  </>
                )}
              </p>
            </div>

            {isHoverPreview ? (
              <span
                className={`shrink-0 text-[11px] font-medium ${
                  isSepia
                    ? 'text-[#7A664D]'
                    : 'text-neutral-400 dark:text-neutral-500'
                }`}
              >
                Click word to pin
              </span>
            ) : (
              <div className="flex items-center gap-1 shrink-0">
                <div
                  role="group"
                  aria-label={labels.switchAria}
                  title={labels.switchAria}
                  className={`inline-flex items-center rounded-xl p-0.5 text-[11px] font-semibold ${
                    isSepia
                      ? 'bg-[#EFE5CE]'
                      : 'bg-neutral-100 dark:bg-neutral-900'
                  }`}
                >
                  {langOptions.map((opt) => (
                    <button
                      key={opt.code}
                      type="button"
                      aria-pressed={displayLang === opt.code}
                      aria-label={opt.aria}
                      onClick={() => void loadExplanation(activeTarget, opt.code)}
                      className={`lector-press ${
                        env.layout.isTouchFriendly
                          ? 'px-2.5 min-h-[34px] inline-flex items-center justify-center'
                          : 'px-1.5 py-0.5 text-[10px]'
                      } rounded-lg cursor-pointer transition-colors ${
                        displayLang === opt.code
                          ? isSepia
                            ? 'bg-[#FDF9F0] text-[#2F2418] shadow-xs'
                            : 'bg-white dark:bg-neutral-800 text-black dark:text-white shadow-xs'
                          : isSepia
                            ? 'text-[#6B5740] hover:text-[#2F2418]'
                            : 'text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={onClose}
                  aria-label={labels.closeLabel}
                  title={labels.closeTitle}
                  className={`lector-press ${
                    env.layout.isTouchFriendly
                      ? 'min-w-[44px] min-h-[44px] inline-flex items-center justify-center'
                      : 'p-1'
                  } rounded-xl cursor-pointer transition-colors ${
                    isSepia
                      ? 'text-[#6B5740] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
                      : 'text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-900'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Definition-first body */}
        <div
          className={`${
            isCompactLandscape
              ? 'px-3.5 py-3 space-y-3'
              : isPhoneBottomSheet
                ? 'px-4 py-3.5 space-y-4'
                : 'px-5 py-4 space-y-5'
          } flex-1 min-h-0 overflow-y-auto overscroll-contain`}
        >
          {isLoading || !explanation ? (
            <div className="space-y-4 py-1" aria-busy="true" aria-live="polite">
              <span className="sr-only">{labels.fetching}</span>
              <div className="space-y-2 animate-pulse">
                <div
                  className={`h-3.5 w-full rounded ${
                    isSepia
                      ? 'bg-[#E8DBC0]'
                      : 'bg-neutral-200/70 dark:bg-neutral-800'
                  }`}
                />
                <div
                  className={`h-3.5 w-11/12 rounded ${
                    isSepia
                      ? 'bg-[#E8DBC0]'
                      : 'bg-neutral-200/70 dark:bg-neutral-800'
                  }`}
                />
                <div
                  className={`h-3.5 w-2/3 rounded ${
                    isSepia
                      ? 'bg-[#E8DBC0]'
                      : 'bg-neutral-200/70 dark:bg-neutral-800'
                  }`}
                />
              </div>
              <div
                className={`h-3 w-1/2 rounded animate-pulse ${
                  isSepia
                    ? 'bg-[#EFE5CE]'
                    : 'bg-neutral-200/50 dark:bg-neutral-800/70'
                }`}
              />
              <div
                className={`pt-3 border-t ${
                  isSepia
                    ? 'border-[#E8DBC0]'
                    : 'border-neutral-100 dark:border-neutral-800/80'
                }`}
              >
                <div
                  className={`h-10 w-full rounded-xl animate-pulse ${
                    isSepia
                      ? 'bg-[#EFE5CE]'
                      : 'bg-neutral-100 dark:bg-neutral-900'
                  }`}
                />
              </div>
            </div>
          ) : (
            <>
              {/* Primary Definition */}
              <div className="space-y-3">
                {lookupNotice && (
                  <p
                    role="status"
                    className="text-xs font-medium text-amber-800 dark:text-amber-300 bg-amber-500/10 border border-amber-500/25 rounded-lg px-2.5 py-1.5"
                  >
                    {lookupNotice}
                  </p>
                )}

                <p
                  className={`text-[17px] leading-[1.55] font-medium tracking-[-0.01em] ${
                    isSepia ? 'text-[#2F2418]' : 'text-black dark:text-white'
                  }`}
                >
                  {explanation.meaning}
                </p>

                {explanation.synonyms.length > 0 && (
                  <p
                    className={`text-xs leading-relaxed ${
                      isSepia
                        ? 'text-[#6B5740]'
                        : 'text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
                    <span
                      className={`font-medium mr-1.5 ${
                        isSepia
                          ? 'text-[#2F2418]'
                          : 'text-neutral-700 dark:text-neutral-300'
                      }`}
                    >
                      {labels.similar}
                    </span>
                    {explanation.synonyms.join(' · ')}
                  </p>
                )}

                {explanation.sourceUrl && (
                  <p
                    className={`text-[11px] ${
                      isSepia
                        ? 'text-[#6B5740]'
                        : 'text-neutral-400 dark:text-neutral-500'
                    }`}
                  >
                    <a
                      href={explanation.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center py-1 hover:text-sky-600 dark:hover:text-sky-400 underline underline-offset-2 transition-colors"
                    >
                      {explanation.sourceName
                        ? `Google · ${explanation.sourceName}`
                        : 'Verified via Google'}
                    </a>
                  </p>
                )}
              </div>

              {/* Spela upp härifrån-knapp */}
              {!isHoverPreview && (
                <div
                  className={`pt-3 border-t ${
                    isSepia
                      ? 'border-[#E8DBC0]'
                      : 'border-neutral-100 dark:border-neutral-800/80'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() =>
                      onPlayFromWord(activeTarget.paragraphId, activeTarget.wordIdx)
                    }
                    className={`lector-press w-full inline-flex items-center justify-center gap-2 px-3.5 ${
                      env.layout.isTouchFriendly ? 'min-h-[44px]' : 'py-2'
                    } rounded-xl text-xs font-medium cursor-pointer transition-colors ${
                      isSepia
                        ? 'bg-[#EFE5CE] hover:bg-[#E5D7B8] text-[#2F2418]'
                        : 'bg-neutral-100 dark:bg-neutral-900 hover:bg-neutral-200/80 dark:hover:bg-neutral-800 text-neutral-900 dark:text-neutral-100'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5 fill-current text-sky-600 dark:text-sky-400 shrink-0" />
                    <span className="truncate">{labels.playFrom}</span>
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>
    </>
  );
};
