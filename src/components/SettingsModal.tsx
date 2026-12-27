import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Keyboard,
  Minus,
  Moon,
  Plus,
  RefreshCw,
  Settings,
  Sparkles,
  Sun,
  Volume2,
  WrapText,
  FileText,
  X,
} from 'lucide-react';
import type { ReaderTheme, SupportedDocLang } from '../types/study';
import type { PdfViewMode } from '../services/zoomReflowPolicy';
import {
  MAX_REFLOW_FONT_SIZE_PX,
  MIN_REFLOW_FONT_SIZE_PX,
  type LectorUserSettings,
  type ReflowLineSpacing,
} from '../services/userSettings';
import {
  MAX_HOVER_DELAY_MS,
  MAX_TOUCH_HOLD_DELAY_MS,
  MIN_HOVER_DELAY_MS,
  MIN_TOUCH_HOLD_DELAY_MS,
} from '../services/hoverWordPolicy';
import {
  MAX_SPEED,
  MIN_SPEED,
  snapSpeedRate,
  stepSpeedRate,
} from '../services/sliderUtils';
import {
  getVoicesForLang,
  ttsEngine,
  type SupportedNeuralVoice,
} from '../services/ttsEngine';
import { useEnvironment } from '../hooks/useEnvironment';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';
import { shouldDismissSheetSwipe } from '../services/mobileReaderUtils';
import type { UpdaterPlatform } from '../services/appUpdater';

export interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  readerTheme: ReaderTheme;
  onThemeChange: (theme: ReaderTheme) => void;
  pdfViewMode: PdfViewMode;
  onPdfViewModeChange: (mode: PdfViewMode) => void;
  settings: LectorUserSettings;
  onUpdateSettings: (patch: Partial<LectorUserSettings>) => void;
  onOpenShortcuts: () => void;
  installedAppVersion: string;
  updaterPlatform: UpdaterPlatform;
  isCheckingUpdate: boolean;
  onCheckForUpdates: () => void;
}

const VOICE_LANGS: Array<{ code: SupportedDocLang; label: string }> = [
  { code: 'en-US', label: 'EN' },
  { code: 'sv-SE', label: 'SV' },
  { code: 'it-IT', label: 'IT' },
  { code: 'es-ES', label: 'ES' },
];

const PLATFORM_LABELS: Record<UpdaterPlatform, string> = {
  android: 'Android App',
  windows: 'Windows Desktop',
  linux: 'Linux Desktop',
  macos: 'macOS Desktop',
  web: 'Web / PWA',
};

interface SwitchRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  isSepia: boolean;
  isTouch: boolean;
}

