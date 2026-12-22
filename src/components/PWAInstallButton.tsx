import { useState, useEffect } from 'react';
import { Smartphone, X, Share, MoreVertical, Download } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import { useEnvironment } from '../hooks/useEnvironment';

interface PWAInstallButtonProps {
  /** Pixel offset from the bottom edge (strictly above the floating audio bar). */
  bottomOffsetPx?: number;
  /** Legacy top offset prop (unused when docked cleanly above the bottom bar). */
  topOffsetPx?: number;
  /** Hides the floating box smoothly during focus/immersive reading or open overlays. */
  isHidden?: boolean;
}

export function PWAInstallButton({
  bottomOffsetPx,
  isHidden = false,
}: PWAInstallButtonProps) {
  const env = useEnvironment();
  const {
    canPromptInstall,
    isPrompting,
    platform,
    shouldShowBox,
    promptInstall,
    dismissInstallBox,
  } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  const closeGuideAndComplete = () => {
    setShowGuide(false);
    dismissInstallBox('installed');
  };

  useEffect(() => {
    if (!showGuide) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setShowGuide(false);
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [showGuide]);

  if (!shouldShowBox && !showGuide) return null;

  const handleDownloadClick = async () => {
    if (canPromptInstall) {
      await promptInstall();
      return;
    }
    setShowGuide(true);
  };

  const titleLabel = platform === 'android' ? 'Android App' : 'Install App';
  const resolvedBottomOffsetPx =
    bottomOffsetPx ??
    env.layout.footerHeightPx + (env.layout.isCompactLandscape ? 12 : 18);

  return (
    <>
      {shouldShowBox && !showGuide && (
        <aside
          aria-label="Download app"
          aria-hidden={isHidden}
          style={{
            bottom: `calc(var(--sab) + ${resolvedBottomOffsetPx}px)`,
            left: 'calc(var(--sal) + 0.75rem)',
            right: env.isPhone ? 'calc(var(--sar) + 0.75rem)' : undefined,
          }}
          className={`fixed z-30 ${
            env.isPhone ? 'max-w-[360px]' : 'max-w-[calc(100vw-1.5rem)]'
          } transition-all duration-300 ${
            isHidden
              ? 'opacity-0 translate-y-2 pointer-events-none'
              : 'opacity-100 translate-y-0 pointer-events-auto'
          }`}
        >
          <div className="liquid-glass-bar flex items-center gap-2 pl-2.5 pr-1.5 py-1.5 rounded-2xl text-black dark:text-white shadow-lg border border-sky-500/30 dark:border-sky-400/25">
            <div className="w-8 h-8 rounded-xl bg-sky-500/15 dark:bg-sky-400/20 border border-sky-500/25 dark:border-sky-400/25 flex items-center justify-center shrink-0">
              <Smartphone className="w-4 h-4 text-sky-600 dark:text-sky-400" />
            </div>

            <div className="flex flex-col flex-1 min-w-0 pr-0.5">
              <span className="text-xs font-semibold leading-tight truncate text-neutral-900 dark:text-white">
                {titleLabel}
              </span>
              <span className="text-[10px] leading-tight text-neutral-600 dark:text-neutral-300 truncate">
                {platform === 'android'
                  ? 'Standalone app'
                  : 'Offline fullscreen'}
              </span>
            </div>

            <button
              type="button"
              tabIndex={isHidden ? -1 : 0}
              onClick={() => void handleDownloadClick()}
              disabled={isPrompting}
              className={`inline-flex items-center justify-center gap-1.5 px-3 ${
                env.layout.isTouchFriendly ? 'min-h-[38px]' : 'py-1.5'
              } rounded-xl bg-sky-600 hover:bg-sky-700 active:bg-sky-800 text-white text-xs font-semibold transition-colors cursor-pointer shrink-0 disabled:opacity-60`}
            >
              <Download className="w-3.5 h-3.5 shrink-0" />
              <span>{isPrompting ? 'Installing…' : 'Download'}</span>
            </button>

            <button
              type="button"
              tabIndex={isHidden ? -1 : 0}
              aria-label="Dismiss install box"
              title="Dismiss"
              onClick={() => dismissInstallBox('dismissed')}
              className={`${
                env.layout.isTouchFriendly
                  ? 'min-w-[38px] min-h-[38px] inline-flex items-center justify-center'
                  : 'p-1.5'
              } rounded-xl text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white hover:bg-slate-900/10 dark:hover:bg-white/10 transition-colors cursor-pointer shrink-0`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </aside>
      )}

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Install app on your device"
          style={{
            paddingTop: 'calc(var(--sat) + 1rem)',
            paddingBottom: 'calc(var(--sab) + 1rem)',
            paddingLeft: 'calc(var(--sal) + 1rem)',
            paddingRight: 'calc(var(--sar) + 1rem)',
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center"
        >
          <div
            className="fixed inset-0 bg-neutral-950/45 backdrop-blur-[2px]"
            onClick={() => {
              setShowGuide(false);
              dismissInstallBox('dismissed');
            }}
          />
          <div
            style={{
              maxHeight: 'calc(100dvh - var(--sat) - var(--sab) - 2rem)',
            }}
            className="relative z-10 w-full max-w-sm overflow-y-auto overscroll-contain rounded-2xl bg-white dark:bg-neutral-950 border border-neutral-200 dark:border-neutral-800 shadow-2xl p-4 text-xs text-black dark:text-white space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" />
                <h2 className="font-display font-bold text-sm">
                  {platform === 'android'
                    ? 'Install Android App'
                    : platform === 'ios'
                      ? 'Add to Home Screen'
                      : 'Install Standalone App'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close"
                onClick={() => {
                  setShowGuide(false);
                  dismissInstallBox('dismissed');
                }}
                className={`${
                  env.layout.isTouchFriendly
                    ? 'min-w-[44px] min-h-[44px] inline-flex items-center justify-center'
                    : 'p-1'
                } rounded-xl text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {platform === 'ios' ? (
              <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                In Safari, tap the{' '}
                <Share className="inline w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />{' '}
                <strong>Share</strong> button and choose{' '}
                <strong>Add to Home Screen</strong> for full-screen offline
                reading.
              </p>
            ) : (
              <p className="text-neutral-600 dark:text-neutral-300 leading-relaxed">
                Open your browser&apos;s{' '}
                <MoreVertical className="inline w-3.5 h-3.5 text-sky-600 dark:text-sky-400" />{' '}
                menu and choose <strong>Install app</strong> (or{' '}
                <strong>Add page to &rarr; Home screen</strong> on Samsung
                Internet) to install Lector as a standalone app.
              </p>
            )}

            <div className="flex justify-end">
              <button
                type="button"
                onClick={closeGuideAndComplete}
                className={`px-4 ${
                  env.layout.isTouchFriendly ? 'min-h-[40px]' : 'py-1.5'
                } rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-semibold transition-colors cursor-pointer`}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
