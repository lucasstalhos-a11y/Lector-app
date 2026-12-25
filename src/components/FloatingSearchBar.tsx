import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Search, X, ChevronUp, ChevronDown } from 'lucide-react';
import {
  StudyDocument,
  HighlightAnnotation,
  ReaderTheme,
  SearchMatchType,
  SearchResult,
} from '../types/study';
import {
  findDocumentOccurrences,
  executeAdvancedSearch,
} from '../services/searchEngine';
import { useEnvironment } from '../hooks/useEnvironment';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';

export interface FloatingSearchBarProps {
  isOpen: boolean;
  onClose: () => void;
  currentDocument: StudyDocument;
  documents?: StudyDocument[];
  highlights?: HighlightAnnotation[];
  readerTheme?: ReaderTheme;
  onNavigateToResult: (result: SearchResult, rawQuery: string) => void;
  onClearSearch: () => void;
  focusRequestSeq?: number;
}

function buildSnippet(source: string, matchIndex: number, matchLength: number): string {
  const start = Math.max(0, matchIndex - 45);
  const end = Math.min(source.length, matchIndex + matchLength + 65);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < source.length ? '…' : '';
  return `${prefix}${source.slice(start, end).trim()}${suffix}`;
}

function getMatchTypeBadgeLabel(matchType: SearchMatchType): string {
  switch (matchType) {
    case 'annotation':
      return 'Note';
    case 'ocr':
      return 'OCR';
    case 'metadata':
      return 'Title';
    default:
      return 'Text';
  }
}

