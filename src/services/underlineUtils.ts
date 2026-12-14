import type { HighlightAnnotation } from '../types/study.ts';

export interface ResolvedUnderlineRange {
  id: string;
  start: number;
  end: number;
  highlight: HighlightAnnotation;
}

export type SelectionUnderlineAction =
  | {
      action: 'create';
      start: number;
      end: number;
      text: string;
    }
  | {
      action: 'remove';
      removeIds: string[];
    }
  | {
      action: 'merge';
      start: number;
      end: number;
      text: string;
      removeIds: string[];
      preservedNote?: string;
    };

export function getCleanHighlightNote(note?: string): string | undefined {
  if (!note) return undefined;
  const trimmed = note.trim();
  if (!trimmed || trimmed === 'Yellow Underline') return undefined;
  return trimmed;
}

export function snapRangeToWordBoundaries(
  paragraphText: string,
  rawStart: number,
  rawEnd: number
): { start: number; end: number; text: string } | null {
  const len = paragraphText.length;
  if (len === 0) return null;

  let start = Math.max(0, Math.min(len, Math.min(rawStart, rawEnd)));
  let end = Math.max(0, Math.min(len, Math.max(rawStart, rawEnd)));

  while (start < end && /\s/.test(paragraphText[start])) {
    start++;
  }
  while (end > start && /\s/.test(paragraphText[end - 1])) {
    end--;
  }

  if (start >= end) return null;

  while (start > 0 && !/\s/.test(paragraphText[start - 1])) {
    start--;
  }
  while (end < len && !/\s/.test(paragraphText[end])) {
    end++;
  }

  const text = paragraphText.slice(start, end).trim();
  if (!text) return null;

  return { start, end, text };
}

export function resolveHighlightRangesInParagraph(
  paragraphText: string,
  paraHighlights: HighlightAnnotation[]
): ResolvedUnderlineRange[] {
  const ranges: ResolvedUnderlineRange[] = [];
  for (const hl of paraHighlights) {
    if (!hl.selectedText) continue;

    if (
      typeof hl.charStart === 'number' &&
      typeof hl.charEnd === 'number' &&
      hl.charStart >= 0 &&
      hl.charEnd <= paragraphText.length &&
      hl.charEnd > hl.charStart
    ) {
      const slice = paragraphText.slice(hl.charStart, hl.charEnd).trim();
      if (slice === hl.selectedText.trim()) {
        ranges.push({
          id: hl.id,
          start: hl.charStart,
          end: hl.charEnd,
          highlight: hl,
        });
        continue;
      }
    }

    const found = paragraphText.indexOf(hl.selectedText);
    if (found !== -1) {
      ranges.push({
        id: hl.id,
        start: found,
        end: found + hl.selectedText.length,
        highlight: hl,
      });
    }
  }

  ranges.sort((a, b) => a.start - b.start || a.end - b.end);
  return ranges;
}

export function classifySelectionAgainstUnderlines(
  paragraphText: string,
  selectionStart: number,
  selectionEnd: number,
  existingRanges: ResolvedUnderlineRange[]
): SelectionUnderlineAction {
  const overlapping = existingRanges.filter(
    (r) => Math.max(r.start, selectionStart) < Math.min(r.end, selectionEnd)
  );

  if (overlapping.length === 0) {
    return {
      action: 'create',
      start: selectionStart,
      end: selectionEnd,
      text: paragraphText.slice(selectionStart, selectionEnd),
    };
  }

  // If selection is completely covered by a single existing underline -> toggle OFF (remove)
  const fullyInsideOne = overlapping.some(
    (r) => r.start <= selectionStart && selectionEnd <= r.end
  );
  if (fullyInsideOne) {
    return {
      action: 'remove',
      removeIds: overlapping.map((r) => r.id),
    };
  }

  // Compute overlap proportion: if selection covers the majority of what's already underlined, remove; otherwise extend/merge
  let overlapChars = 0;
  let existingUnionChars = 0;
  for (const r of overlapping) {
    const ovStart = Math.max(r.start, selectionStart);
    const ovEnd = Math.min(r.end, selectionEnd);
    if (ovEnd > ovStart) {
      overlapChars += ovEnd - ovStart;
    }
    existingUnionChars += r.end - r.start;
  }

  const selectionLen = Math.max(1, selectionEnd - selectionStart);
  const overlapVsSelection = overlapChars / selectionLen;
  const overlapVsExisting = overlapChars / Math.max(1, existingUnionChars);

  if (overlapVsSelection >= 0.65 && overlapVsExisting >= 0.55) {
    return {
      action: 'remove',
      removeIds: overlapping.map((r) => r.id),
    };
  }

  const mergedStart = Math.min(
    selectionStart,
    ...overlapping.map((r) => r.start)
  );
  const mergedEnd = Math.max(selectionEnd, ...overlapping.map((r) => r.end));
  const preservedNotes = overlapping
    .map((r) => getCleanHighlightNote(r.highlight.note))
    .filter((n): n is string => Boolean(n));

  return {
    action: 'merge',
    start: mergedStart,
    end: mergedEnd,
    text: paragraphText.slice(mergedStart, mergedEnd),
    removeIds: overlapping.map((r) => r.id),
    preservedNote:
      preservedNotes.length > 0 ? preservedNotes.join('\n') : undefined,
  };
}
