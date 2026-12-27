import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  BookOpen,
  Check,
  Copy,
  Download,
  FileText,
  Languages,
  ListTree,
  Loader2,
  Pencil,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  HighlightAnnotation,
  PageBookmark,
  PdfOutlineItem,
  ReaderTheme,
  SavedWordEntry,
  StudyDocument,
} from '../types/study';
import { extractPdfOutline } from '../services/outlineUtils';
import { getPdfProxyForDocument } from '../services/pdfLoader';
import { useEnvironment } from '../hooks/useEnvironment';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { shouldDismissSheetSwipe } from '../services/mobileReaderUtils';

export type StudyDrawerTab = 'notes' | 'words' | 'outline' | 'bookmarks';

export interface StudyDrawerProps {
  isOpen: boolean;
  activeTab: StudyDrawerTab;
  onTabChange: (tab: StudyDrawerTab) => void;
  onClose: () => void;
  currentDocument: StudyDocument;
  currentPageNumber: number;
  readerTheme: ReaderTheme;
  highlights: HighlightAnnotation[];
  bookmarks: PageBookmark[];
  savedWords: SavedWordEntry[];
  readingTimeSlot?: React.ReactNode;
  onJumpToPage: (pageNumber: number, paragraphId?: string) => void;
  onJumpToWord: (pageNumber: number, paragraphId: string, wordIdx: number) => void;
  onUpdateHighlightNote: (id: string, note?: string) => Promise<void> | void;
  onDeleteHighlight: (id: string) => Promise<void> | void;
  onDeleteSavedWord: (id: string) => Promise<void> | void;
  onToggleBookmarkCurrentPage: () => void;
  onUpdateBookmarkLabel: (id: string, label?: string) => void;
  onDeleteBookmark: (id: string) => void;
  onExportNotesMarkdown: () => void;
  onCopyNotesMarkdown: () => void;
  onExportWordsCsv: () => void;
  onExportWordsMarkdown: () => void;
  disableEscapeClose?: boolean;
}

const outlineCache = new Map<string, PdfOutlineItem[]>();

