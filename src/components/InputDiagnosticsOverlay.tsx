import React, { useEffect, useState } from 'react';
import type { ReaderTheme } from '../types/study';
import {
  NATIVE_HOVER_EVENT_NAME,
  parseWebViewVersion,
} from '../services/hoverWordPolicy';

const hoverPanelOpenListeners = new Set<() => void>();

/**
 * Notifies any mounted InputDiagnosticsOverlay that the hover encyclopedia panel opened.
 * Zero-cost no-op when diagnostics is turned off (listener set is empty).
 */
export function notifyHoverPanelOpened(): void {
  if (hoverPanelOpenListeners.size === 0) return;
  for (const listener of hoverPanelOpenListeners) {
    listener();
  }
}

interface InputDiagnosticCounts {
  pointerMoveMouse: number;
  pointerMoveTouch: number;
  mouseMove: number;
  nativeHover: number;
  hoverPanelOpens: number;
}

const INITIAL_COUNTS: InputDiagnosticCounts = {
  pointerMoveMouse: 0,
  pointerMoveTouch: 0,
  mouseMove: 0,
  nativeHover: 0,
  hoverPanelOpens: 0,
};

export interface InputDiagnosticsOverlayProps {
  readerTheme: ReaderTheme;
}

export const InputDiagnosticsOverlay: React.FC<InputDiagnosticsOverlayProps> = ({
  readerTheme,
}) => {
  const [counts, setCounts] = useState<InputDiagnosticCounts>(INITIAL_COUNTS);
  const [webViewVersion] = useState<string>(() =>
    typeof navigator !== 'undefined'
      ? parseWebViewVersion(navigator.userAgent)
      : 'unknown'
  );

  useEffect(() => {
    const live: InputDiagnosticCounts = { ...INITIAL_COUNTS };
    let rafId: number | null = null;

    const scheduleFlush = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        setCounts({ ...live });
      });
    };

    const onPointerMove = (ev: PointerEvent) => {
      if (ev.pointerType === 'mouse') {
        live.pointerMoveMouse += 1;
        scheduleFlush();
      } else if (ev.pointerType === 'touch') {
        live.pointerMoveTouch += 1;
        scheduleFlush();
      }
    };

    const onMouseMove = () => {
      live.mouseMove += 1;
      scheduleFlush();
    };

    const onNativeHover = () => {
      live.nativeHover += 1;
      scheduleFlush();
    };

    const onHoverPanelOpen = () => {
      live.hoverPanelOpens += 1;
      scheduleFlush();
    };

    window.addEventListener('pointermove', onPointerMove, {
      passive: true,
      capture: true,
    });
    window.addEventListener('mousemove', onMouseMove, {
      passive: true,
      capture: true,
    });
    window.addEventListener(NATIVE_HOVER_EVENT_NAME, onNativeHover);
    hoverPanelOpenListeners.add(onHoverPanelOpen);

    return () => {
      window.removeEventListener('pointermove', onPointerMove, true);
      window.removeEventListener('mousemove', onMouseMove, true);
      window.removeEventListener(NATIVE_HOVER_EVENT_NAME, onNativeHover);
      hoverPanelOpenListeners.delete(onHoverPanelOpen);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
      }
    };
  }, []);

  const isSepia = readerTheme === 'sepia';
  const surfaceCls = isSepia
    ? 'bg-[#FDF9F0]/92 border-[#D9C7A3] text-[#2F2418]'
    : 'bg-white/92 dark:bg-neutral-950/92 border-slate-300/90 dark:border-white/20 text-neutral-900 dark:text-neutral-100';
  const labelCls = isSepia
    ? 'text-[#6B5740]'
    : 'text-neutral-500 dark:text-neutral-400';

  return (
    <div
      aria-live="off"
      style={{
        bottom: 'calc(var(--sab) + 64px)',
        left: 'calc(var(--sal) + 12px)',
      }}
      className={`pointer-events-none select-none fixed z-[80] w-[228px] rounded-xl border px-2.5 py-2 shadow-lg backdrop-blur-md font-mono text-[10px] leading-relaxed ${surfaceCls}`}
    >
      <div className="font-sans font-semibold text-[10px] uppercase tracking-wider text-sky-700 dark:text-sky-400 mb-1">
        Input diagnostics
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={labelCls}>pointermove (mouse)</span>
        <span className="font-semibold tabular-nums">{counts.pointerMoveMouse}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={labelCls}>pointermove (touch)</span>
        <span className="font-semibold tabular-nums">{counts.pointerMoveTouch}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={labelCls}>mousemove</span>
        <span className="font-semibold tabular-nums">{counts.mouseMove}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={labelCls}>lector:native-hover</span>
        <span className="font-semibold tabular-nums">{counts.nativeHover}</span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <span className={labelCls}>hover-panel opens</span>
        <span className="font-semibold tabular-nums">{counts.hoverPanelOpens}</span>
      </div>
      <div
        className={`mt-1 pt-1 border-t flex items-center justify-between gap-2 ${
          isSepia ? 'border-[#E4D5B7]' : 'border-slate-200 dark:border-white/10'
        }`}
      >
        <span className={labelCls}>WebView</span>
        <span className="font-semibold truncate max-w-[140px]" title={webViewVersion}>
          {webViewVersion}
        </span>
      </div>
    </div>
  );
};
