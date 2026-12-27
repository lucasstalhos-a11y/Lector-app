import type {
  HighlightAnnotation,
  SavedWordEntry,
  StudyDocument,
} from '../types/study';
import type { WorkspaceBundle } from './db';

export interface ExportTextResult {
  method: 'share' | 'download' | 'clipboard' | 'fallback' | 'cancelled';
  filename: string;
  copiedToClipboard?: boolean;
  needsFallbackSheet?: boolean;
}

const MAX_TEXT_SHARE_LENGTH = 120_000;

function isAbortError(err: unknown): boolean {
  return Boolean(
    err &&
      typeof err === 'object' &&
      (err as { name?: unknown }).name === 'AbortError'
  );
}

function inferDefaultExtFromMime(mimeType: string): string {
  const lower = mimeType.toLowerCase();
  if (lower.includes('json')) return '.json';
  if (lower.includes('csv')) return '.csv';
  if (lower.includes('markdown')) return '.md';
  return '.txt';
}

export function sanitizeExportFilename(
  filename: string,
  defaultExt: string,
  fallbackBase = 'study-export'
): string {
  const cleanExtRaw = defaultExt.trim();
  const normalizedExt = cleanExtRaw
    ? cleanExtRaw.startsWith('.')
      ? cleanExtRaw
      : `.${cleanExtRaw}`
    : '';
  const safeBase =
    filename
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .trim()
      .replace(/\s+/g, '-') || fallbackBase;

  if (!normalizedExt) return safeBase;
  return safeBase.toLowerCase().endsWith(normalizedExt.toLowerCase())
    ? safeBase
    : `${safeBase}${normalizedExt}`;
}

export function triggerDirectFileDownload(
  filename: string,
  content: string,
  mimeType: string
): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportTextFile(params: {
  filename: string;
  content: string;
  mimeType: string;
  title?: string;
  preferMobileShare?: boolean;
}): Promise<ExportTextResult> {
  const defaultExt = inferDefaultExtFromMime(params.mimeType);
  const finalName = sanitizeExportFilename(params.filename, defaultExt);

  if (!params.preferMobileShare) {
    triggerDirectFileDownload(finalName, params.content, params.mimeType);
    return { method: 'download', filename: finalName };
  }

  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const shareTitle = params.title ?? finalName;

  if (nav && typeof nav.share === 'function') {
    if (typeof File !== 'undefined') {
      try {
        const file = new File([params.content], finalName, {
          type: params.mimeType,
        });
        const canShareFile =
          typeof nav.canShare !== 'function' || nav.canShare({ files: [file] });
        if (canShareFile) {
          await nav.share({ title: shareTitle, files: [file] });
          return { method: 'share', filename: finalName };
        }
      } catch (err: unknown) {
        if (isAbortError(err)) {
          return { method: 'cancelled', filename: finalName };
        }
        // Fall through to text share or clipboard fallback
      }
    }

    if (params.content.length <= MAX_TEXT_SHARE_LENGTH) {
      try {
        await nav.share({ title: shareTitle, text: params.content });
        return { method: 'share', filename: finalName };
      } catch (err: unknown) {
        if (isAbortError(err)) {
          return { method: 'cancelled', filename: finalName };
        }
        // Fall through to clipboard fallback
      }
    }
  }

  let copied = false;
  if (
    nav &&
    nav.clipboard &&
    typeof nav.clipboard.writeText === 'function'
  ) {
    try {
      await nav.clipboard.writeText(params.content);
      copied = true;
    } catch {
      copied = false;
    }
  }

  return {
    method: copied ? 'clipboard' : 'fallback',
    filename: finalName,
    copiedToClipboard: copied,
    needsFallbackSheet: true,
  };
}

export function exportWorkspaceJsonString(bundle: WorkspaceBundle): string {
  return JSON.stringify(bundle, null, 2);
}

/**
 * Formats a document's highlights and margin notes into clean Markdown locally
 * (zero server or cloud API calls).
 */
