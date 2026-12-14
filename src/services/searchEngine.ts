import type {
  StudyDocument,
  HighlightAnnotation,
  SearchFilterOptions,
  SearchResult,
} from '../types/study';

/**
 * Computes Levenshtein edit distance between two strings.
 * Used for typo- and OCR-tolerant fuzzy search.
 */
export function levenshteinDistance(a: string, b: string): number {
  const s1 = a.toLowerCase();
  const s2 = b.toLowerCase();

  if (s1 === s2) return 0;
  if (s1.length === 0) return s2.length;
  if (s2.length === 0) return s1.length;

  const matrix: number[][] = [];
  for (let i = 0; i <= s2.length; i++) {
    matrix[i] = [i];
  }
  for (let j = 0; j <= s1.length; j++) {
    matrix[0][j] = j;
  }

  for (let i = 1; i <= s2.length; i++) {
    for (let j = 1; j <= s1.length; j++) {
      if (s2.charAt(i - 1) === s1.charAt(j - 1)) {
        matrix[i][j] = matrix[i - 1][j - 1];
      } else {
        matrix[i][j] = Math.min(
          matrix[i - 1][j - 1] + 1,
          matrix[i][j - 1] + 1,
          matrix[i - 1][j] + 1
        );
      }
    }
  }

  return matrix[s2.length][s1.length];
}

interface ParagraphTokenSpan {
  wordIndex: number;
  start: number;
  end: number;
  text: string;
}

/**
 * Splits paragraph text using the exact same whitespace rules as PDFReaderPane
 * so every occurrence maps directly to `#tts-word-${paraId}-${wordIndex}`.
 */
function computeParagraphTokenSpans(text: string): ParagraphTokenSpan[] {
  const parts = String(text || '').split(/(\s+)/);
  const spans: ParagraphTokenSpan[] = [];
  let wordIndex = 0;
  let cursor = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    const start = cursor;
    const end = cursor + part.length;
    cursor = end;
    if (!/^\s+$/.test(part)) {
      spans.push({
        wordIndex,
        start,
        end,
        text: part,
      });
      wordIndex++;
    }
  }

  return spans;
}

/**
 * Finds EVERY sequential occurrence of `rawQuery` across all pages and paragraphs
 * of `document` in strict top-to-bottom reading order.
 * If no exact case-insensitive substring matches exist and the query has >= 3 chars,
 * falls back to sequential fuzzy word matches (Levenshtein distance <= 1).
 */
export function findDocumentOccurrences(
  document: StudyDocument,
  rawQuery: string
): SearchResult[] {
  const cleanQuery = String(rawQuery || '').trim();
  if (!cleanQuery) return [];

  const lowerQuery = cleanQuery.toLowerCase();
  const exactResults: SearchResult[] = [];
  let seqCounter = 0;

  for (const page of document.pages) {
    for (const para of page.paragraphs) {
      const source = para.text || '';
      if (!source) continue;
      const lowerSource = source.toLowerCase();

      let searchFrom = 0;
      let firstHitInPara = lowerSource.indexOf(lowerQuery, searchFrom);
      if (firstHitInPara === -1) continue;

      const tokenSpans = computeParagraphTokenSpans(source);

      while (firstHitInPara !== -1) {
        const charStart = firstHitInPara;
        const charEnd = firstHitInPara + cleanQuery.length;
        const overlappingIndices = tokenSpans
          .filter((sp) => sp.start < charEnd && sp.end > charStart)
          .map((sp) => sp.wordIndex);

        const primaryWordIndex =
          overlappingIndices.length > 0 ? overlappingIndices[0] : 0;

        const snippetStart = Math.max(0, charStart - 45);
        const snippetEnd = Math.min(source.length, charEnd + 65);
        const prefix = snippetStart > 0 ? '…' : '';
        const suffix = snippetEnd < source.length ? '…' : '';

        exactResults.push({
          id: `occ-${document.id}-p${page.pageNumber}-${para.id}-${seqCounter++}`,
          documentId: document.id,
          documentTitle: document.title,
          fileName: document.fileName,
          addedAt: document.addedAt,
          pageNumber: page.pageNumber,
          paragraphId: para.id,
          wordIndex: primaryWordIndex,
          wordIndices: overlappingIndices,
          charStart,
          charEnd,
          matchType: 'text',
          snippet: `${prefix}${source.slice(snippetStart, snippetEnd)}${suffix}`,
          matchedTerm: source.slice(charStart, charEnd),
          score: 100,
        });

        searchFrom = firstHitInPara + Math.max(1, lowerQuery.length);
        firstHitInPara = lowerSource.indexOf(lowerQuery, searchFrom);
      }
    }
  }

  if (exactResults.length > 0) {
    return exactResults;
  }

  // Sequential fuzzy fallback for single-word typos (e.g., "hemoglobn")
  if (cleanQuery.length < 3 || /\s/.test(cleanQuery)) {
    return [];
  }

  const fuzzyResults: SearchResult[] = [];
  for (const page of document.pages) {
    for (const para of page.paragraphs) {
      const source = para.text || '';
      if (!source) continue;
      const tokenSpans = computeParagraphTokenSpans(source);

      for (const sp of tokenSpans) {
        const strippedToken = sp.text.replace(
          /^[^a-zA-Z0-9åäöÅÄÖ]+|[^a-zA-Z0-9åäöÅÄÖ]+$/g,
          ''
        );
        if (!strippedToken) continue;
        if (Math.abs(strippedToken.length - lowerQuery.length) > 2) continue;

        const dist = levenshteinDistance(lowerQuery, strippedToken);
        if (dist <= 1) {
          const snippetStart = Math.max(0, sp.start - 45);
          const snippetEnd = Math.min(source.length, sp.end + 65);
          const prefix = snippetStart > 0 ? '…' : '';
          const suffix = snippetEnd < source.length ? '…' : '';

          fuzzyResults.push({
            id: `focc-${document.id}-p${page.pageNumber}-${para.id}-${seqCounter++}`,
            documentId: document.id,
            documentTitle: document.title,
            fileName: document.fileName,
            addedAt: document.addedAt,
            pageNumber: page.pageNumber,
            paragraphId: para.id,
            wordIndex: sp.wordIndex,
            wordIndices: [sp.wordIndex],
            charStart: sp.start,
            charEnd: sp.end,
            matchType: 'text',
            snippet: `${prefix}${source.slice(snippetStart, snippetEnd)}${suffix}`,
            matchedTerm: strippedToken,
            score: 80,
          });
        }
      }
    }
  }

  return fuzzyResults;
}

