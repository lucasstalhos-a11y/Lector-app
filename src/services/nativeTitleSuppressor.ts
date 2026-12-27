export interface TitleSuppressibleElement {
  nodeType?: number;
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  querySelectorAll?(selectors: string): ArrayLike<unknown>;
  children?: ArrayLike<unknown>;
}

export interface TitleSuppressibleRoot {
  nodeType?: number;
  getAttribute?(name: string): string | null;
  setAttribute?(name: string, value: string): void;
  removeAttribute?(name: string): void;
  querySelectorAll?(selectors: string): ArrayLike<unknown>;
  children?: ArrayLike<unknown>;
}

export interface TitleMutationRecordLike {
  type: string;
  target?: unknown;
  addedNodes?: ArrayLike<unknown>;
}

export interface TitleMutationObserverLike {
  observe(
    target: unknown,
    options: {
      subtree: boolean;
      childList: boolean;
      attributes: boolean;
      attributeFilter: string[];
    }
  ): void;
  disconnect(): void;
}

export type TitleMutationObserverConstructor = new (
  callback: (mutations: TitleMutationRecordLike[]) => void
) => TitleMutationObserverLike;

export interface InstallNativeTitleSuppressorOptions {
  root?: TitleSuppressibleRoot | null;
  MutationObserverCtor?: TitleMutationObserverConstructor | null;
}

const promotedAriaByElement = new WeakMap<object, string>();
let installedUninstall: (() => void) | null = null;

function isElementLike(node: unknown): node is TitleSuppressibleElement {
  if (node === null || typeof node !== 'object') {
    return false;
  }
  const candidate = node as Partial<TitleSuppressibleElement>;
  if (typeof candidate.nodeType === 'number' && candidate.nodeType !== 1) {
    return false;
  }
  return (
    typeof candidate.getAttribute === 'function' &&
    typeof candidate.setAttribute === 'function' &&
    typeof candidate.removeAttribute === 'function'
  );
}

/**
 * Moves an element's `title` attribute to `aria-label` (if it has no distinct
 * `aria-label` yet, or if its current `aria-label` was previously promoted by
 * this helper) or to `data-lector-title`, then removes `title`.
 */
export function convertElementTitle(el: TitleSuppressibleElement): boolean {
  const rawTitle = el.getAttribute('title');
  if (rawTitle === null) {
    return false;
  }

  const trimmedTitle = rawTitle.trim();
  if (trimmedTitle.length > 0) {
    const existingAria = el.getAttribute('aria-label');
    if (
      !existingAria ||
      existingAria.trim().length === 0 ||
      promotedAriaByElement.get(el) === existingAria
    ) {
      el.setAttribute('aria-label', trimmedTitle);
      promotedAriaByElement.set(el, trimmedTitle);
    } else {
      el.setAttribute('data-lector-title', trimmedTitle);
    }
  }

  el.removeAttribute('title');
  return true;
}

function walkChildrenForTitles(node: TitleSuppressibleRoot): number {
  let count = 0;
  if (!node.children) {
    return count;
  }
  const children = Array.from(node.children);
  for (const child of children) {
    if (!isElementLike(child)) {
      continue;
    }
    if (convertElementTitle(child)) {
      count += 1;
    }
    count += walkChildrenForTitles(child);
  }
  return count;
}

/**
 * Converts `title` attributes on `root` (if it is an element) and all
 * descendant elements. Uses `querySelectorAll('[title]')` when available so
 * `<head><title>` is never matched.
 */
export function stripTitlesInSubtree(root: TitleSuppressibleRoot): number {
  let count = 0;
  if (isElementLike(root) && convertElementTitle(root)) {
    count += 1;
  }

  if (typeof root.querySelectorAll === 'function') {
    const matches = Array.from(root.querySelectorAll('[title]'));
    for (const match of matches) {
      if (isElementLike(match) && convertElementTitle(match)) {
        count += 1;
      }
    }
    return count;
  }

  return count + walkChildrenForTitles(root);
}

/**
 * Sweeps the target root and observes future `title` attribute changes and
 * added subtrees so native WebView tooltips never appear.
 */
export function installNativeTitleSuppressor(
  options: InstallNativeTitleSuppressorOptions = {}
): () => void {
  const root =
    options.root !== undefined
      ? options.root
      : typeof document !== 'undefined'
        ? (document.documentElement ?? document.body)
        : null;

  if (!root) {
    return () => {};
  }

  stripTitlesInSubtree(root);

  const ObserverCtor =
    options.MutationObserverCtor !== undefined
      ? options.MutationObserverCtor
      : typeof MutationObserver !== 'undefined'
        ? (MutationObserver as unknown as TitleMutationObserverConstructor)
        : null;

  if (!ObserverCtor) {
    return () => {};
  }

  const observer = new ObserverCtor((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'attributes') {
        if (isElementLike(mutation.target)) {
          convertElementTitle(mutation.target);
        }
      } else if (mutation.type === 'childList' && mutation.addedNodes) {
        const addedNodes = Array.from(mutation.addedNodes);
        for (const added of addedNodes) {
          if (isElementLike(added)) {
            stripTitlesInSubtree(added);
          }
        }
      }
    }
  });

  observer.observe(root, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['title'],
  });

  return () => {
    observer.disconnect();
  };
}

/**
 * Idempotent startup wrapper that installs at most one global title-suppressing
 * MutationObserver for the lifetime of the app.
 */
export function ensureNativeTitleSuppressorInstalled(): () => void {
  if (!installedUninstall) {
    const teardown = installNativeTitleSuppressor();
    installedUninstall = () => {
      teardown();
      installedUninstall = null;
    };
  }
  return installedUninstall;
}
