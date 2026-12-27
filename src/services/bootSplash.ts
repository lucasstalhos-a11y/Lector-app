export const BOOT_ANIMATION_DURATION_MS = 2650;
export const BOOT_EXIT_DURATION_MS = 320;
export const BOOT_SKIP_EXIT_DURATION_MS = 160;
export const BOOT_ANIMATION_STORAGE_KEY = 'lector_boot_animation';

export interface BootSplashMeta {
  startedAt: number;
  enabled: boolean;
  reducedMotion: boolean;
  skippedEarly: boolean;
}

export interface BootSplashControllerOptions {
  durationMs?: number;
  elapsedMs?: number;
  animationEnabled?: boolean;
  reducedMotion?: boolean;
  skippedEarly?: boolean;
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void;
  onWaiting?: () => void;
  onDismiss: (fast: boolean) => void;
}

export interface BootSplashController {
  notifyAppReady: (immediate?: boolean) => void;
  requestSkip: () => void;
  dispose: () => void;
  getState: () => {
    appReady: boolean;
    animationDone: boolean;
    skipRequested: boolean;
    dismissed: boolean;
  };
}

/**
 * Pure state-machine controller for the cold-start boot splash animation.
 * - Plays once per cold start for ~2.65s while the app hydrates underneath.
 * - Tapping/clicking skips immediately if the app is ready, or queues skip until ready.
 * - If loading takes longer than the animation, waits gracefully and dismisses on ready.
 * - Reduced motion or disabled boot-animation setting dismisses immediately once ready.
 */
export function createBootSplashController(
  options: BootSplashControllerOptions
): BootSplashController {
  const durationMs = options.durationMs ?? BOOT_ANIMATION_DURATION_MS;
  const elapsedMs = Math.max(0, options.elapsedMs ?? 0);
  const animationEnabled = options.animationEnabled ?? true;
  const reducedMotion = options.reducedMotion ?? false;
  const schedule =
    options.setTimer ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
  const cancel =
    options.clearTimer ?? ((id: ReturnType<typeof setTimeout>) => clearTimeout(id));

  let appReady = false;
  let animationDone = !animationEnabled || reducedMotion || elapsedMs >= durationMs;
  let skipRequested = Boolean(options.skippedEarly);
  let dismissed = false;
  let waitingEmitted = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  const clearScheduled = () => {
    if (timerId !== null) {
      cancel(timerId);
      timerId = null;
    }
  };

  const evaluate = (forceFast: boolean) => {
    if (dismissed) return;
    if (!appReady) {
      if (animationDone && !waitingEmitted) {
        waitingEmitted = true;
        options.onWaiting?.();
      }
      return;
    }

    if (animationDone || skipRequested || reducedMotion || !animationEnabled || forceFast) {
      dismissed = true;
      clearScheduled();
      const fast = forceFast || skipRequested || reducedMotion || !animationEnabled;
      options.onDismiss(fast);
    }
  };

  if (!animationDone) {
    const remaining = Math.max(0, durationMs - elapsedMs);
    timerId = schedule(() => {
      timerId = null;
      animationDone = true;
      evaluate(false);
    }, remaining);
  }

  return {
    notifyAppReady(immediate = false) {
      if (dismissed) return;
      appReady = true;
      evaluate(immediate);
    },
    requestSkip() {
      if (dismissed) return;
      skipRequested = true;
      clearScheduled();
      evaluate(true);
    },
    dispose() {
      clearScheduled();
    },
    getState() {
      return { appReady, animationDone, skipRequested, dismissed };
    },
  };
}

let singletonController: BootSplashController | null = null;
let singletonDismissed = false;

function readBootMeta(): BootSplashMeta {
  if (typeof window === 'undefined') {
    return {
      startedAt: Date.now(),
      enabled: true,
      reducedMotion: false,
      skippedEarly: false,
    };
  }
  const win = window as unknown as { __lectorBootMeta?: Partial<BootSplashMeta> };
  const rawMeta = win.__lectorBootMeta;
  let enabled = rawMeta?.enabled;
  if (typeof enabled !== 'boolean') {
    try {
      enabled = window.localStorage?.getItem(BOOT_ANIMATION_STORAGE_KEY) !== '0';
    } catch {
      enabled = true;
    }
  }
  const reducedMotion =
    typeof rawMeta?.reducedMotion === 'boolean'
      ? rawMeta.reducedMotion
      : typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const startedAt =
    typeof rawMeta?.startedAt === 'number' && Number.isFinite(rawMeta.startedAt)
      ? rawMeta.startedAt
      : Date.now();
  return {
    startedAt,
    enabled,
    reducedMotion,
    skippedEarly: Boolean(rawMeta?.skippedEarly),
  };
}

function removeSplashElement(el: HTMLElement, fast: boolean): void {
  const exitMs = fast ? BOOT_SKIP_EXIT_DURATION_MS : BOOT_EXIT_DURATION_MS;
  let removed = false;
  const finish = () => {
    if (removed) return;
    removed = true;
    el.remove();
  };

  if (fast) {
    el.classList.add('lector-boot-splash--fast-exit');
  }
  el.classList.remove('lector-boot-splash--waiting');
  el.addEventListener('transitionend', finish, { once: true });
  el.classList.add('lector-boot-splash--exit');
  window.setTimeout(finish, exitMs + 80);
}

function ensureSingletonController(): BootSplashController | null {
  if (singletonDismissed || typeof document === 'undefined') return null;
  if (singletonController) return singletonController;

  const el = document.getElementById('lector-boot-splash');
  if (!el) {
    singletonDismissed = true;
    return null;
  }

  const meta = readBootMeta();
  const cleanupListeners: Array<() => void> = [];
  const detachListeners = () => {
    while (cleanupListeners.length > 0) {
      cleanupListeners.pop()?.();
    }
  };

  const controller = createBootSplashController({
    durationMs: BOOT_ANIMATION_DURATION_MS,
    elapsedMs: Math.max(0, Date.now() - meta.startedAt),
    animationEnabled: meta.enabled,
    reducedMotion: meta.reducedMotion,
    skippedEarly: meta.skippedEarly,
    onWaiting: () => {
      el.classList.add('lector-boot-splash--waiting');
    },
    onDismiss: (fast) => {
      singletonDismissed = true;
      detachListeners();
      removeSplashElement(el, fast);
    },
  });

  const handlePointerSkip = () => controller.requestSkip();
  const handleKeySkip = (e: KeyboardEvent) => {
    if (e.key === 'Escape' || e.key === ' ' || e.key === 'Enter') {
      controller.requestSkip();
    }
  };
  el.addEventListener('pointerdown', handlePointerSkip, { passive: true });
  el.addEventListener('click', handlePointerSkip, { passive: true });
  window.addEventListener('keydown', handleKeySkip);
  cleanupListeners.push(() => {
    el.removeEventListener('pointerdown', handlePointerSkip);
    el.removeEventListener('click', handlePointerSkip);
    window.removeEventListener('keydown', handleKeySkip);
  });

  singletonController = controller;
  return controller;
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  ensureSingletonController();
}

/**
 * Signals that the app library has hydrated and is safe to reveal once the
 * cold-start boot animation completes (or immediately when skipped/reduced/disabled).
 */
export function dismissBootSplash(immediate = false): void {
  if (singletonDismissed || typeof document === 'undefined') return;
  const controller = ensureSingletonController();
  if (!controller) return;
  controller.notifyAppReady(immediate);
}
