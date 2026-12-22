import type { PageBookmark, StudyPage } from '../types/study';

export const BOOKMARKS_STORAGE_KEY = 'studielasare_bookmarks_v1';

const MAX_SNIPPET_LENGTH = 90;

function compareBookmarks(a: PageBookmark, b: PageBookmark): number {
  if (a.pageNumber !== b.pageNumber) {
    return a.pageNumber - b.pageNumber;
  }
  return a.createdAt.localeCompare(b.createdAt);
}

function sanitizeBookmarkEntry(raw: unknown): PageBookmark | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim() : '';
  const documentId =
    typeof obj.documentId === 'string' ? obj.documentId.trim() : '';
  const rawPage = obj.pageNumber;
  if (
    !id ||
    !documentId ||
    typeof rawPage !== 'number' ||
    !Number.isFinite(rawPage) ||
    rawPage < 1
  ) {
    return null;
  }

  const label = typeof obj.label === 'string' ? obj.label.trim() : '';
  const snippet = typeof obj.snippet === 'string' ? obj.snippet.trim() : '';
  const createdAt =
    typeof obj.createdAt === 'string' && obj.createdAt.trim()
      ? obj.createdAt.trim()
      : new Date().toISOString();

  const clean: PageBookmark = {
    id,
    documentId,
    pageNumber: Math.floor(rawPage),
    createdAt,
  };
  if (label) clean.label = label;
  if (snippet) clean.snippet = snippet;
  return clean;
}

export function loadBookmarksFromStorage(): PageBookmark[] {
  if (typeof window === 'undefined') return [];
  try {
    const storage = window.localStorage;
    if (!storage) return [];
    const raw = storage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const valid: PageBookmark[] = [];
    for (const entry of parsed) {
      const clean = sanitizeBookmarkEntry(entry);
      if (clean) valid.push(clean);
    }
    return valid.sort(compareBookmarks);
  } catch {
    return [];
  }
}

export function saveBookmarksToStorage(bookmarks: PageBookmark[]): void {
  if (typeof window === 'undefined') return;
  try {
    const storage = window.localStorage;
    if (!storage) return;
    storage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(bookmarks));
  } catch {
    // Ignore storage quota or private-mode errors
  }
}

export function extractPageBookmarkSnippet(page?: StudyPage): string {
  if (!page) return '';
  let candidate = '';
  if (Array.isArray(page.paragraphs)) {
    const firstPara = page.paragraphs.find(
      (p) => !p.isPageNumber && typeof p.text === 'string' && p.text.trim().length > 0
    );
    if (firstPara) {
      candidate = firstPara.text;
    }
  }
  if (!candidate && typeof page.title === 'string' && page.title.trim()) {
    candidate = page.title;
  }
  if (!candidate && typeof page.ocrText === 'string' && page.ocrText.trim()) {
    candidate = page.ocrText;
  }
  const normalized = candidate.replace(/\s+/g, ' ').trim();
  if (!normalized) return '';
  if (normalized.length <= MAX_SNIPPET_LENGTH) {
    return normalized;
  }
  return `${normalized.slice(0, MAX_SNIPPET_LENGTH - 1).trimEnd()}…`;
}

export function togglePageBookmark(
  bookmarks: PageBookmark[],
  input: { documentId: string; pageNumber: number; snippet?: string }
): { bookmarks: PageBookmark[]; added: boolean; bookmark?: PageBookmark } {
  const existingIndex = bookmarks.findIndex(
    (b) =>
      b.documentId === input.documentId && b.pageNumber === input.pageNumber
  );
  if (existingIndex >= 0) {
    const next = bookmarks.filter((_, idx) => idx !== existingIndex);
    return { bookmarks: next, added: false };
  }

  const trimmedSnippet = input.snippet?.replace(/\s+/g, ' ').trim();
  const bookmark: PageBookmark = {
    id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    documentId: input.documentId,
    pageNumber: input.pageNumber,
    createdAt: new Date().toISOString(),
  };
  if (trimmedSnippet) {
    bookmark.snippet = trimmedSnippet;
  }

  const next = [...bookmarks, bookmark].sort(compareBookmarks);
  return { bookmarks: next, added: true, bookmark };
}

export function updateBookmarkLabel(
  bookmarks: PageBookmark[],
  id: string,
  label?: string
): PageBookmark[] {
  const trimmed = label?.trim();
  return bookmarks.map((b) => {
    if (b.id !== id) return b;
    const { label: _prevLabel, ...rest } = b;
    void _prevLabel;
    return trimmed ? { ...rest, label: trimmed } : rest;
  });
}

export function removeBookmarksForDocument(
  bookmarks: PageBookmark[],
  documentId: string
): PageBookmark[] {
  return bookmarks.filter((b) => b.documentId !== documentId);
}

export function mergeBookmarks(
  existing: PageBookmark[],
  incoming: PageBookmark[]
): PageBookmark[] {
  const byKey = new Map<string, PageBookmark>();

  for (const item of existing) {
    const clean = sanitizeBookmarkEntry(item);
    if (!clean) continue;
    byKey.set(`${clean.documentId}\0${clean.pageNumber}`, clean);
  }

  for (const item of incoming) {
    const clean = sanitizeBookmarkEntry(item);
    if (!clean) continue;
    const key = `${clean.documentId}\0${clean.pageNumber}`;
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, clean);
      continue;
    }
    const merged: PageBookmark = {
      ...prev,
    };
    if (clean.label) {
      merged.label = clean.label;
    }
    if (clean.snippet) {
      merged.snippet = clean.snippet;
    }
    byKey.set(key, merged);
  }

  return Array.from(byKey.values()).sort(compareBookmarks);
}