export const StudyDrawer: React.FC<StudyDrawerProps> = ({
  isOpen,
  activeTab,
  onTabChange,
  onClose,
  currentDocument,
  currentPageNumber,
  readerTheme,
  highlights,
  bookmarks,
  savedWords,
  readingTimeSlot,
  onJumpToPage,
  onJumpToWord,
  onUpdateHighlightNote,
  onDeleteHighlight,
  onDeleteSavedWord,
  onToggleBookmarkCurrentPage,
  onUpdateBookmarkLabel,
  onDeleteBookmark,
  onExportNotesMarkdown,
  onCopyNotesMarkdown,
  onExportWordsCsv,
  onExportWordsMarkdown,
  disableEscapeClose = false,
}) => {
  const env = useEnvironment();
  const isSepia = readerTheme === 'sepia';

  const [notesFilter, setNotesFilter] = useState('');
  const [wordsFilter, setWordsFilter] = useState('');
  const [editingHighlightId, setEditingHighlightId] = useState<string | null>(
    null
  );
  const [editingNoteDraft, setEditingNoteDraft] = useState('');
  const [savingNoteId, setSavingNoteId] = useState<string | null>(null);

  const [editingBookmarkId, setEditingBookmarkId] = useState<string | null>(
    null
  );
  const [editingBookmarkDraft, setEditingBookmarkDraft] = useState('');

  const [outlineItems, setOutlineItems] = useState<PdfOutlineItem[]>([]);
  const [outlineLoading, setOutlineLoading] = useState(false);
  const [outlineLoadedKey, setOutlineLoadedKey] = useState<string | null>(null);

  const activeOutlineRef = useRef<HTMLButtonElement | null>(null);
  const [sheetDragY, setSheetDragY] = useState<number>(0);
  const sheetSwipeRef = useRef<{ startY: number; startTime: number } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSheetDragY(0);
      sheetSwipeRef.current = null;
    }
  }, [isOpen]);

  const docHighlights = useMemo(() => {
    return highlights
      .filter((h) => h.documentId === currentDocument.id)
      .slice()
      .sort((a, b) => {
        if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
        return (a.charStart ?? 0) - (b.charStart ?? 0);
      });
  }, [highlights, currentDocument.id]);

  const filteredHighlights = useMemo(() => {
    const q = notesFilter.trim().toLowerCase();
    if (!q) return docHighlights;
    return docHighlights.filter((h) => {
      const text = h.selectedText.toLowerCase();
      const note = (h.note ?? '').toLowerCase();
      const pageStr = `p. ${h.pageNumber} page ${h.pageNumber}`;
      return text.includes(q) || note.includes(q) || pageStr.includes(q);
    });
  }, [docHighlights, notesFilter]);

  const docBookmarks = useMemo(() => {
    return bookmarks
      .filter((b) => b.documentId === currentDocument.id)
      .slice()
      .sort((a, b) => a.pageNumber - b.pageNumber);
  }, [bookmarks, currentDocument.id]);

  const docWords = useMemo(() => {
    return savedWords
      .filter((w) => w.documentId === currentDocument.id)
      .slice()
      .sort((a, b) => {
        const ta = Date.parse(a.lookedUpAt || '') || 0;
        const tb = Date.parse(b.lookedUpAt || '') || 0;
        return tb - ta;
      });
  }, [savedWords, currentDocument.id]);

  const filteredWords = useMemo(() => {
    const q = wordsFilter.trim().toLowerCase();
    if (!q) return docWords;
    return docWords.filter((w) => {
      const word = w.word.toLowerCase();
      const meaning = w.meaning.toLowerCase();
      const trans = (w.translationEquivalent ?? '').toLowerCase();
      const pageStr = `p. ${w.pageNumber} page ${w.pageNumber}`;
      return word.includes(q) || meaning.includes(q) || trans.includes(q) || pageStr.includes(q);
    });
  }, [docWords, wordsFilter]);

  const docNotesCount = useMemo(
    () => docHighlights.filter((h) => Boolean(h.note?.trim())).length,
    [docHighlights]
  );

  const safeTotalPages = Math.max(1, currentDocument.pageCount || currentDocument.pages.length || 1);
  const progressPct = Math.max(
    0,
    Math.min(100, Math.round((Math.min(currentPageNumber, safeTotalPages) / safeTotalPages) * 100))
  );

  const isCurrentPageBookmarked = useMemo(
    () => docBookmarks.some((b) => b.pageNumber === currentPageNumber),
    [docBookmarks, currentPageNumber]
  );

  const outlineCacheKey = `${currentDocument.id}::${currentDocument.pages.length}`;

  // Reset transient editing/filter state when switching documents
  useEffect(() => {
    setNotesFilter('');
    setWordsFilter('');
    setEditingHighlightId(null);
    setEditingNoteDraft('');
    setEditingBookmarkId(null);
    setEditingBookmarkDraft('');
  }, [currentDocument.id]);

  // Lazily load outline when Outline tab is open
  useEffect(() => {
    if (!isOpen || activeTab !== 'outline') return;

    const cached = outlineCache.get(outlineCacheKey);
    if (cached) {
      setOutlineItems(cached);
      setOutlineLoadedKey(outlineCacheKey);
      setOutlineLoading(false);
      return;
    }

    let cancelled = false;
    setOutlineLoading(true);

    (async () => {
      try {
        const proxy = await getPdfProxyForDocument(currentDocument.id);
        const outlineProxy = proxy
          ? {
              getOutline: () => proxy.getOutline(),
              getDestination: (dest: string) => proxy.getDestination(dest),
              getPageIndex: (ref: unknown) =>
                proxy.getPageIndex(
                  ref as Parameters<typeof proxy.getPageIndex>[0]
                ),
            }
          : null;
        const items = await extractPdfOutline(outlineProxy, currentDocument);
        if (cancelled) return;
        if (items.length > 0) {
          outlineCache.set(outlineCacheKey, items);
        }
        setOutlineItems(items);
        setOutlineLoadedKey(outlineCacheKey);
      } catch (err) {
        console.warn('Could not extract PDF outline:', err);
        if (!cancelled) {
          setOutlineItems([]);
          setOutlineLoadedKey(outlineCacheKey);
        }
      } finally {
        if (!cancelled) {
          setOutlineLoading(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab, outlineCacheKey, currentDocument]);

  // Active outline item: last item whose pageNumber <= currentPageNumber
  const activeOutlineId = useMemo(() => {
    let best: PdfOutlineItem | null = null;
    for (const item of outlineItems) {
      if (item.pageNumber <= currentPageNumber) {
        if (!best || item.pageNumber >= best.pageNumber) {
          best = item;
        }
      }
    }
    return best?.id ?? null;
  }, [outlineItems, currentPageNumber]);

  useEffect(() => {
    if (!isOpen || activeTab !== 'outline' || !activeOutlineId) return;
    activeOutlineRef.current?.scrollIntoView({
      block: 'nearest',
      behavior: 'smooth',
    });
  }, [isOpen, activeTab, activeOutlineId]);

  // Capture-phase Escape handler: cancel active inline edit first, otherwise close drawer
  useEffect(() => {
    if (!isOpen || disableEscapeClose) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (editingHighlightId !== null) {
        setEditingHighlightId(null);
        setEditingNoteDraft('');
        return;
      }
      if (editingBookmarkId !== null) {
        setEditingBookmarkId(null);
        setEditingBookmarkDraft('');
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, disableEscapeClose, editingHighlightId, editingBookmarkId, onClose]);

  const presence = useAnimatedPresence(isOpen, 190);
  if (!presence.shouldRender) return null;

  const isCompactLandscape = env.layout.isCompactLandscape;
  const isPhoneBottomSheet = env.isPhone && !isCompactLandscape;
  const isTouch = env.layout.isTouchFriendly;
  const headerOffset =
    env.layout.headerHeightPx + (isCompactLandscape ? 12 : 16);
  const footerOffset =
    env.layout.footerHeightPx + (isCompactLandscape ? 12 : 16);

  const positionClass = isPhoneBottomSheet
    ? `fixed inset-x-0 bottom-0 z-[48] rounded-t-[24px] rounded-b-none shadow-2xl ${
        presence.isExiting ? 'lector-sheet-exit' : 'lector-sheet-enter'
      }`
    : isCompactLandscape
      ? `fixed z-[48] w-[min(360px,78vw)] rounded-2xl shadow-2xl ${
          presence.isExiting ? 'lector-sidebar-exit-left' : 'lector-sidebar-enter'
        }`
      : `fixed z-[48] w-[372px] max-w-[calc(100vw-1.5rem)] rounded-2xl shadow-2xl ${
          presence.isExiting ? 'lector-sidebar-exit-left' : 'lector-sidebar-enter'
        }`;

  const positionStyle: React.CSSProperties = isPhoneBottomSheet
    ? {
        paddingBottom: 'calc(var(--sab) + 0.5rem)',
        maxHeight:
          'calc(100dvh - var(--sat) - var(--env-kb-inset, 0px) - 3rem)',
        transform: sheetDragY > 0 ? `translate3d(0, ${sheetDragY}px, 0)` : undefined,
        transition: sheetSwipeRef.current ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
      }
    : isCompactLandscape
      ? {
          left: 'calc(var(--sal) + 0.5rem)',
          top: 'calc(var(--sat) + 0.5rem)',
          bottom: 'calc(var(--sab) + 0.5rem)',
        }
      : {
          left: 'calc(var(--sal) + 0.75rem)',
          top: `calc(var(--sat) + ${headerOffset}px)`,
          bottom: `calc(var(--sab) + ${footerOffset}px)`,
        };

  const handleSheetTouchStart = (e: React.TouchEvent) => {
    if (!isPhoneBottomSheet || e.touches.length !== 1) return;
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

  const surfaceClass = isSepia
    ? 'bg-[#FDF9F0] border-[#E4D5B7] text-[#2F2418]'
    : 'bg-white/97 dark:bg-neutral-950/97 border-slate-200/90 dark:border-neutral-800 text-black dark:text-white';

  const borderClass = isSepia
    ? 'border-[#E8DBC0]'
    : 'border-slate-200/80 dark:border-neutral-800/90';

  const subSurfaceClass = isSepia
    ? 'bg-[#F5ECDA]/75'
    : 'bg-slate-50/80 dark:bg-neutral-900/60';

  const mutedTextClass = isSepia
    ? 'text-[#6B5740]'
    : 'text-neutral-500 dark:text-neutral-400';

  const cardClass = isSepia
    ? 'bg-[#F8F1E2] border-[#E4D5B7] hover:border-[#D3BE95]'
    : 'bg-slate-50/80 dark:bg-neutral-900/70 border-slate-200/85 dark:border-neutral-800 hover:border-slate-300 dark:hover:border-neutral-700';

  const inputClass = isSepia
    ? 'bg-[#FDF9F0] border-[#D9C7A3] text-[#2F2418] placeholder:text-[#8B7357] focus:border-sky-600'
    : 'bg-white dark:bg-neutral-900 border-slate-300 dark:border-neutral-700 text-black dark:text-white placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:border-sky-500';

  const outlineSource =
    outlineItems.length > 0 ? outlineItems[0].source : null;

  const handleSaveHighlightNote = async (id: string) => {
    setSavingNoteId(id);
    try {
      const trimmed = editingNoteDraft.trim();
      await onUpdateHighlightNote(id, trimmed || undefined);
      setEditingHighlightId(null);
      setEditingNoteDraft('');
    } finally {
      setSavingNoteId(null);
    }
  };

  const handleSaveBookmarkLabel = (id: string) => {
    const trimmed = editingBookmarkDraft.trim();
    onUpdateBookmarkLabel(id, trimmed || undefined);
    setEditingBookmarkId(null);
    setEditingBookmarkDraft('');
  };

  const tabs: Array<{
    id: StudyDrawerTab;
    label: string;
    icon: React.ReactNode;
    badge?: number;
  }> = [
    {
      id: 'notes',
      label: 'Notes',
      icon: <FileText className="w-3.5 h-3.5 shrink-0" />,
      badge: docHighlights.length,
    },
    {
      id: 'words',
      label: 'Words',
      icon: <Languages className="w-3.5 h-3.5 shrink-0" />,
      badge: docWords.length,
    },
    {
      id: 'outline',
      label: 'Outline',
      icon: <ListTree className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      id: 'bookmarks',
      label: 'Marks',
      icon: <Bookmark className="w-3.5 h-3.5 shrink-0" />,
      badge: docBookmarks.length,
    },
  ];

  const smallIconBtnCls = isTouch
    ? 'min-w-[38px] min-h-[38px] inline-flex items-center justify-center'
    : 'p-1.5';

  return (
    <>
      {(isPhoneBottomSheet || isCompactLandscape) && (
        <div
          aria-hidden="true"
          onClick={onClose}
          className={`fixed inset-0 z-[47] bg-neutral-900/40 cursor-pointer ${
            presence.isExiting ? 'lector-backdrop-exit' : 'lector-backdrop-enter'
          }`}
        />
      )}
      <aside
        role="region"
        aria-label="Study drawer"
        data-presence={presence.isExiting ? 'exiting' : 'open'}
        style={positionStyle}
        className={`${positionClass} ${surfaceClass} ${
          presence.isExiting ? 'pointer-events-none' : ''
        } backdrop-blur-xl border flex flex-col overflow-hidden font-sans`}
      >
        {/* Top swipe drag handle on phone bottom sheet */}
        {isPhoneBottomSheet && (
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

        {/* Header */}
        <div
          onTouchStart={isPhoneBottomSheet ? handleSheetTouchStart : undefined}
          onTouchMove={isPhoneBottomSheet ? handleSheetTouchMove : undefined}
          onTouchEnd={isPhoneBottomSheet ? handleSheetTouchEnd : undefined}
          className={`px-3.5 ${isPhoneBottomSheet ? 'pt-1.5' : 'pt-3'} pb-2.5 border-b ${borderClass} ${subSurfaceClass} shrink-0 space-y-2.5`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <BookOpen className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <h2 className="font-display text-sm font-bold tracking-tight truncate">
                Study Panel
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close study drawer"
              title="Close (Esc)"
              className={`lector-press ${
                isTouch
                  ? 'min-w-[44px] min-h-[44px] inline-flex items-center justify-center'
                  : 'p-1.5'
              } rounded-xl transition-colors cursor-pointer shrink-0 ${
                isSepia
                  ? 'text-[#6B5740] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
                  : 'text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-neutral-800'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Compact Reading Summary */}
          <div
            className={`rounded-xl border px-2.5 py-2 space-y-1.5 ${
              isSepia
                ? 'bg-[#FDF9F0]/90 border-[#E4D5B7]'
                : 'bg-white/80 dark:bg-neutral-900/75 border-slate-200/80 dark:border-neutral-800'
            }`}
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="font-semibold font-mono-num">
                Page {Math.min(currentPageNumber, safeTotalPages)}/{safeTotalPages}{' '}
                <span className={`font-normal ${mutedTextClass}`}>
                  ({progressPct}%)
                </span>
              </span>
              {readingTimeSlot && <div className="shrink-0">{readingTimeSlot}</div>}
            </div>
            <div
              className={`h-1 rounded-full overflow-hidden ${
                isSepia ? 'bg-[#E4D5B7]/80' : 'bg-slate-200/80 dark:bg-neutral-800'
              }`}
              aria-hidden="true"
            >
              <div
                className="h-full w-full origin-left bg-sky-600 dark:bg-sky-400 transition-transform duration-300 ease-out"
                style={{ transform: `scaleX(${Math.max(0.02, progressPct / 100)})` }}
              />
            </div>
            <div className="grid grid-cols-4 gap-1 pt-0.5 text-center">
              {[
                { label: 'Highlights', value: docHighlights.length },
                { label: 'Notes', value: docNotesCount },
                { label: 'Marks', value: docBookmarks.length },
                { label: 'Words', value: docWords.length },
              ].map((stat) => (
                <div key={stat.label} className="min-w-0">
                  <div className="text-[11px] font-bold font-mono-num leading-tight">
                    {stat.value}
                  </div>
                  <div className={`text-[9px] truncate ${mutedTextClass}`}>
                    {stat.label}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Tab Bar with sliding GPU pill indicator */}
          <div
            role="tablist"
            aria-label="Study drawer sections"
            className={`relative grid grid-cols-4 gap-1 p-1 rounded-xl ${
              isSepia ? 'bg-[#EFE5CE]' : 'bg-slate-200/70 dark:bg-neutral-900'
            }`}
          >
            <div
              aria-hidden="true"
              style={{
                transform: `translate3d(${Math.max(0, tabs.findIndex((t) => t.id === activeTab)) * 100}%, 0, 0)`,
              }}
              className={`lector-segment-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/4)] rounded-lg shadow-xs ${
                isSepia ? 'bg-[#FDF9F0]' : 'bg-white dark:bg-neutral-800'
              }`}
            />
            {tabs.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => onTabChange(tab.id)}
                  className={`lector-press relative z-10 inline-flex items-center justify-center gap-1 px-1 ${
                    isTouch ? 'min-h-[40px]' : 'py-1.5'
                  } rounded-lg text-[10.5px] font-semibold transition-colors cursor-pointer min-w-0 ${
                    active
                      ? isSepia
                        ? 'text-[#2F2418]'
                        : 'text-black dark:text-white'
                      : isSepia
                        ? 'text-[#6B5740] hover:text-[#2F2418]'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-black dark:hover:text-white'
                  }`}
                >
                  {tab.icon}
                  <span className="truncate">{tab.label}</span>
                  {typeof tab.badge === 'number' && tab.badge > 0 && (
                    <span
                      className={`hidden sm:inline-flex px-1 py-0.5 rounded-full text-[9px] font-mono leading-none shrink-0 ${
                        active
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                          : isSepia
                            ? 'bg-[#E3D4B6] text-[#5B4935]'
                            : 'bg-slate-300/60 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200'
                      }`}
                    >
                      {tab.badge > 99 ? '99+' : tab.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Content */}
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
          {activeTab === 'notes' && (
            <>
              {/* Optional filter when > 4 highlights */}
              {docHighlights.length > 4 && (
                <div className={`px-3.5 py-2 border-b ${borderClass} shrink-0`}>
                  <div className="relative">
                    <Search
                      className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${mutedTextClass}`}
                    />
                    <input
                      type="text"
                      value={notesFilter}
                      onChange={(e) => setNotesFilter(e.target.value)}
                      placeholder="Filter highlights or notes…"
                      aria-label="Filter highlights or notes"
                      className={`w-full pl-8 pr-9 py-1.5 rounded-lg border ${
                        isTouch ? 'text-base sm:text-xs min-h-[40px]' : 'text-xs'
                      } outline-none transition-colors ${inputClass}`}
                    />
                    {notesFilter && (
                      <button
                        type="button"
                        onClick={() => setNotesFilter('')}
                        aria-label="Clear filter"
                        className={`lector-press ${
                          isTouch
                            ? 'min-w-[36px] min-h-[36px] inline-flex items-center justify-center right-0.5'
                            : 'p-0.5 right-2'
                        } rounded absolute top-1/2 -translate-y-1/2 cursor-pointer ${mutedTextClass} hover:opacity-80`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Highlights list */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-3 space-y-2.5">
                {docHighlights.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <FileText
                      className={`w-8 h-8 mx-auto opacity-40 ${mutedTextClass}`}
                    />
                    <p className="text-xs font-semibold">No highlights or notes yet</p>
                    <p className={`text-[11px] leading-relaxed ${mutedTextClass}`}>
                      This tab gathers every yellow underline and margin note for
                      this PDF. Select text or turn on Underline mode to save your
                      first passage.
                    </p>
                  </div>
                ) : filteredHighlights.length === 0 ? (
                  <div className="py-8 text-center space-y-1">
                    <p className="text-xs font-medium">No matching notes</p>
                    <p className={`text-[11px] ${mutedTextClass}`}>
                      Try a different search term.
                    </p>
                  </div>
                ) : (
                  filteredHighlights.map((h) => {
                    const isEditing = editingHighlightId === h.id;
                    const cleanQuote = h.selectedText
                      .replace(/\s+/g, ' ')
                      .trim();
                    return (
                      <div
                        key={h.id}
                        className={`rounded-xl border p-2.5 space-y-2 transition-colors ${cardClass}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToPage(h.pageNumber, h.paragraphId)
                            }
                            className="lector-press-subtle text-left flex-1 min-w-0 cursor-pointer group rounded-lg"
                          >
                            <div className="flex items-center gap-1.5 mb-1">
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-amber-400/25 text-amber-900 dark:text-amber-200">
                                p. {h.pageNumber}
                              </span>
                            </div>
                            <p className="text-xs leading-relaxed line-clamp-4">
                              <span
                                className={
                                  isSepia
                                    ? 'underline decoration-amber-600/80 decoration-2 underline-offset-2'
                                    : 'underline decoration-amber-400 decoration-2 underline-offset-2'
                                }
                              >
                                {cleanQuote}
                              </span>
                            </p>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label="Edit note"
                              title="Edit note"
                              onClick={() => {
                                setEditingHighlightId(h.id);
                                setEditingNoteDraft(h.note ?? '');
                              }}
                              className={`lector-press ${smallIconBtnCls} rounded-lg transition-colors cursor-pointer ${
                                isSepia
                                  ? 'text-[#6B5740] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
                                  : 'text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-neutral-800'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Delete highlight"
                              title="Delete highlight"
                              onClick={() => void onDeleteHighlight(h.id)}
                              className={`lector-press ${smallIconBtnCls} rounded-lg text-neutral-500 hover:text-rose-600 dark:text-neutral-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditing ? (
                          <div className="space-y-2 pt-1">
                            <textarea
                              value={editingNoteDraft}
                              onChange={(e) =>
                                setEditingNoteDraft(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setEditingHighlightId(null);
                                  setEditingNoteDraft('');
                                }
                              }}
                              rows={3}
                              autoFocus
                              placeholder="Write a margin note…"
                              aria-label="Margin note"
                              className={`w-full px-2.5 py-2 rounded-lg border ${
                                isTouch ? 'text-base sm:text-xs resize-none' : 'text-xs resize-y'
                              } outline-none ${inputClass}`}
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingHighlightId(null);
                                  setEditingNoteDraft('');
                                }}
                                className={`lector-press px-3 ${
                                  isTouch ? 'min-h-[38px] text-xs' : 'py-1 text-[11px]'
                                } rounded-lg font-medium cursor-pointer transition-colors ${
                                  isSepia
                                    ? 'text-[#6B5740] hover:bg-[#EFE5CE]'
                                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-slate-200/70 dark:hover:bg-neutral-800'
                                }`}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={savingNoteId === h.id}
                                onClick={() => void handleSaveHighlightNote(h.id)}
                                className={`lector-press inline-flex items-center gap-1 px-3 ${
                                  isTouch ? 'min-h-[38px] text-xs' : 'py-1 text-[11px]'
                                } rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold cursor-pointer disabled:opacity-60 transition-colors`}
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Save</span>
                              </button>
                            </div>
                          </div>
                        ) : h.note?.trim() ? (
                          <p
                            className={`text-[11px] leading-relaxed pl-2 border-l-2 border-sky-500/50 ${
                              isSepia
                                ? 'text-[#4D3D2B]'
                                : 'text-neutral-700 dark:text-neutral-300'
                            }`}
                          >
                            {h.note}
                          </p>
                        ) : null}
                      </div>
                    );
                  })
                )}
              </div>

              {/* Action strip */}
              <div
                className={`px-3.5 py-2.5 border-t ${borderClass} ${subSurfaceClass} flex items-center gap-2 shrink-0`}
              >
                <button
                  type="button"
                  onClick={onExportNotesMarkdown}
                  className={`lector-press flex-1 inline-flex items-center justify-center gap-1.5 px-3 ${
                    isTouch ? 'min-h-[42px]' : 'py-1.5'
                  } rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors cursor-pointer`}
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Export (.md)</span>
                </button>
                <button
                  type="button"
                  onClick={onCopyNotesMarkdown}
                  className={`lector-press inline-flex items-center justify-center gap-1.5 px-3.5 ${
                    isTouch ? 'min-h-[42px]' : 'py-1.5'
                  } rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                    isSepia
                      ? 'bg-[#FDF9F0] hover:bg-[#EFE5CE] border-[#D9C7A3] text-[#2F2418]'
                      : 'bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 border-slate-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100'
                  }`}
                >
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                  <span>Copy</span>
                </button>
              </div>
            </>
          )}

          {activeTab === 'words' && (
            <>
              {docWords.length > 4 && (
                <div className={`px-3.5 py-2 border-b ${borderClass} shrink-0`}>
                  <div className="relative">
                    <Search
                      className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${mutedTextClass}`}
                    />
                    <input
                      type="text"
                      value={wordsFilter}
                      onChange={(e) => setWordsFilter(e.target.value)}
                      placeholder="Filter looked-up words…"
                      aria-label="Filter looked-up words"
                      className={`w-full pl-8 pr-9 py-1.5 rounded-lg border ${
                        isTouch ? 'text-base sm:text-xs min-h-[40px]' : 'text-xs'
                      } outline-none transition-colors ${inputClass}`}
                    />
                    {wordsFilter && (
                      <button
                        type="button"
                        onClick={() => setWordsFilter('')}
                        aria-label="Clear word filter"
                        className={`lector-press ${
                          isTouch
                            ? 'min-w-[36px] min-h-[36px] inline-flex items-center justify-center right-0.5'
                            : 'p-0.5 right-2'
                        } rounded absolute top-1/2 -translate-y-1/2 cursor-pointer ${mutedTextClass} hover:opacity-80`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-3 space-y-2.5">
                {docWords.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <Languages
                      className={`w-8 h-8 mx-auto opacity-40 ${mutedTextClass}`}
                    />
                    <p className="text-xs font-semibold">No saved words yet</p>
                    <p className={`text-[11px] leading-relaxed ${mutedTextClass}`}>
                      Every word you look up in the encyclopedia (by hovering with
                      a mouse, pressing and holding, or tapping) is collected here
                      for this document.
                    </p>
                  </div>
                ) : filteredWords.length === 0 ? (
                  <div className="py-8 text-center space-y-1">
                    <p className="text-xs font-medium">No matching words</p>
                    <p className={`text-[11px] ${mutedTextClass}`}>
                      Try a different search term.
                    </p>
                  </div>
                ) : (
                  filteredWords.map((w) => {
                    const showTranslation =
                      Boolean(w.translationEquivalent) &&
                      w.translationEquivalent!.toLowerCase() !== w.word.toLowerCase();
                    return (
                      <div
                        key={w.id}
                        className={`rounded-xl border p-2.5 space-y-1.5 transition-colors ${cardClass}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToWord(w.pageNumber, w.paragraphId, w.wordIdx)
                            }
                            className="lector-press-subtle text-left flex-1 min-w-0 cursor-pointer rounded-lg space-y-1"
                          >
                            <div className="flex items-center flex-wrap gap-1.5">
                              <span className="font-display text-xs font-bold leading-snug break-words">
                                {w.word}
                              </span>
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-sky-500/15 text-sky-800 dark:text-sky-300">
                                p. {w.pageNumber}
                              </span>
                              {w.partOfSpeech && (
                                <span className={`text-[10px] ${mutedTextClass}`}>
                                  {w.partOfSpeech}
                                </span>
                              )}
                            </div>
                            {showTranslation && (
                              <p className="text-[11px] font-medium text-sky-700 dark:text-sky-400">
                                tr: {w.translationEquivalent}
                              </p>
                            )}
                            <p
                              className={`text-[11px] leading-relaxed line-clamp-3 ${
                                isSepia
                                  ? 'text-[#4D3D2B]'
                                  : 'text-neutral-700 dark:text-neutral-300'
                              }`}
                            >
                              {w.meaning}
                            </p>
                          </button>

                          <button
                            type="button"
                            aria-label={`Delete saved word ${w.word}`}
                            title="Delete word"
                            onClick={() => void onDeleteSavedWord(w.id)}
                            className={`lector-press ${smallIconBtnCls} rounded-lg text-neutral-500 hover:text-rose-600 dark:text-neutral-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div
                className={`px-3.5 py-2.5 border-t ${borderClass} ${subSurfaceClass} flex items-center gap-2 shrink-0`}
              >
                <button
                  type="button"
                  disabled={docWords.length === 0}
                  onClick={onExportWordsCsv}
                  className={`lector-press flex-1 inline-flex items-center justify-center gap-1.5 px-3 ${
                    isTouch ? 'min-h-[42px]' : 'py-1.5'
                  } rounded-xl bg-sky-600 hover:bg-sky-700 disabled:opacity-45 disabled:pointer-events-none text-white text-xs font-semibold transition-colors cursor-pointer`}
                >
                  <Download className="w-3.5 h-3.5 shrink-0" />
                  <span>Export (.csv)</span>
                </button>
                <button
                  type="button"
                  disabled={docWords.length === 0}
                  onClick={onExportWordsMarkdown}
                  className={`lector-press inline-flex items-center justify-center gap-1.5 px-3.5 ${
                    isTouch ? 'min-h-[42px]' : 'py-1.5'
                  } rounded-xl border text-xs font-medium disabled:opacity-45 disabled:pointer-events-none transition-colors cursor-pointer ${
                    isSepia
                      ? 'bg-[#FDF9F0] hover:bg-[#EFE5CE] border-[#D9C7A3] text-[#2F2418]'
                      : 'bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 border-slate-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5 shrink-0" />
                  <span>.md</span>
                </button>
              </div>
            </>
          )}

          {activeTab === 'outline' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {outlineSource && (
                <div
                  className={`px-3.5 py-2 border-b ${borderClass} flex items-center justify-between shrink-0`}
                >
                  <span
                    className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-semibold uppercase tracking-wide ${
                      outlineSource === 'pdf-outline'
                        ? 'bg-sky-500/12 text-sky-700 dark:text-sky-300'
                        : 'bg-amber-500/15 text-amber-800 dark:text-amber-300'
                    }`}
                  >
                    {outlineSource === 'pdf-outline'
                      ? 'PDF Outline'
                      : 'Detected Headings'}
                  </span>
                  <span className={`text-[10px] font-mono ${mutedTextClass}`}>
                    {outlineItems.length}{' '}
                    {outlineItems.length === 1 ? 'section' : 'sections'}
                  </span>
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-2.5 py-2.5 space-y-0.5">
                {outlineLoading || outlineLoadedKey !== outlineCacheKey ? (
                  <div
                    className="py-10 flex flex-col items-center justify-center gap-2"
                    aria-busy="true"
                  >
                    <Loader2 className="w-5 h-5 animate-spin text-sky-600 dark:text-sky-400" />
                    <p className={`text-xs ${mutedTextClass}`}>
                      Loading document outline…
                    </p>
                  </div>
                ) : outlineItems.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <ListTree
                      className={`w-8 h-8 mx-auto opacity-40 ${mutedTextClass}`}
                    />
                    <p className="text-xs font-semibold">No outline found</p>
                    <p className={`text-[11px] leading-relaxed ${mutedTextClass}`}>
                      Chapters and headings from the PDF appear here so you can
                      jump around fast. This file has no embedded table of
                      contents or detected headings.
                    </p>
                  </div>
                ) : (
                  outlineItems.map((item) => {
                    const isActive = item.id === activeOutlineId;
                    const indentPx = Math.min(Math.max(item.level, 0), 4) * 14;
                    return (
                      <button
                        key={item.id}
                        ref={isActive ? activeOutlineRef : undefined}
                        type="button"
                        onClick={() =>
                          onJumpToPage(item.pageNumber, item.paragraphId)
                        }
                        style={{ paddingLeft: `${10 + indentPx}px` }}
                        className={`lector-press-subtle w-full pr-2.5 ${
                          isTouch ? 'min-h-[42px] py-2.5' : 'py-2'
                        } rounded-xl flex items-start justify-between gap-2 text-left text-xs transition-colors cursor-pointer ${
                          isActive
                            ? isSepia
                              ? 'bg-[#EFE5CE] text-[#2F2418] font-semibold'
                              : 'bg-sky-500/12 dark:bg-sky-400/15 text-sky-900 dark:text-sky-200 font-semibold'
                            : isSepia
                              ? 'text-[#3A2E21] hover:bg-[#F5ECDA]'
                              : 'text-neutral-800 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-900'
                        }`}
                      >
                        <span className="leading-snug break-words min-w-0 flex-1">
                          {item.title}
                        </span>
                        <span
                          className={`text-[10px] font-mono shrink-0 mt-0.5 ${
                            isActive
                              ? 'text-sky-700 dark:text-sky-300'
                              : mutedTextClass
                          }`}
                        >
                          p. {item.pageNumber}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          )}

          {activeTab === 'bookmarks' && (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              {/* 1-tap toggle for current page */}
              <div className={`px-3.5 py-3 border-b ${borderClass} shrink-0`}>
                <button
                  type="button"
                  onClick={onToggleBookmarkCurrentPage}
                  className={`lector-press w-full inline-flex items-center justify-center gap-2 px-3 ${
                    isTouch ? 'min-h-[44px]' : 'py-2'
                  } rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    isCurrentPageBookmarked
                      ? 'bg-amber-500/18 hover:bg-amber-500/25 text-amber-900 dark:text-amber-200 border border-amber-500/35'
                      : 'bg-sky-600 hover:bg-sky-700 text-white'
                  }`}
                >
                  <Bookmark
                    className={`w-3.5 h-3.5 shrink-0 ${
                      isCurrentPageBookmarked ? 'fill-current' : ''
                    }`}
                  />
                  <span>
                    {isCurrentPageBookmarked
                      ? `Bookmarked Page ${currentPageNumber} — Remove`
                      : `Bookmark Page ${currentPageNumber}`}
                  </span>
                </button>
              </div>

              {/* Bookmarks list */}
              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-3.5 py-3 space-y-2">
                {docBookmarks.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <Bookmark
                      className={`w-8 h-8 mx-auto opacity-40 ${mutedTextClass}`}
                    />
                    <p className="text-xs font-semibold">No bookmarks yet</p>
                    <p className={`text-[11px] leading-relaxed ${mutedTextClass}`}>
                      Use the button above or the toolbar bookmark icon to save
                      important pages and jump straight back to them.
                    </p>
                  </div>
                ) : (
                  docBookmarks.map((b) => {
                    const isEditing = editingBookmarkId === b.id;
                    const isCurrent = b.pageNumber === currentPageNumber;
                    const displayTitle =
                      b.label?.trim() ||
                      b.snippet?.trim() ||
                      `Page ${b.pageNumber}`;

                    return (
                      <div
                        key={b.id}
                        className={`rounded-xl border p-2.5 space-y-2 transition-colors ${cardClass} ${
                          isCurrent
                            ? isSepia
                              ? 'ring-1 ring-amber-600/40'
                              : 'ring-1 ring-sky-500/40'
                            : ''
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => onJumpToPage(b.pageNumber)}
                            className="lector-press-subtle flex-1 min-w-0 text-left cursor-pointer space-y-1 rounded-lg"
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex items-center px-1.5 py-0.5 rounded-md text-[10px] font-mono font-semibold bg-sky-500/15 text-sky-800 dark:text-sky-300">
                                p. {b.pageNumber}
                              </span>
                              {isCurrent && (
                                <span
                                  className={`text-[10px] font-medium ${mutedTextClass}`}
                                >
                                  Current
                                </span>
                              )}
                            </div>
                            <p className="text-xs leading-snug break-words line-clamp-2">
                              {displayTitle}
                            </p>
                          </button>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              aria-label="Edit bookmark label"
                              title="Edit label"
                              onClick={() => {
                                setEditingBookmarkId(b.id);
                                setEditingBookmarkDraft(b.label ?? '');
                              }}
                              className={`lector-press ${smallIconBtnCls} rounded-lg transition-colors cursor-pointer ${
                                isSepia
                                  ? 'text-[#6B5740] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
                                  : 'text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-neutral-800'
                              }`}
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label="Delete bookmark"
                              title="Delete bookmark"
                              onClick={() => onDeleteBookmark(b.id)}
                              className={`lector-press ${smallIconBtnCls} rounded-lg text-neutral-500 hover:text-rose-600 dark:text-neutral-400 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isEditing && (
                          <div className="space-y-2 pt-1">
                            <input
                              type="text"
                              value={editingBookmarkDraft}
                              onChange={(e) =>
                                setEditingBookmarkDraft(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === 'Escape') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  setEditingBookmarkId(null);
                                  setEditingBookmarkDraft('');
                                } else if (e.key === 'Enter') {
                                  e.preventDefault();
                                  handleSaveBookmarkLabel(b.id);
                                }
                              }}
                              autoFocus
                              placeholder="Custom bookmark label…"
                              aria-label="Bookmark label"
                              className={`w-full px-2.5 py-1.5 rounded-lg border ${
                                isTouch ? 'text-base sm:text-xs min-h-[40px]' : 'text-xs'
                              } outline-none ${inputClass}`}
                            />
                            <div className="flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingBookmarkId(null);
                                  setEditingBookmarkDraft('');
                                }}
                                className={`lector-press px-3 ${
                                  isTouch ? 'min-h-[38px] text-xs' : 'py-1 text-[11px]'
                                } rounded-lg font-medium cursor-pointer transition-colors ${
                                  isSepia
                                    ? 'text-[#6B5740] hover:bg-[#EFE5CE]'
                                    : 'text-neutral-600 dark:text-neutral-300 hover:bg-slate-200/70 dark:hover:bg-neutral-800'
                                }`}
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                onClick={() => handleSaveBookmarkLabel(b.id)}
                                className={`lector-press inline-flex items-center gap-1 px-3 ${
                                  isTouch ? 'min-h-[38px] text-xs' : 'py-1 text-[11px]'
                                } rounded-lg bg-sky-600 hover:bg-sky-700 text-white font-semibold cursor-pointer transition-colors`}
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>Save</span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
};