export const FloatingSearchBar: React.FC<FloatingSearchBarProps> = ({
  isOpen,
  onClose,
  currentDocument,
  documents,
  highlights,
  readerTheme,
  onNavigateToResult,
  onClearSearch,
  focusRequestSeq,
}) => {
  const env = useEnvironment();
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [searchAllDocs, setSearchAllDocs] = useState(false);
  const [currentIndex, setCurrentIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const activeOptionRef = useRef<HTMLButtonElement | null>(null);
  const hasNavigatedRef = useRef<boolean>(false);

  const onNavigateRef = useRef(onNavigateToResult);
  onNavigateRef.current = onNavigateToResult;

  const onClearRef = useRef(onClearSearch);
  onClearRef.current = onClearSearch;

  const prevNavKeyRef = useRef<{
    isOpen: boolean;
    query: string;
    docId: string;
    searchAll: boolean;
  }>({
    isOpen: false,
    query: '',
    docId: currentDocument.id,
    searchAll: false,
  });
  const pendingCrossDocIdRef = useRef<string | null>(null);

  const canSearchAllDocs = (documents?.length ?? 1) > 1;
  const effectiveSearchAll = canSearchAllDocs && searchAllDocs;
  const isSepia = readerTheme === 'sepia';

  // Debounce query updates (~120ms); clear immediately when emptied
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
    }, 120);
    return () => clearTimeout(timer);
  }, [query]);

  const results = useMemo<SearchResult[]>(() => {
    if (!isOpen || debouncedQuery.length < 1) return [];

    if (effectiveSearchAll) {
      return executeAdvancedSearch(
        documents || [currentDocument],
        highlights || [],
        {
          query: debouncedQuery,
          fuzzyMode: debouncedQuery.length >= 3,
          maxDistance: 1,
          scope: 'all',
          currentDocumentId: currentDocument.id,
          fileNameFilter: '',
          dateRange: 'all',
          includeText: true,
          includeOcr: true,
          includeMetadata: true,
          includeAnnotations: true,
        }
      ).slice(0, 80);
    }

    // Current PDF mode: sequential paragraph matches + OCR-only pages + margin notes
    const paragraphMatches = findDocumentOccurrences(
      currentDocument,
      debouncedQuery
    );
    const pagesWithParagraphMatch = new Set<number>(
      paragraphMatches.map((r) => r.pageNumber)
    );
    const lowerQuery = debouncedQuery.toLowerCase();

    const extraMatches: SearchResult[] = [];

    for (const page of currentDocument.pages) {
      if (pagesWithParagraphMatch.has(page.pageNumber) || !page.ocrText) {
        continue;
      }
      const matchIdx = page.ocrText.toLowerCase().indexOf(lowerQuery);
      if (matchIdx === -1) continue;
      extraMatches.push({
        id: `ocr-${currentDocument.id}-p${page.pageNumber}`,
        documentId: currentDocument.id,
        documentTitle: currentDocument.title,
        fileName: currentDocument.fileName,
        addedAt: currentDocument.addedAt,
        pageNumber: page.pageNumber,
        matchType: 'ocr',
        snippet: buildSnippet(page.ocrText, matchIdx, debouncedQuery.length),
        matchedTerm: page.ocrText.slice(matchIdx, matchIdx + debouncedQuery.length),
        score: 70,
      });
    }

    if (highlights && highlights.length > 0) {
      for (const h of highlights) {
        if (h.documentId !== currentDocument.id || !h.note) continue;
        const matchIdx = h.note.toLowerCase().indexOf(lowerQuery);
        if (matchIdx === -1) continue;
        extraMatches.push({
          id: `note-${h.id}`,
          documentId: currentDocument.id,
          documentTitle: currentDocument.title,
          fileName: currentDocument.fileName,
          addedAt: currentDocument.addedAt,
          pageNumber: h.pageNumber,
          paragraphId: h.paragraphId,
          matchType: 'annotation',
          snippet: buildSnippet(h.note, matchIdx, debouncedQuery.length),
          matchedTerm: h.note.slice(matchIdx, matchIdx + debouncedQuery.length),
          score: 90,
        });
      }
    }

    return [...paragraphMatches, ...extraMatches];
  }, [
    isOpen,
    debouncedQuery,
    currentDocument,
    documents,
    highlights,
    effectiveSearchAll,
  ]);

  const safeIndex =
    results.length > 0 ? Math.min(currentIndex, results.length - 1) : 0;

  const currentIndexRef = useRef<number>(0);
  currentIndexRef.current = currentIndex;

  // Focus input when opened
  useEffect(() => {
    if (!isOpen) return;
    const t = setTimeout(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    }, 40);
    return () => clearTimeout(t);
  }, [isOpen]);

  // Refocus and select input when parent explicitly requests focus (e.g. Ctrl/Cmd+F while open)
  useEffect(() => {
    if (!isOpen || !focusRequestSeq) return;
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [isOpen, focusRequestSeq]);

  // Scroll active All-PDFs option into view when safeIndex changes
  useEffect(() => {
    if (!isOpen || !effectiveSearchAll || results.length === 0) return;
    activeOptionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [isOpen, effectiveSearchAll, safeIndex, results.length]);

  // Synchronize currentIndex and navigation with exhaustive deps without
  // resetting to 0 when stepping or when background page OCR updates results.
  useEffect(() => {
    const prev = prevNavKeyRef.current;

    if (!isOpen) {
      pendingCrossDocIdRef.current = null;
      hasNavigatedRef.current = false;
      prevNavKeyRef.current = {
        isOpen: false,
        query: debouncedQuery,
        docId: currentDocument.id,
        searchAll: effectiveSearchAll,
      };
      return;
    }

    const justOpened = !prev.isOpen;
    const queryChanged = prev.query !== debouncedQuery;
    const docChanged = prev.docId !== currentDocument.id;
    const modeChanged = prev.searchAll !== effectiveSearchAll;

    prevNavKeyRef.current = {
      isOpen: true,
      query: debouncedQuery,
      docId: currentDocument.id,
      searchAll: effectiveSearchAll,
    };

    if (docChanged && pendingCrossDocIdRef.current === currentDocument.id) {
      pendingCrossDocIdRef.current = null;
      if (!queryChanged && !modeChanged && !justOpened) {
        if (results.length === 0) {
          setCurrentIndex(0);
        } else {
          setCurrentIndex((idx) => Math.min(idx, results.length - 1));
        }
        return;
      }
    }

    if (justOpened) {
      if (debouncedQuery.length >= 1 && results.length > 0) {
        const clamped = Math.min(currentIndexRef.current, results.length - 1);
        setCurrentIndex(clamped);
        const target = results[clamped];
        if (target.documentId === currentDocument.id) {
          hasNavigatedRef.current = true;
          onNavigateRef.current(target, debouncedQuery);
        } else {
          hasNavigatedRef.current = false;
        }
      } else {
        hasNavigatedRef.current = false;
      }
      return;
    }

    if (queryChanged || docChanged || modeChanged) {
      setCurrentIndex(0);
      if (debouncedQuery.length < 1 || results.length === 0) {
        hasNavigatedRef.current = false;
        onClearRef.current();
        return;
      }
      const first = results[0];
      if (!effectiveSearchAll || first.documentId === currentDocument.id) {
        hasNavigatedRef.current = true;
        onNavigateRef.current(first, debouncedQuery);
      } else {
        hasNavigatedRef.current = false;
      }
      return;
    }

    // Only results/pages changed: clamp safely without interrupting user stepping
    if (results.length === 0) {
      setCurrentIndex(0);
    } else {
      setCurrentIndex((idx) => (idx >= results.length ? results.length - 1 : idx));
    }
  }, [
    isOpen,
    debouncedQuery,
    currentDocument.id,
    currentDocument.pages,
    effectiveSearchAll,
    results,
  ]);

  useEffect(() => {
    if (!isOpen) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => window.removeEventListener('keydown', handleGlobalKeyDown);
  }, [isOpen, onClose]);

  const navigateToIndex = (index: number) => {
    if (results.length === 0) return;
    const clamped = Math.max(0, Math.min(index, results.length - 1));
    const item = results[clamped];
    setCurrentIndex(clamped);
    hasNavigatedRef.current = true;
    if (effectiveSearchAll && item.documentId !== currentDocument.id) {
      pendingCrossDocIdRef.current = item.documentId;
    }
    onNavigateRef.current(item, debouncedQuery);
  };

  const handleNext = () => {
    if (results.length === 0) return;
    navigateToIndex((safeIndex + 1) % results.length);
  };

  const handlePrev = () => {
    if (results.length === 0) return;
    navigateToIndex((safeIndex - 1 + results.length) % results.length);
  };

  const handleClearQuery = () => {
    setQuery('');
    setDebouncedQuery('');
    setCurrentIndex(0);
    pendingCrossDocIdRef.current = null;
    hasNavigatedRef.current = false;
    onClearRef.current();
    inputRef.current?.focus();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!hasNavigatedRef.current && results.length > 0) {
        navigateToIndex(safeIndex);
      } else if (e.shiftKey) {
        handlePrev();
      } else {
        handleNext();
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      handleNext();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      handlePrev();
    }
  };

  const presence = useAnimatedPresence(isOpen, 160);
  if (!presence.shouldRender) return null;

  const activeResult = results.length > 0 ? results[safeIndex] : null;
  const isNarrowMobile = env.isPhone || env.width < 640;

  const topOffsetPx =
    env.layout.headerHeightPx + (env.layout.isCompactLandscape ? 12 : 18);
  const touchBtnCls = env.layout.isTouchFriendly
    ? 'min-w-[40px] min-h-[40px] inline-flex items-center justify-center'
    : 'p-1 inline-flex items-center justify-center';

  const cardSurfaceCls = isSepia
    ? 'bg-[#FDF9F0]/95 border border-[#E4D5B7] text-[#2F2418] shadow-xl backdrop-blur-md'
    : 'liquid-glass-bar text-black dark:text-white';
  const dividerBorderCls = isSepia
    ? 'border-[#E4D5B7]'
    : 'border-slate-900/12 dark:border-white/15';
  const mutedTextCls = isSepia
    ? 'text-[#6B5A45]'
    : 'text-neutral-600 dark:text-neutral-300';
  const hoverBtnCls = isSepia
    ? 'text-[#4B3B2A] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
    : 'text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-slate-900/[0.08] dark:hover:bg-white/12';

  const showSnippetStrip =
    !effectiveSearchAll &&
    activeResult !== null &&
    (activeResult.matchType === 'annotation' || activeResult.matchType === 'ocr');

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label={effectiveSearchAll ? 'Find in all PDFs' : 'Find in PDF'}
      data-presence={presence.isExiting ? 'exiting' : 'open'}
      style={{
        top: `calc(var(--sat) + ${topOffsetPx}px)`,
        left: 'var(--sal)',
        right: 'var(--sar)',
      }}
      className={`pointer-events-none fixed z-[45] flex justify-center px-3 ${
        presence.isExiting ? 'lector-popover-exit' : 'lector-popover-enter'
      }`}
    >
      <div
        className={`${
          presence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'
        } w-full max-w-md rounded-2xl overflow-hidden ${cardSurfaceCls}`}
      >
        <div
          className={`flex items-center ${
            isNarrowMobile ? 'gap-1.5 px-3 py-1.5' : 'gap-2 px-3 py-2'
          }`}
        >
          <Search
            className={`w-4 h-4 shrink-0 ${
              isSepia ? 'text-[#8C5E2A]' : 'text-sky-600 dark:text-sky-400'
            }`}
            aria-hidden="true"
          />
          <div className="flex-1 min-w-0 flex items-center gap-1">
            <input
              ref={inputRef}
              type="search"
              inputMode="search"
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              aria-label={
                effectiveSearchAll
                  ? 'Find word or phrase across all PDFs'
                  : 'Find word or phrase in PDF'
              }
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder={
                effectiveSearchAll
                  ? 'Search all PDFs…'
                  : isNarrowMobile
                    ? 'Find word in PDF…'
                    : 'Find word in PDF (Enter / ↓ next, ↑ previous)…'
              }
              className={`flex-1 min-w-0 bg-transparent ${
                isNarrowMobile ? 'text-base py-1' : 'text-sm sm:text-xs'
              } font-medium focus:outline-none ${
                isSepia
                  ? 'text-[#2F2418] placeholder-[#8A765D]'
                  : 'text-neutral-900 dark:text-white placeholder-neutral-500 dark:placeholder-neutral-400'
              }`}
            />
            {query.length > 0 && (
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleClearQuery}
                aria-label="Clear search query"
                title="Clear"
                className={`lector-press ${
                  env.layout.isTouchFriendly
                    ? 'min-w-[36px] min-h-[36px] inline-flex items-center justify-center'
                    : 'p-0.5'
                } rounded-full shrink-0 transition-colors cursor-pointer ${
                  isSepia
                    ? 'text-[#7A664E] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
                    : 'text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-100 hover:bg-slate-900/[0.08] dark:hover:bg-white/12'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {!isNarrowMobile && canSearchAllDocs && (
            <button
              type="button"
              aria-pressed={effectiveSearchAll}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setSearchAllDocs((v) => !v)}
              title="Toggle searching across all PDFs"
              className={`lector-press shrink-0 px-2.5 ${
                env.layout.isTouchFriendly ? 'min-h-[34px] text-[11px]' : 'py-0.5 text-[10px]'
              } rounded-full font-semibold border transition-colors cursor-pointer ${
                effectiveSearchAll
                  ? isSepia
                    ? 'bg-[#8C5E2A] border-[#8C5E2A] text-[#FDF9F0]'
                    : 'bg-sky-600 border-sky-600 text-white'
                  : isSepia
                    ? 'bg-[#F5ECD8] border-[#DFCFAF] text-[#5C4A36] hover:bg-[#EDE0C4]'
                    : 'bg-slate-900/[0.05] dark:bg-white/10 border-slate-900/12 dark:border-white/15 text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/10 dark:hover:bg-white/15'
              }`}
            >
              All PDFs
            </button>
          )}

          {!isNarrowMobile && debouncedQuery.length >= 1 && (
            <div
              aria-live="polite"
              className={`flex items-center gap-1.5 shrink-0 text-[11px] font-mono-num pl-1.5 border-l ${dividerBorderCls} ${mutedTextCls}`}
            >
              {results.length > 0 ? (
                <>
                  <span
                    className={`font-semibold ${
                      isSepia
                        ? 'text-[#7A4E1E]'
                        : 'text-sky-700 dark:text-sky-300'
                    }`}
                  >
                    {safeIndex + 1}/{results.length}
                  </span>
                  {activeResult && (
                    <span
                      className={`text-[10px] px-1.5 py-0.5 rounded ${
                        isSepia
                          ? 'bg-[#EFE5CE] text-[#4B3B2A]'
                          : 'bg-slate-900/[0.06] dark:bg-white/10 text-neutral-700 dark:text-neutral-300'
                      }`}
                    >
                      p.{activeResult.pageNumber}
                    </span>
                  )}
                </>
              ) : (
                <span className="text-rose-600 dark:text-rose-400 font-medium">
                  0 matches
                </span>
              )}
            </div>
          )}

          {!isNarrowMobile && (
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                disabled={results.length === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handlePrev}
                aria-label="Previous word match"
                title="Previous match (Shift + Enter or ↑)"
                className={`lector-press ${touchBtnCls} rounded-lg disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer ${hoverBtnCls}`}
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={results.length === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleNext}
                aria-label="Next word match"
                title="Next match (Enter or ↓)"
                className={`lector-press ${touchBtnCls} rounded-lg disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer ${hoverBtnCls}`}
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            title="Close search (Esc)"
            className={`lector-press ${
              isNarrowMobile || env.layout.isTouchFriendly
                ? 'min-w-[44px] min-h-[44px] inline-flex items-center justify-center'
                : touchBtnCls
            } rounded-xl transition-colors cursor-pointer shrink-0 ${hoverBtnCls}`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Dedicated spacious mobile controls row (All PDFs toggle, match count + page, Prev/Next) */}
        {isNarrowMobile && (canSearchAllDocs || debouncedQuery.length >= 1) && (
          <div
            className={`flex items-center justify-between gap-2 px-3 py-1.5 border-t ${dividerBorderCls}`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {canSearchAllDocs && (
                <button
                  type="button"
                  aria-pressed={effectiveSearchAll}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => setSearchAllDocs((v) => !v)}
                  title="Toggle searching across all PDFs"
                  className={`lector-press shrink-0 px-3 min-h-[36px] rounded-full text-xs font-semibold border transition-colors cursor-pointer ${
                    effectiveSearchAll
                      ? isSepia
                        ? 'bg-[#8C5E2A] border-[#8C5E2A] text-[#FDF9F0]'
                        : 'bg-sky-600 border-sky-600 text-white'
                      : isSepia
                        ? 'bg-[#F5ECD8] border-[#DFCFAF] text-[#5C4A36]'
                        : 'bg-slate-900/[0.05] dark:bg-white/10 border-slate-900/12 dark:border-white/15 text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  All PDFs
                </button>
              )}

              {debouncedQuery.length >= 1 && (
                <div
                  aria-live="polite"
                  className={`flex items-center gap-1.5 min-w-0 text-xs font-mono-num ${mutedTextCls}`}
                >
                  {results.length > 0 ? (
                    <>
                      <span
                        className={`font-semibold ${
                          isSepia
                            ? 'text-[#7A4E1E]'
                            : 'text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        {safeIndex + 1}/{results.length}
                      </span>
                      {activeResult && (
                        <span
                          className={`text-[11px] px-1.5 py-0.5 rounded ${
                            isSepia
                              ? 'bg-[#EFE5CE] text-[#4B3B2A]'
                              : 'bg-slate-900/[0.06] dark:bg-white/10 text-neutral-700 dark:text-neutral-300'
                          }`}
                        >
                          p.{activeResult.pageNumber}
                        </span>
                      )}
                    </>
                  ) : (
                    <span className="text-rose-600 dark:text-rose-400 font-medium">
                      0 matches
                    </span>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={results.length === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handlePrev}
                aria-label="Previous word match"
                className={`lector-press min-w-[42px] min-h-[38px] inline-flex items-center justify-center rounded-xl disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer ${hoverBtnCls}`}
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={results.length === 0}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleNext}
                aria-label="Next word match"
                className={`lector-press min-w-[42px] min-h-[38px] inline-flex items-center justify-center rounded-xl disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer ${hoverBtnCls}`}
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {showSnippetStrip && activeResult && (
          <div
            className={`px-3 py-1.5 border-t text-[11px] ${
              isNarrowMobile ? 'line-clamp-2' : 'truncate'
            } ${dividerBorderCls} ${
              isSepia
                ? 'bg-[#F5ECD8]/80 text-[#4B3B2A]'
                : 'bg-slate-900/[0.03] dark:bg-white/[0.05] text-neutral-700 dark:text-neutral-200'
            }`}
          >
            <span
              className={`font-semibold ${
                isSepia ? 'text-[#7A4E1E]' : 'text-sky-700 dark:text-sky-300'
              }`}
            >
              {activeResult.matchType === 'annotation' ? 'Note' : 'OCR'} · p.
              {activeResult.pageNumber}:
            </span>{' '}
            <span>{activeResult.snippet}</span>
          </div>
        )}

        {effectiveSearchAll && debouncedQuery.length >= 1 && results.length > 0 && (
          <div
            role="listbox"
            aria-label="Search results across all PDFs"
            style={{
              maxHeight:
                'min(42dvh, calc(100dvh - var(--sat) - var(--sab) - var(--env-kb-inset, 0px) - 9.5rem))',
            }}
            className={`overflow-y-auto overscroll-contain border-t divide-y ${dividerBorderCls} ${
              isSepia ? 'divide-[#E4D5B7]/70' : 'divide-slate-900/10 dark:divide-white/10'
            }`}
          >
            {results.map((item, idx) => {
              const isActive = idx === safeIndex;
              const badgeLabel = getMatchTypeBadgeLabel(item.matchType);
              return (
                <button
                  key={item.id}
                  ref={isActive ? activeOptionRef : null}
                  type="button"
                  role="option"
                  aria-selected={isActive}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => navigateToIndex(idx)}
                  className={`lector-press-subtle w-full text-left px-3 py-2 transition-colors cursor-pointer ${
                    isActive
                      ? isSepia
                        ? 'bg-[#F0E2C4]'
                        : 'bg-sky-500/15 dark:bg-sky-400/20'
                      : isSepia
                        ? 'hover:bg-[#F6EEDB]'
                        : 'hover:bg-slate-900/[0.04] dark:hover:bg-white/[0.06]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className={`text-[11px] font-semibold truncate flex-1 ${
                        isSepia
                          ? 'text-[#2F2418]'
                          : 'text-neutral-900 dark:text-white'
                      }`}
                    >
                      {item.documentTitle}
                    </span>
                    <span
                      className={`shrink-0 text-[10px] font-mono-num px-1.5 py-0.5 rounded ${
                        isSepia
                          ? 'bg-[#E9DAC0] text-[#4B3B2A]'
                          : 'bg-slate-900/[0.06] dark:bg-white/10 text-neutral-700 dark:text-neutral-200'
                      }`}
                    >
                      p. {item.pageNumber}
                    </span>
                    <span
                      className={`shrink-0 text-[9px] font-semibold uppercase tracking-wide px-1.5 py-0.5 rounded ${
                        item.matchType === 'annotation'
                          ? isSepia
                            ? 'bg-amber-200/80 text-amber-950'
                            : 'bg-amber-200/70 dark:bg-amber-400/25 text-amber-900 dark:text-amber-200'
                          : item.matchType === 'ocr'
                            ? isSepia
                              ? 'bg-emerald-200/70 text-emerald-950'
                              : 'bg-emerald-200/60 dark:bg-emerald-400/20 text-emerald-900 dark:text-emerald-200'
                            : isSepia
                              ? 'bg-[#EFE5CE] text-[#6B5A45]'
                              : 'bg-slate-900/[0.07] dark:bg-white/12 text-neutral-600 dark:text-neutral-300'
                      }`}
                    >
                      {badgeLabel}
                    </span>
                  </div>
                  <p
                    className={`mt-0.5 text-[11px] line-clamp-2 ${mutedTextCls}`}
                  >
                    {item.snippet}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
