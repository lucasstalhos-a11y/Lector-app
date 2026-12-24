import { useEffect, useRef, useState } from 'react';
import {
  Download,
  ExternalLink,
  RefreshCw,
  Settings,
  Sparkles,
  X,
  AlertCircle,
} from 'lucide-react';
import type { PluginListenerHandle } from '@capacitor/core';
import type { ReaderTheme } from '../types/study';
import {
  LectorUpdater,
  type AvailableAppUpdate,
  type DownloadProgressEvent,
  type UpdaterPlatform,
} from '../services/appUpdater';

interface AppUpdateBannerProps {
  releaseUpdate: AvailableAppUpdate | null;
  pwaUpdateReady: boolean;
  platform: UpdaterPlatform;
  readerTheme: ReaderTheme;
  bottomOffsetPx: number;
  isHidden?: boolean;
  onDismiss: () => void;
  onSkipVersion: (version: string) => void;
  onApplyPwaUpdate: () => void;
}

function formatBytesMB(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '';
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function AppUpdateBanner({
  releaseUpdate,
  pwaUpdateReady,
  platform,
  readerTheme,
  bottomOffsetPx,
  isHidden = false,
  onDismiss,
  onSkipVersion,
  onApplyPwaUpdate,
}: AppUpdateBannerProps) {
  const [downloadState, setDownloadState] = useState<
    'idle' | 'downloading' | 'needs-permission' | 'error'
  >('idle');
  const [progress, setProgress] = useState<number>(0);
  const [downloadedBytes, setDownloadedBytes] = useState<number>(0);
  const [totalBytes, setTotalBytes] = useState<number>(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const listenerRef = useRef<PluginListenerHandle | null>(null);

  useEffect(() => {
    setDownloadState('idle');
    setProgress(0);
    setDownloadedBytes(0);
    setTotalBytes(0);
    setErrorMessage(null);
  }, [releaseUpdate?.version, pwaUpdateReady]);

  useEffect(() => {
    return () => {
      if (listenerRef.current) {
        void listenerRef.current.remove().catch(() => undefined);
        listenerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    if (downloadState !== 'needs-permission' || platform !== 'android') return;
    const handleVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      void LectorUpdater.canRequestPackageInstalls()
        .then((perm) => {
          if (perm.granted) {
            setDownloadState('idle');
          }
        })
        .catch(() => undefined);
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [downloadState, platform]);

  if (!pwaUpdateReady && !releaseUpdate) return null;

  const isSepia = readerTheme === 'sepia';
  const primaryAsset = releaseUpdate?.primaryAsset;
  const alternateAsset = releaseUpdate?.alternateAsset;
  const fallbackBrowserUrl =
    primaryAsset?.browser_download_url || releaseUpdate?.releaseUrl;

  const triggerBrowserDownload = (url: string) => {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleAndroidDownloadAndInstall = async () => {
    if (!releaseUpdate) return;
    if (!primaryAsset?.browser_download_url) {
      if (fallbackBrowserUrl) triggerBrowserDownload(fallbackBrowserUrl);
      return;
    }

    setErrorMessage(null);

    try {
      const perm = await LectorUpdater.canRequestPackageInstalls();
      if (!perm.granted) {
        setDownloadState('needs-permission');
        return;
      }

      setDownloadState('downloading');
      setProgress(0);
      setDownloadedBytes(0);
      setTotalBytes(primaryAsset.size ?? 0);

      if (listenerRef.current) {
        await listenerRef.current.remove().catch(() => undefined);
        listenerRef.current = null;
      }

      listenerRef.current = await LectorUpdater.addListener(
        'downloadProgress',
        (evt: DownloadProgressEvent) => {
          setProgress(typeof evt.progress === 'number' ? evt.progress : -1);
          setDownloadedBytes(
            typeof evt.downloadedBytes === 'number' ? evt.downloadedBytes : 0
          );
          if (typeof evt.totalBytes === 'number' && evt.totalBytes > 0) {
            setTotalBytes(evt.totalBytes);
          }
        }
      );

      const res = await LectorUpdater.downloadAndInstallApk({
        url: primaryAsset.browser_download_url,
        fileName: primaryAsset.name,
      });

      if (res.cancelled) {
        setDownloadState('idle');
        return;
      }

      if (res.needsPermission) {
        setDownloadState('needs-permission');
        return;
      }

      setDownloadState('idle');
    } catch (err) {
      setDownloadState('error');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Could not download or launch the installer.'
      );
    } finally {
      if (listenerRef.current) {
        void listenerRef.current.remove().catch(() => undefined);
        listenerRef.current = null;
      }
    }
  };

  const handleOpenInstallSettings = async () => {
    try {
      await LectorUpdater.openInstallPermissionSettings();
    } catch {
      setDownloadState('error');
      setErrorMessage('Could not open Android install settings.');
    }
  };

  const handleDismiss = () => {
    if (downloadState === 'downloading' && platform === 'android') {
      void LectorUpdater.cancelDownload().catch(() => undefined);
      setDownloadState('idle');
    }
    onDismiss();
  };

  const handleSkipVersion = (version: string) => {
    if (downloadState === 'downloading' && platform === 'android') {
      void LectorUpdater.cancelDownload().catch(() => undefined);
      setDownloadState('idle');
    }
    onSkipVersion(version);
  };

  const handlePrimaryAction = () => {
    if (pwaUpdateReady) {
      onApplyPwaUpdate();
      return;
    }
    if (platform === 'android') {
      void handleAndroidDownloadAndInstall();
      return;
    }
    if (fallbackBrowserUrl) {
      triggerBrowserDownload(fallbackBrowserUrl);
    }
  };

  const altLabel =
    alternateAsset && /\.deb$/i.test(alternateAsset.name)
      ? 'Download .deb instead'
      : alternateAsset && /portable/i.test(alternateAsset.name)
        ? 'Download portable .exe'
        : alternateAsset?.name;

  return (
    <aside
      role="status"
      aria-live="polite"
      aria-label="App update available"
      aria-hidden={isHidden}
      style={{
        bottom: `calc(var(--sab) + ${bottomOffsetPx}px)`,
        left: 'calc(var(--sal) + 0.75rem)',
        right: 'calc(var(--sar) + 0.75rem)',
      }}
      className={`fixed z-40 mx-auto max-w-[400px] transition-[transform,opacity] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        isHidden
          ? 'opacity-0 translate-y-2 pointer-events-none'
          : 'opacity-100 translate-y-0 pointer-events-auto'
      }`}
    >
      <div
        className={`rounded-2xl border shadow-2xl backdrop-blur-md p-3.5 text-xs ${
          isSepia
            ? 'bg-[#FDF9F0]/95 border-[#C9B38A] text-[#2F2418]'
            : 'bg-white/95 dark:bg-neutral-900/95 border-sky-500/35 dark:border-sky-400/30 text-neutral-900 dark:text-neutral-100'
        }`}
      >
        <div className="flex items-start gap-2.5">
          <div
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
              isSepia
                ? 'bg-[#EAE0C8] border-[#C9B38A] text-[#5A4228]'
                : 'bg-sky-500/15 dark:bg-sky-400/20 border-sky-500/25 dark:border-sky-400/25 text-sky-600 dark:text-sky-400'
            }`}
          >
            {pwaUpdateReady ? (
              <RefreshCw className="w-4 h-4" />
            ) : (
              <Sparkles className="w-4 h-4" />
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-display font-bold text-sm truncate">
                  {pwaUpdateReady ? 'New version ready' : 'Update available'}
                </span>
                {!pwaUpdateReady && releaseUpdate && (
                  <span
                    className={`px-1.5 py-0.5 rounded-md font-mono-num text-[10px] font-bold shrink-0 ${
                      isSepia
                        ? 'bg-[#EAE0C8] text-[#4A3823]'
                        : 'bg-sky-100 dark:bg-sky-900/70 text-sky-800 dark:text-sky-200'
                    }`}
                  >
                    v{releaseUpdate.version}
                  </span>
                )}
              </div>
              <button
                type="button"
                aria-label="Dismiss update notice for now"
                tabIndex={isHidden ? -1 : 0}
                onClick={handleDismiss}
                className={`lector-press min-w-[44px] min-h-[44px] -mt-1.5 -mr-1.5 inline-flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  isSepia
                    ? 'text-[#6A543B] hover:bg-[#EAE0C8]'
                    : 'text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 hover:bg-neutral-200/60 dark:hover:bg-neutral-800'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {pwaUpdateReady ? (
              <p
                className={`mt-1 text-[11px] leading-snug ${
                  isSepia
                    ? 'text-[#5A4228]'
                    : 'text-neutral-600 dark:text-neutral-300'
                }`}
              >
                A newer version of Lector has been downloaded. Reload now to
                apply it.
              </p>
            ) : (
              <>
                {releaseUpdate && releaseUpdate.highlights.length > 0 && (
                  <ul
                    className={`mt-1.5 space-y-1 text-[11px] leading-snug list-disc pl-4 ${
                      isSepia
                        ? 'text-[#5A4228]'
                        : 'text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    {releaseUpdate.highlights.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                )}

                {downloadState === 'downloading' && (
                  <div className="mt-2.5 space-y-1">
                    <div className="flex items-center justify-between text-[10px] font-mono-num font-semibold">
                      <span>Downloading update…</span>
                      <span>
                        {progress >= 0 ? `${progress}%` : formatBytesMB(downloadedBytes)}
                        {progress >= 0 && totalBytes > 0
                          ? ` (${formatBytesMB(downloadedBytes)} / ${formatBytesMB(totalBytes)})`
                          : ''}
                      </span>
                    </div>
                    <div
                      className={`h-1.5 rounded-full overflow-hidden ${
                        isSepia
                          ? 'bg-[#E4D5B7]'
                          : 'bg-neutral-200 dark:bg-neutral-700'
                      }`}
                    >
                      <div
                        className={`h-full bg-sky-600 dark:bg-sky-400 ${
                          progress < 0
                            ? 'w-1/2 animate-pulse'
                            : 'w-full origin-left transition-transform duration-150 ease-out'
                        }`}
                        style={
                          progress >= 0
                            ? {
                                transform: `scaleX(${Math.max(0, Math.min(100, progress)) / 100})`,
                              }
                            : undefined
                        }
                      />
                    </div>
                  </div>
                )}

                {downloadState === 'needs-permission' && (
                  <div className="mt-2.5 rounded-xl border border-amber-500/40 bg-amber-500/10 p-2.5 text-[11px] text-amber-900 dark:text-amber-200 space-y-1.5">
                    <div className="flex items-start gap-1.5 font-medium">
                      <Settings className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      <span>
                        Allow &ldquo;Install unknown apps&rdquo; for Lector to
                        install updates directly inside the app.
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <button
                        type="button"
                        tabIndex={isHidden ? -1 : 0}
                        onClick={() => void handleOpenInstallSettings()}
                        className="lector-press min-h-[44px] min-w-[40px] px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer transition-colors"
                      >
                        Open Settings
                      </button>
                      <button
                        type="button"
                        tabIndex={isHidden ? -1 : 0}
                        onClick={() => void handleAndroidDownloadAndInstall()}
                        className={`lector-press min-h-[44px] min-w-[40px] px-3 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                          isSepia
                            ? 'bg-[#FDF9F0] border-[#C9B38A] text-[#2F2418]'
                            : 'bg-white dark:bg-neutral-800 border-amber-500/40 text-amber-900 dark:text-amber-100'
                        }`}
                      >
                        Retry Install
                      </button>
                    </div>
                  </div>
                )}

                {downloadState === 'error' && errorMessage && (
                  <div className="mt-2 rounded-xl border border-rose-500/35 bg-rose-500/10 p-2 text-[11px] text-rose-800 dark:text-rose-200 flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                    <span className="break-words">{errorMessage}</span>
                  </div>
                )}
              </>
            )}

            <div className="mt-3 flex flex-wrap items-center gap-2">
              {downloadState !== 'downloading' &&
                downloadState !== 'needs-permission' && (
                  <button
                    type="button"
                    tabIndex={isHidden ? -1 : 0}
                    onClick={handlePrimaryAction}
                    className="lector-press min-h-[44px] min-w-[40px] inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-700 text-white text-xs font-semibold shadow-xs transition-colors cursor-pointer"
                  >
                    {pwaUpdateReady ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                        <span>Reload to Update</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {platform === 'android'
                            ? 'Download & Install'
                            : 'Download Update'}
                        </span>
                      </>
                    )}
                  </button>
                )}

              <button
                type="button"
                tabIndex={isHidden ? -1 : 0}
                onClick={handleDismiss}
                className={`lector-press min-h-[44px] min-w-[40px] px-3 py-1.5 rounded-xl border text-xs font-medium transition-colors cursor-pointer ${
                  isSepia
                    ? 'border-[#D9C7A3] bg-[#F4EEDC] hover:bg-[#EAE0C8] text-[#4A3823]'
                    : 'border-neutral-300 dark:border-neutral-700 bg-white dark:bg-neutral-800 hover:bg-neutral-100 dark:hover:bg-neutral-700 text-neutral-700 dark:text-neutral-200'
                }`}
              >
                Later
              </button>

              {!pwaUpdateReady && releaseUpdate && (
                <button
                  type="button"
                  tabIndex={isHidden ? -1 : 0}
                  onClick={() => handleSkipVersion(releaseUpdate.version)}
                  className={`lector-press min-h-[44px] min-w-[40px] px-2.5 py-1.5 text-[11px] font-medium hover:underline cursor-pointer ${
                    isSepia
                      ? 'text-[#7A6246]'
                      : 'text-neutral-500 dark:text-neutral-400'
                  }`}
                >
                  Skip v{releaseUpdate.version}
                </button>
              )}
            </div>

            {!pwaUpdateReady &&
              releaseUpdate &&
              (platform === 'android' || alternateAsset) && (
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                  {platform === 'android' && fallbackBrowserUrl && (
                    <a
                      href={fallbackBrowserUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      tabIndex={isHidden ? -1 : 0}
                      className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-300 hover:underline"
                    >
                      <ExternalLink className="w-3 h-3 shrink-0" />
                      <span>Download in browser</span>
                    </a>
                  )}
                  {platform !== 'android' && alternateAsset && (
                    <a
                      href={alternateAsset.browser_download_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      tabIndex={isHidden ? -1 : 0}
                      className="inline-flex items-center gap-1 font-medium text-sky-700 dark:text-sky-300 hover:underline"
                    >
                      <Download className="w-3 h-3 shrink-0" />
                      <span>{altLabel}</span>
                    </a>
                  )}
                </div>
              )}
          </div>
        </div>
      </div>
    </aside>
  );
}