const SwitchRow: React.FC<SwitchRowProps> = ({
  label,
  description,
  checked,
  onChange,
  isSepia,
  isTouch,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className={`lector-press-subtle w-full flex items-center justify-between gap-3 px-3 ${
      isTouch ? 'min-h-[48px] py-2.5' : 'py-2.5'
    } text-left cursor-pointer transition-colors ${
      isSepia
        ? 'hover:bg-[#EFE5CE]/60'
        : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.04]'
    }`}
  >
    <div className="min-w-0 flex-1">
      <div className="text-xs font-semibold leading-snug">{label}</div>
      {description && (
        <div
          className={`text-[11px] leading-snug mt-0.5 ${
            isSepia
              ? 'text-[#6B5740]'
              : 'text-neutral-500 dark:text-neutral-400'
          }`}
        >
          {description}
        </div>
      )}
    </div>
    <span
      aria-hidden="true"
      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-150 ${
        checked
          ? 'bg-sky-600 dark:bg-sky-500 border-sky-600 dark:border-sky-400'
          : isSepia
            ? 'bg-[#DED0B4] border-[#C9B38A]'
            : 'bg-slate-300/80 dark:bg-neutral-700 border-slate-300 dark:border-neutral-600'
      }`}
    >
      <span
        className={`inline-block h-3.5 w-3.5 rounded-full bg-white shadow-xs transition-transform duration-150 ${
          checked ? 'translate-x-[18px]' : 'translate-x-[2px]'
        }`}
      />
    </span>
  </button>
);

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  readerTheme,
  onThemeChange,
  pdfViewMode,
  onPdfViewModeChange,
  settings,
  onUpdateSettings,
  onOpenShortcuts,
  installedAppVersion,
  updaterPlatform,
  isCheckingUpdate,
  onCheckForUpdates,
}) => {
  const env = useEnvironment();
  const isCompactLandscape = env.layout.isCompactLandscape;
  const isPhoneBottomSheet = env.isPhone && !isCompactLandscape;
  const isTouch = env.layout.isTouchFriendly;
  const isSepia = readerTheme === 'sepia';

  const [selectedVoiceLang, setSelectedVoiceLang] = useState<SupportedDocLang>(
    () => ttsEngine.getState().lang
  );
  const [preferredVoice, setPreferredVoice] = useState<SupportedNeuralVoice>(
    () => ttsEngine.getPreferredVoiceForLang(ttsEngine.getState().lang)
  );
  const [sheetDragY, setSheetDragY] = useState(0);
  const sheetSwipeRef = useRef<{ startY: number; startTime: number } | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setSheetDragY(0);
      sheetSwipeRef.current = null;
      return;
    }
    const activeLang = ttsEngine.getState().lang;
    setSelectedVoiceLang(activeLang);
    setPreferredVoice(ttsEngine.getPreferredVoiceForLang(activeLang));
  }, [isOpen]);

  useEffect(() => {
    setPreferredVoice(ttsEngine.getPreferredVoiceForLang(selectedVoiceLang));
  }, [selectedVoiceLang]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [isOpen, onClose]);

  const presence = useAnimatedPresence(isOpen, 180);
  if (!presence.shouldRender) return null;

  const themeIdx =
    readerTheme === 'light' ? 0 : readerTheme === 'sepia' ? 1 : 2;
  const viewIdx =
    pdfViewMode === 'auto' ? 0 : pdfViewMode === 'reflow' ? 1 : 2;
  const spacingOptions: Array<{ id: ReflowLineSpacing; label: string }> = [
    { id: 'compact', label: 'Compact' },
    { id: 'normal', label: 'Normal' },
    { id: 'relaxed', label: 'Relaxed' },
  ];
  const spacingIdx = Math.max(
    0,
    spacingOptions.findIndex((o) => o.id === settings.reflowLineSpacing)
  );

  const voicesForLang = getVoicesForLang(selectedVoiceLang);
  const effectiveFontDisplay = settings.reflowFontSizePx ?? env.layout.reflowFontBasePx;
  const formattedSpeed = settings.defaultSpeed.toFixed(2).replace(/\.?0+$/, '');

  const groupCardCls = isSepia
    ? 'border-[#E4D5B7] divide-[#E8DBC0] bg-[#F7EFE0]/70'
    : 'border-slate-200/85 dark:border-white/12 divide-slate-200/70 dark:divide-white/8 bg-slate-50/65 dark:bg-white/[0.03]';
  const mutedCls = isSepia
    ? 'text-[#6B5740]'
    : 'text-neutral-500 dark:text-neutral-400';
  const trackBgCls = isSepia
    ? 'bg-[#EFE5CE]'
    : 'bg-slate-200/70 dark:bg-neutral-900';

  const handleSpeedChange = (nextRate: number) => {
    const snapped = snapSpeedRate(nextRate);
    ttsEngine.setRate(snapped);
    onUpdateSettings({ defaultSpeed: snapped });
  };

  const handleVoicePick = (voiceId: SupportedNeuralVoice) => {
    ttsEngine.setPreferredVoiceForLang(selectedVoiceLang, voiceId);
    setPreferredVoice(voiceId);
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
    setSheetDragY(Math.max(0, e.touches[0].clientY - sheetSwipeRef.current.startY));
  };
  const handleSheetTouchEnd = (e: React.TouchEvent) => {
    const start = sheetSwipeRef.current;
    sheetSwipeRef.current = null;
    if (!start) return;
    const endY = e.changedTouches[0]?.clientY ?? start.startY;
    const dy = Math.max(0, endY - start.startY);
    const dt = Math.max(1, Date.now() - start.startTime);
    setSheetDragY(0);
    if (shouldDismissSheetSwipe(dy, dy / dt)) {
      onClose();
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Settings"
      data-presence={presence.isExiting ? 'exiting' : 'open'}
      style={
        isPhoneBottomSheet
          ? { padding: 0 }
          : {
              paddingTop: `calc(var(--sat) + ${isCompactLandscape ? '0.75rem' : '1.25rem'})`,
              paddingBottom: `calc(var(--sab) + ${isCompactLandscape ? '0.75rem' : '1.25rem'})`,
              paddingLeft: 'calc(var(--sal) + 1rem)',
              paddingRight: 'calc(var(--sar) + 1rem)',
            }
      }
      className={`fixed inset-0 z-[65] flex justify-center ${
        isPhoneBottomSheet ? 'items-end' : 'items-center'
      } ${presence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'}`}
    >
      <div
        className={`fixed inset-0 bg-neutral-900/45 cursor-pointer ${
          presence.isExiting ? 'lector-backdrop-exit' : 'lector-backdrop-enter'
        }`}
        onClick={onClose}
      />

      <div
        style={
          isPhoneBottomSheet
            ? {
                maxHeight: 'calc(100dvh - var(--sat) - var(--env-kb-inset, 0px) - 2rem)',
                paddingBottom: 'calc(var(--sab) + 0.5rem)',
                transform:
                  !presence.isExiting && sheetDragY > 0
                    ? `translate3d(0, ${sheetDragY}px, 0)`
                    : undefined,
                transition: sheetSwipeRef.current
                  ? 'none'
                  : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
              }
            : {
                maxHeight: 'calc(100dvh - var(--sat) - var(--sab) - 2.5rem)',
              }
        }
        className={`relative z-10 w-full flex flex-col border shadow-2xl overflow-hidden backdrop-blur-xl font-sans ${
          isPhoneBottomSheet
            ? `max-w-none rounded-t-[24px] rounded-b-none ${
                presence.isExiting ? 'lector-sheet-exit' : 'lector-sheet-enter'
              }`
            : `max-w-[490px] rounded-2xl ${
                presence.isExiting ? 'lector-popover-exit' : 'lector-popover-enter'
              }`
        } ${
          isSepia
            ? 'bg-[#FDF9F0] border-[#E4D5B7] text-[#2F2418]'
            : 'bg-white/97 dark:bg-neutral-950/97 border-slate-200/90 dark:border-white/15 text-black dark:text-white'
        }`}
      >
        {isPhoneBottomSheet && (
          <div
            onTouchStart={handleSheetTouchStart}
            onTouchMove={handleSheetTouchMove}
            onTouchEnd={handleSheetTouchEnd}
            onTouchCancel={() => {
              sheetSwipeRef.current = null;
              setSheetDragY(0);
            }}
            className="flex justify-center pt-2 pb-0.5 shrink-0 touch-none cursor-grab"
          >
            <span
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
          className={`px-4 ${isPhoneBottomSheet ? 'pt-2' : 'pt-3.5'} pb-3 border-b flex items-center justify-between gap-3 shrink-0 ${
            isSepia
              ? 'border-[#E4D5B7] bg-[#F5ECDA]/85'
              : 'border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-sky-500/12 dark:bg-sky-400/15 border border-sky-500/25 dark:border-sky-400/25 flex items-center justify-center shrink-0">
              <Settings className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold tracking-tight">
                Settings
              </h2>
              <p className={`text-[11px] truncate ${mutedCls}`}>
                Reading, voice, dictionary &amp; startup preferences
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            title="Close (Esc)"
            className={`lector-press ${
              isTouch
                ? 'min-w-[42px] min-h-[42px] inline-flex items-center justify-center'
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

        {/* Scrollable body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 space-y-5">
          {/* 1. Appearance */}
          <section className="space-y-2">
            <h3 className={`text-[10px] font-semibold uppercase tracking-wider px-0.5 ${mutedCls}`}>
              Appearance
            </h3>
            <div className={`rounded-xl border divide-y ${groupCardCls}`}>
              {/* Theme */}
              <div className="p-3 space-y-2">
                <span className="text-xs font-semibold block">Theme</span>
                <div
                  role="group"
                  aria-label="Reader color theme"
                  className={`relative grid grid-cols-3 gap-1 p-1 rounded-xl ${trackBgCls}`}
                >
                  <span
                    aria-hidden="true"
                    className={`lector-segment-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-lg shadow-xs ${
                      readerTheme === 'light'
                        ? 'bg-white ring-1 ring-slate-900/10'
                        : readerTheme === 'sepia'
                          ? 'bg-[#F4EEDC] ring-1 ring-[#8C6D46]/30'
                          : 'bg-neutral-950 ring-1 ring-white/20'
                    }`}
                    style={{ transform: `translate3d(${themeIdx * 100}%, 0, 0)` }}
                  />
                  {([
                    { id: 'light', label: 'Light', icon: <Sun className="w-3.5 h-3.5" /> },
                    { id: 'sepia', label: 'Sepia', icon: null },
                    { id: 'dark', label: 'Dark', icon: <Moon className="w-3.5 h-3.5" /> },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={readerTheme === opt.id}
                      onClick={() => onThemeChange(opt.id)}
                      className={`relative z-10 lector-press ${
                        isTouch ? 'min-h-[38px]' : 'py-1.5'
                      } inline-flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        readerTheme === opt.id
                          ? opt.id === 'dark'
                            ? 'text-white'
                            : opt.id === 'sepia'
                              ? 'text-[#3A2C1E]'
                              : 'text-black'
                          : mutedCls
                      }`}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Default Page View */}
              <div className="p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Default page view</span>
                  <span className={`text-[10px] ${mutedCls}`}>
                    Auto wraps on phones
                  </span>
                </div>
                <div
                  role="group"
                  aria-label="Default page view"
                  className={`relative grid grid-cols-3 gap-1 p-1 rounded-xl ${trackBgCls}`}
                >
                  <span
                    aria-hidden="true"
                    className={`lector-segment-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-lg shadow-xs ${
                      isSepia ? 'bg-[#FDF9F0]' : 'bg-white dark:bg-neutral-800'
                    }`}
                    style={{ transform: `translate3d(${viewIdx * 100}%, 0, 0)` }}
                  />
                  {([
                    { id: 'auto', label: 'Auto', icon: <BookOpen className="w-3.5 h-3.5" /> },
                    { id: 'reflow', label: 'Wrap', icon: <WrapText className="w-3.5 h-3.5" /> },
                    { id: 'original', label: 'Original', icon: <FileText className="w-3.5 h-3.5" /> },
                  ] as const).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={pdfViewMode === opt.id}
                      onClick={() => onPdfViewModeChange(opt.id)}
                      className={`relative z-10 lector-press ${
                        isTouch ? 'min-h-[38px]' : 'py-1.5'
                      } inline-flex items-center justify-center gap-1 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        pdfViewMode === opt.id
                          ? isSepia
                            ? 'text-[#2F2418]'
                            : 'text-black dark:text-white'
                          : mutedCls
                      }`}
                    >
                      {opt.icon}
                      <span>{opt.label}</span>
                    </button>
                  ))}
                </div>
              </div>

              {/* Wrap Font Size */}
              <div className="p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Wrap font size</span>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono-num font-semibold text-sky-700 dark:text-sky-300">
                      {settings.reflowFontSizePx === null
                        ? `Auto (${effectiveFontDisplay}px)`
                        : `${settings.reflowFontSizePx}px`}
                    </span>
                    {settings.reflowFontSizePx !== null && (
                      <button
                        type="button"
                        onClick={() => onUpdateSettings({ reflowFontSizePx: null })}
                        className={`text-[10px] font-medium underline cursor-pointer ${mutedCls}`}
                      >
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <input
                  type="range"
                  aria-label="Default reading font size for Wrap mode"
                  min={MIN_REFLOW_FONT_SIZE_PX}
                  max={MAX_REFLOW_FONT_SIZE_PX}
                  step={0.5}
                  value={effectiveFontDisplay}
                  onChange={(e) =>
                    onUpdateSettings({
                      reflowFontSizePx: parseFloat(e.target.value),
                    })
                  }
                  style={
                    {
                      '--slider-pct': `${
                        ((effectiveFontDisplay - MIN_REFLOW_FONT_SIZE_PX) /
                          (MAX_REFLOW_FONT_SIZE_PX - MIN_REFLOW_FONT_SIZE_PX)) *
                        100
                      }%`,
                    } as React.CSSProperties
                  }
                  className="lector-slider w-full"
                />
              </div>

              {/* Wrap Line Spacing */}
              <div className="p-3 space-y-2">
                <span className="text-xs font-semibold block">
                  Wrap line spacing
                </span>
                <div
                  role="group"
                  aria-label="Wrap mode line spacing"
                  className={`relative grid grid-cols-3 gap-1 p-1 rounded-xl ${trackBgCls}`}
                >
                  <span
                    aria-hidden="true"
                    className={`lector-segment-thumb pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-lg shadow-xs ${
                      isSepia ? 'bg-[#FDF9F0]' : 'bg-white dark:bg-neutral-800'
                    }`}
                    style={{ transform: `translate3d(${spacingIdx * 100}%, 0, 0)` }}
                  />
                  {spacingOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={settings.reflowLineSpacing === opt.id}
                      onClick={() =>
                        onUpdateSettings({ reflowLineSpacing: opt.id })
                      }
                      className={`relative z-10 lector-press ${
                        isTouch ? 'min-h-[36px]' : 'py-1.5'
                      } rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                        settings.reflowLineSpacing === opt.id
                          ? isSepia
                            ? 'text-[#2F2418]'
                            : 'text-black dark:text-white'
                          : mutedCls
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* 2. Reading & Voice */}
          <section className="space-y-2">
            <h3 className={`text-[10px] font-semibold uppercase tracking-wider px-0.5 ${mutedCls}`}>
              Reading &amp; Voice
            </h3>
            <div className={`rounded-xl border divide-y ${groupCardCls}`}>
              {/* Default voice per language */}
              <div className="p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Volume2 className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />
                    Default voice
                  </span>
                  <div className={`inline-flex items-center rounded-lg p-0.5 ${trackBgCls}`}>
                    {VOICE_LANGS.map((l) => (
                      <button
                        key={l.code}
                        type="button"
                        aria-pressed={selectedVoiceLang === l.code}
                        onClick={() => setSelectedVoiceLang(l.code)}
                        className={`lector-press px-2 py-1 rounded-md text-[10px] font-semibold cursor-pointer transition-colors ${
                          selectedVoiceLang === l.code
                            ? isSepia
                              ? 'bg-[#FDF9F0] text-[#2F2418] shadow-xs'
                              : 'bg-white dark:bg-neutral-800 text-black dark:text-white shadow-xs'
                            : mutedCls
                        }`}
                      >
                        {l.label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {voicesForLang.map((voice) => {
                    const active = preferredVoice === voice.id;
                    return (
                      <button
                        key={voice.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleVoicePick(voice.id)}
                        className={`lector-press ${
                          isTouch ? 'min-h-[36px] px-3' : 'px-2.5 py-1.5'
                        } rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                          active
                            ? 'bg-sky-600 text-white border-sky-600 dark:bg-sky-500 dark:border-sky-400'
                            : isSepia
                              ? 'bg-[#FDF9F0] border-[#D9C7A3] text-[#2F2418] hover:bg-[#EFE5CE]'
                              : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:bg-slate-100 dark:hover:bg-neutral-800'
                        }`}
                      >
                        {voice.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Default speed */}
              <div className="p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Default speed</span>
                  <span className="text-xs font-mono-num font-semibold text-sky-700 dark:text-sky-300">
                    {formattedSpeed}x
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    aria-label="Decrease default speed"
                    disabled={settings.defaultSpeed <= MIN_SPEED}
                    onClick={() =>
                      handleSpeedChange(stepSpeedRate(settings.defaultSpeed, -1))
                    }
                    className={`lector-press ${
                      isTouch ? 'w-9 h-9' : 'w-7 h-7'
                    } inline-flex items-center justify-center rounded-lg border cursor-pointer disabled:opacity-35 ${
                      isSepia
                        ? 'bg-[#FDF9F0] border-[#D9C7A3]'
                        : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-700'
                    }`}
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                  <input
                    type="range"
                    aria-label="Default reading speed"
                    min={MIN_SPEED}
                    max={MAX_SPEED}
                    step={0.05}
                    value={settings.defaultSpeed}
                    onChange={(e) => handleSpeedChange(parseFloat(e.target.value))}
                    style={
                      {
                        '--slider-pct': `${
                          ((settings.defaultSpeed - MIN_SPEED) /
                            (MAX_SPEED - MIN_SPEED)) *
                          100
                        }%`,
                      } as React.CSSProperties
                    }
                    className="lector-slider flex-1"
                  />
                  <button
                    type="button"
                    aria-label="Increase default speed"
                    disabled={settings.defaultSpeed >= MAX_SPEED}
                    onClick={() =>
                      handleSpeedChange(stepSpeedRate(settings.defaultSpeed, 1))
                    }
                    className={`lector-press ${
                      isTouch ? 'w-9 h-9' : 'w-7 h-7'
                    } inline-flex items-center justify-center rounded-lg border cursor-pointer disabled:opacity-35 ${
                      isSepia
                        ? 'bg-[#FDF9F0] border-[#D9C7A3]'
                        : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-700'
                    }`}
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <SwitchRow
                label="Auto-scroll while reading"
                description="Smoothly follow the active word during playback"
                checked={settings.autoScrollWhileReading}
                onChange={(next) =>
                  onUpdateSettings({ autoScrollWhileReading: next })
                }
                isSepia={isSepia}
                isTouch={isTouch}
              />
            </div>
          </section>

          {/* 3. Word Encyclopedia */}
          <section className="space-y-2">
            <h3 className={`text-[10px] font-semibold uppercase tracking-wider px-0.5 ${mutedCls}`}>
              Word Encyclopedia
            </h3>
            <div className={`rounded-xl border divide-y ${groupCardCls}`}>
              <SwitchRow
                label="Hover to look up words"
                description="Show a quick definition when resting a mouse or pen on a word"
                checked={settings.hoverLookupEnabled}
                onChange={(next) =>
                  onUpdateSettings({ hoverLookupEnabled: next })
                }
                isSepia={isSepia}
                isTouch={isTouch}
              />

              <div className={`p-3 space-y-2 ${!settings.hoverLookupEnabled ? 'opacity-50' : ''}`}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Hover delay</span>
                  <span className="text-xs font-mono-num font-semibold text-sky-700 dark:text-sky-300">
                    {settings.hoverDelayMs} ms
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Hover lookup delay"
                  disabled={!settings.hoverLookupEnabled}
                  min={MIN_HOVER_DELAY_MS}
                  max={MAX_HOVER_DELAY_MS}
                  step={50}
                  value={settings.hoverDelayMs}
                  onChange={(e) =>
                    onUpdateSettings({ hoverDelayMs: parseInt(e.target.value, 10) })
                  }
                  style={
                    {
                      '--slider-pct': `${
                        ((settings.hoverDelayMs - MIN_HOVER_DELAY_MS) /
                          (MAX_HOVER_DELAY_MS - MIN_HOVER_DELAY_MS)) *
                        100
                      }%`,
                    } as React.CSSProperties
                  }
                  className="lector-slider w-full"
                />
              </div>

              <div className="p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold">Touch-hold delay</span>
                  <span className="text-xs font-mono-num font-semibold text-sky-700 dark:text-sky-300">
                    {settings.touchHoldDelayMs} ms
                  </span>
                </div>
                <input
                  type="range"
                  aria-label="Touch press-and-hold delay"
                  min={MIN_TOUCH_HOLD_DELAY_MS}
                  max={MAX_TOUCH_HOLD_DELAY_MS}
                  step={50}
                  value={settings.touchHoldDelayMs}
                  onChange={(e) =>
                    onUpdateSettings({
                      touchHoldDelayMs: parseInt(e.target.value, 10),
                    })
                  }
                  style={
                    {
                      '--slider-pct': `${
                        ((settings.touchHoldDelayMs - MIN_TOUCH_HOLD_DELAY_MS) /
                          (MAX_TOUCH_HOLD_DELAY_MS - MIN_TOUCH_HOLD_DELAY_MS)) *
                        100
                      }%`,
                    } as React.CSSProperties
                  }
                  className="lector-slider w-full"
                />
              </div>
            </div>
          </section>

          {/* 4. Startup & Shortcuts */}
          <section className="space-y-2">
            <h3 className={`text-[10px] font-semibold uppercase tracking-wider px-0.5 ${mutedCls}`}>
              Startup &amp; Controls
            </h3>
            <div className={`rounded-xl border divide-y ${groupCardCls}`}>
              <SwitchRow
                label="Show boot animation"
                description="Play the Lector intro once on each cold start"
                checked={settings.showBootAnimation}
                onChange={(next) =>
                  onUpdateSettings({ showBootAnimation: next })
                }
                isSepia={isSepia}
                isTouch={isTouch}
              />

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenShortcuts();
                }}
                className={`lector-press-subtle w-full flex items-center justify-between gap-3 px-3 ${
                  isTouch ? 'min-h-[46px]' : 'py-2.5'
                } text-left text-xs font-semibold cursor-pointer transition-colors ${
                  isSepia
                    ? 'hover:bg-[#EFE5CE]/60'
                    : 'hover:bg-slate-100/80 dark:hover:bg-white/[0.04]'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Keyboard className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                  Keyboard shortcuts
                </span>
                <kbd
                  className={`px-1.5 py-0.5 text-[10px] font-mono rounded border ${
                    isSepia
                      ? 'bg-[#FDF9F0] border-[#D9C7A3] text-[#4A3823]'
                      : 'bg-white dark:bg-neutral-900 border-slate-300 dark:border-white/20 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  ?
                </kbd>
              </button>
            </div>
          </section>

          {/* 5. About & Updates */}
          <section className="space-y-2">
            <h3 className={`text-[10px] font-semibold uppercase tracking-wider px-0.5 ${mutedCls}`}>
              About
            </h3>
            <div className={`rounded-xl border divide-y ${groupCardCls}`}>
              <div className="p-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="inline-flex items-center gap-1.5 text-xs font-semibold">
                    <Sparkles className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                    <span>Lector v{installedAppVersion}</span>
                  </div>
                  <p className={`text-[11px] mt-0.5 ${mutedCls}`}>
                    {PLATFORM_LABELS[updaterPlatform]}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isCheckingUpdate}
                  onClick={onCheckForUpdates}
                  className={`lector-press inline-flex items-center justify-center gap-1.5 px-3 ${
                    isTouch ? 'min-h-[40px]' : 'py-1.5'
                  } rounded-xl border text-xs font-semibold cursor-pointer disabled:opacity-60 transition-colors shrink-0 ${
                    isSepia
                      ? 'bg-[#FDF9F0] hover:bg-[#EFE5CE] border-[#D9C7A3] text-[#2F2418]'
                      : 'bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 border-slate-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100'
                  }`}
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0 ${
                      isCheckingUpdate ? 'animate-spin' : ''
                    }`}
                  />
                  <span>{isCheckingUpdate ? 'Checking…' : 'Check for updates'}</span>
                </button>
              </div>
              <SwitchRow
                label="Input diagnostics"
                description="Show a small corner overlay with live mouse, touch, and hover counts"
                checked={settings.inputDiagnosticsEnabled}
                onChange={(next) =>
                  onUpdateSettings({ inputDiagnosticsEnabled: next })
                }
                isSepia={isSepia}
                isTouch={isTouch}
              />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