function findMatchInText(
  sourceText: string,
  query: string,
  fuzzyMode: boolean,
  maxDistance: number
): { matchedTerm: string; snippet: string; score: number } | null {
  const cleanQuery = query.trim().toLowerCase();
  if (!cleanQuery || !sourceText) return null;

  const lowerSource = sourceText.toLowerCase();

  // 1. Exact substring match (highest priority)
  const exactIndex = lowerSource.indexOf(cleanQuery);
  if (exactIndex !== -1) {
    const matchedTerm = sourceText.slice(
      exactIndex,
      exactIndex + cleanQuery.length
    );
    const start = Math.max(0, exactIndex - 55);
    const end = Math.min(sourceText.length, exactIndex + cleanQuery.length + 75);
    const prefix = start > 0 ? '…' : '';
    const suffix = end < sourceText.length ? '…' : '';
    return {
      matchedTerm,
      snippet: `${prefix}${sourceText.slice(start, end)}${suffix}`,
      score: 100,
    };
  }

  if (!fuzzyMode || cleanQuery.length < 3) {
    return null;
  }

  // 2. Fuzzy word-by-word matching
  const wordRegex = /[a-zåäöA-ZÅÄÖ0-9-]+/g;
  let match: RegExpExecArray | null;
  let bestCandidate: {
    word: string;
    index: number;
    distance: number;
  } | null = null;

  while ((match = wordRegex.exec(sourceText)) !== null) {
    const word = match[0];
    if (Math.abs(word.length - cleanQuery.length) > maxDistance + 2) continue;

    const compareTarget =
      word.length > cleanQuery.length + 2
        ? word.slice(0, cleanQuery.length)
        : word;

    const dist = levenshteinDistance(cleanQuery, compareTarget);
    if (dist <= maxDistance) {
      if (!bestCandidate || dist < bestCandidate.distance) {
        bestCandidate = {
          word,
          index: match.index,
          distance: dist,
        };
      }
    }
  }

  if (bestCandidate) {
    const start = Math.max(0, bestCandidate.index - 55);
    const end = Math.min(
      sourceText.length,
      bestCandidate.index + bestCandidate.word.length + 75
    );
    const prefix = start > 0 ? '…' : '';
    const suffix = end < sourceText.length ? '…' : '';
    return {
      matchedTerm: bestCandidate.word,
      snippet: `${prefix}${sourceText.slice(start, end)}${suffix}`,
      score: Math.max(40, 90 - bestCandidate.distance * 20),
    };
  }

  return null;
}

