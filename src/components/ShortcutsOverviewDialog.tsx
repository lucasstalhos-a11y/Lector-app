import React, { useEffect } from 'react';
import { Keyboard, X } from 'lucide-react';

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
        keys: ['⌘K', 'Ctrl+K'],
        description: 'Open or close floating search',
      },
      {
        keys: ['↑', '↓'],
        description: 'Navigate search matches (Enter to jump)',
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
}

export const ShortcutsOverviewDialog: React.FC<ShortcutsOverviewDialogProps> = ({
  isOpen,
  onClose,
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

  if (!isOpen) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Keyboard shortcuts overview"
      style={{
        paddingTop: 'calc(env(safe-area-inset-top, 0px) + 1rem)',
        paddingBottom: 'calc(env(safe-area-inset-bottom, 0px) + 1rem)',
        paddingLeft: 'calc(env(safe-area-inset-left, 0px) + 1rem)',
        paddingRight: 'calc(env(safe-area-inset-right, 0px) + 1rem)',
      }}
      className="fixed inset-0 z-[60] flex items-center justify-center pointer-events-auto"
    >
      <div
        className="fixed inset-0 bg-neutral-900/40 backdrop-blur-[2px] transition-opacity cursor-pointer"
        onClick={onClose}
      />

      <div className="relative z-10 w-full max-w-[460px] max-h-[calc(100dvh-2rem)] flex flex-col rounded-2xl bg-white/95 dark:bg-neutral-950/95 backdrop-blur-xl border border-slate-200/90 dark:border-white/15 shadow-2xl overflow-hidden text-black dark:text-white animate-in fade-in zoom-in-95 duration-150">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-slate-200/80 dark:border-white/10 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-white/[0.04] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-7 h-7 rounded-lg bg-sky-500/12 dark:bg-sky-400/15 border border-sky-500/25 dark:border-sky-400/25 flex items-center justify-center shrink-0">
              <Keyboard className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold tracking-tight text-black dark:text-white">
                Keyboard Shortcuts
              </h2>
              <p className="text-[11px] text-neutral-600 dark:text-neutral-300 truncate">
                Shortcuts for faster reading &amp; navigation
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts overview"
            title="Close (Esc)"
            className="p-1.5 rounded-lg text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-slate-900/[0.07] dark:hover:bg-white/12 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Shortcut Groups */}
        <div className="px-5 py-4 space-y-4 flex-1 min-h-0 overflow-y-auto">
          {SHORTCUT_GROUPS.map((group) => (
            <section key={group.title} className="space-y-2">
              <h3 className="text-[10px] font-semibold uppercase tracking-wider text-neutral-600 dark:text-neutral-300">
                {group.title}
              </h3>
              <div className="rounded-xl border border-slate-200/85 dark:border-white/12 divide-y divide-slate-200/70 dark:divide-white/8 bg-slate-50/60 dark:bg-white/[0.03]">
                {group.items.map((item, idx) => (
                  <div
                    key={`${group.title}-${idx}`}
                    className="flex items-center justify-between gap-4 px-3 py-2.5 text-xs"
                  >
                    <span className="text-neutral-800 dark:text-neutral-100 leading-snug">
                      {item.description}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {item.keys.map((keyLabel, kIdx) => (
                        <React.Fragment key={keyLabel}>
                          {kIdx > 0 && (
                            <span className="text-[10px] text-neutral-500 dark:text-neutral-400 px-0.5">
                              /
                            </span>
                          )}
                          <kbd className="inline-flex items-center justify-center min-w-[26px] h-6 px-2 text-[11px] font-mono font-semibold text-neutral-800 dark:text-neutral-100 bg-white dark:bg-neutral-900 border border-slate-300/90 dark:border-white/20 rounded-md shadow-[0_1px_0_rgba(15,23,42,0.08)] dark:shadow-[0_1px_0_rgba(255,255,255,0.08)] whitespace-nowrap">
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
        <div className="px-5 py-2.5 border-t border-slate-200/80 dark:border-white/10 bg-slate-50/80 dark:bg-white/[0.04] flex items-center justify-between gap-3 text-[11px] text-neutral-600 dark:text-neutral-300">
          <span>Click any word to define it or cue playback</span>
          <span className="font-mono text-[10px] text-neutral-500 dark:text-neutral-400 shrink-0">
            Esc to close
          </span>
        </div>
      </div>
    </div>
  );
};
