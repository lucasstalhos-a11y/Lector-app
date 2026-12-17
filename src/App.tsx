import { useState, useEffect, useCallback, useRef, useMemo, memo } from 'react';
import {
  BookOpen,
  Upload,
  Underline,
  ZoomIn,
  Minus,
  Plus,
  Sun,
  Moon,
  Trash2,
  Folder,
  FolderPlus,
  FolderOpen,
  ChevronDown,
  Search,
  X,
  Maximize2,
  Keyboard,
  Clock,
  WifiOff,
  SlidersHorizontal,
  FileDown,
} from 'lucide-react';
import {
  StudyDocument,
  StudyPage,
  HighlightAnnotation,
  ReaderTheme,
  SearchResult,
  ActiveSearchTarget,
  SupportedDocLang,
} from './types/study';
import {
  INITIAL_DOCUMENTS,
  INITIAL_HIGHLIGHTS,
} from './data/demoDocuments';
import {
  initializeStudyDatabase,
  saveDocumentToDb,
  deleteDocumentFromDb,
  saveHighlightToDb,
  deleteHighlightFromDb,
} from './services/db';
import {
  CURRENT_PDF_LAYOUT_VERSION,
  parseUploadedPdfFile,
  reextractStoredPdfLayout,
  getDocumentThumbnail,
  evictDocumentThumbnail,
} from './services/pdfLoader';
import { PDFReaderPane } from './components/PDFReaderPane';
import { FloatingSearchBar } from './components/FloatingSearchBar';
import { ShortcutsOverviewDialog } from './components/ShortcutsOverviewDialog';
import {
  snapZoomLevel,
  stepZoomLevel,
  ZOOM_SNAP_TARGETS,
  MIN_ZOOM,
  MAX_ZOOM,
} from './services/sliderUtils';
import {
  formatSessionReadingMinutes,
  formatSessionReadingTooltip,
} from './services/readingTimer';
import { PWAInstallButton } from './components/PWAInstallButton';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useEnvironment } from './hooks/useEnvironment';
import {
  registerAndroidBackButtonHandler,
  setNativeImmersiveFullscreen,
  syncAndroidStatusBar,
  syncBrowserFullscreen,
} from './services/androidNative';
import {
  buildStudyNotesMarkdown,
  downloadMarkdownFile,
} from './services/localExport';
import { ttsEngine } from './services/ttsEngine';

const FALLBACK_EMPTY_PAGE: StudyPage = {
  pageNumber: 1,
  title: 'Untitled Page',
  paragraphs: [
    {
      id: 'fallback-p1',
      text: 'No readable content was found on this page.',
    },
  ],
};

const readingSecondsStore: Record<string, number> = {};
const readingSecondsListeners = new Set<() => void>();

interface SessionReadingTimerProps {
  docId: string;
  docTitle: string;
  variant?: 'desktop' | 'compact';
}

const SessionReadingTimer = memo(function SessionReadingTimer({
  docId,
  docTitle,
  variant = 'desktop',
}: SessionReadingTimerProps) {
  const [seconds, setSeconds] = useState<number>(
    () => readingSecondsStore[docId] ?? 0
  );

  useEffect(() => {
    setSeconds(readingSecondsStore[docId] ?? 0);
    const sync = () => {
      const next = readingSecondsStore[docId] ?? 0;
      setSeconds((prev) => (prev === next ? prev : next));
    };
    readingSecondsListeners.add(sync);
    return () => {
      readingSecondsListeners.delete(sync);
    };
  }, [docId]);

  if (variant === 'compact') {
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-mono-num text-neutral-500 dark:text-neutral-400">
        <Clock className="w-3 h-3" />
        {formatSessionReadingMinutes(seconds)}
      </span>
    );
  }

  return (
    <div
      title={`Reading time this session for "${docTitle}": ${formatSessionReadingTooltip(seconds)}`}
      aria-label={`Session reading time: ${formatSessionReadingMinutes(seconds)}`}
      className="hidden xl:inline-flex items-center gap-1 px-1.5 py-1.5 rounded-xl text-xs font-mono-num font-medium text-neutral-600 dark:text-neutral-300 select-none shrink-0"
    >
      <Clock className="w-3.5 h-3.5 opacity-80 shrink-0" />
      <span>{formatSessionReadingMinutes(seconds)}</span>
    </div>
  );
});