function passesDateFilter(
  isoDate: string,
  dateRange: SearchFilterOptions['dateRange']
): boolean {
  if (dateRange === 'all') return true;
  const docTime = new Date(isoDate).getTime();
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  if (dateRange === 'today') {
    return now - docTime <= dayMs * 1.5;
  }
  if (dateRange === 'week') {
    return now - docTime <= dayMs * 7;
  }
  if (dateRange === 'month') {
    return now - docTime <= dayMs * 31;
  }
  return true;
}

export function executeAdvancedSearch(
  documents: StudyDocument[],
  highlights: HighlightAnnotation[],
  options: SearchFilterOptions
): SearchResult[] {
  const {
    query,
    fuzzyMode,
    maxDistance,
    scope,
    currentDocumentId,
    fileNameFilter,
    dateRange,
    includeText,
    includeOcr,
    includeMetadata,
    includeAnnotations,
  } = options;

  const trimmedQuery = query.trim();
  if (!trimmedQuery) return [];

  const results: SearchResult[] = [];

  const candidateDocs = documents.filter((doc) => {
    if (scope === 'current' && doc.id !== currentDocumentId) return false;
    if (fileNameFilter.trim()) {
      const f = fileNameFilter.trim().toLowerCase();
      const matchesName =
        doc.fileName.toLowerCase().includes(f) ||
        doc.title.toLowerCase().includes(f) ||
        doc.courseCode.toLowerCase().includes(f);
      if (!matchesName) return false;
    }
    if (!passesDateFilter(doc.addedAt, dateRange)) return false;
    return true;
  });

  for (const doc of candidateDocs) {
    if (includeMetadata) {
      const metaString = `${doc.title} — ${doc.fileName} — ${doc.author} (${doc.courseCode})`;
      const metaMatch = findMatchInText(
        metaString,
        trimmedQuery,
        fuzzyMode,
        maxDistance
      );
      if (metaMatch) {
        results.push({
          id: `res-meta-${doc.id}`,
          documentId: doc.id,
          documentTitle: doc.title,
          fileName: doc.fileName,
          addedAt: doc.addedAt,
          pageNumber: 1,
          matchType: 'metadata',
          snippet: metaMatch.snippet,
          matchedTerm: metaMatch.matchedTerm,
          score: metaMatch.score + 5,
        });
      }
    }

    for (const page of doc.pages) {
      if (includeText) {
        for (const para of page.paragraphs) {
          const textMatch = findMatchInText(
            para.text,
            trimmedQuery,
            fuzzyMode,
            maxDistance
          );
          if (textMatch) {
            results.push({
              id: `res-txt-${doc.id}-p${page.pageNumber}-${para.id}`,
              documentId: doc.id,
              documentTitle: doc.title,
              fileName: doc.fileName,
              addedAt: doc.addedAt,
              pageNumber: page.pageNumber,
              paragraphId: para.id,
              matchType: 'text',
              snippet: textMatch.snippet,
              matchedTerm: textMatch.matchedTerm,
              score: textMatch.score,
            });
          }
        }
      }

      if (includeOcr && page.ocrText) {
        const ocrMatch = findMatchInText(
          page.ocrText,
          trimmedQuery,
          fuzzyMode,
          maxDistance
        );
        if (ocrMatch) {
          results.push({
            id: `res-ocr-${doc.id}-p${page.pageNumber}`,
            documentId: doc.id,
            documentTitle: doc.title,
            fileName: doc.fileName,
            addedAt: doc.addedAt,
            pageNumber: page.pageNumber,
            matchType: 'ocr',
            snippet: ocrMatch.snippet,
            matchedTerm: ocrMatch.matchedTerm,
            score: ocrMatch.score + 2,
          });
        }
      }
    }

    if (includeAnnotations) {
      const docHighlights = highlights.filter((h) => h.documentId === doc.id);
      for (const hl of docHighlights) {
        const combinedAnnotation = `${hl.selectedText} ${hl.note ? `[Note: ${hl.note}]` : ''}`;
        const hlMatch = findMatchInText(
          combinedAnnotation,
          trimmedQuery,
          fuzzyMode,
          maxDistance
        );
        if (hlMatch) {
          results.push({
            id: `res-hl-${hl.id}`,
            documentId: doc.id,
            documentTitle: doc.title,
            fileName: doc.fileName,
            addedAt: doc.addedAt,
            pageNumber: hl.pageNumber,
            paragraphId: hl.paragraphId,
            matchType: 'annotation',
            snippet: hlMatch.snippet,
            matchedTerm: hlMatch.matchedTerm,
            score: hlMatch.score + 8,
          });
        }
      }
    }
  }

  return results.sort((a, b) => b.score - a.score || a.pageNumber - b.pageNumber);
}
