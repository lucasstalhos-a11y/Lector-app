let splashDismissed = false;

/**
 * Dismisses the initial HTML boot splash overlay once the app library has
 * hydrated, using a fast GPU-composited exit transition (or immediate removal
 * when reduced motion is preferred).
 */
export function dismissBootSplash(immediate = false): void {
  if (splashDismissed || typeof document === 'undefined') return;
  const el = document.getElementById('lector-boot-splash');
  if (!el) {
    splashDismissed = true;
    return;
  }
  splashDismissed = true;

  const prefersReducedMotion =
    immediate ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  if (prefersReducedMotion) {
    el.remove();
    return;
  }

  let removed = false;
  const finish = () => {
    if (removed) return;
    removed = true;
    el.remove();
  };

  el.addEventListener('transitionend', finish, { once: true });
  el.classList.add('lector-boot-splash--exit');
  window.setTimeout(finish, 260);
}
