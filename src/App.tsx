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
  Clock,
  WifiOff,
  SlidersHorizontal,
  FileDown,
  Bookmark,
  NotebookText,
  Pencil,
  Check,
  Archive,
  ArchiveRestore,
  Loader2,
  RefreshCw,
  WrapText,
  FileText,
  Settings,
} from 'lucide-react';
import {
  StudyDocument,
  StudyPage,
  HighlightAnnotation,
  PageBookmark,
  SavedWordEntry,
  ReaderTheme,
  SearchResult,
  ActiveSearchTarget,
  SupportedDocLang,
} from './types/study';
import {
  initializeStudyDatabase,
  resolveStartupDocumentSelection,
  saveDocumentToDb,
  saveDocumentsToDb,
  deleteDocumentFromDb,
  saveHighlightToDb,
  deleteHighlightFromDb,
  saveWordEntryToDb,
  deleteWordEntryFromDb,
  exportWorkspaceBundle,
  importWorkspaceBundle,
} from './services/db';
import { dismissBootSplash } from './services/bootSplash';
import { EmptyLibraryPrompt } from './components/EmptyLibraryPrompt';
import {
  CURRENT_PDF_LAYOUT_VERSION,
  parseUploadedPdfFile,
  reextractStoredPdfLayout,
  getDocumentThumbnail,
  evictDocumentThumbnail,
} from './services/pdfLoader';
import {
  loadBookmarksFromStorage,
  saveBookmarksToStorage,
  extractPageBookmarkSnippet,
  togglePageBookmark,
  updateBookmarkLabel,
  removeBookmarksForDocument,
  mergeBookmarks,
} from './services/bookmarks';
import { PDFReaderPane } from './components/PDFReaderPane';
import type { ResolvedWordPayload } from './components/WordDefinitionSidebar';
import { FloatingSearchBar } from './components/FloatingSearchBar';
import { ShortcutsOverviewDialog } from './components/ShortcutsOverviewDialog';
import { StudyDrawer, StudyDrawerTab } from './components/StudyDrawer';
import { SettingsModal } from './components/SettingsModal';
import { InputDiagnosticsOverlay } from './components/InputDiagnosticsOverlay';
import {
  ExportFallbackModal,
  ExportFallbackPayload,
} from './components/ExportFallbackModal';
import {
  clampZoom,
  getMaxZoomForDevice,
  getZoomSnapTargets,
  snapZoomLevel,
  stepZoomLevel,
  MIN_ZOOM,
} from './services/sliderUtils';
import {
  PdfViewMode,
  pageHasExtractableText,
  readStoredPdfViewMode,
  resolveEffectivePageViewMode,
  saveStoredPdfViewMode,
} from './services/zoomReflowPolicy';
import {
  getLineSpacingMultiplier,
  loadUserSettings,
  saveUserSettings,
  type LectorUserSettings,
} from './services/userSettings';
import {
  formatSessionReadingMinutes,
  formatSessionReadingTooltip,
} from './services/readingTimer';
import { PWAInstallButton } from './components/PWAInstallButton';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useAnimatedPresence } from './hooks/useAnimatedPresence';
import { useEnvironment } from './hooks/useEnvironment';
import {
  registerAndroidBackButtonHandler,
  setNativeImmersiveFullscreen,
  syncAndroidStatusBar,
  syncBrowserFullscreen,
} from './services/androidNative';
import {
  buildStudyNotesMarkdown,
  buildVocabularyCsv,
  buildVocabularyMarkdown,
  exportTextFile,
  exportWorkspaceJsonString,
} from './services/localExport';
import { ttsEngine } from './services/ttsEngine';
import { shouldDismissSheetSwipe } from './services/mobileReaderUtils';
import { AppUpdateBanner } from './components/AppUpdateBanner';
import {
  checkForGitHubReleaseUpdate,
  detectUpdaterPlatform,
  getInstalledAppVersion,
  setSkippedUpdateVersion,
  type AvailableAppUpdate,
} from './services/appUpdater';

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
  const [isLibraryReady, setIsLibraryReady] = useState<boolean>(false);
  const [documents, setDocuments] = useState<StudyDocument[]>([]);
  const [currentDocId, setCurrentDocId] = useState<string | null>(null);
  const [currentPageNumber, setCurrentPageNumber] = useState<number>(1);
  const [highlights, setHighlights] = useState<HighlightAnnotation[]>([]);
  const [savedWords, setSavedWords] = useState<SavedWordEntry[]>([]);

  const [userSettings, setUserSettings] = useState<LectorUserSettings>(() =>
    loadUserSettings()
  );
  useEffect(() => {
    saveUserSettings(userSettings);
  }, [userSettings]);
  useEffect(() => {
    ttsEngine.setRate(userSettings.defaultSpeed);
  }, [userSettings.defaultSpeed]);
  const handleUpdateUserSettings = useCallback(
    (patch: Partial<LectorUserSettings>) => {
      setUserSettings((prev) => ({ ...prev, ...patch }));
    },
    []
  );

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
  const [pdfViewMode, setPdfViewMode] = useState<PdfViewMode>(() =>
    readStoredPdfViewMode()
  );
  useEffect(() => {
    saveStoredPdfViewMode(pdfViewMode);
  }, [pdfViewMode]);
  const [underlineMode, setUnderlineMode] = useState<boolean>(false);
  const [isSearchBarOpen, setIsSearchBarOpen] = useState<boolean>(false);
  const [isDocMenuOpen, setIsDocMenuOpen] = useState<boolean>(false);
  const [isToolsMenuOpen, setIsToolsMenuOpen] = useState<boolean>(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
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
  const [confirmDeleteFolder, setConfirmDeleteFolder] = useState<string | null>(
    null
  );
  const [libraryQuery, setLibraryQuery] = useState<string>('');
  const [librarySort, setLibrarySort] = useState<'recent' | 'title' | 'pages'>(
    'recent'
  );
  const [renamingDocId, setRenamingDocId] = useState<string | null>(null);
  const [renamingTitle, setRenamingTitle] = useState<string>('');
  const [uploadProgress, setUploadProgress] = useState<{
    current: number;
    total: number;
    fileName: string;
  } | null>(null);

  // Bookmarks & Unified Study Drawer
  const [bookmarks, setBookmarks] = useState<PageBookmark[]>(() =>
    loadBookmarksFromStorage()
  );
  const [isStudyDrawerOpen, setIsStudyDrawerOpen] = useState<boolean>(false);
  const [studyDrawerTab, setStudyDrawerTab] =
    useState<StudyDrawerTab>('notes');
  const [isReaderOverlayOpen, setIsReaderOverlayOpen] =
    useState<boolean>(false);
  const [searchFocusRequestSeq, setSearchFocusRequestSeq] = useState<number>(0);
  const [toolsDragY, setToolsDragY] = useState<number>(0);
  const toolsSwipeRef = useRef<{ startY: number; startTime: number } | null>(
    null
  );

  // Android-safe export fallback sheet
  const [exportFallbackPayload, setExportFallbackPayload] =
    useState<ExportFallbackPayload | null>(null);

  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // In-app update detection & prompts
  const updaterPlatform = useMemo(() => detectUpdaterPlatform(), []);
  const installedAppVersion = useMemo(() => getInstalledAppVersion(), []);
  const [availableUpdate, setAvailableUpdate] =
    useState<AvailableAppUpdate | null>(null);
  const [isPwaUpdateReady, setIsPwaUpdateReady] = useState<boolean>(false);
  const [isCheckingUpdate, setIsCheckingUpdate] = useState<boolean>(false);
  const [isUpdateBannerDismissed, setIsUpdateBannerDismissed] =
    useState<boolean>(false);
  const isUpdateBannerVisible =
    !isUpdateBannerDismissed &&
    (isPwaUpdateReady || Boolean(availableUpdate));

  const [activeSearchTarget, setActiveSearchTarget] =
    useState<ActiveSearchTarget | null>(null);
  const [pageJumpRequest, setPageJumpRequest] = useState<{
    pageNumber: number;
    flash?: boolean;
    seq: number;
  } | null>(null);
  const [paragraphJumpRequest, setParagraphJumpRequest] = useState<{
    pageNumber: number;
    paragraphId?: string;
    wordIdx?: number;
    flash?: boolean;
    seq: number;
  } | null>(null);

  const [isImmersiveMode, setIsImmersiveMode] = useState<boolean>(false);
  const [isOverviewOpen, setIsOverviewOpen] = useState<boolean>(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const docMenuRef = useRef<HTMLDivElement | null>(null);
  const deletedDocIdsRef = useRef<Set<string>>(new Set());
  const readerBackHandlerRef = useRef<(() => boolean) | null>(null);
  const documentsRef = useRef(documents);
  documentsRef.current = documents;
  const highlightsRef = useRef(highlights);
  highlightsRef.current = highlights;
  const bookmarksRef = useRef(bookmarks);
  bookmarksRef.current = bookmarks;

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
    if (updaterPlatform === 'web') {
      const handlePwaUpdate = () => {
        setIsPwaUpdateReady(true);
        setIsUpdateBannerDismissed(false);
      };
      window.addEventListener('lector:pwa-update-available', handlePwaUpdate);
      return () =>
        window.removeEventListener(
          'lector:pwa-update-available',
          handlePwaUpdate
        );
    }

    let cancelled = false;
    const timer = setTimeout(() => {
      void checkForGitHubReleaseUpdate({
        currentVersion: installedAppVersion,
        platform: updaterPlatform,
        force: false,
      }).then((result) => {
        if (cancelled) return;
        if (result.status === 'update-available') {
          setAvailableUpdate(result.update);
          setIsUpdateBannerDismissed(false);
        }
      });
    }, 2500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [updaterPlatform, installedAppVersion]);

  const handleApplyPwaUpdate = useCallback(() => {
    const apply = window.__lectorApplyPwaUpdate;
    if (typeof apply === 'function') {
      void apply().catch(() => {
        window.location.reload();
      });
    } else {
      window.location.reload();
    }
  }, []);

  const handleManualCheckForUpdates = useCallback(async () => {
    if (isCheckingUpdate) return;
    setIsCheckingUpdate(true);
    try {
      if (updaterPlatform === 'web') {
        if (isPwaUpdateReady) {
          setIsUpdateBannerDismissed(false);
          setIsToolsMenuOpen(false);
          setIsDocMenuOpen(false);
          return;
        }
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          showToast('Offline — connect to the internet to check for updates.');
          return;
        }
        if ('serviceWorker' in navigator) {
          const reg = await navigator.serviceWorker.getRegistration();
          if (reg) {
            await reg.update();
            if (reg.waiting) {
              setIsPwaUpdateReady(true);
              setIsUpdateBannerDismissed(false);
              setIsToolsMenuOpen(false);
              setIsDocMenuOpen(false);
              return;
            }
          }
        }
        showToast(`Lector v${installedAppVersion} is up to date.`);
        return;
      }

      const result = await checkForGitHubReleaseUpdate({
        currentVersion: installedAppVersion,
        platform: updaterPlatform,
        force: true,
      });

      if (result.status === 'update-available') {
        setAvailableUpdate(result.update);
        setIsUpdateBannerDismissed(false);
        setIsToolsMenuOpen(false);
        setIsDocMenuOpen(false);
      } else if (result.status === 'up-to-date') {
        showToast(`Lector v${installedAppVersion} is up to date.`);
      } else if (result.status === 'offline') {
        showToast('Offline — connect to the internet to check for updates.');
      } else if (result.status === 'error') {
        showToast(result.error);
      }
    } catch {
      showToast('Could not check for updates right now.');
    } finally {
      setIsCheckingUpdate(false);
    }
  }, [isCheckingUpdate, updaterPlatform, isPwaUpdateReady, installedAppVersion, showToast]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    let savedDocId: string | null = null;
    let savedPageNumber: number | null = null;
    try {
      savedDocId = localStorage.getItem('studielasare_current_doc_id');
      const rawPage = Number(localStorage.getItem('studielasare_current_page'));
      if (Number.isFinite(rawPage) && rawPage >= 1) {
        savedPageNumber = rawPage;
      }
    } catch {}

    initializeStudyDatabase()
      .then((data) => {
        if (cancelled) return;
        const selection = resolveStartupDocumentSelection(
          data.documents,
          savedDocId,
          savedPageNumber
        );
        setDocuments(data.documents);
        setHighlights(data.highlights);
        setSavedWords(data.words);
        setCurrentDocId(selection.documentId);
        setCurrentPageNumber(selection.pageNumber);
        if (selection.documentId && selection.pageNumber > 1) {
          setPageJumpRequest({
            pageNumber: selection.pageNumber,
            seq: 1,
          });
        }
        setIsLibraryReady(true);

        if (data.documents.length > 0) {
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
                if (cancelled || deletedDocIdsRef.current.has(staleDoc.id)) {
                  continue;
                }
                const upgraded = await reextractStoredPdfLayout(staleDoc, {
                  shouldAbortSave: () =>
                    cancelled || deletedDocIdsRef.current.has(staleDoc.id),
                });
                if (
                  upgraded &&
                  !cancelled &&
                  !deletedDocIdsRef.current.has(upgraded.id)
                ) {
                  setDocuments((prev) =>
                    prev.map((d) =>
                      d.id === upgraded.id &&
                      !deletedDocIdsRef.current.has(upgraded.id)
                        ? upgraded
                        : d
                    )
                  );
                }
              }
            })();
          }
        }
      })
      .catch((err) => {
        console.error('IndexedDB init error:', err);
        if (!cancelled) {
          setIsLibraryReady(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!isLibraryReady) return;
    const rafId = window.requestAnimationFrame(() => {
      dismissBootSplash();
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [isLibraryReady]);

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
    if (!isLibraryReady) return;
    try {
      if (currentDocId) {
        localStorage.setItem('studielasare_current_doc_id', currentDocId);
        localStorage.setItem(
          'studielasare_current_page',
          String(currentPageNumber)
        );
      } else {
        localStorage.removeItem('studielasare_current_doc_id');
        localStorage.removeItem('studielasare_current_page');
      }
    } catch {}
  }, [isLibraryReady, currentDocId, currentPageNumber]);

  useEffect(() => {
    try {
      localStorage.setItem('studielasare_user_folders', JSON.stringify(folders));
    } catch {}
  }, [folders]);

  useEffect(() => {
    saveBookmarksToStorage(bookmarks);
  }, [bookmarks]);

  const isOnline = useOnlineStatus();
  const env = useEnvironment();
  const isCompactLandscape = env.layout.isCompactLandscape;
  const isPhoneBar = env.isPhone || isCompactLandscape || env.width < 680;
  const isCompactTopBar = (env.isTablet && !env.isLandscape) || env.width < 960;
  const toolsPresence = useAnimatedPresence(isPhoneBar && isToolsMenuOpen, 190);
  const libraryPresence = useAnimatedPresence(isDocMenuOpen, 190);
  const activeThemeIdx =
    readerTheme === 'light' ? 0 : readerTheme === 'sepia' ? 1 : 2;

  useEffect(() => {
    if (!isPhoneBar && isToolsMenuOpen) {
      setIsToolsMenuOpen(false);
    }
  }, [isPhoneBar, isToolsMenuOpen]);

  const maxZoom = getMaxZoomForDevice(env.device);
  const zoomSnapTargets = useMemo(() => getZoomSnapTargets(maxZoom), [maxZoom]);
  useEffect(() => {
    setZoom((z) => clampZoom(z, maxZoom));
  }, [maxZoom]);

  const isReaderMenusDimmed =
    isImmersiveMode &&
    !isDocMenuOpen &&
    !isToolsMenuOpen &&
    !isSettingsOpen &&
    !isSearchBarOpen &&
    !isOverviewOpen &&
    !isStudyDrawerOpen &&
    !exportFallbackPayload;

  useEffect(() => {
    void setNativeImmersiveFullscreen(isImmersiveMode);
    if (!isImmersiveMode) {
      void syncBrowserFullscreen(false);
    }
  }, [isImmersiveMode]);

  const backStateRef = useRef({
    hasExportFallback: false,
    isSettingsOpen: false,
    isOverviewOpen: false,
    isToolsMenuOpen: false,
    isDocMenuOpen: false,
    isSearchBarOpen: false,
    isStudyDrawerOpen: false,
    isImmersiveMode: false,
  });
  backStateRef.current = {
    hasExportFallback: Boolean(exportFallbackPayload),
    isSettingsOpen,
    isOverviewOpen,
    isToolsMenuOpen,
    isDocMenuOpen,
    isSearchBarOpen,
    isStudyDrawerOpen,
    isImmersiveMode,
  };

  useEffect(() => {
    return registerAndroidBackButtonHandler(() => {
      const s = backStateRef.current;
      if (s.hasExportFallback) {
        setExportFallbackPayload(null);
        return true;
      }
      if (s.isSettingsOpen) {
        setIsSettingsOpen(false);
        return true;
      }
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
        setRenamingDocId(null);
        setRenamingTitle('');
        return true;
      }
      if (s.isSearchBarOpen) {
        setIsSearchBarOpen(false);
        setActiveSearchTarget(null);
        return true;
      }
      if (s.isStudyDrawerOpen) {
        setIsStudyDrawerOpen(false);
        return true;
      }
      if (readerBackHandlerRef.current?.()) {
        return true;
      }
      if (s.isImmersiveMode) {
        setIsImmersiveMode(false);
        return true;
      }
      return false;
    });
  }, []);

  const currentDocument = useMemo<StudyDocument | null>(() => {
    if (documents.length === 0) return null;
    if (currentDocId) {
      const found = documents.find((d) => d.id === currentDocId);
      if (found) return found;
    }
    return documents[0] || null;
  }, [documents, currentDocId]);

  const hasCurrentDocument = currentDocument !== null;

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey) {
        if (!hasCurrentDocument) {
          return;
        }
        if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') {
          e.preventDefault();
          setZoom((prev) => stepZoomLevel(prev, 1, maxZoom));
          return;
        }
        if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
          e.preventDefault();
          setZoom((prev) => stepZoomLevel(prev, -1, maxZoom));
          return;
        }
        if (e.key === '0' || e.code === 'Numpad0') {
          e.preventDefault();
          setZoom(100);
          return;
        }
      }
      if (
        (e.metaKey || e.ctrlKey) &&
        (e.key.toLowerCase() === 'k' || e.key.toLowerCase() === 'f')
      ) {
        if (!hasCurrentDocument) {
          return;
        }
        e.preventDefault();
        setIsImmersiveMode(false);
        setIsSettingsOpen(false);
        setIsOverviewOpen(false);
        setIsToolsMenuOpen(false);
        setIsDocMenuOpen(false);
        if (isPhoneBar) {
          setIsStudyDrawerOpen(false);
        }
        const activeEl =
          typeof document !== 'undefined'
            ? (document.activeElement as HTMLElement | null)
            : null;
        const isSearchInputFocused =
          activeEl instanceof HTMLInputElement && activeEl.type === 'search';
        if (isSearchBarOpen && !isSearchInputFocused) {
          setSearchFocusRequestSeq((seq) => seq + 1);
        } else {
          setIsSearchBarOpen((prev) => {
            if (prev) setActiveSearchTarget(null);
            return !prev;
          });
        }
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
        setIsSettingsOpen(false);
        setIsToolsMenuOpen(false);
        setIsDocMenuOpen(false);
        setIsSearchBarOpen(false);
        setActiveSearchTarget(null);
        setIsOverviewOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        if (isDocMenuOpen) {
          if (renamingDocId !== null) {
            setRenamingDocId(null);
            setRenamingTitle('');
            return;
          }
          if (isCreatingFolder) {
            setIsCreatingFolder(false);
            return;
          }
          if (confirmDeleteDocId !== null) {
            setConfirmDeleteDocId(null);
            return;
          }
          if (confirmDeleteFolder !== null) {
            setConfirmDeleteFolder(null);
            return;
          }
          if (movingDocId !== null) {
            setMovingDocId(null);
            return;
          }
          if (libraryQuery.trim()) {
            setLibraryQuery('');
            return;
          }
        }
        setIsDocMenuOpen(false);
        setIsToolsMenuOpen(false);
        setIsSettingsOpen(false);
        setMovingDocId(null);
        setConfirmDeleteDocId(null);
        setConfirmDeleteFolder(null);
        setIsCreatingFolder(false);
        setRenamingDocId(null);
        setRenamingTitle('');
        setIsOverviewOpen(false);
        if (
          !isSearchBarOpen &&
          !isStudyDrawerOpen &&
          !isSettingsOpen &&
          !exportFallbackPayload
        ) {
          setIsImmersiveMode(false);
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    hasCurrentDocument,
    maxZoom,
    isSearchBarOpen,
    isStudyDrawerOpen,
    isSettingsOpen,
    exportFallbackPayload,
    isPhoneBar,
    isDocMenuOpen,
    renamingDocId,
    isCreatingFolder,
    confirmDeleteDocId,
    confirmDeleteFolder,
    movingDocId,
    libraryQuery,
  ]);

  useEffect(() => {
    if (!isLibraryReady || !currentDocument) return;
    const maxPage = Math.max(1, currentDocument.pageCount);
    setCurrentPageNumber((prev) => {
      const clamped = Math.max(1, Math.min(maxPage, prev));
      return clamped === prev ? prev : clamped;
    });
  }, [isLibraryReady, currentDocument?.id, currentDocument?.pageCount]);

  useEffect(() => {
    if (!currentDocument) return;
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
  }, [currentDocument?.id]);

  const currentPage = useMemo(() => {
    if (!currentDocument) return FALLBACK_EMPTY_PAGE;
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
      if (d.folderName) {
        set.add(d.folderName);
      }
    });
    return Array.from(set);
  }, [folders, documents]);

  const currentDocHighlightsCount = useMemo(
    () =>
      currentDocument
        ? highlights.filter((h) => h.documentId === currentDocument.id).length
        : 0,
    [highlights, currentDocument]
  );

  const currentDocBookmarksCount = useMemo(
    () =>
      currentDocument
        ? bookmarks.filter((b) => b.documentId === currentDocument.id).length
        : 0,
    [bookmarks, currentDocument]
  );

  const currentDocWords = useMemo(
    () =>
      currentDocument
        ? savedWords.filter((w) => w.documentId === currentDocument.id)
        : [],
    [savedWords, currentDocument]
  );
  const currentDocWordsCount = currentDocWords.length;

  const isCurrentPageBookmarked = useMemo(
    () =>
      currentDocument
        ? bookmarks.some(
            (b) =>
              b.documentId === currentDocument.id &&
              b.pageNumber === currentPage.pageNumber
          )
        : false,
    [bookmarks, currentDocument, currentPage.pageNumber]
  );

  const docHasExactPdfPages = useMemo(
    () =>
      currentDocument
        ? currentDocument.pages.some((p) =>
            Boolean(p.hasExactLayout && p.pageWidth && p.pageHeight)
          )
        : false,
    [currentDocument]
  );

  const docHasReflowableText = useMemo(
    () =>
      currentDocument
        ? currentDocument.pages.some((p) => pageHasExtractableText(p.paragraphs))
        : false,
    [currentDocument]
  );

  const canTogglePdfViewMode = docHasExactPdfPages && docHasReflowableText;

  const isCurrentDocWrapped = useMemo(
    () =>
      resolveEffectivePageViewMode({
        device: env.device,
        preferredMode: pdfViewMode,
        hasExactLayout: docHasExactPdfPages,
        hasExtractableText: docHasReflowableText,
      }) === 'reflow',
    [env.device, pdfViewMode, docHasExactPdfPages, docHasReflowableText]
  );

  const handleTogglePdfViewMode = useCallback(() => {
    setPdfViewMode(isCurrentDocWrapped ? 'original' : 'reflow');
  }, [isCurrentDocWrapped]);

  const filteredSortedDocuments = useMemo(() => {
    const q = libraryQuery.trim().toLowerCase();
    const filtered = q
      ? documents.filter(
          (d) =>
            d.title.toLowerCase().includes(q) ||
            d.fileName.toLowerCase().includes(q) ||
            (d.folderName?.toLowerCase().includes(q) ?? false)
        )
      : documents;
    return filtered.slice().sort((a, b) => {
      if (librarySort === 'title') {
        return a.title.localeCompare(b.title, undefined, {
          sensitivity: 'base',
        });
      }
      if (librarySort === 'pages') {
        return b.pageCount - a.pageCount || a.title.localeCompare(b.title);
      }
      const timeA = Date.parse(a.lastOpenedAt || a.addedAt || '') || 0;
      const timeB = Date.parse(b.lastOpenedAt || b.addedAt || '') || 0;
      return timeB - timeA;
    });
  }, [documents, libraryQuery, librarySort]);

  const handleSelectDocument = (docId: string) => {
    const nowIso = new Date().toISOString();
    const target = documentsRef.current.find((d) => d.id === docId);
    if (target) {
      const updatedDoc: StudyDocument = { ...target, lastOpenedAt: nowIso };
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? updatedDoc : d))
      );
      void saveDocumentToDb(updatedDoc).catch(() => undefined);
    }
    setCurrentDocId(docId);
    setCurrentPageNumber(1);
    setPageJumpRequest((prev) => ({ pageNumber: 1, seq: (prev?.seq ?? 0) + 1 }));
    setActiveSearchTarget(null);
    setIsDocMenuOpen(false);
    setRenamingDocId(null);
    setRenamingTitle('');
  };

  const handleStartRename = (doc: StudyDocument) => {
    setRenamingDocId(doc.id);
    setRenamingTitle(doc.title);
    setMovingDocId(null);
    setConfirmDeleteDocId(null);
  };

  const handleCommitRename = async (docId: string) => {
    const trimmed = renamingTitle.trim();
    setRenamingDocId(null);
    setRenamingTitle('');
    if (!trimmed) return;
    const target = documentsRef.current.find((d) => d.id === docId);
    if (!target || target.title === trimmed) return;
    const updatedDoc: StudyDocument = { ...target, title: trimmed };
    setDocuments((prev) =>
      prev.map((d) => (d.id === docId ? updatedDoc : d))
    );
    try {
      await saveDocumentToDb(updatedDoc);
      showToast(`Renamed to "${trimmed}".`);
    } catch (err) {
      console.error('Failed to persist document rename:', err);
      setDocuments((prev) =>
        prev.map((d) => (d.id === docId ? { ...d, title: target.title } : d))
      );
      showToast('Could not save the new title.');
    }
  };

  const handleUploadFiles = async (files: File[]) => {
    if (files.length === 0) return;
    const total = files.length;
    let lastUploaded: StudyDocument | null = null;
    let failedCount = 0;

    const langNameMap: Record<string, string> = {
      'sv-SE': 'Swedish',
      'it-IT': 'Italian',
      'es-ES': 'Spanish',
      'en-US': 'English',
    };

    try {
      for (let i = 0; i < total; i += 1) {
        const file = files[i];
        setUploadProgress({
          current: i + 1,
          total,
          fileName: file.name,
        });
        try {
          const newDoc = await parseUploadedPdfFile(file, {
            onBinaryStorageWarning: (name) =>
              showToast(
                `Storage full: "${name}" text was saved, but its PDF pages may not reload offline.`
              ),
          });
          await saveDocumentToDb(newDoc);
          setDocuments((prev) => [newDoc, ...prev]);
          lastUploaded = newDoc;
        } catch (err: unknown) {
          failedCount += 1;
          const msg = err instanceof Error ? err.message : 'Upload failed';
          showToast(total > 1 ? `Failed "${file.name}": ${msg}` : msg);
        }
      }
    } finally {
      setUploadProgress(null);
    }

    if (lastUploaded) {
      setCurrentDocId(lastUploaded.id);
      setCurrentPageNumber(1);
      setPageJumpRequest((prev) => ({
        pageNumber: 1,
        seq: (prev?.seq ?? 0) + 1,
      }));
      if (total === 1) {
        const langName =
          langNameMap[lastUploaded.detectedLang || 'en-US'] || 'English';
        showToast(
          `"${lastUploaded.title}" (${lastUploaded.pageCount} pages, ${langName}) added!`
        );
      } else {
        const addedCount = total - failedCount;
        showToast(
          failedCount > 0
            ? `Added ${addedCount} of ${total} documents (${failedCount} failed).`
            : `Added ${addedCount} documents to your library!`
        );
      }
    }
  };

  const handleToggleBookmarkCurrentPage = useCallback(() => {
    if (!currentDocument) return;
    const snippet = extractPageBookmarkSnippet(currentPage);
    const result = togglePageBookmark(bookmarksRef.current, {
      documentId: currentDocument.id,
      pageNumber: currentPage.pageNumber,
      snippet,
    });
    setBookmarks(result.bookmarks);
    showToast(
      result.added
        ? `Bookmarked page ${currentPage.pageNumber}.`
        : `Removed bookmark for page ${currentPage.pageNumber}.`
    );
  }, [currentDocument, currentPage, showToast]);

  const handleUpdateBookmarkLabel = useCallback(
    (id: string, label?: string) => {
      setBookmarks((prev) => updateBookmarkLabel(prev, id, label));
    },
    []
  );

  const handleDeleteBookmark = useCallback(
    (id: string) => {
      setBookmarks((prev) => prev.filter((b) => b.id !== id));
      showToast('Bookmark removed.');
    },
    [showToast]
  );

  const handleExportNotesMarkdown = useCallback(async () => {
    if (!currentDocument) return;
    const markdown = buildStudyNotesMarkdown(currentDocument, highlights);
    const filename = `${currentDocument.title}-notes.md`;
    const title = `${currentDocument.title} — Study Notes`;
    const res = await exportTextFile({
      filename,
      content: markdown,
      mimeType: 'text/markdown;charset=utf-8',
      title,
      preferMobileShare:
        !env.isDesktopApp && (env.isNative || env.isPhone || env.isTablet),
    });
    if (res.needsFallbackSheet) {
      setExportFallbackPayload({
        title,
        filename: res.filename,
        content: markdown,
        mimeType: 'text/markdown;charset=utf-8',
        copiedToClipboard: res.copiedToClipboard,
      });
      return;
    }
    if (res.method === 'cancelled') {
      return;
    }
    if (res.method === 'share') {
      showToast(`Shared notes for "${currentDocument.title}".`);
    } else if (res.method === 'clipboard') {
      showToast(`Copied notes for "${currentDocument.title}" to clipboard.`);
    } else {
      showToast(`Exported notes for "${currentDocument.title}" as Markdown.`);
    }
  }, [
    currentDocument,
    highlights,
    env.isDesktopApp,
    env.isNative,
    env.isPhone,
    env.isTablet,
    showToast,
  ]);

  const handleCopyNotesMarkdown = useCallback(async () => {
    if (!currentDocument) return;
    const markdown = buildStudyNotesMarkdown(currentDocument, highlights);
    const filename = `${currentDocument.title}-notes.md`;
    const title = `${currentDocument.title} — Study Notes`;
    let copied = false;
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(markdown);
        copied = true;
      } catch {
        copied = false;
      }
    }
    if (copied) {
      showToast(`Copied notes for "${currentDocument.title}" to clipboard.`);
      return;
    }
    setExportFallbackPayload({
      title,
      filename,
      content: markdown,
      mimeType: 'text/markdown;charset=utf-8',
      copiedToClipboard: false,
    });
  }, [currentDocument, highlights, showToast]);

  const handleExportWorkspaceBackup = useCallback(async () => {
    try {
      const bundle = await exportWorkspaceBundle({ folders, bookmarks });
      const jsonString = exportWorkspaceJsonString(bundle);
      const today = new Date().toISOString().slice(0, 10);
      const filename = `lector-workspace-backup-${today}.json`;
      const title = 'Lector Workspace Backup';
      const res = await exportTextFile({
        filename,
        content: jsonString,
        mimeType: 'application/json;charset=utf-8',
        title,
        preferMobileShare:
          !env.isDesktopApp && (env.isNative || env.isPhone || env.isTablet),
      });
      if (res.needsFallbackSheet) {
        setExportFallbackPayload({
          title,
          filename: res.filename,
          content: jsonString,
          mimeType: 'application/json;charset=utf-8',
          copiedToClipboard: res.copiedToClipboard,
        });
        return;
      }
      if (res.method === 'cancelled') {
        return;
      }
      if (res.method === 'share') {
        showToast(`Shared workspace backup (${res.filename}).`);
      } else if (res.method === 'clipboard') {
        showToast('Copied workspace backup JSON to clipboard.');
      } else {
        showToast(`Exported workspace backup (${res.filename}).`);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Backup export failed';
      showToast(`Backup failed: ${msg}`);
    }
  }, [
    folders,
    bookmarks,
    env.isDesktopApp,
    env.isNative,
    env.isPhone,
    env.isTablet,
    showToast,
  ]);

  const handleWordResolved = useCallback(
    (payload: ResolvedWordPayload) => {
      if (!currentDocument) return;
      const normalized = payload.target.word.trim().toLowerCase();
      const id = `word-${currentDocument.id}-${normalized || payload.target.wordIdx}`;
      const entry: SavedWordEntry = {
        id,
        documentId: currentDocument.id,
        word: payload.target.word,
        lemma: payload.explanation.lemma,
        language: payload.explanation.language,
        partOfSpeech: payload.explanation.partOfSpeech,
        meaning: payload.explanation.meaning,
        translationEquivalent: payload.explanation.translationEquivalent,
        pageNumber: payload.target.pageNumber,
        paragraphId: payload.target.paragraphId,
        wordIdx: payload.target.wordIdx,
        sentenceContext: payload.target.sentenceContext,
        lookedUpAt: new Date().toISOString(),
      };
      setSavedWords((prev) => [entry, ...prev.filter((w) => w.id !== id)]);
      void saveWordEntryToDb(entry);
    },
    [currentDocument]
  );

  const handleDeleteSavedWord = useCallback(async (id: string) => {
    setSavedWords((prev) => prev.filter((w) => w.id !== id));
    await deleteWordEntryFromDb(id);
  }, []);

  const handleExportWordsCsv = useCallback(async () => {
    if (!currentDocument) return;
    const csv = buildVocabularyCsv(currentDocument, currentDocWords);
    const filename = `${currentDocument.title}-words.csv`;
    const title = `${currentDocument.title} — Vocabulary`;
    const res = await exportTextFile({
      filename,
      content: csv,
      mimeType: 'text/csv;charset=utf-8',
      title,
      preferMobileShare:
        !env.isDesktopApp && (env.isNative || env.isPhone || env.isTablet),
    });
    if (res.needsFallbackSheet) {
      setExportFallbackPayload({
        title,
        filename: res.filename,
        content: csv,
        mimeType: 'text/csv;charset=utf-8',
        copiedToClipboard: res.copiedToClipboard,
      });
      return;
    }
    if (res.method === 'cancelled') return;
    if (res.method === 'share') {
      showToast(`Shared vocabulary (${res.filename}).`);
    } else if (res.method === 'clipboard') {
      showToast(`Copied vocabulary for "${currentDocument.title}" to clipboard.`);
    } else {
      showToast(`Exported vocabulary (${res.filename}).`);
    }
  }, [
    currentDocument,
    currentDocWords,
    env.isDesktopApp,
    env.isNative,
    env.isPhone,
    env.isTablet,
    showToast,
  ]);

  const handleExportWordsMarkdown = useCallback(async () => {
    if (!currentDocument) return;
    const markdown = buildVocabularyMarkdown(currentDocument, currentDocWords);
    const filename = `${currentDocument.title}-words.md`;
    const title = `${currentDocument.title} — Vocabulary`;
    const res = await exportTextFile({
      filename,
      content: markdown,
      mimeType: 'text/markdown;charset=utf-8',
      title,
      preferMobileShare:
        !env.isDesktopApp && (env.isNative || env.isPhone || env.isTablet),
    });
    if (res.needsFallbackSheet) {
      setExportFallbackPayload({
        title,
        filename: res.filename,
        content: markdown,
        mimeType: 'text/markdown;charset=utf-8',
        copiedToClipboard: res.copiedToClipboard,
      });
      return;
    }
    if (res.method === 'cancelled') return;
    if (res.method === 'share') {
      showToast(`Shared vocabulary (${res.filename}).`);
    } else if (res.method === 'clipboard') {
      showToast(`Copied vocabulary for "${currentDocument.title}" to clipboard.`);
    } else {
      showToast(`Exported vocabulary (${res.filename}).`);
    }
  }, [
    currentDocument,
    currentDocWords,
    env.isDesktopApp,
    env.isNative,
    env.isPhone,
    env.isTablet,
    showToast,
  ]);

  const handleImportWorkspaceBackup = useCallback(
    async (file: File) => {
      try {
        const rawText = await file.text();
        let parsed: unknown;
        try {
          parsed = JSON.parse(rawText);
        } catch {
          showToast('Could not read backup: file is not valid JSON.');
          return;
        }
        const imported = await importWorkspaceBundle(parsed);
        setDocuments(imported.documents);
        setHighlights(imported.highlights);
        setSavedWords(imported.words);
        setFolders((prev) => {
          const merged = new Set<string>(prev);
          for (const f of imported.folders) {
            const trimmed = f.trim();
            if (trimmed) merged.add(trimmed);
          }
          return Array.from(merged);
        });
        setBookmarks((prev) => mergeBookmarks(prev, imported.bookmarks));
        if (
          imported.documents.length > 0 &&
          !imported.documents.some((d) => d.id === currentDocId)
        ) {
          setCurrentDocId(imported.documents[0].id);
          setCurrentPageNumber(1);
        }
        const summary = [
          `${imported.documents.length} PDF${imported.documents.length === 1 ? '' : 's'}`,
          `${imported.highlights.length} note${imported.highlights.length === 1 ? '' : 's'}`,
        ];
        if (imported.words.length > 0) {
          summary.push(
            `${imported.words.length} word${imported.words.length === 1 ? '' : 's'}`
          );
        }
        if (imported.folders.length > 0) {
          summary.push(
            `${imported.folders.length} folder${imported.folders.length === 1 ? '' : 's'}`
          );
        }
        if (imported.bookmarks.length > 0) {
          summary.push(
            `${imported.bookmarks.length} bookmark${imported.bookmarks.length === 1 ? '' : 's'}`
          );
        }
        showToast(`Restored backup: ${summary.join(', ')}.`);
      } catch (err: unknown) {
        const msg =
          err instanceof Error ? err.message : 'Invalid backup file';
        showToast(`Restore failed: ${msg}`);
      }
    },
    [currentDocId, showToast]
  );

  const handleDeleteDocument = async (docId: string) => {
    const toDelete = documents.find((d) => d.id === docId);
    deletedDocIdsRef.current.add(docId);
    await deleteDocumentFromDb(docId);
    evictDocumentThumbnail(docId);

    const updated = documents.filter((d) => d.id !== docId);
    setDocuments(updated);
    setHighlights((prev) => prev.filter((h) => h.documentId !== docId));
    setSavedWords((prev) => prev.filter((w) => w.documentId !== docId));
    setBookmarks((prev) => removeBookmarksForDocument(prev, docId));

    if (currentDocId === docId) {
      if (updated.length > 0) {
        setCurrentDocId(updated[0].id);
        setCurrentPageNumber(1);
      } else {
        setCurrentDocId(null);
        setCurrentPageNumber(1);
        setIsDocMenuOpen(false);
        setIsSearchBarOpen(false);
        setActiveSearchTarget(null);
        setIsStudyDrawerOpen(false);
        setIsImmersiveMode(false);
      }
    }
    if (renamingDocId === docId) {
      setRenamingDocId(null);
      setRenamingTitle('');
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

  const handleDeleteFolder = async (folderName: string) => {
    const affectedDocs = documentsRef.current
      .filter((d) => d.folderName === folderName)
      .map((d) => ({ ...d, folderName: undefined }));
    setFolders((prev) => prev.filter((f) => f !== folderName));
    setDocuments((prev) =>
      prev.map((d) =>
        d.folderName === folderName ? { ...d, folderName: undefined } : d
      )
    );
    if (affectedDocs.length > 0) {
      try {
        await saveDocumentsToDb(affectedDocs);
      } catch (err) {
        console.error('Failed to persist folder deletion on documents:', err);
      }
    }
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
      const docId = currentDocument?.id;
      if (!docId) {
        throw new Error('No active document available for highlighting.');
      }

      const cleanNote =
        note && note.trim() && note.trim() !== 'Yellow Underline'
          ? note.trim()
          : undefined;

      const existing = highlightsRef.current.find(
        (h) =>
          h.documentId === docId &&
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
            documentId: docId,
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
    [currentDocument?.id]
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
      setPageJumpRequest((prev) => ({
        pageNumber: result.pageNumber,
        seq: (prev?.seq ?? 0) + 1,
      }));
      if (result.paragraphId) {
        setParagraphJumpRequest((prev) => ({
          pageNumber: result.pageNumber,
          paragraphId: result.paragraphId,
          seq: (prev?.seq ?? 0) + 1,
        }));
      }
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

  const handleRegisterBackHandler = useCallback(
    (fn: (() => boolean) | null) => {
      readerBackHandlerRef.current = fn;
    },
    []
  );

  const isSepia = readerTheme === 'sepia';

  const renderDocumentCard = (doc: StudyDocument) => {
    const isCurrent = doc.id === currentDocument?.id;
    const isConfirmingDelete = confirmDeleteDocId === doc.id;
    const isMoving = movingDocId === doc.id;
    const isRenaming = renamingDocId === doc.id;
    const thumbUrl = getDocumentThumbnail(doc);

    return (
      <div
        key={doc.id}
        className={`rounded-xl border transition-colors ${
          isCurrent
            ? isSepia
              ? 'bg-[#EAE0C8] border-[#C9B38A] shadow-xs'
              : 'bg-sky-50/80 dark:bg-sky-950/40 border-sky-300 dark:border-sky-700 shadow-xs'
            : isSepia
              ? 'bg-[#FDF9F0] hover:bg-[#F4EEDC] border-[#E4D5B7]'
              : 'bg-white/70 dark:bg-neutral-900/70 hover:bg-neutral-100/80 dark:hover:bg-neutral-800 border-neutral-200 dark:border-neutral-800'
        }`}
      >
        <div className="flex items-center justify-between p-2 gap-2">
          {isRenaming ? (
            <div className="flex-1 flex items-center gap-1.5 min-w-0">
              <input
                type="text"
                autoFocus
                enterKeyHint="done"
                aria-label={`Rename ${doc.title}`}
                value={renamingTitle}
                onChange={(e) => setRenamingTitle(e.target.value)}
                onBlur={() => {
                  if (renamingTitle.trim()) {
                    void handleCommitRename(doc.id);
                  } else {
                    setRenamingDocId(null);
                    setRenamingTitle('');
                  }
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    e.stopPropagation();
                    void handleCommitRename(doc.id);
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    e.stopPropagation();
                    setRenamingDocId(null);
                    setRenamingTitle('');
                  }
                }}
                className={`flex-1 min-w-0 px-2.5 py-1.5 sm:px-2 sm:py-1 text-base sm:text-xs rounded-lg border focus:outline-none focus:ring-1 focus:ring-sky-500 ${
                  isSepia
                    ? 'border-[#C9B38A] bg-[#FDF9F0] text-[#2F2418]'
                    : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-black dark:text-white'
                }`}
              />
              <button
                type="button"
                aria-label="Save new title"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handleCommitRename(doc.id)}
                disabled={!renamingTitle.trim()}
                className="lector-press min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-50 transition-colors cursor-pointer shrink-0"
              >
                <Check className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
              <button
                type="button"
                aria-label="Cancel rename"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  setRenamingDocId(null);
                  setRenamingTitle('');
                }}
                className={`lector-press min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
                  isSepia
                    ? 'text-[#6A543B] hover:bg-[#EAE0C8]'
                    : 'text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800'
                }`}
              >
                <X className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
              </button>
            </div>
          ) : (
            <>
              {/* Select document + PDF page preview thumbnail */}
              <button
                type="button"
                onClick={() => handleSelectDocument(doc.id)}
                className="lector-press-subtle flex-1 flex items-center gap-2.5 text-left min-w-0 min-h-[44px] cursor-pointer rounded-lg"
              >
                {/* Miniature PDF page preview thumbnail */}
                <div
                  className={`w-9 h-12 rounded border overflow-hidden shrink-0 shadow-2xs flex items-center justify-center ${
                    isSepia
                      ? 'border-[#D9C7A3] bg-[#FDF9F0]'
                      : 'border-neutral-300 dark:border-neutral-700 bg-white'
                  }`}
                >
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
                          ? isSepia
                            ? 'text-[#2F2418]'
                            : 'text-sky-700 dark:text-sky-300'
                          : isSepia
                            ? 'text-[#2F2418]'
                            : 'text-black dark:text-white'
                      }`}
                    >
                      {doc.title}
                    </span>
                    {isCurrent && (
                      <span
                        className={`text-[10px] font-bold px-1.5 py-0.2 rounded shrink-0 ${
                          isSepia
                            ? 'bg-[#D9C7A3]/60 text-[#4A3823]'
                            : 'bg-sky-100 dark:bg-sky-900/80 text-sky-700 dark:text-sky-300'
                        }`}
                      >
                        Active
                      </span>
                    )}
                  </div>
                  <div
                    className={`flex items-center gap-2 text-[10px] mt-0.5 ${
                      isSepia
                        ? 'text-[#6A543B]'
                        : 'text-neutral-500 dark:text-neutral-400'
                    }`}
                  >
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
              <div className="flex items-center gap-0.5 shrink-0">
                {/* Rename document */}
                <button
                  type="button"
                  onClick={() => handleStartRename(doc)}
                  aria-label={`Rename ${doc.title}`}
                  title="Rename PDF"
                  className={`lector-press min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                    isSepia
                      ? 'text-[#7A6246] hover:text-[#2F2418] hover:bg-[#EAE0C8]'
                      : 'text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Pencil className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>

                {/* Move to folder */}
                <button
                  type="button"
                  onClick={() => {
                    setConfirmDeleteDocId(null);
                    setMovingDocId(isMoving ? null : doc.id);
                  }}
                  aria-label={`Move ${doc.title} to folder`}
                  title="Move to folder"
                  className={`lector-press min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                    isMoving
                      ? 'bg-amber-100 dark:bg-amber-950 text-amber-700 dark:text-amber-300'
                      : isSepia
                        ? 'text-[#7A6246] hover:text-[#2F2418] hover:bg-[#EAE0C8]'
                        : 'text-neutral-400 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Folder className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>

                {/* Delete document */}
                <button
                  type="button"
                  onClick={() => {
                    setMovingDocId(null);
                    setConfirmDeleteDocId(isConfirmingDelete ? null : doc.id);
                  }}
                  aria-label={`Delete ${doc.title}`}
                  title="Delete PDF from library"
                  className={`lector-press min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg text-xs transition-colors cursor-pointer ${
                    isConfirmingDelete
                      ? 'bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300'
                      : 'text-neutral-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50'
                  }`}
                >
                  <Trash2 className="w-4 h-4 sm:w-3.5 sm:h-3.5" />
                </button>
              </div>
            </>
          )}
        </div>

        {/* Inline Folder Selector Popover */}
        {isMoving && !isRenaming && (
          <div
            className={`px-2.5 pb-2.5 pt-1.5 border-t text-xs ${
              isSepia
                ? 'border-[#E4D5B7] bg-[#F4EEDC]'
                : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/90'
            }`}
          >
            <span
              className={`text-[10px] font-medium block mb-1.5 ${
                isSepia
                  ? 'text-[#6A543B]'
                  : 'text-neutral-500 dark:text-neutral-400'
              }`}
            >
              Select target folder:
            </span>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                onClick={() => handleUpdateDocumentFolder(doc.id, undefined)}
                className={`lector-press min-h-[36px] sm:min-h-0 px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-md text-[11px] sm:text-[10px] font-medium border transition-colors cursor-pointer ${
                  !doc.folderName
                    ? 'bg-sky-600 text-white border-sky-600'
                    : isSepia
                      ? 'bg-[#FDF9F0] text-[#2F2418] border-[#D9C7A3] hover:border-sky-500'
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
                  className={`lector-press min-h-[36px] sm:min-h-0 inline-flex items-center gap-1 px-2.5 sm:px-2 py-1 sm:py-0.5 rounded-md text-[11px] sm:text-[10px] font-medium border transition-colors cursor-pointer ${
                    doc.folderName === fName
                      ? 'bg-amber-600 text-white border-amber-600'
                      : isSepia
                        ? 'bg-[#FDF9F0] text-[#2F2418] border-[#D9C7A3] hover:border-amber-500'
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
        {isConfirmingDelete && !isRenaming && (
          <div className="px-2.5 pb-2.5 pt-2 border-t border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/40 text-[11px]">
            <p className="text-rose-700 dark:text-rose-300 font-medium mb-1.5">
              Delete <strong>"{doc.title}"</strong> permanently?
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => handleDeleteDocument(doc.id)}
                className="lector-press min-h-[38px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium transition-colors cursor-pointer"
              >
                Yes, delete
              </button>
              <button
                type="button"
                onClick={() => setConfirmDeleteDocId(null)}
                className="lector-press min-h-[38px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-lg bg-white dark:bg-neutral-800 border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-300 text-[11px] hover:bg-neutral-100 dark:hover:bg-neutral-700 transition-colors cursor-pointer"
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
    const supported = files.filter((f) => /\.(pdf|txt|md)$/i.test(f.name));
    if (supported.length > 0) {
      void handleUploadFiles(supported);
    } else if (files.length > 0) {
      showToast('Drop a .pdf, .txt, or .md file to open it locally.');
    }
  };

  if (!isLibraryReady) {
    return (
      <div
        aria-busy="true"
        className={`h-full min-h-[100dvh] w-full overflow-hidden ${
          readerTheme === 'sepia'
            ? 'bg-[#F4EEDC] text-[#2F2418]'
            : 'bg-white dark:bg-black text-black dark:text-white'
        }`}
      />
    );
  }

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
          className="fixed inset-0 z-[70] flex items-center justify-center bg-sky-950/45 lector-backdrop-enter pointer-events-none p-6"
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
        multiple
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files || []);
          if (files.length > 0) {
            void handleUploadFiles(files);
            e.target.value = '';
          }
        }}
      />
      {/* Hidden Backup JSON Input for Workspace Restore */}
      <input
        ref={backupInputRef}
        type="file"
        accept=".json,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) {
            void handleImportWorkspaceBackup(file);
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
              ? 'calc(var(--sat) + 0.3rem)'
              : 'calc(var(--sat) + 0.75rem)',
          left: 'calc(var(--sal) + 0.5rem)',
          right: 'calc(var(--sar) + 0.5rem)',
        }}
        className={`pointer-events-none fixed z-40 flex items-center justify-center [transform:translateZ(0)] transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
          isReaderMenusDimmed
            ? 'opacity-0 -translate-y-2.5 scale-[0.98]'
            : 'opacity-100 translate-y-0 scale-100'
        }`}
      >
        {isPhoneBar ? (
          /* Reading-First Phone Header — sleek balanced touch controls */
          <div
            className={`liquid-glass-bar flex items-center justify-between gap-1 w-full max-w-[540px] overflow-x-auto no-scrollbar ${
              isCompactLandscape
                ? 'px-1.5 py-0.5 min-h-[40px] rounded-xl text-xs'
                : 'px-1.5 py-0.5 min-h-[42px] rounded-2xl text-xs'
            } text-black dark:text-white ${
              isReaderMenusDimmed ? 'pointer-events-none' : 'pointer-events-auto'
            }`}
          >
            {/* 1. Library / PDF Switcher */}
            <button
              type="button"
              aria-expanded={isDocMenuOpen}
              aria-haspopup="dialog"
              aria-label={
                currentDocument
                  ? `Library — current PDF: ${currentDocument.title}`
                  : 'Library — no PDFs yet'
              }
              onClick={() => {
                setToolsDragY(0);
                setIsToolsMenuOpen(false);
                setIsSearchBarOpen(false);
                setIsStudyDrawerOpen(false);
                setActiveSearchTarget(null);
                setIsDocMenuOpen((prev) => !prev);
              }}
              className={`lector-press inline-flex items-center justify-center ${
                isCompactLandscape ? 'min-w-[40px] h-9' : 'min-w-[40px] h-10'
              } rounded-xl border transition-colors shrink-0 cursor-pointer ${
                isDocMenuOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 text-sky-900 dark:text-sky-200'
                  : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12 hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] text-sky-600 dark:text-sky-400'
              }`}
              title={
                currentDocument
                  ? `Library (${currentDocument.title})`
                  : 'Library'
              }
            >
              <BookOpen className="w-4 h-4 shrink-0" />
            </button>

            {currentDocument ? (
              <>
                {/* 2. Direct Inline Page Jumper */}
                <div
                  title="Jump directly to page"
                  className={`inline-flex items-center px-2 ${
                    isCompactLandscape ? 'min-w-[44px] h-9' : 'min-w-[44px] h-10'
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
                    className="lector-compact-select font-semibold bg-transparent text-sky-800 dark:text-sky-300 focus:outline-none cursor-pointer"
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

                {/* Optional 1-tap Wrap / Original PDF Toggle (shown on PDFs with extractable text) */}
                {canTogglePdfViewMode && (
                  <button
                    type="button"
                    aria-pressed={isCurrentDocWrapped}
                    aria-label={
                      isCurrentDocWrapped
                        ? 'Adaptive text wrap active — switch to original PDF layout'
                        : 'Original PDF layout active — switch to adaptive wrapped text'
                    }
                    onClick={handleTogglePdfViewMode}
                    title={
                      isCurrentDocWrapped
                        ? 'Adaptive text wrap (wraps to screen on zoom) — tap for Original PDF'
                        : 'Original PDF layout — tap for Adaptive text wrap'
                    }
                    className={`lector-press inline-flex items-center justify-center ${
                      isCompactLandscape ? 'min-w-[40px] h-9' : 'min-w-[40px] h-10'
                    } rounded-xl border transition-colors shrink-0 cursor-pointer ${
                      isCurrentDocWrapped
                        ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 text-sky-800 dark:text-sky-200'
                        : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12 text-neutral-700 dark:text-neutral-200'
                    }`}
                  >
                    {isCurrentDocWrapped ? (
                      <WrapText className="w-4 h-4 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 shrink-0" />
                    )}
                  </button>
                )}

                {/* 3. Study Drawer (Notes, Words, Outline, Bookmarks) */}
                <button
                  type="button"
                  aria-expanded={isStudyDrawerOpen}
                  aria-label={`Study drawer (${currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount} saved items)`}
                  onClick={() => {
                    setToolsDragY(0);
                    setIsDocMenuOpen(false);
                    setIsToolsMenuOpen(false);
                    setIsSettingsOpen(false);
                    setIsSearchBarOpen(false);
                    setIsOverviewOpen(false);
                    setActiveSearchTarget(null);
                    setIsStudyDrawerOpen((prev) => !prev);
                  }}
                  className={`lector-press relative inline-flex items-center justify-center ${
                    isCompactLandscape ? 'min-w-[40px] h-9' : 'min-w-[40px] h-10'
                  } rounded-xl transition-colors shrink-0 cursor-pointer ${
                    isStudyDrawerOpen
                      ? 'bg-sky-500/20 dark:bg-sky-400/25 text-sky-900 dark:text-sky-200 border border-sky-500/40'
                      : 'hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-700 dark:text-neutral-200'
                  }`}
                  title="Study Drawer (Notes, Words, Outline & Bookmarks)"
                >
                  <NotebookText className="w-4 h-4 shrink-0" />
                  {currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount > 0 && (
                    <span
                      aria-hidden="true"
                      className="absolute top-1 right-1 min-w-[15px] h-[15px] px-0.5 rounded-full bg-sky-600 text-white text-[9px] font-bold leading-[15px] text-center"
                    >
                      {currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount > 99
                        ? '99+'
                        : currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount}
                    </span>
                  )}
                </button>

                {/* 4. Search */}
                <button
                  type="button"
                  aria-pressed={isSearchBarOpen}
                  aria-label="Search in document"
                  onClick={() => {
                    setToolsDragY(0);
                    setIsToolsMenuOpen(false);
                    setIsDocMenuOpen(false);
                    setIsStudyDrawerOpen(false);
                    setIsSearchBarOpen((prev) => {
                      if (prev) setActiveSearchTarget(null);
                      return !prev;
                    });
                  }}
                  className={`lector-press inline-flex items-center justify-center ${
                    isCompactLandscape ? 'min-w-[40px] h-9' : 'min-w-[40px] h-10'
                  } rounded-xl transition-colors shrink-0 cursor-pointer ${
                    isSearchBarOpen
                      ? 'bg-sky-500/20 dark:bg-sky-400/25 text-sky-900 dark:text-sky-200'
                      : 'hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-800 dark:text-neutral-100'
                  }`}
                  title="Search in PDF"
                >
                  <Search className="w-4 h-4 text-sky-600 dark:text-sky-400" />
                </button>
              </>
            ) : (
              <span className="font-display text-sm font-bold tracking-tight text-black dark:text-white select-none px-2">
                Lector
              </span>
            )}

            {/* Optional Offline badge when offline */}
            {!isOnline && (
              <span
                role="status"
                aria-label="Offline mode"
                title="Offline mode — cached PDFs and local annotations remain available"
                className="inline-flex items-center justify-center p-1.5 rounded-lg bg-amber-500/15 border border-amber-500/40 text-amber-800 dark:text-amber-200 shrink-0"
              >
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              </span>
            )}

            {/* 5. Aa Display & Study Tools Trigger */}
            <button
              type="button"
              aria-expanded={isToolsMenuOpen}
              aria-haspopup="dialog"
              aria-label="Reader display, bookmark, underline, zoom, and study tools"
              onClick={() => {
                setToolsDragY(0);
                setIsDocMenuOpen(false);
                setIsSettingsOpen(false);
                setIsSearchBarOpen(false);
                setIsStudyDrawerOpen(false);
                setActiveSearchTarget(null);
                setIsToolsMenuOpen((prev) => !prev);
              }}
              className={`lector-press relative inline-flex items-center justify-center gap-1 px-2 ${
                isCompactLandscape ? 'min-w-[42px] h-9 text-xs' : 'min-w-[42px] h-10 text-xs'
              } rounded-xl border font-semibold transition-colors shrink-0 cursor-pointer ${
                isToolsMenuOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 text-sky-900 dark:text-sky-200'
                  : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100'
              }`}
              title="Display, bookmark, underline, zoom & tools"
            >
              <span className="font-reader font-bold leading-none">Aa</span>
              <SlidersHorizontal className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
              {currentDocument && (underlineMode || isCurrentPageBookmarked || zoom !== 100) && (
                <span
                  aria-hidden="true"
                  className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-sky-500 dark:bg-sky-400"
                />
              )}
            </button>

            {/* 6. Settings Gear Trigger */}
            <button
              type="button"
              aria-expanded={isSettingsOpen}
              aria-haspopup="dialog"
              aria-label="Settings"
              title="Settings"
              onClick={() => {
                setToolsDragY(0);
                setIsDocMenuOpen(false);
                setIsToolsMenuOpen(false);
                setIsSearchBarOpen(false);
                setIsOverviewOpen(false);
                setActiveSearchTarget(null);
                setIsSettingsOpen((prev) => !prev);
              }}
              className={`lector-press inline-flex items-center justify-center ${
                isCompactLandscape ? 'min-w-[38px] h-9' : 'min-w-[40px] h-10'
              } rounded-xl border transition-colors shrink-0 cursor-pointer ${
                isSettingsOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 text-sky-900 dark:text-sky-200'
                  : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100'
              }`}
            >
              <Settings className="w-4 h-4 shrink-0" />
            </button>
          </div>
        ) : (
            <div
              className={`liquid-glass-bar flex items-center ${
                isCompactTopBar
                  ? 'gap-0.5 px-1.5 py-1.5 min-h-[48px]'
                  : 'gap-1 xl:gap-1.5 2xl:gap-2 px-2 lg:px-2.5 xl:px-3.5 2xl:px-4 py-1.5 xl:py-2 min-h-[50px] xl:min-h-[56px] 2xl:min-h-[60px]'
              } rounded-2xl text-xs sm:text-sm overflow-x-auto no-scrollbar text-black dark:text-white max-w-full ${
                isReaderMenusDimmed ? 'pointer-events-none' : 'pointer-events-auto'
              }`}
            >
              {/* App Brand */}
              <span className="hidden xl:inline font-display text-sm 2xl:text-base font-bold tracking-tight text-black dark:text-white whitespace-nowrap shrink-0 px-1 select-none">
                Lector
              </span>

              <div className="hidden xl:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />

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
              className={`lector-press flex items-center gap-1 pl-2 pr-1 ${
                isCompactTopBar
                  ? 'min-h-[36px] py-1.5'
                  : env.isTablet
                    ? 'min-h-[38px] py-1.5'
                    : 'py-1.5'
              } rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] border border-slate-900/10 dark:border-white/12 transition-colors text-left cursor-pointer shrink-0`}
              title={
                currentDocument
                  ? `Manage PDFs & folders (${currentDocument.title})`
                  : 'Open library, backup restore & updates'
              }
            >
              <BookOpen className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span
                className={`text-xs xl:text-[13px] font-medium text-neutral-900 dark:text-white truncate ${
                  isCompactTopBar
                    ? 'max-w-[68px]'
                    : 'max-w-[90px] lg:max-w-[110px] xl:max-w-[140px] 2xl:max-w-[200px]'
                }`}
              >
                {currentDocument ? currentDocument.title : 'Library'}
              </span>
              {currentDocument && (
                <span
                  title={`${currentDocument.pageCount} pages in this PDF`}
                  className="hidden xl:inline-flex items-center text-[11px] font-mono-num font-semibold text-sky-800 dark:text-sky-300 px-1.5 py-0.5 rounded-md bg-white/75 dark:bg-white/10 border border-sky-300/60 dark:border-sky-400/25 shrink-0 whitespace-nowrap"
                >
                  <span>{currentDocument.pageCount}</span>
                  <span className="hidden 2xl:inline">&nbsp;pages</span>
                  <span className="2xl:hidden">p</span>
                </span>
              )}
              <ChevronDown
                className={`w-3.5 h-3.5 text-neutral-600 dark:text-neutral-300 transition-transform duration-200 shrink-0 ${
                  isDocMenuOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            {currentDocument && (
              <>
                {/* Direct Page Jumper (Page X of Y) */}
                <div
                  title="Jump directly to page"
                  className={`flex items-center gap-0.5 px-1.5 ${
                    isCompactTopBar
                      ? 'min-h-[36px] py-1'
                      : env.isTablet
                        ? 'min-h-[38px] py-1.5'
                        : 'py-1.5'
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
                    className="text-xs font-semibold bg-transparent text-sky-800 dark:text-sky-300 focus:outline-none cursor-pointer"
                  >
                    {currentDocument.pages.map((p) => (
                      <option
                        key={p.pageNumber}
                        value={p.pageNumber}
                        className="bg-white dark:bg-black text-black dark:text-white"
                      >
                        {isCompactTopBar
                          ? `${p.pageNumber}/${currentDocument.pageCount}`
                          : `Page ${p.pageNumber}/${currentDocument.pageCount}`}
                      </option>
                    ))}
                  </select>
                </div>

                {/* 1-tap Bookmark current page */}
                <button
                  type="button"
                  aria-pressed={isCurrentPageBookmarked}
                  aria-label={
                    isCurrentPageBookmarked
                      ? `Remove bookmark for page ${currentPage.pageNumber}`
                      : `Bookmark page ${currentPage.pageNumber}`
                  }
                  onClick={handleToggleBookmarkCurrentPage}
                  title={
                    isCurrentPageBookmarked
                      ? `Bookmarked page ${currentPage.pageNumber} (click to remove)`
                      : `Bookmark page ${currentPage.pageNumber}`
                  }
                  className={`lector-press inline-flex items-center justify-center ${
                    isCompactTopBar
                      ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                      : env.isTablet
                        ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                        : 'p-1.5 xl:p-2'
                  } rounded-xl transition-colors cursor-pointer shrink-0 ${
                    isCurrentPageBookmarked
                      ? 'bg-amber-300/45 dark:bg-amber-400/25 text-amber-800 dark:text-amber-300 border border-amber-500/50'
                      : 'text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.07] dark:hover:bg-white/12'
                  }`}
                >
                  <Bookmark
                    className={`w-4 h-4 ${
                      isCurrentPageBookmarked ? 'fill-current' : ''
                    }`}
                  />
                </button>

                {/* Study Drawer (Notes, Words, Outline & Bookmarks) */}
                <button
                  type="button"
                  aria-expanded={isStudyDrawerOpen}
                  aria-label={`Open study drawer (${currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount} saved items)`}
                  onClick={() => {
                    setIsDocMenuOpen(false);
                    setIsSettingsOpen(false);
                    setIsOverviewOpen(false);
                    setIsSearchBarOpen(false);
                    setActiveSearchTarget(null);
                    setIsStudyDrawerOpen((prev) => !prev);
                  }}
                  title="Study Drawer — Notes, Words, Outline & Bookmarks"
                  className={`lector-press relative inline-flex items-center justify-center gap-1 ${
                    isCompactTopBar
                      ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                      : env.isTablet
                        ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                        : 'px-2 xl:px-2.5 py-1.5'
                  } rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isStudyDrawerOpen
                      ? 'bg-sky-500/20 dark:bg-sky-400/25 text-sky-900 dark:text-sky-200 font-semibold border border-sky-500/40'
                      : 'hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-800 dark:text-neutral-100'
                  }`}
                >
                  <NotebookText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  {!isCompactTopBar && (
                    <span className="hidden xl:inline text-xs 2xl:text-[13px]">
                      Study
                    </span>
                  )}
                  {currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount > 0 && (
                    <span className="inline-flex items-center justify-center min-w-[16px] h-[16px] px-1 rounded-full bg-sky-600/90 text-white text-[10px] font-mono-num font-bold leading-none">
                      {currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount > 99
                        ? '99+'
                        : currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount}
                    </span>
                  )}
                </button>

                {/* Subtle session reading timer for current document (isolated leaf component) */}
                {!(isCompactTopBar || env.width < 1280) && (
                  <SessionReadingTimer
                    docId={currentDocument.id}
                    docTitle={currentDocument.title}
                  />
                )}
              </>
            )}

            {/* Upload Button */}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              aria-label="Upload PDF or text document"
              title="Upload PDF or text document (or drag & drop anywhere)"
              className={`lector-press inline-flex items-center justify-center ${
                isCompactTopBar
                  ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                  : env.isTablet
                    ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                    : 'p-1.5 xl:p-2'
              } rounded-xl text-neutral-800 dark:text-neutral-100 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 transition-colors cursor-pointer shrink-0`}
            >
              <Upload className="w-4 h-4" />
            </button>

            <div className="hidden xl:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />

            {currentDocument && (
              <>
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
                  className={`lector-press inline-flex items-center justify-center gap-1 ${
                    isCompactTopBar
                      ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                      : env.isTablet
                        ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                        : 'px-2 xl:px-2.5 py-1.5'
                  } rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSearchBarOpen
                      ? 'bg-sky-500/20 dark:bg-sky-400/25 text-sky-900 dark:text-sky-200 font-semibold'
                      : 'hover:bg-slate-900/[0.07] dark:hover:bg-white/12 text-neutral-800 dark:text-neutral-100'
                  }`}
                  title="Open floating search bar (⌘K)"
                >
                  <Search className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  {!isCompactTopBar && (
                    <span className="hidden xl:inline text-xs 2xl:text-[13px]">
                      Search
                    </span>
                  )}
                  {env.inputMode !== 'touch' && !isCompactTopBar && (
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
                  className={`lector-press inline-flex items-center justify-center gap-1 ${
                    isCompactTopBar
                      ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                      : env.isTablet
                        ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                        : 'px-2 xl:px-2.5 py-1.5'
                  } text-xs 2xl:text-[13px] font-semibold rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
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
                  {!isCompactTopBar && (
                    <span className="hidden xl:inline text-xs 2xl:text-[13px]">
                      Underline
                    </span>
                  )}
                </button>

                <div className="hidden xl:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />
              </>
            )}

            {currentDocument && (
              <>
                {/* Smooth Magnetic Zoom Controls (50%–250% phone, 50%–400% tablet/desktop) */}
                <div
                  title={`Page zoom (${zoom}%) — hold Ctrl + Scroll, use Ctrl +/-/0, or drag slider (click % to reset)`}
                  className="flex items-center gap-0.5 xl:gap-1 px-1 xl:px-1.5 py-0.5 xl:py-1 rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 shrink-0"
                >
                  <ZoomIn className="hidden 2xl:block w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 ml-0.5" />
                  <button
                    type="button"
                    aria-label="Zoom out"
                    title="Zoom out (Ctrl+-)"
                    disabled={zoom <= MIN_ZOOM}
                    onClick={() => setZoom((prev) => stepZoomLevel(prev, -1, maxZoom))}
                    className={`lector-press ${
                      env.isTablet ? 'w-7 h-7' : 'w-5 h-5'
                    } inline-flex items-center justify-center rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 hover:text-black dark:hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0`}
                  >
                    <Minus className={env.isTablet ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
                  </button>
                  {!isCompactTopBar && (
                    <div className="relative flex items-center w-12 lg:w-14 xl:w-20 2xl:w-24">
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute left-[6px] right-[6px] bottom-[-4px] h-[3px]"
                      >
                        {zoomSnapTargets.map((target) => {
                          const pct =
                            ((target - MIN_ZOOM) / (maxZoom - MIN_ZOOM)) * 100;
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
                        max={maxZoom}
                        step={1}
                        value={zoom}
                        onChange={(e) =>
                          setZoom(snapZoomLevel(parseInt(e.target.value, 10), maxZoom))
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
                            e.preventDefault();
                            setZoom((prev) => stepZoomLevel(prev, 1, maxZoom));
                          } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
                            e.preventDefault();
                            setZoom((prev) => stepZoomLevel(prev, -1, maxZoom));
                          }
                        }}
                        style={
                          {
                            '--slider-pct': `${((zoom - MIN_ZOOM) / (maxZoom - MIN_ZOOM)) * 100}%`,
                          } as React.CSSProperties
                        }
                        className="lector-slider relative z-10 w-full"
                      />
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label="Zoom in"
                    title="Zoom in (Ctrl++)"
                    disabled={zoom >= maxZoom}
                    onClick={() => setZoom((prev) => stepZoomLevel(prev, 1, maxZoom))}
                    className={`lector-press ${
                      env.isTablet ? 'w-7 h-7' : 'w-5 h-5'
                    } inline-flex items-center justify-center rounded-md text-neutral-700 dark:text-neutral-200 hover:bg-slate-900/[0.08] dark:hover:bg-white/15 hover:text-black dark:hover:text-white disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0`}
                  >
                    <Plus className={env.isTablet ? 'w-3.5 h-3.5' : 'w-3 h-3'} />
                  </button>
                  <button
                    type="button"
                    aria-label="Reset zoom to 100%"
                    onClick={() => setZoom(100)}
                    className={`lector-press ${
                      env.isTablet ? 'min-h-[28px] px-1' : 'w-9'
                    } text-right text-xs font-mono-num font-semibold text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer transition-colors shrink-0`}
                    title="Click to reset zoom to 100% (Ctrl+0)"
                  >
                    {zoom}%
                  </button>
                </div>

                {canTogglePdfViewMode && (
                  <button
                    type="button"
                    aria-pressed={isCurrentDocWrapped}
                    aria-label={
                      isCurrentDocWrapped
                        ? 'Adaptive text wrap active — switch to original PDF layout'
                        : 'Original PDF layout — switch to adaptive wrapped text'
                    }
                    onClick={handleTogglePdfViewMode}
                    title={
                      isCurrentDocWrapped
                        ? 'Adaptive text wrap active — click for Original PDF layout'
                        : 'Original PDF layout — click to wrap text smoothly when zooming'
                    }
                    className={`lector-press inline-flex items-center justify-center gap-1 ${
                      isCompactTopBar
                        ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                        : env.isTablet
                          ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                          : 'px-2 py-1.5'
                    } rounded-xl border transition-colors cursor-pointer shrink-0 ${
                      isCurrentDocWrapped
                        ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 dark:border-sky-400/35 text-sky-900 dark:text-sky-200'
                        : 'bg-slate-900/[0.05] dark:bg-white/[0.08] hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400'
                    }`}
                  >
                    {isCurrentDocWrapped ? (
                      <WrapText className="w-4 h-4 shrink-0" />
                    ) : (
                      <FileText className="w-4 h-4 shrink-0" />
                    )}
                    <span className="hidden 2xl:inline text-xs font-semibold">
                      {isCurrentDocWrapped ? 'Wrap' : 'PDF'}
                    </span>
                  </button>
                )}

                <div className="hidden xl:block h-5 w-px bg-slate-900/15 dark:bg-white/15 shrink-0" />
              </>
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

            {/* Settings Gear Trigger */}
            <button
              type="button"
              aria-expanded={isSettingsOpen}
              aria-haspopup="dialog"
              aria-label="Settings"
              title="Settings"
              onClick={() => {
                setIsDocMenuOpen(false);
                setIsSearchBarOpen(false);
                setIsOverviewOpen(false);
                setActiveSearchTarget(null);
                setIsSettingsOpen((prev) => !prev);
              }}
              className={`lector-press inline-flex items-center justify-center gap-1 ${
                isCompactTopBar
                  ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                  : env.isTablet
                    ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                    : 'px-2 2xl:px-2.5 py-1.5'
              } rounded-xl border transition-colors cursor-pointer shrink-0 ${
                isSettingsOpen
                  ? 'bg-sky-500/20 dark:bg-sky-400/25 border-sky-500/40 dark:border-sky-400/35 text-sky-900 dark:text-sky-200'
                  : 'bg-slate-900/[0.05] dark:bg-white/[0.08] hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400'
              }`}
            >
              <Settings className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
              <span className="hidden 2xl:inline text-[13px] font-semibold">
                Settings
              </span>
            </button>

            {/* Full Immersive Mode button */}
            {currentDocument && (
              <button
                type="button"
                aria-pressed={isImmersiveMode}
                aria-label="Enter full immersive mode"
                onClick={() => {
                  setIsDocMenuOpen(false);
                  setIsToolsMenuOpen(false);
                  setIsSettingsOpen(false);
                  setIsSearchBarOpen(false);
                  setIsOverviewOpen(false);
                  setIsImmersiveMode(true);
                  void syncBrowserFullscreen(true);
                }}
                title="Full immersive mode (Esc to exit)"
                className={`lector-press inline-flex items-center justify-center gap-1 ${
                  isCompactTopBar
                    ? 'min-w-[34px] min-h-[36px] px-1.5 py-1.5'
                    : env.isTablet
                      ? 'min-w-[38px] min-h-[38px] px-2 py-1.5'
                      : 'px-2 2xl:px-2.5 py-1.5'
                } rounded-xl bg-slate-900/[0.05] dark:bg-white/[0.08] hover:bg-slate-900/[0.09] dark:hover:bg-white/[0.15] border border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 hover:text-sky-600 dark:hover:text-sky-400 transition-colors cursor-pointer shrink-0`}
              >
                <Maximize2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span className="hidden 2xl:inline text-[13px] font-semibold">
                  Immersive
                </span>
              </button>
            )}
          </div>
        )}
      </header>

      {/* Standalone First-Time Android / App Download Box (docked cleanly above bottom bar, hidden when overlays/immersive active) */}
      <PWAInstallButton
        readerTheme={readerTheme}
        bottomOffsetPx={
          env.layout.footerHeightPx +
          (isPhoneBar ? (isCompactLandscape ? 14 : 24) : 26)
        }
        isHidden={
          isReaderMenusDimmed ||
          isImmersiveMode ||
          isDocMenuOpen ||
          isToolsMenuOpen ||
          isSettingsOpen ||
          isSearchBarOpen ||
          isOverviewOpen ||
          isStudyDrawerOpen ||
          isReaderOverlayOpen ||
          isUpdateBannerVisible ||
          Boolean(uploadProgress) ||
          env.isKeyboardOpen ||
          Boolean(exportFallbackPayload)
        }
      />

      {/* Non-blocking In-App Update Card (Android APK installer, Desktop direct download, Web/PWA reload) */}
      <AppUpdateBanner
        releaseUpdate={isUpdateBannerDismissed ? null : availableUpdate}
        pwaUpdateReady={isPwaUpdateReady && !isUpdateBannerDismissed}
        platform={updaterPlatform}
        readerTheme={readerTheme}
        bottomOffsetPx={
          env.layout.footerHeightPx +
          (isPhoneBar ? (isCompactLandscape ? 14 : 24) : 26) +
          (uploadProgress && env.width < 640 ? 64 : 0)
        }
        isHidden={
          isReaderMenusDimmed ||
          isImmersiveMode ||
          isDocMenuOpen ||
          isToolsMenuOpen ||
          isSettingsOpen ||
          isSearchBarOpen ||
          isOverviewOpen ||
          isStudyDrawerOpen ||
          isReaderOverlayOpen ||
          env.isKeyboardOpen ||
          Boolean(exportFallbackPayload)
        }
        onDismiss={() => setIsUpdateBannerDismissed(true)}
        onSkipVersion={(version) => {
          setSkippedUpdateVersion(version);
          setAvailableUpdate(null);
          setIsUpdateBannerDismissed(true);
          showToast(`Skipped update v${version}.`);
        }}
        onApplyPwaUpdate={handleApplyPwaUpdate}
      />

      {/* Phone & Compact-Landscape Reader Tools Sheet / Popover */}
      {toolsPresence.shouldRender && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Reader display and study tools"
          data-presence={toolsPresence.isExiting ? 'exiting' : 'open'}
          style={
            env.isPhone && !isCompactLandscape
              ? {
                  padding: 0,
                }
              : {
                  paddingTop: `calc(var(--sat) + ${env.layout.headerHeightPx + (isCompactLandscape ? 12 : 20)}px)`,
                  paddingLeft: 'calc(var(--sal) + 0.75rem)',
                  paddingRight: 'calc(var(--sar) + 0.75rem)',
                  paddingBottom: 'calc(var(--sab) + 0.75rem)',
                }
          }
          className={`fixed inset-0 z-[60] flex justify-center ${
            toolsPresence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'
          } ${
            env.isPhone && !isCompactLandscape
              ? 'items-end'
              : 'items-start'
          }`}
        >
          <div
            className={`fixed inset-0 bg-neutral-900/40 ${
              toolsPresence.isExiting
                ? 'lector-backdrop-exit'
                : 'lector-backdrop-enter'
            } cursor-pointer`}
            onClick={() => {
              setToolsDragY(0);
              setIsToolsMenuOpen(false);
            }}
          />
          <div
            style={
              env.isPhone && !isCompactLandscape
                ? {
                    maxHeight:
                      'calc(100dvh - var(--sat) - var(--env-kb-inset, 0px) - 2.5rem)',
                    paddingBottom: 'calc(var(--sab) + 1rem)',
                    transform:
                      !toolsPresence.isExiting && toolsDragY > 0
                        ? `translate3d(0, ${toolsDragY}px, 0)`
                        : undefined,
                    transition:
                      !toolsPresence.isExiting && toolsDragY === 0
                        ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
                        : undefined,
                  }
                : {
                    maxHeight:
                      'calc(100dvh - var(--sat) - var(--sab) - var(--env-kb-inset) - 2rem)',
                    transform:
                      !toolsPresence.isExiting && toolsDragY > 0
                        ? `translate3d(0, ${toolsDragY}px, 0)`
                        : undefined,
                    transition:
                      !toolsPresence.isExiting && toolsDragY === 0
                        ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)'
                        : undefined,
                  }
            }
            className={`relative z-10 w-full ${
              env.isPhone && !isCompactLandscape
                ? `max-w-none rounded-t-[24px] rounded-b-none px-4 pt-3.5 ${
                    toolsPresence.isExiting
                      ? 'lector-sheet-exit'
                      : 'lector-sheet-enter'
                  }`
                : `${isCompactLandscape ? 'max-w-[540px]' : 'max-w-[440px]'} p-3.5 rounded-2xl ${
                    toolsPresence.isExiting
                      ? 'lector-popover-exit'
                      : 'lector-popover-enter'
                  }`
            } overflow-y-auto overscroll-contain liquid-glass-bar text-xs text-black dark:text-white space-y-3`}
          >
            {env.isPhone && !isCompactLandscape && (
              <div
                onTouchStart={(e) => {
                  const t = e.touches[0];
                  if (!t) return;
                  toolsSwipeRef.current = {
                    startY: t.clientY,
                    startTime: performance.now(),
                  };
                }}
                onTouchMove={(e) => {
                  const start = toolsSwipeRef.current;
                  const t = e.touches[0];
                  if (!start || !t) return;
                  const dy = Math.max(0, t.clientY - start.startY);
                  setToolsDragY(dy);
                }}
                onTouchEnd={(e) => {
                  const start = toolsSwipeRef.current;
                  toolsSwipeRef.current = null;
                  const t = e.changedTouches[0];
                  if (!start || !t) {
                    setToolsDragY(0);
                    return;
                  }
                  const dy = Math.max(0, t.clientY - start.startY);
                  const elapsed = Math.max(1, performance.now() - start.startTime);
                  if (shouldDismissSheetSwipe(dy, dy / elapsed)) {
                    setToolsDragY(0);
                    setIsToolsMenuOpen(false);
                  } else {
                    setToolsDragY(0);
                  }
                }}
                onTouchCancel={() => {
                  toolsSwipeRef.current = null;
                  setToolsDragY(0);
                }}
                aria-hidden="true"
                className="flex justify-center pt-0.5 pb-1.5 -mt-1.5 touch-none cursor-grab"
              >
                <span className="w-10 h-1 rounded-full bg-neutral-400/50 dark:bg-neutral-500/60" />
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-900/10 dark:border-white/12">
              <div className="flex items-center gap-2">
                <span className="font-display font-bold text-sm">
                  Display &amp; Tools
                </span>
                {currentDocument && (
                  <SessionReadingTimer
                    docId={currentDocument.id}
                    docTitle={currentDocument.title}
                    variant="compact"
                  />
                )}
              </div>
              <button
                type="button"
                aria-label="Close reader controls"
                onClick={() => {
                  setToolsDragY(0);
                  setIsToolsMenuOpen(false);
                }}
                className="lector-press min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-xl text-neutral-500 hover:bg-slate-900/[0.07] dark:hover:bg-white/12 transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {currentDocument && (
              <>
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
                      setToolsDragY(0);
                      setIsToolsMenuOpen(false);
                      setIsDocMenuOpen(true);
                    }}
                    className="lector-press min-h-[36px] px-2.5 inline-flex items-center rounded-lg text-[11px] font-semibold text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 transition-colors shrink-0 cursor-pointer"
                  >
                    Switch
                  </button>
                </div>

                {/* Quick 3-button Reading Actions (Bookmark, Underline, Focus Mode) */}
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    aria-pressed={isCurrentPageBookmarked}
                    onClick={handleToggleBookmarkCurrentPage}
                    className={`lector-press min-h-[44px] flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      isCurrentPageBookmarked
                        ? 'bg-amber-300/45 dark:bg-amber-400/25 text-amber-950 dark:text-amber-200 border-amber-500/60'
                        : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12'
                    }`}
                  >
                    <Bookmark
                      className={`w-4 h-4 shrink-0 ${
                        isCurrentPageBookmarked ? 'fill-current' : ''
                      }`}
                    />
                    <span className="truncate">
                      {isCurrentPageBookmarked ? 'Saved' : 'Bookmark'}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={underlineMode}
                    onClick={() => setUnderlineMode((v) => !v)}
                    className={`lector-press min-h-[44px] flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-semibold border transition-colors cursor-pointer ${
                      underlineMode
                        ? 'bg-amber-300/45 dark:bg-yellow-400/25 text-amber-950 dark:text-yellow-200 border-amber-500/60'
                        : 'bg-slate-900/[0.05] dark:bg-white/[0.08] border-slate-900/10 dark:border-white/12'
                    }`}
                  >
                    <Underline className="w-4 h-4 shrink-0" />
                    <span className="truncate">Underline</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setToolsDragY(0);
                      setIsToolsMenuOpen(false);
                      setIsDocMenuOpen(false);
                      setIsSearchBarOpen(false);
                      setIsStudyDrawerOpen(false);
                      setIsOverviewOpen(false);
                      setIsImmersiveMode(true);
                      void syncBrowserFullscreen(true);
                    }}
                    className="lector-press min-h-[44px] flex items-center justify-center gap-1.5 px-2 py-2 rounded-xl text-xs font-semibold bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 transition-colors cursor-pointer"
                  >
                    <Maximize2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span className="truncate">Focus</span>
                  </button>
                </div>
              </>
            )}

            {canTogglePdfViewMode && (
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
                    Page Layout
                  </span>
                  <span className="text-[10px] text-neutral-500 dark:text-neutral-400">
                    {isCurrentDocWrapped
                      ? 'Text wraps cleanly on zoom'
                      : 'Exact PDF layout with pan'}
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="PDF page layout mode"
                  className="relative grid grid-cols-2 gap-1 p-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 rounded-xl"
                >
                  <span
                    aria-hidden="true"
                    className="lector-segment-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc(50%-4px)] rounded-lg bg-white dark:bg-sky-500/30 shadow-xs ring-1 ring-sky-500/35"
                    style={{
                      transform: `translate3d(${isCurrentDocWrapped ? '0%' : '100%'}, 0, 0)`,
                    }}
                  />
                  <button
                    type="button"
                    aria-pressed={isCurrentDocWrapped}
                    onClick={() => setPdfViewMode('reflow')}
                    className={`relative z-10 lector-press min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      isCurrentDocWrapped
                        ? 'text-sky-900 dark:text-sky-100'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    <WrapText className="w-3.5 h-3.5 shrink-0" />
                    <span>Wrap Text</span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={!isCurrentDocWrapped}
                    onClick={() => setPdfViewMode('original')}
                    className={`relative z-10 lector-press min-h-[42px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      !isCurrentDocWrapped
                        ? 'text-sky-900 dark:text-sky-100'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    <FileText className="w-3.5 h-3.5 shrink-0" />
                    <span>Original PDF</span>
                  </button>
                </div>
              </div>
            )}

            <div
              className={
                isCompactLandscape && currentDocument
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
                  className="relative grid grid-cols-3 gap-1 p-1 bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 rounded-xl"
                >
                  <span
                    aria-hidden="true"
                    className={`lector-segment-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-lg shadow-xs ${
                      readerTheme === 'light'
                        ? 'bg-white ring-1 ring-slate-900/10'
                        : readerTheme === 'sepia'
                          ? 'bg-[#F4EEDC]'
                          : 'bg-neutral-950 ring-1 ring-white/25'
                    }`}
                    style={{
                      transform: `translate3d(${activeThemeIdx * 100}%, 0, 0)`,
                    }}
                  />
                  <button
                    type="button"
                    aria-pressed={readerTheme === 'light'}
                    onClick={() => setReaderTheme('light')}
                    className={`relative z-10 lector-press min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      readerTheme === 'light'
                        ? 'text-black'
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
                    className={`relative z-10 lector-press min-h-[44px] flex items-center justify-center rounded-lg text-xs font-bold transition-colors cursor-pointer ${
                      readerTheme === 'sepia'
                        ? 'text-[#423425]'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    Sepia
                  </button>
                  <button
                    type="button"
                    aria-pressed={readerTheme === 'dark'}
                    onClick={() => setReaderTheme('dark')}
                    className={`relative z-10 lector-press min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                      readerTheme === 'dark'
                        ? 'text-white'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    <Moon className="w-3.5 h-3.5" />
                    <span>Dark</span>
                  </button>
                </div>
              </div>

              {/* Zoom Slider */}
              {currentDocument && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-neutral-600 dark:text-neutral-300">
                      Page Zoom
                    </span>
                    <button
                      type="button"
                      onClick={() => setZoom(100)}
                      className="lector-press min-h-[32px] px-2 text-xs font-mono-num font-semibold text-sky-700 dark:text-sky-300 cursor-pointer"
                    >
                      {zoom}% (Reset)
                    </button>
                  </div>
                  <div className="flex items-center gap-2 px-2 py-1.5 rounded-xl bg-slate-900/[0.06] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12">
                    <button
                      type="button"
                      aria-label="Zoom out"
                      title="Zoom out"
                      disabled={zoom <= MIN_ZOOM}
                      onClick={() => setZoom((prev) => stepZoomLevel(prev, -1, maxZoom))}
                      className="lector-press w-10 h-10 inline-flex items-center justify-center rounded-lg bg-white/75 dark:bg-white/10 border border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <input
                      type="range"
                      aria-label="Zoom level"
                      min={MIN_ZOOM}
                      max={maxZoom}
                      step={1}
                      value={zoom}
                      onChange={(e) =>
                        setZoom(snapZoomLevel(parseInt(e.target.value, 10), maxZoom))
                      }
                      style={
                        {
                          '--slider-pct': `${((zoom - MIN_ZOOM) / (maxZoom - MIN_ZOOM)) * 100}%`,
                        } as React.CSSProperties
                      }
                      className="lector-slider flex-1"
                    />
                    <button
                      type="button"
                      aria-label="Zoom in"
                      title="Zoom in"
                      disabled={zoom >= maxZoom}
                      onClick={() => setZoom((prev) => stepZoomLevel(prev, 1, maxZoom))}
                      className="lector-press w-10 h-10 inline-flex items-center justify-center rounded-lg bg-white/75 dark:bg-white/10 border border-slate-900/10 dark:border-white/12 text-neutral-800 dark:text-neutral-100 disabled:opacity-35 disabled:pointer-events-none transition-colors cursor-pointer shrink-0"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="grid grid-cols-2 gap-2 pt-1">
              {currentDocument && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsDragY(0);
                    setIsToolsMenuOpen(false);
                    setIsDocMenuOpen(false);
                    setIsSettingsOpen(false);
                    setIsSearchBarOpen(false);
                    setIsOverviewOpen(false);
                    setActiveSearchTarget(null);
                    setIsStudyDrawerOpen(true);
                  }}
                  className="lector-press col-span-2 min-h-[44px] w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-sky-500/15 dark:bg-sky-400/20 border border-sky-500/35 text-xs font-semibold text-sky-900 dark:text-sky-100 transition-colors cursor-pointer"
                >
                  <NotebookText className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Study Drawer (Notes, Words, Outline &amp; Bookmarks)</span>
                  {currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded-full bg-sky-600 text-white text-[10px] font-mono-num font-bold leading-none">
                      {currentDocHighlightsCount + currentDocBookmarksCount + currentDocWordsCount}
                    </span>
                  )}
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  setToolsDragY(0);
                  setIsToolsMenuOpen(false);
                  fileInputRef.current?.click();
                }}
                className={`lector-press ${
                  currentDocument ? '' : 'col-span-2'
                } min-h-[44px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 transition-colors cursor-pointer`}
              >
                <Upload className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span>Upload PDF</span>
              </button>

              {currentDocument && (
                <button
                  type="button"
                  onClick={() => {
                    setToolsDragY(0);
                    setIsToolsMenuOpen(false);
                    void handleExportNotesMarkdown();
                  }}
                  className="lector-press min-h-[44px] flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold bg-slate-900/[0.05] dark:bg-white/[0.08] border border-slate-900/10 dark:border-white/12 transition-colors cursor-pointer"
                >
                  <FileDown className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Export Notes (.md)</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Floating Modal for PDF Library, Folders, Thumbnails, Backup/Restore, and Deletion */}
      {libraryPresence.shouldRender && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="My PDFs and Folders"
          data-presence={libraryPresence.isExiting ? 'exiting' : 'open'}
          style={
            env.isPhone && !isCompactLandscape
              ? {
                  padding: 0,
                }
              : {
                  paddingTop: `calc(var(--sat) + ${env.layout.headerHeightPx + (isCompactLandscape ? 10 : 18)}px)`,
                  paddingLeft: 'calc(var(--sal) + 0.75rem)',
                  paddingRight: 'calc(var(--sar) + 0.75rem)',
                  paddingBottom: 'calc(var(--sab) + 0.75rem)',
                }
          }
          className={`fixed inset-0 z-[60] flex justify-center ${
            libraryPresence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'
          } ${
            env.isPhone && !isCompactLandscape
              ? 'items-end'
              : 'items-start'
          }`}
        >
          <div
            className={`fixed inset-0 bg-neutral-900/45 ${
              libraryPresence.isExiting
                ? 'lector-backdrop-exit'
                : 'lector-backdrop-enter'
            } cursor-pointer`}
            onClick={() => {
              setIsDocMenuOpen(false);
              setMovingDocId(null);
              setConfirmDeleteDocId(null);
              setConfirmDeleteFolder(null);
              setIsCreatingFolder(false);
              setRenamingDocId(null);
              setRenamingTitle('');
            }}
          />

          <div
            ref={docMenuRef}
            style={
              env.isPhone && !isCompactLandscape
                ? {
                    maxHeight:
                      'calc(100dvh - var(--sat) - var(--env-kb-inset, 0px) - 2.5rem)',
                    paddingBottom: 'calc(var(--sab) + 0.75rem)',
                  }
                : {
                    maxHeight:
                      'calc(100dvh - var(--sat) - var(--sab) - var(--env-kb-inset) - 2rem)',
                  }
            }
            className={`relative z-10 w-full ${
              env.isPhone && !isCompactLandscape
                ? `max-w-none rounded-t-[24px] rounded-b-none ${
                    libraryPresence.isExiting
                      ? 'lector-sheet-exit'
                      : 'lector-sheet-enter'
                  }`
                : `${isCompactLandscape ? 'max-w-[540px]' : 'max-w-[440px]'} rounded-2xl ${
                    libraryPresence.isExiting
                      ? 'lector-popover-exit'
                      : 'lector-popover-enter'
                  }`
            } border shadow-2xl overflow-hidden flex flex-col ${
              isSepia
                ? 'bg-[#FDF9F0] border-[#E4D5B7] text-[#2F2418]'
                : 'bg-white dark:bg-black border-neutral-200 dark:border-neutral-800 text-black dark:text-white'
            }`}
          >
            {env.isPhone && !isCompactLandscape && (
              <div
                aria-hidden="true"
                className={`flex justify-center pt-2 pb-0.5 ${
                  isSepia ? 'bg-[#F4EEDC]' : 'bg-neutral-50 dark:bg-neutral-900'
                }`}
              >
                <span className="w-10 h-1 rounded-full bg-neutral-400/50 dark:bg-neutral-600/70" />
              </div>
            )}
            {/* Modal Header */}
            <div
              className={`px-3 py-2.5 sm:p-3 border-b flex items-center justify-between gap-2 ${
                isSepia
                  ? 'border-[#E4D5B7] bg-[#F4EEDC]'
                  : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <Folder className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <span
                  className={`font-semibold text-xs truncate ${
                    isSepia ? 'text-[#2F2418]' : 'text-black dark:text-white'
                  }`}
                >
                  My PDFs &amp; Folders
                </span>
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-mono-num font-semibold shrink-0 ${
                    isSepia
                      ? 'bg-[#E4D5B7]/80 text-[#4A3823]'
                      : 'bg-neutral-200 dark:bg-neutral-700 text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  {documents.length}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => setIsCreatingFolder((prev) => !prev)}
                  className={`lector-press min-h-[40px] sm:min-h-0 flex items-center gap-1 text-[11px] font-medium px-2.5 sm:px-2 py-1 rounded-lg transition-colors cursor-pointer ${
                    isSepia
                      ? 'text-[#5A4228] hover:bg-[#E4D5B7]/60'
                      : 'text-sky-700 dark:text-sky-400 hover:text-sky-800 dark:hover:text-sky-300 hover:bg-sky-50 dark:hover:bg-sky-950/50'
                  }`}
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
                    setConfirmDeleteFolder(null);
                    setIsCreatingFolder(false);
                    setRenamingDocId(null);
                    setRenamingTitle('');
                  }}
                  className={`lector-press min-w-[40px] min-h-[40px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 rounded-lg transition-colors cursor-pointer ${
                    isSepia
                      ? 'text-[#6A543B] hover:text-[#2F2418] hover:bg-[#E4D5B7]/60'
                      : 'text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-200/70 dark:hover:bg-neutral-800'
                  }`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Search / Filter & Sort Controls */}
            <div
              className={`px-2.5 py-2 border-b flex items-center gap-1.5 ${
                isSepia
                  ? 'border-[#E4D5B7] bg-[#F4EEDC]/70'
                  : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/60'
              }`}
            >
              <div className="relative flex-1 min-w-0">
                <Search
                  className={`w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none ${
                    isSepia ? 'text-[#7A6246]' : 'text-neutral-400'
                  }`}
                />
                <input
                  type="search"
                  inputMode="search"
                  aria-label="Filter library documents"
                  placeholder="Filter PDFs or folders…"
                  value={libraryQuery}
                  onChange={(e) => setLibraryQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape' && libraryQuery) {
                      e.preventDefault();
                      e.stopPropagation();
                      setLibraryQuery('');
                    }
                  }}
                  className={`w-full pl-8 pr-9 sm:pr-6 py-1.5 sm:py-1 text-base sm:text-xs rounded-lg border focus:outline-none focus:ring-1 focus:ring-sky-500 ${
                    isSepia
                      ? 'border-[#D9C7A3] bg-[#FDF9F0] text-[#2F2418] placeholder:text-[#8A7153]'
                      : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-black dark:text-white placeholder:text-neutral-400'
                  }`}
                />
                {libraryQuery && (
                  <button
                    type="button"
                    aria-label="Clear library filter"
                    onClick={() => setLibraryQuery('')}
                    className={`min-w-[36px] min-h-[36px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center absolute right-0.5 sm:right-1.5 top-1/2 -translate-y-1/2 p-1 sm:p-0.5 rounded cursor-pointer ${
                      isSepia
                        ? 'text-[#7A6246] hover:text-[#2F2418]'
                        : 'text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200'
                    }`}
                  >
                    <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                  </button>
                )}
              </div>
              <select
                aria-label="Sort library documents"
                value={librarySort}
                onChange={(e) =>
                  setLibrarySort(
                    e.target.value as 'recent' | 'title' | 'pages'
                  )
                }
                className={`min-h-[38px] sm:min-h-0 px-2 py-1 text-base sm:text-[11px] font-medium rounded-lg border focus:outline-none focus:ring-1 focus:ring-sky-500 cursor-pointer shrink-0 ${
                  isSepia
                    ? 'border-[#D9C7A3] bg-[#FDF9F0] text-[#2F2418]'
                    : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-neutral-800 dark:text-neutral-100'
                }`}
              >
                <option value="recent">Recent</option>
                <option value="title">Title</option>
                <option value="pages">Pages</option>
              </select>
            </div>

            {/* Inline form to create folder */}
            {isCreatingFolder && (
              <div
                className={`p-2.5 border-b flex items-center gap-1.5 ${
                  isSepia
                    ? 'border-[#E4D5B7] bg-[#EAE0C8]/60'
                    : 'border-neutral-200 dark:border-neutral-800 bg-sky-50/50 dark:bg-sky-950/20'
                }`}
              >
                <input
                  type="text"
                  autoFocus
                  aria-label="New folder name"
                  placeholder="Folder name (e.g. Anatomy, Exam…)"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      e.stopPropagation();
                      handleCreateFolder();
                    }
                    if (e.key === 'Escape') {
                      e.preventDefault();
                      e.stopPropagation();
                      setIsCreatingFolder(false);
                    }
                  }}
                  className={`flex-1 min-w-0 px-2.5 py-1.5 sm:py-1 text-base sm:text-xs rounded-lg border focus:outline-none focus:ring-1 focus:ring-sky-500 ${
                    isSepia
                      ? 'border-[#C9B38A] bg-[#FDF9F0] text-[#2F2418]'
                      : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 text-black dark:text-white'
                  }`}
                />
                <button
                  type="button"
                  onClick={handleCreateFolder}
                  disabled={!newFolderName.trim()}
                  className="lector-press min-h-[38px] sm:min-h-0 px-3 sm:px-2.5 py-1 text-xs font-medium rounded-lg bg-sky-600 hover:bg-sky-700 text-white disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Create
                </button>
                <button
                  type="button"
                  aria-label="Cancel folder creation"
                  onClick={() => setIsCreatingFolder(false)}
                  className={`lector-press min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1 rounded-lg transition-colors cursor-pointer ${
                    isSepia
                      ? 'text-[#6A543B] hover:bg-[#E4D5B7]'
                      : 'text-neutral-500 hover:bg-neutral-200 dark:hover:bg-neutral-800'
                  }`}
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Scrollable folder & PDF list */}
            <div
              className={`flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 space-y-3 divide-y ${
                isSepia
                  ? 'divide-[#E4D5B7]/60'
                  : 'divide-neutral-100 dark:divide-neutral-800/60'
              }`}
            >
              {documents.length === 0 && !libraryQuery.trim() ? (
                <div
                  className={`px-3 py-6 text-center text-xs ${
                    isSepia
                      ? 'text-[#7A6246]'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  No PDFs in your library yet. Use <strong>Upload PDF</strong> below to open your first document.
                </div>
              ) : (
                allFolderList.length === 0 &&
                !libraryQuery.trim() && (
                  <div
                    className={`px-3 py-2 text-center text-[11px] ${
                      isSepia
                        ? 'text-[#7A6246]'
                        : 'text-neutral-400 dark:text-neutral-500'
                    }`}
                  >
                    No folders yet. Click <strong>New folder</strong> above to organize PDFs.
                  </div>
                )
              )}

              {libraryQuery.trim() &&
                filteredSortedDocuments.length === 0 &&
                !allFolderList.some((folderName) =>
                  folderName
                    .toLowerCase()
                    .includes(libraryQuery.trim().toLowerCase())
                ) && (
                <div
                  className={`px-3 py-6 text-center text-xs ${
                    isSepia
                      ? 'text-[#7A6246]'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  No PDFs or folders match &ldquo;{libraryQuery.trim()}&rdquo;.
                </div>
              )}

              {allFolderList.map((folderName) => {
                const folderDocs = filteredSortedDocuments.filter(
                  (d) => d.folderName === folderName
                );
                const folderNameMatches =
                  libraryQuery.trim().length > 0 &&
                  folderName
                    .toLowerCase()
                    .includes(libraryQuery.trim().toLowerCase());
                if (
                  libraryQuery.trim() &&
                  folderDocs.length === 0 &&
                  !folderNameMatches
                ) {
                  return null;
                }
                const isConfirmingFolderDelete =
                  confirmDeleteFolder === folderName;
                return (
                  <div key={folderName} className="pt-2 first:pt-0 space-y-1.5">
                    <div
                      className={`flex items-center justify-between gap-2 px-2 py-1 text-[11px] font-semibold ${
                        isSepia
                          ? 'text-[#5A4228]'
                          : 'text-neutral-600 dark:text-neutral-400'
                      }`}
                    >
                      <div className="flex items-center gap-1.5 truncate">
                        <FolderOpen className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span className="truncate">{folderName}</span>
                        <span
                          className={`text-[10px] font-normal font-mono-num ${
                            isSepia ? 'text-[#7A6246]' : 'text-neutral-400'
                          }`}
                        >
                          ({folderDocs.length})
                        </span>
                      </div>
                      {isConfirmingFolderDelete ? (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => {
                              setConfirmDeleteFolder(null);
                              void handleDeleteFolder(folderName);
                            }}
                            className="lector-press min-h-[34px] sm:min-h-0 px-2.5 sm:px-2 py-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-semibold transition-colors cursor-pointer"
                          >
                            Remove
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteFolder(null)}
                            className={`lector-press min-h-[34px] sm:min-h-0 px-2 py-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer ${
                              isSepia
                                ? 'bg-[#FDF9F0] border-[#D9C7A3] text-[#4A3823]'
                                : 'bg-white dark:bg-neutral-800 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200'
                            }`}
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteFolder(folderName)}
                          aria-label={`Delete folder ${folderName}`}
                          title={`Delete folder "${folderName}"`}
                          className="lector-press min-w-[38px] min-h-[38px] sm:min-w-0 sm:min-h-0 inline-flex items-center justify-center p-1.5 sm:p-1 rounded text-neutral-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
                        </button>
                      )}
                    </div>

                    {folderDocs.length === 0 ? (
                      <div
                        className={`px-3 py-1.5 text-[11px] italic ${
                          isSepia
                            ? 'text-[#8A7153]'
                            : 'text-neutral-400 dark:text-neutral-500'
                        }`}
                      >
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
                const unorganizedDocs = filteredSortedDocuments.filter(
                  (d) => !d.folderName
                );
                if (unorganizedDocs.length === 0) return null;
                return (
                  <div className="pt-2 first:pt-0 space-y-1.5">
                    <div
                      className={`flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold ${
                        isSepia
                          ? 'text-[#5A4228]'
                          : 'text-neutral-500 dark:text-neutral-400'
                      }`}
                    >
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

            {/* Footer to upload PDF, export notes, and Backup/Restore workspace JSON */}
            <div
              className={`p-2.5 sm:p-3 border-t space-y-2 ${
                isSepia
                  ? 'border-[#E4D5B7] bg-[#F4EEDC]'
                  : 'border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900'
              }`}
            >
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    fileInputRef.current?.click();
                    setIsDocMenuOpen(false);
                  }}
                  className="lector-press min-h-[42px] sm:min-h-0 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl bg-sky-50 dark:bg-sky-950/40 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 text-sky-700 dark:text-sky-300 font-semibold text-xs transition-colors cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 shrink-0" />
                  <span>Upload PDF</span>
                </button>

                <button
                  type="button"
                  disabled={!currentDocument}
                  onClick={() => {
                    setIsDocMenuOpen(false);
                    void handleExportNotesMarkdown();
                  }}
                  className={`lector-press min-h-[42px] sm:min-h-0 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl border font-semibold text-xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                    isSepia
                      ? 'bg-[#FDF9F0] hover:bg-[#EAE0C8] border-[#D9C7A3] text-[#2F2418]'
                      : 'bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100'
                  }`}
                >
                  <FileDown className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                  <span>Export Notes (.md)</span>
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => void handleExportWorkspaceBackup()}
                  className={`lector-press min-h-[40px] sm:min-h-0 flex items-center justify-center gap-1.5 py-2 sm:py-1.5 px-2.5 rounded-xl border font-medium text-[11px] transition-colors cursor-pointer ${
                    isSepia
                      ? 'bg-[#FDF9F0] hover:bg-[#EAE0C8] border-[#D9C7A3] text-[#4A3823]'
                      : 'bg-white dark:bg-neutral-800/80 hover:bg-neutral-100 dark:hover:bg-neutral-700 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <Archive className="w-3.5 h-3.5 shrink-0" />
                  <span>Backup (.json)</span>
                </button>

                <button
                  type="button"
                  onClick={() => backupInputRef.current?.click()}
                  className={`lector-press min-h-[40px] sm:min-h-0 flex items-center justify-center gap-1.5 py-2 sm:py-1.5 px-2.5 rounded-xl border font-medium text-[11px] transition-colors cursor-pointer ${
                    isSepia
                      ? 'bg-[#FDF9F0] hover:bg-[#EAE0C8] border-[#D9C7A3] text-[#4A3823]'
                      : 'bg-white dark:bg-neutral-800/80 hover:bg-neutral-100 dark:hover:bg-neutral-700 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200'
                  }`}
                >
                  <ArchiveRestore className="w-3.5 h-3.5 shrink-0" />
                  <span>Restore (.json)</span>
                </button>
              </div>

              <button
                type="button"
                disabled={isCheckingUpdate}
                onClick={() => void handleManualCheckForUpdates()}
                className={`lector-press min-h-[38px] sm:min-h-0 w-full flex items-center justify-center gap-1.5 py-1.5 px-2.5 rounded-xl border font-medium text-[11px] transition-colors cursor-pointer disabled:opacity-60 ${
                  isSepia
                    ? 'bg-[#FDF9F0] hover:bg-[#EAE0C8] border-[#D9C7A3] text-[#4A3823]'
                    : 'bg-white dark:bg-neutral-800/80 hover:bg-neutral-100 dark:hover:bg-neutral-700 border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200'
                }`}
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isCheckingUpdate ? 'animate-spin' : ''
                  }`}
                />
                <span>
                  {isCheckingUpdate
                    ? 'Checking for updates…'
                    : `Check for Updates (v${installedAppVersion})`}
                </span>
              </button>

              <p
                className={`text-[10px] text-center leading-snug ${
                  isSepia
                    ? 'text-[#7A6246]'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                Saves text, layout, folders, bookmarks &amp; annotations (not raw PDF files).
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Floating Search Bar */}
      {currentDocument && (
        <FloatingSearchBar
          isOpen={isSearchBarOpen}
          onClose={() => {
            setIsSearchBarOpen(false);
            setActiveSearchTarget(null);
          }}
          currentDocument={currentDocument}
          documents={documents}
          highlights={highlights}
          readerTheme={readerTheme}
          onNavigateToResult={handleNavigateToSearchResult}
          onClearSearch={handleClearSearch}
          focusRequestSeq={searchFocusRequestSeq}
        />
      )}

      {/* Persistent Multi-File Upload Progress Banner */}
      {uploadProgress && (
        <div
          role="status"
          aria-live="polite"
          style={{
            bottom: `calc(var(--sab) + ${env.layout.footerHeightPx + (isPhoneBar ? 16 : 22)}px)`,
            left: 'calc(var(--sal) + 1rem)',
          }}
          className={`lector-toast-enter fixed z-50 flex items-center gap-2.5 max-w-[calc(100vw-2rem)] sm:max-w-sm px-3.5 py-2.5 rounded-xl backdrop-blur-md shadow-xl border text-xs font-medium ${
            isSepia
              ? 'bg-[#FDF9F0]/95 border-[#D9C7A3] text-[#2F2418]'
              : 'bg-white/95 dark:bg-neutral-900/95 border-neutral-200 dark:border-neutral-700 text-neutral-900 dark:text-neutral-100'
          }`}
        >
          <Loader2 className="w-4 h-4 text-sky-600 dark:text-sky-400 animate-spin shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold">
              Importing {uploadProgress.current}/{uploadProgress.total}:{' '}
              {uploadProgress.fileName}
            </div>
            <div
              className={`h-1 mt-1 rounded-full overflow-hidden ${
                isSepia ? 'bg-[#E4D5B7]' : 'bg-neutral-200 dark:bg-neutral-700'
              }`}
            >
              <div
                className="w-full h-full origin-left bg-sky-600 dark:bg-sky-400 transition-transform duration-150 ease-out"
                style={{
                  transform: `scaleX(${Math.max(0, Math.min(1, uploadProgress.current / Math.max(1, uploadProgress.total)))})`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Global Toast */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          onClick={() => setToastMessage(null)}
          title="Click to dismiss"
          style={{
            bottom: `calc(var(--sab) + ${
              env.layout.footerHeightPx +
              (isPhoneBar ? 16 : 22) +
              (uploadProgress && env.width < 640 ? 64 : 0)
            }px)`,
            right: 'calc(var(--sar) + 1rem)',
          }}
          className="lector-toast-enter fixed z-[80] max-w-[calc(100vw-2rem)] sm:max-w-sm px-4 py-2.5 rounded-xl bg-neutral-950/95 dark:bg-sky-600/95 backdrop-blur-md text-white text-xs font-medium shadow-xl border border-white/15 dark:border-sky-400/40 cursor-pointer"
        >
          {toastMessage}
        </div>
      )}

      {/* Main Study Workspace */}
      <main className="flex-1 min-h-0 w-full flex overflow-hidden relative">
        <section className="flex-1 min-w-0 h-full min-h-0 overflow-hidden flex flex-col relative">
          {currentDocument ? (
            <PDFReaderPane
              currentDocument={currentDocument}
              currentPageNumber={currentPage.pageNumber}
              pageJumpRequest={pageJumpRequest}
              paragraphJumpRequest={paragraphJumpRequest}
              onSelectPage={handleSelectPage}
              highlights={highlights}
              onAddHighlight={handleAddHighlight}
              onUpdateHighlightNote={handleUpdateHighlightNote}
              onDeleteHighlight={handleDeleteHighlight}
              readerTheme={readerTheme}
              activeSearchTarget={activeSearchTarget}
              zoom={zoom}
              onZoomChange={setZoom}
              pdfViewMode={pdfViewMode}
              onPdfViewModeChange={setPdfViewMode}
              underlineMode={underlineMode}
              onToggleUnderlineMode={handleToggleUnderlineMode}
              isFocusDimmed={isReaderMenusDimmed}
              onExitFocusDimmed={handleExitFocusDimmed}
              onToggleFocusDimmed={() => setIsImmersiveMode((v) => !v)}
              onOverlayOpenChange={setIsReaderOverlayOpen}
              disableGlobalShortcuts={
                isDocMenuOpen ||
                isToolsMenuOpen ||
                isSettingsOpen ||
                isSearchBarOpen ||
                isOverviewOpen ||
                isStudyDrawerOpen ||
                Boolean(exportFallbackPayload)
              }
              hoverLookupEnabled={userSettings.hoverLookupEnabled}
              hoverDelayMs={userSettings.hoverDelayMs}
              touchHoldDelayMs={userSettings.touchHoldDelayMs}
              autoScrollWhileReading={userSettings.autoScrollWhileReading}
              reflowFontSizePx={userSettings.reflowFontSizePx}
              reflowLineSpacingMultiplier={getLineSpacingMultiplier(
                userSettings.reflowLineSpacing
              )}
              onWordResolved={handleWordResolved}
              onUpdateDocumentPage={handleUpdateDocumentPage}
              onShowToast={showToast}
              onRegisterBackHandler={handleRegisterBackHandler}
            />
          ) : (
            <EmptyLibraryPrompt
              readerTheme={readerTheme}
              onUploadClick={() => fileInputRef.current?.click()}
              onRestoreBackupClick={() => backupInputRef.current?.click()}
              isUploading={Boolean(uploadProgress)}
            />
          )}
        </section>
      </main>

      {/* Unified 4-Tab Study Drawer (Notes, Words, Outline, Bookmarks) */}
      {currentDocument && (
        <StudyDrawer
          isOpen={isStudyDrawerOpen}
          disableEscapeClose={
            Boolean(exportFallbackPayload) ||
            isDocMenuOpen ||
            isToolsMenuOpen ||
            isSettingsOpen ||
            isSearchBarOpen ||
            isOverviewOpen
          }
          activeTab={studyDrawerTab}
          onTabChange={setStudyDrawerTab}
          onClose={() => setIsStudyDrawerOpen(false)}
          currentDocument={currentDocument}
          currentPageNumber={currentPage.pageNumber}
          readerTheme={readerTheme}
          highlights={highlights}
          bookmarks={bookmarks}
          savedWords={currentDocWords}
          readingTimeSlot={
            <SessionReadingTimer
              docId={currentDocument.id}
              docTitle={currentDocument.title}
              variant="compact"
            />
          }
          onJumpToPage={(pageNumber, paragraphId) => {
            setCurrentPageNumber(pageNumber);
            if (paragraphId) {
              setParagraphJumpRequest((prev) => ({
                pageNumber,
                paragraphId,
                flash: true,
                seq: (prev?.seq ?? 0) + 1,
              }));
            } else {
              setPageJumpRequest((prev) => ({
                pageNumber,
                flash: true,
                seq: (prev?.seq ?? 0) + 1,
              }));
            }
            if (isPhoneBar) {
              setIsStudyDrawerOpen(false);
            }
          }}
          onJumpToWord={(pageNumber, paragraphId, wordIdx) => {
            setCurrentPageNumber(pageNumber);
            setParagraphJumpRequest((prev) => ({
              pageNumber,
              paragraphId,
              wordIdx,
              flash: true,
              seq: (prev?.seq ?? 0) + 1,
            }));
            if (isPhoneBar) {
              setIsStudyDrawerOpen(false);
            }
          }}
          onUpdateHighlightNote={handleUpdateHighlightNote}
          onDeleteHighlight={handleDeleteHighlight}
          onDeleteSavedWord={handleDeleteSavedWord}
          onToggleBookmarkCurrentPage={handleToggleBookmarkCurrentPage}
          onUpdateBookmarkLabel={handleUpdateBookmarkLabel}
          onDeleteBookmark={handleDeleteBookmark}
          onExportNotesMarkdown={() => {
            void handleExportNotesMarkdown();
          }}
          onCopyNotesMarkdown={() => {
            void handleCopyNotesMarkdown();
          }}
          onExportWordsCsv={() => {
            void handleExportWordsCsv();
          }}
          onExportWordsMarkdown={() => {
            void handleExportWordsMarkdown();
          }}
        />
      )}

      {/* Settings Modal / Sheet */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        readerTheme={readerTheme}
        onThemeChange={setReaderTheme}
        pdfViewMode={pdfViewMode}
        onPdfViewModeChange={setPdfViewMode}
        settings={userSettings}
        onUpdateSettings={handleUpdateUserSettings}
        onOpenShortcuts={() => {
          setIsSettingsOpen(false);
          setIsOverviewOpen(true);
        }}
        installedAppVersion={installedAppVersion}
        updaterPlatform={updaterPlatform}
        isCheckingUpdate={isCheckingUpdate}
        onCheckForUpdates={() => {
          void handleManualCheckForUpdates();
        }}
      />

      {/* Android-Safe Export Fallback Sheet */}
      <ExportFallbackModal
        payload={exportFallbackPayload}
        readerTheme={readerTheme}
        onClose={() => setExportFallbackPayload(null)}
        onShowToast={showToast}
      />

      {/* Keyboard Shortcuts Overview Dialog */}
      <ShortcutsOverviewDialog
        isOpen={isOverviewOpen}
        readerTheme={readerTheme}
        onClose={() => setIsOverviewOpen(false)}
      />

      {userSettings.inputDiagnosticsEnabled && (
        <InputDiagnosticsOverlay readerTheme={readerTheme} />
      )}
    </div>
  );
}
