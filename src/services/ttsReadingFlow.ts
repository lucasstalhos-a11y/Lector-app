import type { StudyPage } from '../types/study';
import { tokenizeParagraphWords } from './wordAlignment.ts';

export interface SpeechSegment {
  paragraphId: string;
  pageNumber: number;
  startTokenIndex: number;
  endTokenIndex: number;
  tokenCount: number;
}

export interface FlatSpeechParagraph {
  id: string;
  pageNumber: number;
  text: string;
  isHeading?: boolean;
  isPageNumber?: boolean;
  layout?: {
    yPct: number;
    hPct: number;
  };
}

export interface MergedSpeechUnit {
  id: string;
  text: string;
  isHeading: boolean;
  pageNumber: number;
  segments: SpeechSegment[];
  suppressTrailingBreath: boolean;
}

export interface MergedSpeechPlan {
  units: MergedSpeechUnit[];
  lookupByParagraphId: Map<
    string,
    { unitIndex: number; segment: SpeechSegment }
  >;
}

const TRAILING_CLOSERS_RE = /[\s"'”’»)\]}*†‡⁰¹²³⁴⁵⁶⁷⁸⁹]+$/;
const CONTINUATION_START_RE = /^[a-zà-öø-ÿ,;:\)\]]/;
const CONTINUATION_END_RE = /[,\-–—(]$/;
const STRUCTURAL_START_RE =
  /^(?:[•▪▸◦‣\-*]\s|\d+(?:\.\d+)*[.)]\s|(?:Chapter|Kapitel|Section|Avsnitt|Figure|Figur|Table|Tabell|Appendix|Bilaga)\b)/i;

const NON_TERMINAL_ABBREVS = new Set([
  'e.g.',
  'i.e.',
  'dr.',
  'dra.',
  'mr.',
  'mrs.',
  'ms.',
  'prof.',
  'fig.',
  'et al.',
  'al.',
  'vs.',
  'p.',
  'pp.',
  's.',
  'kap.',
  'nr.',
  'bl.a.',
  't.ex.',
  'd.v.s.',
  'o.s.v.',
  'st.',
  'no.',
  'vol.',
  'ch.',
  'sec.',
  'art.',
  'dott.',
  'sig.',
  'sr.',
  'sra.',
  'ecc.',
  'etc.',
]);

/**
 * Returns true only when `text` genuinely ends at a completed sentence/clause boundary
 * rather than breaking mid-sentence at a page/column edge or after an abbreviation.
 */
export function endsWithCompleteSentence(text: string): boolean {
  let trimmed = String(text || '').trim();
  while (true) {
    const next = trimmed
      .replace(/(?:\s*\[\d+(?:\s*[-–,]\s*\d+)*\])+$/g, '')
      .replace(TRAILING_CLOSERS_RE, '')
      .trim();
    if (next === trimmed) break;
    trimmed = next;
  }
  if (!trimmed) return false;

  const lower = trimmed.toLowerCase();
  for (const abbr of NON_TERMINAL_ABBREVS) {
    if (
      lower === abbr ||
      lower.endsWith(` ${abbr}`) ||
      lower.endsWith(`(${abbr}`)
    ) {
      return false;
    }
  }

  return /[.!?…:;]$/.test(trimmed);
}

/**
 * Normalizes a short top/bottom margin string so running headers/footers with
 * varying page numbers (e.g. "MSC 2025 | 12") collapse to one signature.
 */
export function normalizeMarginText(text: string): string {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\d+/g, '#')
    .replace(/\s+/g, ' ');
}

function isMarginPositioned(layout?: { yPct: number; hPct: number }): boolean {
  if (!layout) return false;
  if (layout.hPct > 5.5) return false;
  return layout.yPct <= 10 || layout.yPct + layout.hPct >= 87;
}

/**
 * Detects short repeated running headers/footers that appear in the top or bottom
 * margin across 3 or more distinct pages so cross-page reading skips them cleanly.
 */
export function detectRepeatedRunningMarginTexts(
  pages: StudyPage[]
): Set<string> {
  const repeated = new Set<string>();
  if (!Array.isArray(pages) || pages.length < 3) return repeated;

  const pageCountBySignature = new Map<string, number>();

  for (const page of pages) {
    const seenOnPage = new Set<string>();
    for (const para of page.paragraphs) {
      const trimmed = String(para.text || '').trim();
      if (!trimmed || trimmed.length > 120) continue;
      if (!isMarginPositioned(para.layout)) continue;
      const sig = normalizeMarginText(trimmed);
      if (!sig || seenOnPage.has(sig)) continue;
      seenOnPage.add(sig);
      pageCountBySignature.set(sig, (pageCountBySignature.get(sig) ?? 0) + 1);
    }
  }

  for (const [sig, count] of pageCountBySignature) {
    if (count >= 3) {
      repeated.add(sig);
    }
  }

  return repeated;
}

