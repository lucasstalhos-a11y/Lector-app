import type { PdfOutlineItem, StudyDocument } from '../types/study';

const MAX_OUTLINE_DEPTH = 4; // levels 0..3
const MAX_HEADING_TITLE_LENGTH = 140;

export function buildHeadingOutline(doc: StudyDocument): PdfOutlineItem[] {
  const maxPage = Math.max(1, doc.pageCount || doc.pages.length || 1);
  const seenTitles = new Set<string>();
  const items: PdfOutlineItem[] = [];

  for (const page of doc.pages) {
    if (!Array.isArray(page.paragraphs)) continue;
    const clampedPage = Math.max(1, Math.min(maxPage, Math.floor(page.pageNumber)));
    for (const para of page.paragraphs) {
      if (!para.isHeading || para.isPageNumber) continue;
      const trimmed = para.text.replace(/\s+/g, ' ').trim();
      if (!trimmed) continue;
      const dedupeKey = trimmed.toLowerCase();
      if (seenTitles.has(dedupeKey)) continue;
      seenTitles.add(dedupeKey);

      items.push({
        id: `hd-${doc.id}-${clampedPage}-${para.id}`,
        title:
          trimmed.length > MAX_HEADING_TITLE_LENGTH
            ? `${trimmed.slice(0, MAX_HEADING_TITLE_LENGTH - 1).trimEnd()}…`
            : trimmed,
        pageNumber: clampedPage,
        level: 0,
        paragraphId: para.id,
        source: 'headings',
      });
    }
  }

  return items;
}

export async function extractPdfOutline(
  pdfProxy: {
    getOutline?: () => Promise<unknown>;
    getDestination?: (dest: string) => Promise<unknown>;
    getPageIndex?: (ref: unknown) => Promise<number>;
  } | null,
  doc: StudyDocument
): Promise<PdfOutlineItem[]> {
  if (!pdfProxy || typeof pdfProxy.getOutline !== 'function') {
    return buildHeadingOutline(doc);
  }

  let rawOutline: unknown;
  try {
    rawOutline = await pdfProxy.getOutline();
  } catch {
    return buildHeadingOutline(doc);
  }

  if (!Array.isArray(rawOutline) || rawOutline.length === 0) {
    return buildHeadingOutline(doc);
  }

  const maxPage = Math.max(1, doc.pageCount || doc.pages.length || 1);
  const results: PdfOutlineItem[] = [];

  async function resolvePageNumber(dest: unknown): Promise<number | null> {
    if (dest == null) return null;
    try {
      let resolved: unknown = dest;
      if (typeof dest === 'string') {
        if (typeof pdfProxy?.getDestination !== 'function') return null;
        resolved = await pdfProxy.getDestination(dest);
      }
      if (!Array.isArray(resolved) || resolved.length === 0) return null;
      const ref: unknown = resolved[0];
      if (ref == null) return null;

      let pageIndex: number;
      if (typeof ref === 'number' && Number.isInteger(ref) && ref >= 0) {
        pageIndex = ref;
      } else if (typeof pdfProxy?.getPageIndex === 'function') {
        pageIndex = await pdfProxy.getPageIndex(ref);
      } else {
        return null;
      }

      if (typeof pageIndex !== 'number' || !Number.isFinite(pageIndex)) {
        return null;
      }
      return Math.max(1, Math.min(maxPage, Math.floor(pageIndex) + 1));
    } catch {
      return null;
    }
  }

  async function walk(nodes: unknown[], level: number): Promise<void> {
    if (level >= MAX_OUTLINE_DEPTH) return;
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue;
      const entry = node as Record<string, unknown>;
      const title =
        typeof entry.title === 'string'
          ? entry.title.replace(/\s+/g, ' ').trim()
          : '';
      if (title) {
        const pageNumber = await resolvePageNumber(entry.dest);
        if (pageNumber !== null) {
          results.push({
            id: `toc-${results.length + 1}`,
            title,
            pageNumber,
            level,
            source: 'pdf-outline',
          });
        }
      }
      if (Array.isArray(entry.items) && entry.items.length > 0 && level + 1 < MAX_OUTLINE_DEPTH) {
        await walk(entry.items, level + 1);
      }
    }
  }

  await walk(rawOutline, 0);

  if (results.length === 0) {
    return buildHeadingOutline(doc);
  }
  return results;
}