export default function App() {
  const [documents, setDocuments] = useState<StudyDocument[]>(INITIAL_DOCUMENTS);
  const [currentDocId, setCurrentDocId] = useState<string>(() => {
    try {
      return (
        localStorage.getItem('studielasare_current_doc_id') ||
        INITIAL_DOCUMENTS[0].id
      );
    } catch {
      return INITIAL_DOCUMENTS[0].id;
    }
  });
  const [currentPageNumber, setCurrentPageNumber] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('studielasare_current_page'));
      return Number.isFinite(saved) && saved >= 1 ? saved : 1;
    } catch {
      return 1;
    }
  });
  const [highlights, setHighlights] =
    useState<HighlightAnnotation[]>(INITIAL_HIGHLIGHTS);

  const [readerTheme, setReaderTheme] = useState<ReaderTheme>(() => {
    try {
      const saved = localStorage.getItem('studielasare_theme');
      if (saved === 'light' || saved === 'sepia' || saved === 'dark') {
        return saved;
      }
    } catch {}
    return 'light';
  });

  const [zoom, setZoom] = useState<number>(100);
  const [underlineMode, setUnderlineMode] = useState<boolean>(false);
  const [isSearchBarOpen, setIsSearchBarOpen] = useState<boolean>(false);
  const [isDocMenuOpen, setIsDocMenuOpen] = useState<boolean>(false);
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState<boolean>(false);
  const [isDraggingFile, setIsDraggingFile] = useState<boolean>(false);
  const dragDepthRef = useRef<number>(0);

  // Folder management
  const [folders, setFolders] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem('studielasare_user_folders');
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });
  const [newFolderName, setNewFolderName] = useState('');
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [movingDocId, setMovingDocId] = useState<string | null>(null);
  const [confirmDeleteDocId, setConfirmDeleteDocId] = useState<string | null>(
    null
  );

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [activeSearchTarget, setActiveSearchTarget] =
    useState<ActiveSearchTarget | null>(null);
  const [pageJumpRequest, setPageJumpRequest] = useState<{
    pageNumber: number;
    seq: number;
  } | null>(null);

  const [isImmersiveMode, setIsImmersiveMode] = useState<boolean>(false);
  const [isOverviewOpen, setIsOverviewOpen] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const docMenuRef = useRef<HTMLDivElement | null>(null);

  const showToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    setToastMessage(msg);
    toastTimerRef.current = setTimeout(() => {
      setToastMessage((prev) => (prev === msg ? null : prev));
      toastTimerRef.current = null;
    }, 3500);
  }, []);

  useEffect(() => {
    ttsEngine.wakeUpRemoteVoiceServer();
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    initializeStudyDatabase()
      .then((data) => {
        if (cancelled) return;
        if (data.documents.length > 0) {
          setDocuments(data.documents);
          setCurrentDocId((prevId) =>
            data.documents.some((d) => d.id === prevId)
              ? prevId
              : data.documents[0].id
          );

          // Automatically upgrade any already-uploaded PDFs in IndexedDB to the latest
          // 2-page reading-order & corner page-number layout engine without re-uploading.
          const stalePdfs = data.documents.filter(
            (d) =>
              d.courseCode === 'PDF' &&
              d.layoutEngineVersion !== CURRENT_PDF_LAYOUT_VERSION
          );
          if (stalePdfs.length > 0) {
            void (async () => {
              for (const staleDoc of stalePdfs) {
                if (cancelled) break;
                const upgraded = await reextractStoredPdfLayout(staleDoc);
                if (upgraded && !cancelled) {
                  setDocuments((prev) =>
                    prev.map((d) => (d.id === upgraded.id ? upgraded : d))
                  );
                }
              }
            })();
          }
        }
        setHighlights(data.highlights);
      })
      .catch((err) => {
        console.error('IndexedDB init error:', err);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = readerTheme;
    const themeBg =
      readerTheme === 'dark'
        ? '#000000'
        : readerTheme === 'sepia'
          ? '#F4EEDC'
          : '#FFFFFF';
    if (readerTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    root.style.backgroundColor = themeBg;
    if (document.body) {
      document.body.style.backgroundColor = themeBg;
    }
    const themeColorMeta = document.querySelector<HTMLMetaElement>(
      'meta[name="theme-color"]'
    );
    if (themeColorMeta) {
      themeColorMeta.content = themeBg;
    }
    try {
      localStorage.setItem('studielasare_theme', readerTheme);
    } catch {}
    void syncAndroidStatusBar(readerTheme);
  }, [readerTheme]);

  useEffect(() => {
    try {
      localStorage.setItem('studielasare_current_doc_id', currentDocId);
      localStorage.setItem(
        'studielasare_current_page',
        String(currentPageNumber)
      );
    } catch {}
  }, [currentDocId, currentPageNumber]);

  useEffect(() => {
    try {
      localStorage.setItem('studielasare_user_folders', JSON.stringify(folders));
    } catch {}
  }, [folders]);

  const isOnline = useOnlineStatus();
  const env = useEnvironment();
  const isCompactLandscape = env.layout.isCompactLandscape;
  const isPhoneBar = env.isPhone || isCompactLandscape;

  useEffect(() => {
    if (!isPhoneBar && isToolsMenuOpen) {
      setIsToolsMenuOpen(false);
    }
  }, [isPhoneBar, isToolsMenuOpen]);

  const isReaderMenusDimmed =
    isImmersiveMode &&
    !isDocMenuOpen &&
    !isToolsMenuOpen &&
    !isSearchBarOpen &&
    !isOverviewOpen;

  useEffect(() => {
    void setNativeImmersiveFullscreen(isImmersiveMode);
    if (!isImmersiveMode) {
      void syncBrowserFullscreen(false);
    }
  }, [isImmersiveMode]);

  const backStateRef = useRef({
    isOverviewOpen: false,
    isToolsMenuOpen: false,
    isDocMenuOpen: false,
    isSearchBarOpen: false,
    isImmersiveMode: false,
  });
  backStateRef.current = {
    isOverviewOpen,
    isToolsMenuOpen,
    isDocMenuOpen,
    isSearchBarOpen,
    isImmersiveMode,
  };

  useEffect(() => {
    return registerAndroidBackButtonHandler(() => {
      const s = backStateRef.current;
      if (s.isOverviewOpen) {
        setIsOverviewOpen(false);
        return true;
      }
      if (s.isToolsMenuOpen) {
        setIsToolsMenuOpen(false);
        return true;
      }
      if (s.isDocMenuOpen) {
        setIsDocMenuOpen(false);
        setMovingDocId(null);
        setConfirmDeleteDocId(null);
        setIsCreatingFolder(false);
        return true;
      }
      if (s.isSearchBarOpen) {
        setIsSearchBarOpen(false);
        setActiveSearchTarget(null);
        return true;
      }
      if (s.isImmersiveMode) {
        setIsImmersiveMode(false);
        return true;
      }
      return false;
    });
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') {
          e.preventDefault();
          setZoom((prev) => stepZoomLevel(prev, 1));
          return;
        }
        if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          setZoom((prev) => stepZoomLevel(prev, -1));
          return;
        }
        if (e.key === '0' || e.code === 'Numpad0') {
          e.preventDefault();
          setZoom(100);
          return;
        }
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsImmersiveMode(false);
        setIsOverviewOpen(false);
        setIsToolsMenuOpen(false);
        setIsDocMenuOpen(false);
        setIsSearchBarOpen((prev) => {
          if (prev) setActiveSearchTarget(null);
          return !prev;
        });
      } else if (e.key === '?' && !e.metaKey && !e.ctrlKey && !e.altKey) {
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
        e.preventDefault();
        setIsImmersiveMode(false);
        setIsToolsMenuOpen(false);
        setIsDocMenuOpen(false);
        setIsSearchBarOpen(false);
        setActiveSearchTarget(null);
        setIsOverviewOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setIsDocMenuOpen(false);
        setIsToolsMenuOpen(false);
        setMovingDocId(null);
        setConfirmDeleteDocId(null);
        setIsCreatingFolder(false);
        setIsOverviewOpen(false);
        if (!isSearchBarOpen) {
          setIsImmersiveMode(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isSearchBarOpen]);

  const currentDocument = useMemo(() => {
    return (
      documents.find((d) => d.id === currentDocId) ||
      documents[0] ||
      INITIAL_DOCUMENTS[0]
    );
  }, [documents, currentDocId]);

  useEffect(() => {
    const activeId = currentDocument.id;
    const tick = () => {
      if (
        typeof document !== 'undefined' &&
        document.visibilityState === 'hidden'
      ) {
        return;
      }
      readingSecondsStore[activeId] = (readingSecondsStore[activeId] ?? 0) + 1;
      readingSecondsListeners.forEach((listener) => listener());
    };
    const intervalId = window.setInterval(tick, 1000);
    return () => window.clearInterval(intervalId);
  }, [currentDocument.id]);

  const currentPage = useMemo(() => {
    return (
      currentDocument.pages.find((p) => p.pageNumber === currentPageNumber) ||
      currentDocument.pages[0] ||
      FALLBACK_EMPTY_PAGE
    );
  }, [currentDocument, currentPageNumber]);

  const allFolderList = useMemo(() => {
    const set = new Set<string>();
    folders.forEach((f) => set.add(f));
    documents.forEach((d) => {
      if (
        d.folderName &&
        d.folderName !== 'Klinisk fysiologi' &&
        d.folderName !== 'Maskininlärning'
      ) {
        set.add(d.folderName);
      }
    });
    return Array.from(set);
  }, [folders, documents]);

  const handleSelectDocument = (docId: string) => {
    setCurrentDocId(docId);
    setCurrentPageNumber(1);
    setPageJumpRequest((prev) => ({ pageNumber: 1, seq: (prev?.seq ?? 0) + 1 }));
    setActiveSearchTarget(null);
    setIsDocMenuOpen(false);
  };

  const handleUploadPdf = async (file: File) => {
    showToast(`Loading "${file.name}" into local workspace…`);
    try {
      const newDoc = await parseUploadedPdfFile(file);
      await saveDocumentToDb(newDoc);
      setDocuments((prev) => [newDoc, ...prev]);
      setCurrentDocId(newDoc.id);
      setCurrentPageNumber(1);
      setPageJumpRequest((prev) => ({ pageNumber: 1, seq: (prev?.seq ?? 0) + 1 }));
      const langNameMap: Record<string, string> = {
        'sv-SE': 'Swedish',
        'it-IT': 'Italian',
        'es-ES': 'Spanish',
        'en-US': 'English',
      };
      const langName = langNameMap[newDoc.detectedLang || 'en-US'] || 'English';
      showToast(
        `"${newDoc.title}" (${newDoc.pageCount} pages, ${langName}) added!`
      );
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Upload failed';
      showToast(msg);
    }
  };

  const handleExportNotesMarkdown = useCallback(() => {
    const markdown = buildStudyNotesMarkdown(currentDocument, highlights);
    downloadMarkdownFile(`${currentDocument.title}-notes.md`, markdown);
    showToast(`Exported notes for "${currentDocument.title}" as Markdown.`);
  }, [currentDocument, highlights, showToast]);

  const handleDeleteDocument = async (docId: string) => {
    if (documents.length <= 1) {
      showToast('At least one document must remain in your library.');
      return;
    }
    const toDelete = documents.find((d) => d.id === docId);
    await deleteDocumentFromDb(docId);
    evictDocumentThumbnail(docId);

    const updated = documents.filter((d) => d.id !== docId);
    setDocuments(updated);
    setHighlights((prev) => prev.filter((h) => h.documentId !== docId));

    if (currentDocId === docId && updated.length > 0) {
      setCurrentDocId(updated[0].id);
      setCurrentPageNumber(1);
    }
    setConfirmDeleteDocId(null);
    showToast(`"${toDelete?.title || 'Document'}" deleted.`);
  };

  const handleCreateFolder = () => {
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    if (folders.includes(trimmed)) {
      showToast(`Folder "${trimmed}" already exists.`);
      return;
    }
    setFolders((prev) => [...prev, trimmed]);
    setNewFolderName('');
    setIsCreatingFolder(false);
    showToast(`Folder "${trimmed}" created.`);
  };

  const handleDeleteFolder = (folderName: string) => {
    setFolders((prev) => prev.filter((f) => f !== folderName));
    setDocuments((prev) =>
      prev.map((d) =>
        d.folderName === folderName ? { ...d, folderName: undefined } : d
      )
    );
    showToast(`Folder "${folderName}" removed.`);
  };

  const handleUpdateDocumentFolder = async (
    docId: string,
    folderName?: string
  ) => {
    const doc = documents.find((d) => d.id === docId);
    if (!doc) return;
    const updatedDoc: StudyDocument = {
      ...doc,
      folderName: folderName ? folderName.trim() : undefined,
    };
    await saveDocumentToDb(updatedDoc);
    setDocuments((prev) =>
      prev.map((d) => (d.id === docId ? updatedDoc : d))
    );
    setMovingDocId(null);
    showToast(
      folderName
        ? `"${doc.title}" moved to "${folderName}".`
        : `"${doc.title}" removed from folder.`
    );
  };

  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;

  const handleSelectPage = useCallback((p: number) => {
    setCurrentPageNumber(p);
  }, []);

  const handleToggleUnderlineMode = useCallback(() => {
    setUnderlineMode((v) => !v);
  }, []);

  const handleExitFocusDimmed = useCallback(() => {
    setIsImmersiveMode(false);
  }, []);

  const handleUpdateDocumentPage = useCallback(
    async (
      docId: string,
      updatedPage: StudyPage,
      detectedLang?: SupportedDocLang
    ) => {
      const existingDoc = documentsRef.current.find((d) => d.id === docId);
      const nextDoc: StudyDocument | null = existingDoc
        ? {
            ...existingDoc,
            detectedLang: detectedLang ?? existingDoc.detectedLang,
            pages: existingDoc.pages.map((p) =>
              p.pageNumber === updatedPage.pageNumber ? updatedPage : p
            ),
          }
        : null;

      if (nextDoc) {
        documentsRef.current = documentsRef.current.map((doc) =>
          doc.id === docId ? nextDoc : doc
        );
      }

      setDocuments((prev) =>
        prev.map((doc) => {
          if (doc.id !== docId) return doc;
          return {
            ...doc,
            detectedLang: detectedLang ?? doc.detectedLang,
            pages: doc.pages.map((p) =>
              p.pageNumber === updatedPage.pageNumber ? updatedPage : p
            ),
          };
        })
      );

      if (nextDoc) {
        await saveDocumentToDb(nextDoc);
      }
    },
    []
  );

  const handleAddHighlight = useCallback(
    async (
      pageNumber: number,
      paragraphId: string,
      selectedText: string,
      note?: string,
      charStart?: number,
      charEnd?: number
    ): Promise<HighlightAnnotation> => {
      const cleanNote =
        note && note.trim() && note.trim() !== 'Yellow Underline'
          ? note.trim()
          : undefined;

      const existing = highlightsRef.current.find(
        (h) =>
          h.documentId === currentDocument.id &&
          h.pageNumber === pageNumber &&
          h.paragraphId === paragraphId &&
          ((typeof charStart === 'number' &&
            typeof charEnd === 'number' &&
            h.charStart === charStart &&
            h.charEnd === charEnd) ||
            (typeof h.charStart !== 'number' && h.selectedText === selectedText))
      );

      const hl: HighlightAnnotation = existing
        ? {
            ...existing,
            charStart: charStart ?? existing.charStart,
            charEnd: charEnd ?? existing.charEnd,
            note: cleanNote ?? existing.note,
          }
        : {
            id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            documentId: currentDocument.id,
            pageNumber,
            paragraphId,
            selectedText,
            charStart,
            charEnd,
            color: 'yellow',
            createdAt: new Date().toISOString(),
            note: cleanNote,
          };

      await saveHighlightToDb(hl);
      setHighlights((prev) => [hl, ...prev.filter((item) => item.id !== hl.id)]);
      return hl;
    },
    [currentDocument.id]
  );

  const handleUpdateHighlightNote = useCallback(
    async (id: string, note?: string) => {
      const existing = highlightsRef.current.find((h) => h.id === id);
      if (!existing) return;
      const cleanNote = note && note.trim() ? note.trim() : undefined;
      const updated: HighlightAnnotation = {
        ...existing,
        note: cleanNote,
      };
      await saveHighlightToDb(updated);
      setHighlights((prev) => prev.map((h) => (h.id === id ? updated : h)));
    },
    []
  );

  const handleDeleteHighlight = useCallback(async (id: string) => {
    await deleteHighlightFromDb(id);
    setHighlights((prev) => prev.filter((h) => h.id !== id));
  }, []);

  const handleNavigateToSearchResult = useCallback(
    (result: SearchResult, rawQuery: string) => {
      if (result.documentId !== currentDocId) {
        setCurrentDocId(result.documentId);
      }
      setCurrentPageNumber(result.pageNumber);
      setActiveSearchTarget((prev) => ({
        pageNumber: result.pageNumber,
        paragraphId: result.paragraphId,
        wordIndex: result.wordIndex,
        wordIndices: result.wordIndices,
        charStart: result.charStart,
        charEnd: result.charEnd,
        matchedTerm: result.matchedTerm,
        query: rawQuery,
        seq: (prev?.seq ?? 0) + 1,
      }));
    },
    [currentDocId]
  );

  const handleClearSearch = useCallback(() => {
    setActiveSearchTarget(null);
  }, []);

  const renderDocumentCard = (doc: StudyDocument) => {
    const isCurrent = doc.id === currentDocument.id;
    const isConfirmingDelete = confirmDeleteDocId === doc.id;
    const isMoving = movingDocId === doc.id;
    const thumbUrl = getDocumentThumbnail(doc);

    return (
      <div
        key={doc.id}
        className={`rounded-xl border transition-all ${
          isCurrent
            ? 'bg-sky-50/80 dark:bg-sky-950/40 border-sky-300 dark:border-sky-700 shadow-xs'
            : 'bg-white/70 dark:bg-neutral-900/70 hover:bg-neutral-100/80 dark:hover:bg-neutral-800 border-neutral-200 dark:border-neutral-800'
        }`}
      >
        <div className="flex items-center justify-between p-2 gap-2.5">
          {/* Select document + PDF page preview thumbnail */}
          <button
            type="button"
            onClick={() => handleSelectDocument(doc.id)}
            className="flex-1 flex items-center gap-2.5 text-left min-w-0 cursor-pointer"
          >
            {/* Miniature PDF page preview thumbnail */}
            <div className="w-9 h-12 rounded border border-neutral-300 dark:border-neutral-700 bg-white overflow-hidden shrink-0 shadow-2xs flex items-center justify-center">
              {thumbUrl ? (
                <img
                  src={thumbUrl}
                  alt={doc.title}
                  className="w-full h-full object-cover"
                />
              ) : (
                <BookOpen className="w-4 h-4 text-neutral-400" />
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`text-xs font-semibold truncate ${
                    isCurrent
                      ? 'text-sky-700 dark:text-sky-300'
                      : 'text-black dark:text-white'
                  }`}
                >
                  {doc.title}
                </span>
                {isCurrent && (
                  <span className="text-[10px] font-bold px-1.5 py-0.2 rounded bg-sky-100 dark:bg-sky-900/80 text-sky-700 dark:text-sky-300 shrink-0">
                    Active
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 text-[10px] text-neutral-500 dark:text-neutral-400 mt-0.5">
                <span className="font-mono-num font-medium">
                  {doc.pageCount} pages
                </span>
                {doc.folderName && (
                  <>
                    <span>•</span>
                    <span className="inline-flex items-center gap-1 text-amber-700 dark:text-amber-400 truncate max-w-[100px]">
                      <Folder className="w-2.5 h-2.5 shrink-0" />
                      <span className="truncate">{doc.folderName}</span>
                    </span>
                  </>
                )}
              </div>
            </div>
          </button>

          {/* Action buttons */}
          <div className="flex items-center gap-1 shrink-0">
            {/* Move to folder */}
            <button
              type="button"
              onClick={() => setMovingDocId(isMoving ? null : doc.id)}
              title="Move to folder"
              className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                isMoving
                  ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                  : 'text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800'
              }`}
            >
              <Folder className="w-3.5 h-3.5" />
            </button>

            {/* Delete document */}
            <button
              type="button"
              onClick={() =>
                setConfirmDeleteDocId(isConfirmingDelete ? null : doc.id)
              }
              title="Delete PDF from library"
              className={`p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                isConfirmingDelete
                  ? 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                  : 'text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50'
              }`}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Inline Folder Selector Popover */}
        {isMoving && (
          <div className="px-2.5 pb-2.5 pt-1 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/90 text-xs">
            <span className="text-[10px] text-neutral-500 dark:text-neutral-400 font-medium block mb-1">
              Select target folder:
            </span>
            <div className="flex flex-wrap gap-1">
              <button
                type="button"
                onClick={() => handleUpdateDocumentFolder(doc.id, undefined)}
                className={`px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                  !doc.folderName
                    ? 'bg-sky-600 text-white border-sky-600'
                    : 'bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700 hover:border-sky-400'
                }`}
              >
                No folder
              </button>
              {allFolderList.map((fName) => (
                <button
                  key={fName}
                  type="button"
                  onClick={() => handleUpdateDocumentFolder(doc.id, fName)}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-medium border transition-colors cursor-pointer ${
                    doc.folderName === fName
                      ? 'bg-amber-600 text-white border-amber-600'
                      : 'bg-white dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 border-neutral-300 dark:border-neutral-700 hover:border-amber-400'
                  }`}
                >
                  <Folder className="w-2.5 h-2.5 shrink-0" />
                  <span>{fName}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Inline Confirm delete */}
        {isConfirmingDelete && (
          <div className="px-2.5 pb-2.5 pt-2 border-t border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/40 text-[11px]">
            <p className="text-rose-700 dark:text-rose-300 font-medium mb-1.5">
              Delete <strong>"{doc.title}"</strong> permanently?
            </p>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => handleDeleteDocument(doc.id)}
                className="px-2.5 py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium transition-colors cursor-pointer"
              >
                Yes, delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteDocId(null)}
                className="px-2.5 py-1 rounded-lg bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-[11px] hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    );
  };

  const handleWindowDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current += 1;
    setIsDraggingFile(true);
  };

  const handleWindowDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  };

  const handleWindowDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFile(false);
    }
  };

  const handleWindowDrop = (e: React.DragEvent<HTMLDivElement>) => {
    if (!e.dataTransfer?.types?.includes('Files')) return;
    e.preventDefault();
    dragDepthRef.current = 0;
    setIsDraggingFile(false);
    const files = Array.from(e.dataTransfer.files || []);
    const supported = files.find((f) => /\.(pdf|txt|md)$/i.test(f.name));
    if (supported) {
      void handleUploadPdf(supported);
    } else if (files.length > 0) {
      showToast('Drop a .pdf, .txt, or .md file to open it locally.');
    }
  };

  return (
    <div
      onDragEnter={handleWindowDragEnter}
      onDragOver={handleWindowDragOver}
      onDragLeave={handleWindowDragLeave}
      onDrop={handleWindowDrop}
      className={`h-full min-h-[100dvh] w-full flex flex-col overflow-hidden relative transition-colors duration-200 ${
        readerTheme === 'sepia'
          ? 'bg-[#F4EEDC] text-[#2F2418]'
          : 'bg-white dark:bg-black text-black dark:text-white'
      }`}
    >
      {/* Drag-and-drop overlay for instant local PDF/TXT/MD loading */}
      {isDraggingFile && (
        <div
          aria-live="polite"
          className="fixed inset-0 z-[70] flex items-center justify-center bg-sky-950/35 backdrop-blur-sm pointer-events-none p-6"
        >
          <div className="liquid-glass-bar rounded-3xl px-8 py-6 text-center shadow-2xl border-2 border-dashed border-sky-500/70 max-w-sm">
            <Upload className="w-8 h-8 text-sky-600 dark:text-sky-400 mx-auto mb-2" />
            <p className="font-display font-bold text-base text-neutral-900 dark:text-white">
              Drop PDF, TXT, or Markdown
            </p>
            <p className="text-xs text-neutral-600 dark:text-neutral-300 mt-1">
              Opens 100% locally in your browser
            </p>
          </div>
        </div>
      )}
      {/* Hidden File Input shared across desktop bar, phone tools sheet, and library modal */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,.txt,.md"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleUploadPdf(file);
            e.target.value = '';
          }
        }}
      />

      {/* Single Unified Floating Top Navigation Header (Liquid Glass — dedicated slim bar on phones, generous bar on tablet/desktop) */}
      <header
        aria-hidden={isReaderMenusDimmed}
        inert={isReaderMenusDimmed}
        style={{
          top: isCompactLandscape
            ? 'calc(var(--sat) + 0.25rem)'
            : isPhoneBar
              ? 'calc(var(--sat) + 0.4rem)'
              : 'calc(var(--sat) + 0.75rem)',
          left: 'calc(var(--sal) + 0.5rem)',
          right: 'calc(var(--sar) + 0.5rem)',
        }}
        className={`pointer-events-none fixed z-40 flex items-center justify-center [transform:translateZ(0)] transition-all ${
          isReaderMenusDimmed
            ? 'opacity-0 -translate-y-2.5 scale-[0.98] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
            : 'opacity-100 translate-y-0 scale-100 duration-150 ease-out'
        }`}
      >
        {isPhoneBar ? (
          /* Reading-First Compact Phone Header — replaces wide PDF selector with direct reading controls */
          <div
            className={`liquid-glass-bar flex items-center justify-between gap-1 w-full max-w-[540px] ${
              isCompactLandscape
                ? 'px-1.5 py-0.5 min-h-[36px] rounded-xl text-[11px]'
                : 'px-1.5 py-1 min-h-[40px] rounded-2xl text-xs'
            } text-black dark:text-white ${
              isReaderMenusDimmed ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          >
            {/* Compact Library / PDF Switcher icon */}
            <button
              type="button"
              aria-expanded={isDocMenuOpen}
              aria-haspopup="dialog"
              aria-label={`Library — current PDF: ${currentDocument.title}`}
              onClick={() => {
                setIsToolsMenuOpen(false);
                setIsSearchBarOpen(false);
                setActiveSearchTarget(null);
                setIsDocMenuOpen((prev) => !prev);
              }}
              className={`inline-flex items-center justify-center ${
                isCompactLandscape ? 'w-7 h-7' : 'w-8 h-8'
              } rounded-xl border transition-colors shrink-0 cursor-pointer ${
                isDocMenuOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 text-sky-900 dark:text-sky-200'
                  : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12 hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] text-sky-600 dark:text-sky-400'
              }`}
              title={`Library (${currentDocument.title})`}
            >
              <BookOpen className="w-3.5 h-3.5 shrink-0" />
            </button>

            {/* Direct Inline Page Jumper */}
            <div
              title="Jump directly to page"
              className={`inline-flex items-center px-1.5 ${
                isCompactLandscape ? 'h-7' : 'h-8'
              } rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 shrink-0 font-mono-num focus-within:ring-2 focus-within:ring-sky-500/60`}
            >
              <select
                aria-label="Jump to page"
                value={currentPageNumber}
                onMouseDown={() => {
                  if (isSearchBarOpen) {
                    setIsSearchBarOpen(false);
                    setActiveSearchTarget(null);
                  }
                }}
                onChange={(e) => {
                  const targetPage = parseInt(e.target.value, 10);
                  if (Number.isFinite(targetPage)) {
                    setIsSearchBarOpen(false);
                    setActiveSearchTarget(null);
                    setCurrentPageNumber(targetPage);
                    setPageJumpRequest((prev) => ({
                      pageNumber: targetPage,
                      seq: (prev?.seq ?? 0) + 1,
                    }));
                  }
                }}
                className="text-[11px] font-semibold bg-transparent text-sky-800 dark:text-sky-300 focus:outline-none cursor-pointer"
              >
                {currentDocument.pages.map((p) => (
                  <option
                    key={p.pageNumber}
                    value={p.pageNumber}
                    className="bg-white dark:bg-black text-black dark:text-white"
                  >
                    {p.pageNumber}/{currentDocument.pageCount}
                  </option>
                ))}
              </select>
            </div>

            {/* Yellow Underline quick toggle */}
            <button
              type="button"
              aria-pressed={underlineMode}
              aria-label="Toggle quick yellow underline mode"
              onClick={() => setUnderlineMode((v) => !v)}
              className={`inline-flex items-center justify-center ${
                isCompactLandscape ? 'w-7 h-7' : 'w-8 h-8'
              } rounded-xl transition-colors shrink-0 cursor-pointer ${
                underlineMode
                  ? 'bg-amber-300/45 dark:bg-yellow-400/25 text-amber-900 dark:text-yellow-300 border border-amber-500/60 dark:border-yellow-400/60'
                  : 'hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-700 dark:text-neutral-200'
              }`}
              title={
                underlineMode
                  ? 'Yellow underline active'
                  : 'Enable quick yellow underline'
              }
            >
              <Underline className="w-3.5 h-3.5 shrink-0" />
            </button>

            {/* Search button */}
            <button
              type="button"
              aria-pressed={isSearchBarOpen}
              aria-label="Search in document"
              onClick={() => {
                setIsToolsMenuOpen(false);
                setIsDocMenuOpen(false);
                setIsSearchBarOpen((prev) => {
                  if (prev) setActiveSearchTarget(null);
                  return !prev;
                });
              }}
              className={`inline-flex items-center justify-center ${
                isCompactLandscape ? 'w-7 h-7' : 'w-8 h-8'
              } rounded-xl transition-colors shrink-0 cursor-pointer ${
                isSearchBarOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 text-sky-900 dark:text-sky-200'
                  : 'hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-800 dark:text-neutral-100'
              }`}
              title="Search in PDF"
            >
              <Search className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
            </button>

            {/* Quick Theme Cycle (Light -> Sepia -> Dark) */}
            <button
              type="button"
              aria-label={`Switch reader theme (current: ${readerTheme})`}
              onClick={() =>
                setReaderTheme((prev) =>
                  prev === 'light'
                    ? 'sepia'
                    : prev === 'sepia'
                      ? 'dark'
                      : 'light'
                )
              }
              className={`inline-flex items-center justify-center ${
                isCompactLandscape ? 'min-w-[28px] h-7 px-1' : 'min-w-[32px] h-8 px-1.5'
              } rounded-xl hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-800 dark:text-neutral-100 transition-colors shrink-0 cursor-pointer`}
              title={`Theme: ${readerTheme} (tap to cycle)`}
            >
              {readerTheme === 'light' ? (
                <Sun className="w-3.5 h-3.5" />
              ) : readerTheme === 'sepia' ? (
                <span className="text-[10px] font-bold tracking-tight text-[#5A4228]">
                  SEP
                </span>
              ) : (
                <Moon className="w-3.5 h-3.5" />
              )}
            </button>

            {/* Focus / Immersive Reading Mode */}
            <button
              type="button"
              aria-pressed={isImmersiveMode}
              aria-label="Enter focus reading mode"
              onClick={() => {
                setIsToolsMenuOpen(false);
                setIsDocMenuOpen(false);
                setIsSearchBarOpen(false);
                setActiveSearchTarget(null);
                setIsImmersiveMode(true);
                void syncBrowserFullscreen(true);
              }}
              className={`inline-flex items-center justify-center ${
                isCompactLandscape ? 'w-7 h-7' : 'w-8 h-8'
              } rounded-xl hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-700 dark:text-neutral-200 transition-colors shrink-0 cursor-pointer`}
              title="Focus mode"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>

            {/* Offline badge when offline */}
            {!isOnline && (
              <span
                role="status"
                aria-label="Offline mode"
                title="Offline mode — cached PDFs and local annotations remain available"
                className="inline-flex items-center justify-center p-1 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 shrink-0"
              >
                <WifiOff className="w-3 h-3 shrink-0" />
              </span>
            )}

            {/* Compact Aa Display & Study Tools Trigger */}
            <button
              type="button"
              aria-expanded={isToolsMenuOpen}
              aria-haspopup="dialog"
              aria-label="Reader display, zoom, and study tools"
              onClick={() => {
                setIsDocMenuOpen(false);
                setIsSearchBarOpen(false);
                setActiveSearchTarget(null);
                setIsToolsMenuOpen((prev) => !prev);
              }}
              className={`relative inline-flex items-center justify-center gap-1 px-2 ${
                isCompactLandscape ? 'h-7 text-[11px]' : 'h-8 text-xs'
              } rounded-xl border font-semibold transition-colors shrink-0 cursor-pointer ${
                isToolsMenuOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 text-sky-900 dark:text-sky-200'
                  : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100'
              }`}
              title="Zoom, display settings & tools"
            >
              <span className="font-reader font-bold leading-none">Aa</span>
              <SlidersHorizontal className="w-3 h-3 text-sky-600 dark:text-sky-400" />
              {zoom !== 100 && (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400"
                />
              )}
            </button>
          </div>
        ) : (
            <div
              className={`liquid-glass-bar flex items-center ${
                env.isTablet && !env.isLandscape
                  ? 'gap-1 px-2 py-2 min-h-[54px]'
                  : 'gap-1 lg:gap-1.5 xl:gap-2 2xl:gap-2.5 px-2.5 lg:px-3 xl:px-3.5 2xl:px-4 py-2 xl:py-2.5 min-h-[54px] xl:min-h-[58px] 2xl:min-h-[62px]'
              } rounded-2xl text-xs sm:text-sm overflow-x-auto no-scrollbar text-black dark:text-white max-w-full ${
                isReaderMenusDimmed ? 'pointer-events-none' : 'pointer-events-auto'
              }`}
            >
              {/* App Brand */}
              <span className="hidden lg:inline font-display text-sm 2xl:text-base font-bold tracking-tight text-black dark:text-white whitespace-nowrap shrink-0 px-1 select-none">
                Lector
              </span>

              <div className="hidden lg:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />

            {/* Document & Folder selector button */}
            <button
              type="button"
              aria-expanded={isDocMenuOpen}
              aria-haspopup="dialog"
              onClick={() => {
                setIsOverviewOpen(false);
                setIsSearchBarOpen(false);
                setActiveSearchTarget(null);
                setIsDocMenuOpen((prev) => !prev);
              }}
              className="flex items-center gap-1.5 pl-2.5 pr-1.5 py-1.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] border border-slate-900/10 dark:border-white/12 transition-colors text-left cursor-pointer shrink-0"
              title={`Manage PDFs & folders (${currentDocument.title})`}
            >
              <BookOpen className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span
                className={`text-xs xl:text-[13px] font-medium text-neutral-900 dark:text-white truncate ${
                  env.isTablet && !env.isLandscape
                    ? 'max-w-[78px]'
                    : 'max-w-[96px] md:max-w-[110px] lg:max-w-[125px] xl:max-w-[145px] 2xl:max-w-[205px]'
                }`}
              >
                {currentDocument.title}
              </span>
              <span
                title={`${currentDocument.pageCount} pages in this PDF`}
                className="hidden lg:inline-flex items-center text-[11px] font-mono-num font-semibold text-sky-800 dark:text-sky-300 px-1.5 py-0.5 rounded-md bg-white/75 dark:bg-white/10 border border-sky-300/60 dark:border-sky-400/25 shrink-0 whitespace-nowrap"
              >
                <span>{currentDocument.pageCount}</span>
                <span className="hidden 2xl:inline">&nbsp;pages</span>
                <span className="2xl:hidden">p</span>
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-neutral-600 dark:text-neutral-300 transition-transform duration-200 shrink-0 ${
                  isDocMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {/* Direct Page Jumper (Page X of Y) */}
            <div
              title="Jump directly to page"
              className="flex items-center gap-1 px-2 py-1.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 shrink-0 font-mono-num focus-within:ring-2 focus-within:ring-sky-500/60"
            >
              <select
                aria-label="Jump to page"
                value={currentPageNumber}
                onMouseDown={() => {
                  if (isSearchBarOpen) {
                    setIsSearchBarOpen(false);
                    setActiveSearchTarget(null);
                  }
                }}
                onChange={(e) => {
                  const targetPage = parseInt(e.target.value, 10);
                  if (Number.isFinite(targetPage)) {
                    setIsSearchBarOpen(false);
                    setActiveSearchTarget(null);
                    setCurrentPageNumber(targetPage);
                    setPageJumpRequest((prev) => ({
                      pageNumber: targetPage,
                      seq: (prev?.seq ?? 0) + 1,
                    }));
                  }
                }}
                className="text-xs font-semibold bg-transparent text-sky-800 dark:text-sky-300 focus:outline-none cursor-pointer"
              >
                {currentDocument.pages.map((p) => (
                  <option
                    key={p.pageNumber}
                    value={p.pageNumber}
                    className="bg-white dark:bg-black text-black dark:text-white"
                  >
                    Page {p.pageNumber}/{currentDocument.pageCount}
                  </option>
                ))}
              </select>
            </div>

            {/* Subtle session reading timer for current document (isolated leaf component) */}
            {!(env.isTablet && !env.isLandscape) && (
              <SessionReadingTimer
                docId={currentDocument.id}
                docTitle={currentDocument.title}
              />
            )}

            {/* Upload Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload PDF or text document"
              title="Upload PDF or text document (or drag & drop anywhere)"
              className="p-1.5 xl:p-2 rounded-xl text-neutral-800 dark:text-neutral-100 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 transition-colors cursor-pointer shrink-0"
            >
              <Upload className="w-4 h-4" />
            </button>

            <div className="hidden lg:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />

            {/* Search Trigger */}
            <button
              type="button"
              aria-pressed={isSearchBarOpen}
              aria-label="Open search bar"
              onClick={() => {
                setIsDocMenuOpen(false);
                setIsOverviewOpen(false);
                setIsSearchBarOpen((prev) => {
                  if (prev) setActiveSearchTarget(null);
                  return !prev;
                });
              }}
              className={`inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isSearchBarOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 text-sky-900 dark:text-sky-200 font-semibold'
                  : 'hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-800 dark:text-neutral-100'
              }`}
              title="Open floating search bar (⌘K)"
            >
              <Search className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              {!(env.isTablet && !env.isLandscape) && (
                <span className="hidden xl:inline text-xs 2xl:text-[13px]">
                  Search
                </span>
              )}
              {env.inputMode !== 'touch' && !(env.isTablet && !env.isLandscape) && (
                <kbd className="hidden 2xl:inline-block px-1.5 py-0.5 text-[10px] font-mono bg-white/75 dark:bg-white/10 text-neutral-600 dark:text-neutral-300 rounded border border-slate-900/10 dark:border-white/15">
                  ⌘K
                </kbd>
              )}
            </button>

            {/* Yellow Underline Tool */}
            <button
              type="button"
              aria-pressed={underlineMode}
              aria-label="Toggle quick yellow underline mode"
              onClick={() => setUnderlineMode((v) => !v)}
              title={
                underlineMode
                  ? 'Yellow underline active: drag text to underline or remove, or click an underline to comment'
                  : 'Enable quick yellow underline on drag (you can still underline from any text selection)'
              }
              className={`inline-flex items-center gap-1.5 px-2 xl:px-2.5 py-1.5 text-xs 2xl:text-[13px] font-semibold rounded-xl transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                underlineMode
                  ? 'bg-amber-300/45 dark:bg-yellow-400/25 text-amber-950 dark:text-yellow-200 border border-amber-500/60 dark:border-yellow-400/60 shadow-xs'
                  : 'text-neutral-800 dark:text-neutral-100 hover:bg-slate-900/[0.07] dark:hover:bg-white/12'
              }`}
            >
              <Underline
                className={`w-4 h-4 shrink-0 ${
                  underlineMode
                    ? 'text-amber-600 dark:text-yellow-400'
                    : 'text-neutral-600 dark:text-neutral-300'
                }`}
              />
              {!(env.isTablet && !env.isLandscape) && (
                <span className="hidden xl:inline text-xs 2xl:text-[13px]">
                  Underline
                </span>
              )}
            </button>

            <div className="hidden lg:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />

            {/* Reader Theme */}
            <div
              role="group"
              aria-label="Reader color theme"
              className="flex items-center p-1 bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 rounded-xl shrink-0"
            >
              <button
                type="button"
                aria-label="Light theme"
                aria-pressed={readerTheme === 'light'}
                onClick={() => setReaderTheme('light')}
                title="Light mode (white background, black text)"
                className={`p-1.5 text-xs rounded-lg transition-colors cursor-pointer ${
                  readerTheme === 'light'
                    ? 'bg-white text-black shadow-xs ring-1 ring-slate-900/10 font-semibold'
                    : 'text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white'
                }`}
              >
                <Sun className="w-4 h-4" />
              </button>
              <button
                type="button"
                aria-label="Sepia theme"
                aria-pressed={readerTheme === 'sepia'}
                onClick={() => setReaderTheme('sepia')}
                title="Sepia mode"
                className={`px-2 py-1 text-[11px] font-bold rounded-lg transition-colors cursor-pointer ${
                  readerTheme === 'sepia'
                    ? 'bg-[#F4EEDC] text-[#3A2C1E] shadow-xs ring-1 ring-[#8C6D46]/30'
                    : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
                }`}
              >
                SEP
              </button>
              <button
                type="button"
                aria-label="Dark theme"
                aria-pressed={readerTheme === 'dark'}
                onClick={() => setReaderTheme('dark')}
                title="Dark mode (black background, white text)"
                className={`p-1.5 text-xs rounded-lg transition-colors cursor-pointer ${
                  readerTheme === 'dark'
                    ? 'bg-neutral-950/90 text-white shadow-xs ring-1 ring-white/25 font-semibold'
                    : 'text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white'
                }`}
              >
                <Moon className="w-4 h-4" />
              </button>
            </div>

            <div className="hidden lg:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />

            {/* Smooth Magnetic Zoom Controls (50%–250%, -/+ presets, Ctrl+Scroll, Ctrl +/-/0) */}
            <div
              title={`Page zoom (${zoom}%) — hold Ctrl + Scroll, use Ctrl +/-/0, or drag slider (click % to reset)`}
              className="flex items-center gap-1 px-1.5 py-1 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 shrink-0"
            >
              <ZoomIn className="hidden 2xl:block w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 ml-0.5" />
              <button
                type="button"
                aria-label="Zoom out"
                title="Zoom out (Ctrl+-)"
                disabled={zoom <= MIN_ZOOM}
                onClick={() => setZoom((prev) => stepZoomLevel(prev, -1))}
                className="w-5 h-5 inline-flex items-center justify-center rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 hover:text-black dark:hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
              >
                <Minus className="w-3 h-3" />
              </button>
              <div
                className={`relative flex items-center ${
                  env.isTablet && !env.isLandscape
                    ? 'w-12'
                    : 'w-12 lg:w-14 xl:w-20 2xl:w-24'
                }`}
              >
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute left-[6px] right-[6px] bottom-[-4px] h-[3px]"
                >
                  {ZOOM_SNAP_TARGETS.map((target) => {
                    const pct =
                      ((target - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100;
                    const isActive = zoom === target;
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
                  aria-label="Zoom level"
                  min={MIN_ZOOM}
                  max={MAX_ZOOM}
                  step={1}
                  value={zoom}
                  onChange={(e) =>
                    setZoom(snapZoomLevel(parseInt(e.target.value, 10)))
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                      e.preventDefault();
                      setZoom((prev) => stepZoomLevel(prev, 1));
                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                      e.preventDefault();
                      setZoom((prev) => stepZoomLevel(prev, -1));
                    }
                  }}
                  style={
                    {
                      '--slider-pct': `${((zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100}%`,
                    } as React.CSSProperties
                  }
                  className="lector-slider relative z-10 w-full"
                />
              </div>
              <button
                type="button"
                aria-label="Zoom in"
                title="Zoom in (Ctrl++)"
                disabled={zoom >= MAX_ZOOM}
                onClick={() => setZoom((prev) => stepZoomLevel(prev, 1))}
                className="w-5 h-5 inline-flex items-center justify-center rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 hover:text-black dark:hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" />
              </button>
              <button
                type="button"
                aria-label="Reset zoom to 100%"
                onClick={() => setZoom(100)}
                className="w-9 text-right text-xs font-mono-num font-semibold text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer transition-colors shrink-0"
                title="Click to reset zoom to 100% (Ctrl+0)"
              >
                {zoom}%
              </button>
            </div>

            <div className="hidden lg:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />

            {/* Shortcuts Overview Dialog Trigger */}
            {!(env.isTablet && !env.isLandscape && env.inputMode === 'touch') && (
              <button
                type="button"
                aria-expanded={isOverviewOpen}
                aria-haspopup="dialog"
                aria-label="Keyboard shortcuts overview"
                onClick={() => {
                  setIsDocMenuOpen(false);
                  setIsSearchBarOpen(false);
                  setActiveSearchTarget(null);
                  setIsOverviewOpen((prev) => !prev);
                }}
                title="Keyboard shortcuts overview (?)"
                className={`inline-flex items-center gap-1.5 px-2 2xl:px-2.5 py-1.5 rounded-xl border transition-colors cursor-pointer shrink-0 ${
                  isOverviewOpen
                    ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 dark:border-sky-400/35 text-sky-900 dark:text-sky-200'
                    : 'bg-slate-900/[0.05] dark:bg-white/[0.08] hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400'
                }`}
              >
                <Keyboard className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="hidden 2xl:inline text-[13px] font-semibold">
                  Overview
                </span>
              </button>
            )}

            {/* Offline indicator when reading cached PDFs without connectivity */}
            {!isOnline && (
              <span
                role="status"
                aria-label="Offline mode"
                title="Offline mode — cached PDFs and local annotations remain available"
                className="inline-flex items-center gap-1 px-2 py-1.5 rounded-xl bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 text-xs font-semibold shrink-0"
              >
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden 2xl:inline">Offline</span>
              </span>
            )}

            {/* Full Immersive Mode button */}
            <button
              type="button"
              aria-pressed={isImmersiveMode}
              aria-label="Enter full immersive mode"
              onClick={() => {
                setIsDocMenuOpen(false);
                setIsToolsMenuOpen(false);
                setIsSearchBarOpen(false);
                setIsOverviewOpen(false);
                setIsImmersiveMode(true);
                void syncBrowserFullscreen(true);
              }}
              title="Full immersive mode (Esc to exit)"
              className="inline-flex items-center gap-1.5 px-2 2xl:px-2.5 py-1.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] border border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer shrink-0"
            >
              <Maximize2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="hidden 2xl:inline text-[13px] font-semibold">
                Immersive
              </span>
            </button>
          </div>
        )}
      </header>

      {/* Standalone First-Time Android / App Download Box (docked cleanly above bottom bar, hidden when overlays/immersive active) */}
      <PWAInstallButton
        bottomOffsetPx={
          env.layout.footerHeightPx +
          (isPhoneBar ? (isCompactLandscape ? 14 : 24) : 26)
        }
        isHidden={
          isReaderMenusDimmed ||
          isImmersiveMode ||
          isDocMenuOpen ||
          isToolsMenuOpen ||
          isSearchBarOpen ||
          isOverviewOpen
        }
      />

      {/* Phone & Compact-Landscape Reader Tools Popover */}
      {isPhoneBar && isToolsMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reader display and study tools"
          style={{
            paddingTop: `calc(var(--sat) + ${env.layout.headerHeightPx + (isCompactLandscape ? 12 : 20)}px)`,
            paddingLeft: 'calc(var(--sal) + 0.75rem)',
            paddingRight: 'calc(var(--sar) + 0.75rem)',
            paddingBottom: 'calc(var(--sab) + 0.75rem)',
          }}
          className="fixed inset-0 z-[60] flex items-start justify-center pointer-events-auto"
        >
          <div
            className="fixed inset-0 bg-neutral-900/35 backdrop-blur-[2px] cursor-pointer"
            onClick={() => setIsToolsMenuOpen(false)}
          />
          <div
            className={`relative z-10 w-full ${
              isCompactLandscape ? 'max-w-[540px]' : 'max-w-[380px]'
            } max-h-[calc(100dvh-5rem)] overflow-y-auto liquid-glass-bar rounded-2xl p-3.5 text-xs text-black dark:text-white space-y-3 animate-in fade-in zoom-in-95 duration-150`}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-900/10 dark:border-white/12">
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-sm">
                  Display &amp; Tools
                </span>
                <SessionReadingTimer
                  docId={currentDocument.id}
                  docTitle={currentDocument.title}
                  variant="compact"
                />
              </div>
              <button
                type="button"
                aria-label="Close reader controls"
                onClick={() => setIsToolsMenuOpen(false)}
                className="p-1.5 rounded-xl text-neutral-500 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Active Document Row inside Phone Display Sheet */}
            <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12">
              <div className="flex items-center gap-1.5 min-w-0">
                <BookOpen className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="text-xs font-medium text-neutral-900 dark:text-white truncate">
                  {currentDocument.title}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsToolsMenuOpen(false);
                  setIsDocMenuOpen(true);
                }}
                className="text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:underline shrink-0 cursor-pointer"
              >
                Switch
              </button>
            </div>

            <div
              className={
                isCompactLandscape
                  ? 'grid grid-cols-2 gap-3 items-center'
                  : 'space-y-3'
              }
            >
              {/* Reader Theme */}
              <div className="space-y-1.5">
                <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300 block">
                  Theme
                </span>
                <div
                  role="group"
                  aria-label="Reader color theme"
                  className="grid grid-cols-3 gap-1 p-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 rounded-xl"
                >
                  <button
                    type="button"
                    aria-pressed={readerTheme === 'light'}
                    onClick={() => setReaderTheme('light')}
                    className={`min-h-[38px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      readerTheme === 'light'
                        ? 'bg-white text-black shadow-xs ring-1 ring-slate-900/10'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    <Sun className="w-3.5 h-3.5" />
                    <span>Light</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={readerTheme === 'sepia'}
                    onClick={() => setReaderTheme('sepia')}
                    className={`min-h-[38px] flex items-center justify-center rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      readerTheme === 'sepia'
                        ? 'bg-[#F4EEDC] text-[#423425] shadow-xs'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    Sepia
                  </button>
                  <button
                    type="button"
                    aria-pressed={readerTheme === 'dark'}
                    onClick={() => setReaderTheme('dark')}
                    className={`min-h-[38px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      readerTheme === 'dark'
                        ? 'bg-neutral-950 text-white shadow-xs ring-1 ring-white/25'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>Dark</span>
                  </button>
                </div>
              </div>

              {/* Zoom Slider */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
                    Page Zoom
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom(100)}
                    className="text-xs font-mono-num font-semibold text-sky-700 dark:text-sky-300 cursor-pointer"
                  >
                    {zoom}% (Reset)
                  </button>
                </div>
                <div className="flex items-center gap-2 px-2.5 py-2 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12">
                  <button
                    type="button"
                    aria-label="Zoom out"
                    title="Zoom out"
                    disabled={zoom <= MIN_ZOOM}
                    onClick={() => setZoom((prev) => stepZoomLevel(prev, -1))}
                    className="w-7 h-7 inline-flex items-center justify-center rounded-lg bg-white/75 dark:bg-white/10 border border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="range"
                    aria-label="Zoom level"
                    min={MIN_ZOOM}
                    max={MAX_ZOOM}
                    step={1}
                    value={zoom}
                    onChange={(e) =>
                      setZoom(snapZoomLevel(parseInt(e.target.value, 10)))
                    }
                    style={
                      {
                        '--slider-pct': `${((zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM)) * 100}%`,
                      } as React.CSSProperties
                    }
                    className="lector-slider flex-1"
                  />
                  <button
                    type="button"
                    aria-label="Zoom in"
                    title="Zoom in"
                    disabled={zoom >= MAX_ZOOM}
                    onClick={() => setZoom((prev) => stepZoomLevel(prev, 1))}
                    className="w-7 h-7 inline-flex items-center justify-center rounded-lg bg-white/75 dark:bg-white/10 border border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>

            {/* Action buttons */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                aria-pressed={underlineMode}
                onClick={() => setUnderlineMode((v) => !v)}
                className={`min-h-[42px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                  underlineMode
                    ? 'bg-amber-300/45 dark:bg-yellow-400/25 text-amber-950 dark:text-yellow-200 border-amber-500/60'
                    : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12'
                }`}
              >
                <Underline className="w-4 h-4 shrink-0" />
                <span>Underline</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsToolsMenuOpen(false);
                  fileInputRef.current?.click();
                }}
                className="min-h-[42px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 cursor-pointer"
              >
                <Upload className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Upload PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsToolsMenuOpen(false);
                  handleExportNotesMarkdown();
                }}
                className="min-h-[42px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 cursor-pointer"
              >
                <FileDown className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Export Notes (.md)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsToolsMenuOpen(false);
                  setIsDocMenuOpen(false);
                  setIsSearchBarOpen(false);
                  setIsOverviewOpen(false);
                  setIsImmersiveMode(true);
                  void syncBrowserFullscreen(true);
                }}
                className="min-h-[42px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 cursor-pointer"
              >
                <Maximize2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Focus Mode</span>
              </button>

              {!env.isNative && (
                <button
                  type="button"
                  onClick={() => {
                    setIsToolsMenuOpen(false);
                    setIsOverviewOpen(true);
                  }}
                  className="col-span-2 min-h-[42px] w-full flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 text-xs font-semibold cursor-pointer"
                >
                  <Keyboard className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Keyboard Shortcuts</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Modal for PDF Library, Folders, Thumbnails, and Deletion */}
      {isDocMenuOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="My PDFs and Folders"
          style={{
            paddingTop: `calc(var(--sat) + ${env.layout.headerHeightPx + (isCompactLandscape ? 10 : 18)}px)`,
            paddingLeft: 'calc(var(--sal) + 0.75rem)',
            paddingRight: 'calc(var(--sar) + 0.75rem)',
            paddingBottom: 'calc(var(--sab) + 0.75rem)',
          }}
          className="fixed inset-0 z-[60] flex items-start justify-center pointer-events-auto"
        >
          <div
            className="fixed inset-0 bg-neutral-900/40 backdrop-blur-[2px] transition-opacity cursor-pointer"
            onClick={() => {
              setIsDocMenuOpen(false);
              setMovingDocId(null);
              setConfirmDeleteDocId(null);
              setIsCreatingFolder(false);
            }}
          />

          <div
            ref={docMenuRef}
            className={`relative z-10 w-full ${
              isCompactLandscape
                ? 'max-w-[540px]'
                : env.isPhone
                  ? 'max-w-[390px]'
                  : 'max-w-[430px]'
            } max-h-[calc(100dvh-6rem)] bg-white dark:bg-black border border-neutral-200 dark:border-neutral-800 rounded-2xl shadow-2xl overflow-hidden flex flex-col text-black dark:text-white animate-in fade-in zoom-in-95 duration-150`}
          >
            {/* Modal Header */}
            <div className="p-3 border-b border-neutral-200 dark:border-neutral-800 flex items-center justify-between gap-2 bg-neutral-50 dark:bg-neutral-900">
              <div className="flex items-center gap-2 min-w-0">
                <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="font-semibold text-xs text-black dark:text-white truncate">
                  My PDFs &amp; Folders
                </span>
                <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200 font-mono-num font-semibold shrink-0">
                  {documents.length}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsCreatingFolder((prev) => !prev)}
                  className="flex items-center gap-1 text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 px-2 py-1 rounded-lg hover:bg-sky-50 dark:hover:bg-sky-950/50 transition-colors cursor-pointer"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>New folder</span>
                </button>
                <button
                  type="button"
                  aria-label="Close document library"
                  title="Close (Esc)"
                  onClick={() => {
                    setIsDocMenuOpen(false);
                    setMovingDocId(null);
                    setConfirmDeleteDocId(null);
                    setIsCreatingFolder(false);
                  }}
                  className="p-1.5 rounded-lg text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-200/70 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Inline form to create folder */}
            {isCreatingFolder && (
              <div className="p-2.5 border-b border-neutral-200 dark:border-neutral-800 bg-sky-50/50 dark:bg-sky-950/20 flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  aria-label="New folder name"
                  placeholder="Folder name (e.g. Anatomy, Exam…)"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleCreateFolder();
                    if (e.key === 'Escape') setIsCreatingFolder(false);
                  }}
                  className="flex-1 min-w-0 px-2.5 py-1 text-xs rounded-lg border border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-black dark:text-white focus:outline-none focus:ring-1 focus:ring-sky-500"
                />
                <button
                  type="button"
                  onClick={handleCreateFolder}
                  disabled={!newFolderName.trim()}
                  className="px-2.5 py-1 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Create
                </button>
                <button
                  type="button"
                  aria-label="Cancel folder creation"
                  onClick={() => setIsCreatingFolder(false)}
                  className="p-1 rounded-lg text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800 transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Scrollable folder & PDF list */}
            <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-3 divide-y divide-neutral-100 dark:divide-neutral-800/60">
              {allFolderList.length === 0 && (
                <div className="px-3 py-2 text-center text-[11px] text-neutral-400 dark:text-neutral-500">
                  No folders yet. Click <strong>New folder</strong> above to organize PDFs.
                </div>
              )}

              {allFolderList.map((folderName) => {
                const folderDocs = documents.filter(
                  (d) => d.folderName === folderName
                );
                return (
                  <div key={folderName} className="pt-2 first:pt-0 space-y-1.5">
                    <div className="flex items-center justify-between px-2 py-1 text-[11px] font-semibold text-neutral-600 dark:text-neutral-400">
                      <div className="flex items-center gap-1.5 truncate">
                        <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span className="truncate">{folderName}</span>
                        <span className="text-[10px] text-neutral-400 font-normal font-mono-num">
                          ({folderDocs.length})
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteFolder(folderName)}
                        aria-label={`Delete folder ${folderName}`}
                        title={`Delete folder "${folderName}"`}
                        className="p-1 rounded text-neutral-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>

                    {folderDocs.length === 0 ? (
                      <div className="px-3 py-1.5 text-[11px] text-neutral-400 dark:text-neutral-500 italic">
                        No PDFs in this folder yet
                      </div>
                    ) : (
                      <div className="space-y-1 pl-1">
                        {folderDocs.map((doc) => renderDocumentCard(doc))}
                      </div>
                    )}
                  </div>
                );
              })}

              {(() => {
                const unorganizedDocs = documents.filter((d) => !d.folderName);
                if (unorganizedDocs.length === 0 && allFolderList.length > 0)
                  return null;
                return (
                  <div className="pt-2 first:pt-0 space-y-1.5">
                    <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold text-neutral-500 dark:text-neutral-400">
                      <BookOpen className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                      <span>
                        {allFolderList.length > 0 ? 'Other PDFs' : 'All PDFs'}
                      </span>
                      <span className="text-[10px] font-normal font-mono-num">
                        ({unorganizedDocs.length})
                      </span>
                    </div>
                    <div className="space-y-1 pl-1">
                      {unorganizedDocs.map((doc) => renderDocumentCard(doc))}
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Footer to upload new PDF or export local Markdown notes */}
            <div className="p-2.5 border-t border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  fileInputRef.current?.click();
                  setIsDocMenuOpen(false);
                }}
                className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 font-semibold text-xs transition-colors cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>Upload PDF</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsDocMenuOpen(false);
                  handleExportNotesMarkdown();
                }}
                className="flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 border border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100 font-semibold text-xs transition-colors cursor-pointer"
              >
                <FileDown className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Export Notes (.md)</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Floating Search Bar */}
      <FloatingSearchBar
        isOpen={isSearchBarOpen}
        onClose={() => {
          setIsSearchBarOpen(false);
          setActiveSearchTarget(null);
        }}
        currentDocument={currentDocument}
        onNavigateToResult={handleNavigateToSearchResult}
        onClearSearch={handleClearSearch}
      />

      {/* Global Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          onClick={() => setToastMessage(null)}
          title="Click to dismiss"
          style={{
            bottom: `calc(var(--sab) + ${env.layout.footerHeightPx + (isPhoneBar ? 16 : 22)}px)`,
            right: 'calc(var(--sar) + 1rem)',
          }}
          className="lector-toast-enter fixed z-50 max-w-[calc(100vw-2rem)] sm:max-w-sm px-4 py-2.5 rounded-xl bg-neutral-950/95 dark:bg-sky-600/95 backdrop-blur-md text-white text-xs font-medium shadow-xl border border-white/15 dark:border-sky-400/40 cursor-pointer"
        >
          {toastMessage}
        </div>
      )}

      {/* Main Study Workspace */}
      <main className="flex-1 min-h-0 w-full flex overflow-hidden relative">
        <section className="flex-1 min-w-0 h-full min-h-0 overflow-hidden flex flex-col relative">
          <PDFReaderPane
            documents={documents}
            currentDocument={currentDocument}
            currentPageNumber={currentPage.pageNumber}
            pageJumpRequest={pageJumpRequest}
            onSelectPage={handleSelectPage}
            highlights={highlights}
            onAddHighlight={handleAddHighlight}
            onUpdateHighlightNote={handleUpdateHighlightNote}
            onDeleteHighlight={handleDeleteHighlight}
            readerTheme={readerTheme}
            activeSearchTarget={activeSearchTarget}
            zoom={zoom}
            onZoomChange={setZoom}
            underlineMode={underlineMode}
            onToggleUnderlineMode={handleToggleUnderlineMode}
            isFocusDimmed={isReaderMenusDimmed}
            onExitFocusDimmed={handleExitFocusDimmed}
            disableGlobalShortcuts={
              isDocMenuOpen ||
              isToolsMenuOpen ||
              isSearchBarOpen ||
              isOverviewOpen
            }
            onUpdateDocumentPage={handleUpdateDocumentPage}
            onShowToast={showToast}
          />
        </section>
      </main>

      {/* Keyboard Shortcuts Overview Dialog */}
      <ShortcutsOverviewDialog
        isOpen={isOverviewOpen}
        onClose={() => setIsOverviewOpen(false)}
      />
    </div>
  );
}