export function buildStudyNotesMarkdown(
  doc: StudyDocument,
  highlights: HighlightAnnotation[]
): string {
  const docHighlights = highlights
    .filter((h) => h.documentId === doc.id)
    .slice()
    .sort((a, b) => {
      if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
      return (a.charStart ?? 0) - (b.charStart ?? 0);
    });

  const exportedDate = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# ${doc.title}`,
    '',
    `- **Pages:** ${doc.pageCount}`,
    `- **Highlights & Notes:** ${docHighlights.length}`,
    `- **Exported:** ${exportedDate}`,
    '',
  ];

  if (docHighlights.length === 0) {
    lines.push(
      'No highlights or notes have been saved for this document yet.'
    );
    lines.push('');
    return lines.join('\n');
  }

  const byPage = new Map<number, HighlightAnnotation[]>();
  for (const h of docHighlights) {
    const list = byPage.get(h.pageNumber);
    if (list) {
      list.push(h);
    } else {
      byPage.set(h.pageNumber, [h]);
    }
  }

  for (const [pageNumber, items] of byPage) {
    lines.push(`## Page ${pageNumber}`);
    lines.push('');
    for (const item of items) {
      const cleanQuote = item.selectedText.replace(/\s+/g, ' ').trim();
      lines.push(`> ${cleanQuote}`);
      const cleanNote = item.note?.trim();
      if (cleanNote) {
        lines.push('');
        lines.push(`**Note:** ${cleanNote}`);
      }
      lines.push('');
    }
  }

  return lines.join('\n');
}

/**
 * Triggers a local browser download for a Markdown string without any server upload.
 */
export function downloadMarkdownFile(filename: string, content: string): void {
  const finalName = sanitizeExportFilename(filename, '.md', 'study-notes');
  triggerDirectFileDownload(finalName, content, 'text/markdown;charset=utf-8');
}

function escapeCsvCell(raw: string): string {
  const str = String(raw ?? '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/[",\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Formats a document's collected encyclopedia words into RFC-4180 CSV.
 */
export function buildVocabularyCsv(
  doc: StudyDocument,
  words: SavedWordEntry[]
): string {
  const docWords = words
    .filter((w) => w.documentId === doc.id)
    .slice()
    .sort((a, b) => {
      if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
      return a.word.localeCompare(b.word);
    });

  const rows: string[] = [
    ['Word', 'Language', 'Part of Speech', 'Translation', 'Definition', 'Page', 'Context'].join(','),
  ];

  for (const entry of docWords) {
    rows.push(
      [
        escapeCsvCell(entry.word),
        escapeCsvCell(entry.language),
        escapeCsvCell(entry.partOfSpeech ?? ''),
        escapeCsvCell(entry.translationEquivalent ?? ''),
        escapeCsvCell(entry.meaning),
        String(entry.pageNumber),
        escapeCsvCell(entry.sentenceContext ?? ''),
      ].join(',')
    );
  }

  return `${rows.join('\n')}\n`;
}

/**
 * Formats a document's collected encyclopedia words into clean Markdown.
 */
export function buildVocabularyMarkdown(
  doc: StudyDocument,
  words: SavedWordEntry[]
): string {
  const docWords = words
    .filter((w) => w.documentId === doc.id)
    .slice()
    .sort((a, b) => {
      if (a.pageNumber !== b.pageNumber) return a.pageNumber - b.pageNumber;
      return a.word.localeCompare(b.word);
    });

  const exportedDate = new Date().toISOString().slice(0, 10);
  const lines: string[] = [
    `# ${doc.title} - Vocabulary`,
    '',
    `- **Words:** ${docWords.length}`,
    `- **Exported:** ${exportedDate}`,
    '',
  ];

  if (docWords.length === 0) {
    lines.push('No words saved for this document yet.');
    lines.push('');
    return lines.join('\n');
  }

  for (const entry of docWords) {
    const meta: string[] = [`p. ${entry.pageNumber}`];
    if (entry.partOfSpeech) meta.push(entry.partOfSpeech);
    if (
      entry.translationEquivalent &&
      entry.translationEquivalent.toLowerCase() !== entry.word.toLowerCase()
    ) {
      meta.push(`tr: ${entry.translationEquivalent}`);
    }
    lines.push(`## ${entry.word} (${meta.join(' · ')})`);
    lines.push('');
    lines.push(entry.meaning);
    lines.push('');
  }

  return lines.join('\n');
}
