import type { HighlightAnnotation, StudyDocument } from '../types/study';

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
  if (typeof document === 'undefined') return;
  const safeName =
    filename
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/\s+/g, '-')
      .trim() || 'study-notes';
  const finalName = safeName.toLowerCase().endsWith('.md')
    ? safeName
    : `${safeName}.md`;

  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = finalName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