export function isRunningMarginParagraph(
  para: Pick<FlatSpeechParagraph, 'text' | 'layout'>,
  runningMarginTexts?: Set<string>
): boolean {
  if (!runningMarginTexts || runningMarginTexts.size === 0) return false;
  const trimmed = String(para.text || '').trim();
  if (!trimmed || trimmed.length > 120) return false;
  if (!isMarginPositioned(para.layout)) return false;
  return runningMarginTexts.has(normalizeMarginText(trimmed));
}

const MAX_MERGED_UNIT_CHARS = 2800;
const MAX_MERGED_UNIT_SEGMENTS = 4;

/**
 * Groups speakable paragraphs into continuous TTS utterances so unfinished
 * sentences spanning page breaks or split blocks are synthesized as one smooth
 * phrase without mid-sentence intonation drops or unnatural pauses.
 */
export function buildMergedSpeechUnits(
  paragraphs: FlatSpeechParagraph[],
  skipCitations: boolean,
  isSpeakable: (text: string, skipCitations: boolean) => boolean,
  runningMarginTexts?: Set<string>
): MergedSpeechPlan {
  const units: MergedSpeechUnit[] = [];
  const lookupByParagraphId = new Map<
    string,
    { unitIndex: number; segment: SpeechSegment }
  >();

  for (const para of paragraphs) {
    if (
      !para?.text ||
      para.isPageNumber ||
      isRunningMarginParagraph(para, runningMarginTexts) ||
      !isSpeakable(para.text, skipCitations)
    ) {
      continue;
    }

    const tokens = tokenizeParagraphWords(para.text);
    if (tokens.length === 0) continue;
    const normalizedText = tokens.join(' ');
    const isParaHeading = Boolean(para.isHeading);

    const lastUnit = units.length > 0 ? units[units.length - 1] : null;
    const lastSegment =
      lastUnit && lastUnit.segments.length > 0
        ? lastUnit.segments[lastUnit.segments.length - 1]
        : null;

    const canMergeWithPrev = (() => {
      if (!lastUnit || !lastSegment) return false;
      if (lastUnit.isHeading || isParaHeading) return false;
      if (lastUnit.segments.length >= MAX_MERGED_UNIT_SEGMENTS) return false;
      if (lastUnit.text.length + 1 + normalizedText.length > MAX_MERGED_UNIT_CHARS) {
        return false;
      }
      if (endsWithCompleteSentence(lastUnit.text)) return false;
      if (STRUCTURAL_START_RE.test(normalizedText)) return false;

      if (para.pageNumber > lastSegment.pageNumber) {
        return true;
      }
      if (para.pageNumber === lastSegment.pageNumber) {
        return (
          CONTINUATION_START_RE.test(normalizedText) ||
          CONTINUATION_END_RE.test(lastUnit.text.trim())
        );
      }
      return false;
    })();

    if (canMergeWithPrev && lastUnit && lastSegment) {
      const unitIndex = units.length - 1;
      const startTokenIndex = lastSegment.endTokenIndex;
      const endTokenIndex = startTokenIndex + tokens.length;
      const segment: SpeechSegment = {
        paragraphId: para.id,
        pageNumber: para.pageNumber,
        startTokenIndex,
        endTokenIndex,
        tokenCount: tokens.length,
      };
      lastUnit.text = `${lastUnit.text} ${normalizedText}`;
      lastUnit.segments.push(segment);
      lookupByParagraphId.set(para.id, { unitIndex, segment });
    } else {
      const unitIndex = units.length;
      const segment: SpeechSegment = {
        paragraphId: para.id,
        pageNumber: para.pageNumber,
        startTokenIndex: 0,
        endTokenIndex: tokens.length,
        tokenCount: tokens.length,
      };
      const unit: MergedSpeechUnit = {
        id: para.id,
        text: normalizedText,
        isHeading: isParaHeading,
        pageNumber: para.pageNumber,
        segments: [segment],
        suppressTrailingBreath: false,
      };
      units.push(unit);
      lookupByParagraphId.set(para.id, { unitIndex, segment });
    }
  }

  for (const unit of units) {
    unit.suppressTrailingBreath =
      !unit.isHeading && !endsWithCompleteSentence(unit.text);
  }

  return { units, lookupByParagraphId };
}
