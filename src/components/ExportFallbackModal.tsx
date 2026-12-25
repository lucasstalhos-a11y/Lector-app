import React, { useEffect, useRef } from 'react';
import { Check, Copy, Download, Share2, X } from 'lucide-react';
import type { ReaderTheme } from '../types/study';
import { triggerDirectFileDownload } from '../services/localExport';
import { useEnvironment } from '../hooks/useEnvironment';
import { useAnimatedPresence } from '../hooks/useAnimatedPresence';

export interface ExportFallbackPayload {
  title: string;
  filename: string;
  content: string;
  mimeType: string;
  copiedToClipboard?: boolean;
}

export interface ExportFallbackModalProps {
  payload: ExportFallbackPayload | null;
  readerTheme: ReaderTheme;
  onClose: () => void;
  onShowToast: (msg: string) => void;
}

export const ExportFallbackModal: React.FC<ExportFallbackModalProps> = ({
  payload,
  readerTheme,
  onClose,
  onShowToast,
}) => {
  const env = useEnvironment();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const presence = useAnimatedPresence(payload !== null, 160);
  const lastPayloadRef = useRef<ExportFallbackPayload | null>(payload);
  if (payload !== null) {
    lastPayloadRef.current = payload;
  }

  useEffect(() => {
    if (!payload) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, [payload, onClose]);

  const activePayload = payload ?? lastPayloadRef.current;
  if (!presence.shouldRender || !activePayload) return null;

  const isSepia = readerTheme === 'sepia';
  const touchBtnH = env.layout.isTouchFriendly ? 'min-h-[40px]' : '';

  const handleCopyAll = async () => {
    let copied = false;
    if (
      typeof navigator !== 'undefined' &&
      navigator.clipboard &&
      typeof navigator.clipboard.writeText === 'function'
    ) {
      try {
        await navigator.clipboard.writeText(activePayload.content);
        copied = true;
      } catch {
        copied = false;
      }
    }

    if (!copied && textareaRef.current) {
      try {
        textareaRef.current.focus();
        textareaRef.current.select();
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      }
    }

    onShowToast(
      copied
        ? 'Copied export to clipboard.'
        : 'Select the text and copy manually.'
    );
  };

  const handleTryDownload = () => {
    triggerDirectFileDownload(
      activePayload.filename,
      activePayload.content,
      activePayload.mimeType
    );
    onShowToast(`Downloading ${activePayload.filename}…`);
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={activePayload.title}
      data-presence={presence.isExiting ? 'exiting' : 'open'}
      style={{
        paddingTop: 'calc(var(--sat) + 1rem)',
        paddingBottom: 'calc(var(--sab) + 1rem)',
        paddingLeft: 'calc(var(--sal) + 1rem)',
        paddingRight: 'calc(var(--sar) + 1rem)',
      }}
      className={`fixed inset-0 z-[65] flex items-center justify-center ${
        presence.isExiting ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
    >
      <div
        className={`fixed inset-0 bg-neutral-900/50 cursor-pointer ${
          presence.isExiting ? 'lector-backdrop-exit' : 'lector-backdrop-enter'
        }`}
        onClick={onClose}
      />

      <div
        style={{
          maxHeight:
            'calc(100dvh - var(--sat) - var(--sab) - var(--env-kb-inset, 0px) - 2rem)',
        }}
        className={`relative z-10 w-full max-w-lg flex flex-col rounded-2xl border shadow-2xl overflow-hidden font-sans ${
          presence.isExiting ? 'lector-popover-exit' : 'lector-popover-enter'
        } ${
          isSepia
            ? 'bg-[#FDF9F0] border-[#E4D5B7] text-[#2F2418]'
            : 'bg-white dark:bg-neutral-950 border-slate-200 dark:border-neutral-800 text-black dark:text-white'
        }`}
      >
        {/* Header */}
        <div
          className={`px-4 py-3 border-b flex items-center justify-between gap-3 shrink-0 ${
            isSepia
              ? 'border-[#E4D5B7] bg-[#F5ECDA]/85'
              : 'border-slate-200/80 dark:border-neutral-800 bg-slate-50/80 dark:bg-neutral-900/60'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Share2 className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-sm font-bold tracking-tight truncate">
                {activePayload.title}
              </h2>
              <p
                className={`text-[11px] font-mono truncate ${
                  isSepia
                    ? 'text-[#6B5740]'
                    : 'text-neutral-500 dark:text-neutral-400'
                }`}
              >
                {activePayload.filename}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close export modal"
            title="Close (Esc)"
            className={`lector-press ${
              env.layout.isTouchFriendly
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

        {/* Body */}
        <div className="p-4 flex-1 min-h-0 flex flex-col gap-3 overflow-y-auto overscroll-contain">
          <div
            role="status"
            className={`flex items-start gap-2 rounded-xl px-3 py-2 text-xs border ${
              activePayload.copiedToClipboard
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-800 dark:text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/25 text-amber-900 dark:text-amber-300'
            }`}
          >
            {activePayload.copiedToClipboard ? (
              <Check className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <Share2 className="w-4 h-4 shrink-0 mt-0.5" />
            )}
            <span>
              {activePayload.copiedToClipboard
                ? 'Copied to clipboard — you can also select or download below'
                : "Share isn't available in this WebView — copy or download below"}
            </span>
          </div>

          <textarea
            ref={textareaRef}
            readOnly
            value={activePayload.content}
            aria-label="Exported content"
            onFocus={(e) => {
              if (!env.layout.isTouchFriendly) {
                e.currentTarget.select();
              }
            }}
            className={`w-full min-h-[110px] sm:min-h-[200px] flex-1 p-3 rounded-xl border text-xs font-mono leading-relaxed ${
              env.layout.isTouchFriendly ? 'resize-none' : 'resize-y'
            } outline-none ${
              isSepia
                ? 'bg-[#F8F1E2] border-[#D9C7A3] text-[#2F2418]'
                : 'bg-slate-50 dark:bg-neutral-900 border-slate-200 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100'
            }`}
          />
        </div>

        {/* Footer */}
        <div
          className={`px-4 py-3 border-t flex flex-wrap items-center justify-end gap-2 shrink-0 ${
            isSepia
              ? 'border-[#E4D5B7] bg-[#F5ECDA]/85'
              : 'border-slate-200/80 dark:border-neutral-800 bg-slate-50/80 dark:bg-neutral-900/60'
          }`}
        >
          <button
            type="button"
            onClick={() => void handleCopyAll()}
            className={`lector-press inline-flex items-center justify-center gap-1.5 px-3.5 py-2 ${touchBtnH} rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold transition-colors cursor-pointer`}
          >
            <Copy className="w-3.5 h-3.5 shrink-0" />
            <span>Copy All</span>
          </button>

          <button
            type="button"
            onClick={handleTryDownload}
            className={`lector-press inline-flex items-center justify-center gap-1.5 px-3.5 py-2 ${touchBtnH} rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
              isSepia
                ? 'bg-[#FDF9F0] hover:bg-[#EFE5CE] border-[#D9C7A3] text-[#2F2418]'
                : 'bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 border-slate-200 dark:border-neutral-700 text-neutral-800 dark:text-neutral-100'
            }`}
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Try Download</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className={`lector-press px-3.5 py-2 ${touchBtnH} rounded-xl text-xs font-medium transition-colors cursor-pointer ${
              isSepia
                ? 'text-[#6B5740] hover:text-[#2F2418] hover:bg-[#EFE5CE]'
                : 'text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-neutral-800'
            }`}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
};
