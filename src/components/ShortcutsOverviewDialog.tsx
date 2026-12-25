import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';
import type { ReaderTheme } from '../types/study';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';

interface ShortcutItem {
  keys: string[];
  description: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Audio Playback',
    items: [
      {
        keys: ['Space'],
        description: 'Play / Pause reader (or start from cued word)',
      },
      {
        keys: ['←', '→'],
        description: 'Jump to previous or next paragraph while playing',
      },
    ],
  },
  {
    title: 'Document & Search',
    items: [
      {
        keys: ['←', '→'],
        description: 'Previous / Next page when audio is stopped',
      },
      {
        keys: ['⌘F', 'Ctrl+F', '⌘K', 'Ctrl+K'],
        description: 'Open or close floating search',
      },
      {
        keys: ['↑', '↓'],
        description: 'Previous / next search match (or Enter / Shift+Enter)',
      },
      {
        keys: ['Ctrl + Scroll'],
        description: 'Smoothly zoom document in or out around cursor',
      },
      {
        keys: ['⌘+', 'Ctrl++'],
        description: 'Zoom in to next standard level',
      },
      {
        keys: ['⌘-', 'Ctrl+-'],
        description: 'Zoom out to previous standard level',
      },
      {
        keys: ['⌘0', 'Ctrl+0'],
        description: 'Reset zoom to 100%',
      },
    ],
  },
  {
    title: 'Annotations & Focus',
    items: [
      {
        keys: ['Delete'],
        description: 'Remove the selected yellow underline',
      },
      {
        keys: ['Esc'],
        description: 'Exit Immersive mode or close open panels',
      },
      {
        keys: ['?'],
        description: 'Toggle this Overview dialog',
      },
    ],
  },
];

export interface ShortcutsOverviewDialogProps {
  isOpen: boolean;
  onClose: () => void;
  readerTheme?: ReaderTheme;
}

export const ShortcutsOverviewDialog: React.FC<ShortcutsOverviewDialogProps> = ({
  isOpen,
  onClose,
  readerTheme = 'light',
}) => {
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

  const presence = useAnimatedPresence(isOpen, 160);
  if (!presence.shouldRender) return null;

  const isSepia = readerTheme === 'sepia';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts overview"
      data-presence={presence.isExiting ? 'exiting' : 'open'}
      style={{
        paddingTop: 'calc(var(--sat) + 1rem)',
        paddingBottom: 'calc(var(--sab) + 1rem)',
        paddingLeft: 'calc(var(--sal) + 1rem)',
        paddingRight: 'calc(var(--sar) + 1rem)',
      }}
      className={`fixed inset-0 z-[60] flex items-center justify-center ${
        presence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
    >
      <div
        className={`fixed inset-0 bg-neutral-900/45 cursor-pointer ${
          presence.isExiting ? 'lector-backdrop-exit' : 'lector-backdrop-enter'
        }`}
        onClick={onClose}
      />

      <div
        className={`relative z-10 w-full max-w-[460px] max-h-[calc(100dvh-2rem)] flex flex-col rounded-2xl backdrop-blur-xl border shadow-2xl overflow-hidden ${
          presence.isExiting ? 'lector-popover-exit' : 'lector-popover-enter'
        } ${
          isSepia
            ? 'bg-[#FDF9F0] border-[#E4D5B7] text-[#2F2418]'
            : 'bg-white/95 dark:bg-neutral-950/95 border-slate-200/90 dark:border-white/15 text-black dark:text-white'
        }`}
      >
        {/* Header */}
        <div
          className={`px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0 ${
            isSepia
              ? 'border-[#E4D5B7] bg-[#F5ECDA]/85'
              : 'border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.04]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-sky-500/12 dark:bg-sky-400/15 border border-sky-500/25 dark:border-sky-400/25 flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2
                className={`font-display text-sm font-bold tracking-tight ${
                  isSepia ? 'text-[#2F2418]' : 'text-black dark:text-white'
                }`}
              >
                Keyboard Shortcuts
              </h2>
              <p
                className={`text-[11px] truncate ${
                  isSepia
                    ? 'text-[#6B5740]'
                    : 'text-neutral-600 dark:text-neutral-300'
                }`}
              >
                Shortcuts for faster reading &amp; navigation
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts overview"
            title="Close (Esc)"
            className={`lector-press p-1.5 rounded-lg transition-colors cursor-pointer shrink-0 ${
              isSepia
                ? 'text-[#6B5740] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
                : 'text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-slate-900/[0.07] dark:hover:bg-white/12'
            }`}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Shortcut Groups */}
        <div className="px-5 py-4 space-y-4 flex-1 min-h-0 overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="space-y-2">
              <h3
                className={`text-[10px] font-semibold uppercase tracking-wider ${
                  isSepia
                    ? 'text-[#6B5740]'
                    : 'text-neutral-600 dark:text-neutral-300'
                }`}
              >
                {group.title}
              </h3>
              <div
                className={`rounded-xl border divide-y ${
                  isSepia
                    ? 'border-[#E4D5B7] divide-[#E8DBC0] bg-[#F7EFE0]/70'
                    : 'border-slate-200/85 dark:border-white/12 divide-slate-200/70 dark:divide-white/8 bg-slate-50/60 dark:bg-white/[0.03]'
                }`}
              >
                {group.items.map((item, idx) => (
                  <div
                    key={`${group.title}-${idx}`}
                    className="flex items-center justify-between gap-4 px-3 py-2.5 text-xs"
                  >
                    <span
                      className={`leading-snug ${
                        isSepia
                          ? 'text-[#2F2418]'
                          : 'text-neutral-800 dark:text-neutral-100'
                      }`}
                    >
                      {item.description}
                    </span>
                    <div className="flex items-center gap-1 shrink-0 flex-wrap justify-end">
                      {item.keys.map((keyLabel, kIdx) => (
                        <React.Fragment key={keyLabel}>
                          {kIdx > 0 && (
                            <span
                              className={`text-[10px] px-0.5 ${
                                isSepia
                                  ? 'text-[#846D53]'
                                  : 'text-neutral-500 dark:text-neutral-400'
                              }`}
                            >
                              /
                            </span>
                          )}
                          <kbd
                            className={`inline-flex items-center justify-center min-w-[26px] h-6 px-2 text-[11px] font-mono font-semibold border rounded-md whitespace-nowrap ${
                              isSepia
                                ? 'text-[#2F2418] bg-[#FDF9F0] border-[#D9C7A3] shadow-[0_1px_0_rgba(47,36,24,0.08)]'
                                : 'text-neutral-800 dark:text-neutral-100 bg-white dark:bg-neutral-900 border-slate-300/90 dark:border-white/20 shadow-[0_1px_0_rgba(15,23,42,0.08)] dark:shadow-[0_1px_0_rgba(255,255,255,0.08)]'
                            }`}
                          >
                            {keyLabel}
                          </kbd>
                        </React.Fragment>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>

        {/* Subtle Tip Footer */}
        <div
          className={`px-5 py-2.5 border-t flex items-center justify-between gap-3 text-[11px] ${
            isSepia
              ? 'border-[#E4D5B7] bg-[#F5ECDA]/85 text-[#6B5740]'
              : 'border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.04] text-neutral-600 dark:text-neutral-300'
          }`}
        >
          <span>Click any word to define it or cue playback</span>
          <span
            className={`font-mono text-[10px] shrink-0 ${
              isSepia
                ? 'text-[#846D53]'
                : 'text-neutral-500 dark:text-neutral-400'
            }`}
          >
            Esc to close
          </span>
        </div>
      </div>
    </div>
  );
};
