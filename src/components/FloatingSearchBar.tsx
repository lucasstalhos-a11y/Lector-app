import React, { useState, useEffect, useRef, useMemo } from 'react';
import { Search, X, ChevronUp, ChevronDown } from 'lucide-react';
import { StudyDocument, SearchResult } from '../types/study';
import { findDocumentOccurrences } from '../services/searchEngine';
import { useEnvironment } from '../hooks/useEnvironment';

interface FloatingSearchBarProps {
  isOpen: boolean;
  onClose: () => void;
  currentDocument: StudyDocument;
  onNavigateToResult: (result: SearchResult, rawQuery: string) => void;
  onClearSearch: () => void;
}

export const FloatingSearchBar: React.FC<FloatingSearchBarProps> = ({
  isOpen,
  onClose,
  currentDocument,
  onNavigateToResult,
  onClearSearch,
}) => {
  const env = useEnvironment();
  const [query, setQuery] = useState('');
  const [currentIndex, setCurrentIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const onNavigateRef = useRef(onNavigateToResult);
  onNavigateRef.current = onNavigateToResult;

  const onClearRef = useRef(onClearSearch);
  onClearRef.current = onClearSearch;

  const trimmedQuery = query.trim();

  const results = useMemo(() => {
    if (!isOpen || trimmedQuery.length < 1) return [];
    return findDocumentOccurrences(currentDocument, trimmedQuery);
  }, [isOpen, currentDocument, trimmedQuery]);

  // Focus input when opened, and jump to current match if query already exists
  useEffect(() => {
    if (isOpen) {
      const t = setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 40);
      if (results.length > 0) {
        const safeIdx = Math.min(currentIndex, results.length - 1);
        onNavigateRef.current(results[safeIdx], trimmedQuery);
      }
      return () => clearTimeout(t);
    }
  }, [isOpen]);

  // Reset to match 1 ONLY when the search query text or active document ID changes
  useEffect(() => {
    if (!isOpen) return;
    setCurrentIndex(0);
    if (trimmedQuery.length < 1 || results.length === 0) {
      onClearRef.current();
      return;
    }
    onNavigateRef.current(results[0], trimmedQuery);
  }, [trimmedQuery, currentDocument.id]);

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

  const handleNext = () => {
    if (results.length === 0) return;
    const next = (currentIndex + 1) % results.length;
    setCurrentIndex(next);
    onNavigateRef.current(results[next], trimmedQuery);
  };

  const handlePrev = () => {
    if (results.length === 0) return;
    const prev = (currentIndex - 1 + results.length) % results.length;
    setCurrentIndex(prev);
    onNavigateRef.current(results[prev], trimmedQuery);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (e.shiftKey) {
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

  if (!isOpen) return null;

  const activeResult =
    results.length > 0
      ? results[Math.min(currentIndex, results.length - 1)]
      : null;

  const topOffsetPx = env.layout.headerHeightPx + (env.layout.isCompactLandscape ? 12 : 20);
  const touchBtnCls = env.layout.isTouchFriendly ? 'p-2' : 'p-1';

  return (
    <div
      ref={containerRef}
      role="dialog"
      aria-label="Find in PDF"
      style={{
        top: `calc(env(safe-area-inset-top, 0px) + ${topOffsetPx}px)`,
        left: 'env(safe-area-inset-left, 0px)',
        right: 'env(safe-area-inset-right, 0px)',
      }}
      className="pointer-events-none fixed z-[45] flex justify-center px-3 animate-in fade-in zoom-in-95 duration-150"
    >
      <div className="pointer-events-auto liquid-glass-bar w-full max-w-md rounded-2xl overflow-hidden text-black dark:text-white">
        <div className="flex items-center gap-2 px-3 py-2">
          <Search
            className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            aria-label="Find word or phrase in PDF"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={
              env.isPhone
                ? 'Find word in PDF…'
                : 'Find word in PDF (Enter / ↓ next, ↑ previous)…'
            }
            className="flex-1 min-w-0 bg-transparent text-sm sm:text-xs font-medium text-neutral-900 dark:text-white placeholder-neutral-500 dark:placeholder-neutral-400 focus:outline-none"
          />

          {trimmedQuery.length >= 1 && (
            <div
              aria-live="polite"
              className="flex items-center gap-1.5 shrink-0 text-[11px] font-mono-num text-neutral-600 dark:text-neutral-300 pl-1.5 border-l border-slate-900/12 dark:border-white/15"
            >
              {results.length > 0 ? (
                <>
                  <span className="font-semibold text-sky-700 dark:text-sky-300">
                    {Math.min(currentIndex + 1, results.length)}/{results.length}
                  </span>
                  {activeResult && (
                    <span className="hidden sm:inline text-[10px] px-1.5 py-0.5 rounded bg-slate-900/[0.06] dark:bg-white/10 text-neutral-700 dark:text-neutral-300">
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

          <div className="flex items-center gap-0.5 shrink-0">
            <button
              type="button"
              disabled={results.length === 0}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handlePrev}
              aria-label="Previous word match"
              title="Previous match (Shift + Enter or ↑)"
              className={`${touchBtnCls} rounded-lg text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-slate-900/[0.08] dark:hover:bg-white/12 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer`}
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
              className={`${touchBtnCls} rounded-lg text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-slate-900/[0.08] dark:hover:bg-white/12 disabled:opacity-30 disabled:pointer-events-none transition-colors cursor-pointer`}
            >
              <ChevronDown className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close search"
            title="Close search (Esc)"
            className={`${touchBtnCls} rounded-lg text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-slate-900/[0.08] dark:hover:bg-white/12 transition-colors cursor-pointer shrink-0`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
