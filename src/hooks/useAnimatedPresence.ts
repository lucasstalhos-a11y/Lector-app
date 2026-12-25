import { useEffect, useRef, useState } from 'react';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
}

export interface AnimatedPresenceState {
  shouldRender: boolean;
  isExiting: boolean;
}

/**
 * Keeps an overlay, sheet, drawer, or popover mounted long enough for its GPU
 * exit animation to finish cleanly while honoring prefers-reduced-motion.
 */
export function useAnimatedPresence(
  isOpen: boolean,
  exitDurationMs: number = 190
): AnimatedPresenceState {
  const [state, setState] = useState<AnimatedPresenceState>(() => ({
    shouldRender: isOpen,
    isExiting: false,
  }));
  const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (exitTimerRef.current !== null) {
      clearTimeout(exitTimerRef.current);
      exitTimerRef.current = null;
    }

    if (isOpen) {
      setState((prev) =>
        prev.shouldRender && !prev.isExiting
          ? prev
          : { shouldRender: true, isExiting: false }
      );
      return;
    }

    if (!state.shouldRender) {
      return;
    }

    if (exitDurationMs <= 0 || prefersReducedMotion()) {
      setState({ shouldRender: false, isExiting: false });
      return;
    }

    setState((prev) =>
      prev.isExiting ? prev : { shouldRender: true, isExiting: true }
    );

    exitTimerRef.current = setTimeout(() => {
      exitTimerRef.current = null;
      setState({ shouldRender: false, isExiting: false });
    }, exitDurationMs);

    return () => {
      if (exitTimerRef.current !== null) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, [isOpen, exitDurationMs, state.shouldRender]);

  useEffect(() => {
    return () => {
      if (exitTimerRef.current !== null) {
        clearTimeout(exitTimerRef.current);
        exitTimerRef.current = null;
      }
    };
  }, []);

  return state;
}
