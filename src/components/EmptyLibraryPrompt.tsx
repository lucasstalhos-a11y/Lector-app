import React from 'react';
import { ArchiveRestore, FileText, Loader2, Upload } from 'lucide-react';
import type { ReaderTheme } from '../types/study';

export interface EmptyLibraryPromptProps {
  readerTheme: ReaderTheme;
  onUploadClick: () => void;
  onRestoreBackupClick: () => void;
  isUploading?: boolean;
}

export const EmptyLibraryPrompt: React.FC<EmptyLibraryPromptProps> = ({
  readerTheme,
  onUploadClick,
  onRestoreBackupClick,
  isUploading = false,
}) => {
  const isSepia = readerTheme === 'sepia';

  return (
    <div className="flex-1 min-h-0 w-full flex items-center justify-center overflow-y-auto px-4 pt-20 pb-10">
      <div
        className={`lector-boot-reveal w-full max-w-md rounded-3xl border p-7 sm:p-8 text-center shadow-sm ${
          isSepia
            ? 'bg-[#FDF9F0] border-[#E4D5B7] text-[#2F2418]'
            : 'bg-neutral-50/90 dark:bg-neutral-950/90 border-neutral-200/90 dark:border-neutral-800 text-neutral-900 dark:text-neutral-100'
        }`}
      >
        <div
          className={`mx-auto mb-5 w-14 h-14 rounded-2xl flex items-center justify-center border ${
            isSepia
              ? 'bg-[#F4EEDC] border-[#D9C7A3] text-[#0369A1]'
              : 'bg-sky-50 dark:bg-sky-950/50 border-sky-200/80 dark:border-sky-800/70 text-sky-600 dark:text-sky-400'
          }`}
          aria-hidden="true"
        >
          <FileText className="w-7 h-7" />
        </div>

        <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
          Upload your first PDF
        </h1>

        <p
          className={`mt-2.5 text-sm leading-relaxed ${
            isSepia
              ? 'text-[#5A4228]'
              : 'text-neutral-600 dark:text-neutral-400'
          }`}
        >
          Choose a PDF, TXT, or Markdown file from your device, or drop one
          anywhere here. Everything stays stored locally on your device.
        </p>

        <div className="mt-6 flex flex-col gap-2.5">
          <button
            type="button"
            disabled={isUploading}
            onClick={onUploadClick}
            className="lector-press min-h-[48px] w-full inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-sky-600 hover:bg-sky-700 text-white text-sm font-semibold shadow-sm transition-colors cursor-pointer disabled:opacity-60"
          >
            {isUploading ? (
              <Loader2 className="w-4 h-4 animate-spin shrink-0" />
            ) : (
              <Upload className="w-4 h-4 shrink-0" />
            )}
            <span>{isUploading ? 'Opening document…' : 'Upload PDF'}</span>
          </button>

          <button
            type="button"
            disabled={isUploading}
            onClick={onRestoreBackupClick}
            className={`lector-press min-h-[42px] w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-2xl border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
              isSepia
                ? 'bg-[#F4EEDC] hover:bg-[#EAE0C8] border-[#D9C7A3] text-[#4A3823]'
                : 'bg-white dark:bg-neutral-900 hover:bg-neutral-100 dark:hover:bg-neutral-800 border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300'
            }`}
          >
            <ArchiveRestore className="w-3.5 h-3.5 shrink-0" />
            <span>Restore Backup (.json)</span>
          </button>
        </div>

        <p
          className={`mt-5 text-[11px] ${
            isSepia
              ? 'text-[#7A6246]'
              : 'text-neutral-500 dark:text-neutral-500'
          }`}
        >
          Supports .pdf, .txt, and .md files
        </p>
      </div>
    </div>
  );
};
