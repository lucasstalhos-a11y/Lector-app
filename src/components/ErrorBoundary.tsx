import React from 'react';
import { AlertTriangle, RotateCcw, Trash2 } from 'lucide-react';
import { clearStudyDatabase } from '../services/db';
import { dismissBootSplash } from '../services/bootSplash';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  confirmEraseAll: boolean;
}

const SAFE_UI_CACHE_KEYS = [
  'studielasare_local_word_cache_v1',
  'studielasare_current_page',
] as const;

const ALL_LECTOR_STORAGE_KEYS = [
  'studielasare_user_folders',
  'studielasare_bookmarks_v1',
  'studielasare_current_doc_id',
  'studielasare_current_page',
  'studielasare_local_word_cache_v1',
] as const;

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      confirmEraseAll: false,
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected UI error occurred.',
      confirmEraseAll: false,
    };
  }

  componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    dismissBootSplash(true);
    console.error('Lector ErrorBoundary caught error:', error, errorInfo);
  }

  handleReload = (): void => {
    window.location.reload();
  };

  handleClearUiCacheAndReload = (): void => {
    try {
      for (const key of SAFE_UI_CACHE_KEYS) {
        localStorage.removeItem(key);
      }
    } catch (err) {
      console.warn('Could not clear UI cache keys:', err);
    }
    window.location.reload();
  };

  handleConfirmEraseAllAndReload = async (): Promise<void> => {
    try {
      await clearStudyDatabase();
    } catch (err) {
      console.warn('Could not clear IndexedDB:', err);
    }
    try {
      for (const key of ALL_LECTOR_STORAGE_KEYS) {
        localStorage.removeItem(key);
      }
    } catch (err) {
      console.warn('Could not clear Lector localStorage keys:', err);
    }
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      return (
        <div
          role="alert"
          className="min-h-screen w-full flex items-center justify-center p-6 bg-slate-50 dark:bg-black text-slate-900 dark:text-white font-sans"
        >
          <div className="max-w-md w-full p-6 rounded-2xl bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-950/60 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h1 className="text-base font-bold">
                  Something went wrong in Lector
                </h1>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Your saved PDFs, underlines, notes, folders, and bookmarks
                  are safe. Try reloading or clearing only temporary UI cache
                  first.
                </p>
              </div>
            </div>

            {this.state.errorMessage && (
              <pre className="p-3 rounded-xl bg-slate-100 dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 text-[11px] font-mono text-rose-600 dark:text-rose-400 overflow-x-auto whitespace-pre-wrap">
                {this.state.errorMessage}
              </pre>
            )}

            <div className="flex flex-col gap-2 pt-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={this.handleReload}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold transition-colors cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reload App</span>
                </button>

                <button
                  type="button"
                  onClick={this.handleClearUiCacheAndReload}
                  className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-neutral-800 hover:bg-slate-200 dark:hover:bg-neutral-700 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-neutral-700 text-xs font-medium transition-colors cursor-pointer"
                >
                  <span>Clear UI Cache &amp; Reload</span>
                </button>
              </div>

              {!this.state.confirmEraseAll ? (
                <button
                  type="button"
                  onClick={() => this.setState({ confirmEraseAll: true })}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-transparent hover:bg-rose-50 dark:hover:bg-rose-950/40 text-rose-600 dark:text-rose-400 border border-rose-200/80 dark:border-rose-900/60 text-xs font-medium transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Erase All Library Data</span>
                </button>
              ) : (
                <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/70 space-y-2.5">
                  <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                    Permanently deletes all uploaded PDFs, underlines, notes,
                    folders, and bookmarks on this device.
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => void this.handleConfirmEraseAllAndReload()}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Confirm Erase Everything</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => this.setState({ confirmEraseAll: false })}
                      className="px-3 py-1.5 rounded-lg bg-white dark:bg-neutral-900 hover:bg-slate-100 dark:hover:bg-neutral-800 text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-neutral-700 text-xs font-medium transition-colors cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}