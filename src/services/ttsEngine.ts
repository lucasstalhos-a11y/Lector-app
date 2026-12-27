import {
  alignWordBoundariesToTokens,
  isDecorativeBulletToken,
  normalizeTokenForSpeech,
  tokenizeParagraphWords,
} from './wordAlignment.ts';
import { resolveApiUrl } from './apiClient.ts';
import type { SpeechSegment } from './ttsReadingFlow.ts';
import { BroadcastAudioLeveler } from './audioLoudness.ts';
import {
  buildNativeSpeechChunks,
  estimateNativeWordOffsetsMs,
  formatNativeTtsErrorMessage,
  getCachedNativeVoices,
  isCapacitorNativePlatform,
  isDeviceOffline,
  isNativeWithRemoteVoiceServer,
  loadNativeTtsPlugin,
  mapRangeStartToWordIndex,
  resolveNativeVoiceIndex,
  shouldUseNativeDeviceTts,
  type NativeSpeechChunk,
} from './nativeTts.ts';

export interface SynthesizedWordTiming {
  text: string;
  start: number; // milliseconds
  end: number;   // milliseconds
}

export interface SynthesizeApiResponse {
  audio_base64: string;
  words: SynthesizedWordTiming[];
  appliedServerRate?: boolean;
  hasExactBoundaries?: boolean;
  engine?: 'edge' | 'fallback';
  skipped?: boolean;
  prefetchDeferred?: boolean;
}

interface CachedSynthesisEntry {
  audioBase64: string;
  blobUrl: string | null;
  rawWords: SynthesizedWordTiming[];
  appliedServerRate: boolean;
  hasExactBoundaries: boolean;
  engine: 'edge' | 'fallback';
  skipped?: boolean;
}

export type SupportedDocLang = 'en-US' | 'sv-SE' | 'it-IT' | 'es-ES';
export type SupportedNeuralVoice =
  | 'en-US-JennyNeural'
  | 'en-US-AriaNeural'
  | 'en-US-GuyNeural'
  | 'sv-SE-SofieNeural'
  | 'sv-SE-MattiasNeural'
  | 'it-IT-ElsaNeural'
  | 'it-IT-IsabellaNeural'
  | 'it-IT-DiegoNeural'
  | 'es-ES-ElviraNeural'
  | 'es-ES-AlvaroNeural'
  | 'es-ES-XimenaNeural';

export interface VoiceOption {
  id: SupportedNeuralVoice;
  label: string;
  lang: SupportedDocLang;
}

export const VOICE_OPTIONS_BY_LANG: Record<SupportedDocLang, VoiceOption[]> = {
  'en-US': [
    { id: 'en-US-JennyNeural', label: 'Jenny', lang: 'en-US' },
    { id: 'en-US-AriaNeural', label: 'Aria', lang: 'en-US' },
    { id: 'en-US-GuyNeural', label: 'Guy', lang: 'en-US' },
  ],
  'sv-SE': [
    { id: 'sv-SE-SofieNeural', label: 'Sofie', lang: 'sv-SE' },
    { id: 'sv-SE-MattiasNeural', label: 'Mattias', lang: 'sv-SE' },
  ],
  'it-IT': [
    { id: 'it-IT-ElsaNeural', label: 'Elsa', lang: 'it-IT' },
    { id: 'it-IT-IsabellaNeural', label: 'Isabella', lang: 'it-IT' },
    { id: 'it-IT-DiegoNeural', label: 'Diego', lang: 'it-IT' },
  ],
  'es-ES': [
    { id: 'es-ES-ElviraNeural', label: 'Elvira', lang: 'es-ES' },
    { id: 'es-ES-AlvaroNeural', label: 'Álvaro', lang: 'es-ES' },
    { id: 'es-ES-XimenaNeural', label: 'Ximena', lang: 'es-ES' },
  ],
};

export function normalizeDocLang(lang?: string): SupportedDocLang {
  if (
    lang === 'sv-SE' ||
    lang === 'en-US' ||
    lang === 'it-IT' ||
    lang === 'es-ES'
  ) {
    return lang;
  }
  return 'en-US';
}

export function getVoiceForLang(lang: SupportedDocLang): SupportedNeuralVoice {
  switch (lang) {
    case 'sv-SE':
      return 'sv-SE-SofieNeural';
    case 'it-IT':
      return 'it-IT-ElsaNeural';
    case 'es-ES':
      return 'es-ES-ElviraNeural';
    case 'en-US':
    default:
      return 'en-US-JennyNeural';
  }
}

export function getVoicesForLang(lang: SupportedDocLang): VoiceOption[] {
  return VOICE_OPTIONS_BY_LANG[normalizeDocLang(lang)];
}

export function isVoiceValidForLang(
  voice: string,
  lang: SupportedDocLang
): voice is SupportedNeuralVoice {
  return getVoicesForLang(lang).some((v) => v.id === voice);
}

const VOICE_PREFS_STORAGE_KEY = 'lector-ai-preferred-voices-v1';

export interface ActiveSpeechState {
  isPlaying: boolean;
  isPaused: boolean;
  isSynthesizing: boolean;
  isUpdatingRate: boolean;
  paragraphId: string | null;
  wordIndex: number; // -1 when no word is highlighted
  totalWords: number;
  currentWordText: string;
  currentTimeMs: number;
  syncBufferMs: number;
  words: SynthesizedWordTiming[];
  rate: number; // 0.5x to 2.0x
  edgeRateParam: string; // "-50%" to "+100%"
  lang: SupportedDocLang;
  voice: SupportedNeuralVoice;
  skipCitations: boolean;
  lastError?: { message: string; seq: number } | null;
}

type SpeechStateCallback = (state: ActiveSpeechState) => void;

const DEFAULT_SYNC_BUFFER_MS = 0;
const DEFAULT_ACOUSTIC_LATENCY_MS = 10;
const RING_OUT_AFTER_PAUSE_MS = 65;

/**
 * Checks if `text` contains a multi-word quotation wrapped in typographic or straight quotes.
 * Preserves apostrophes inside names like O'Connor or D'Esposito.
 */
function containsQuotedPhrase(text: string): boolean {
  if (/["“”„«»]/.test(text)) {
    if (/["“”„«][^"“”„»]*[A-Za-zÀ-ÖØ-öø-ÿ]{2,}[^"“”„»]*["“”„»]/.test(text)) {
      return true;
    }
  }
  if (/(?:^|[\s([,;:])'[^']*\s+[^']*'(?:$|[\s)\],.;:!?])/.test(text)) {
    return true;
  }
  return false;
}

/**
 * Known scholarly prefixes/connectors allowed at the start or middle of a pure citation.
 */
const CITATION_PREFIX_RE =
  /^(?:see(?:\s+also|\s+e\.g\.?)?|cf\.?|cfr\.?|vgl\.?|vergl\.?|compare|e\.g\.?,?|i\.e\.?,?|viz\.?|ref\.?|refs\.?|cited\s+in|quoted\s+in|as\s+cited\s+in|adapted\s+from|based\s+on|reprinted\s+(?:in|from)|after|se(?:\s+även|\s+bl\.a\.?|\s+t\.ex\.?)?|jfr\.?|t\.ex\.?,?|bl\.a\.?,?|citerad\s+i|enligt|vedi(?:\s+anche)?|cit\.?|citato\s+in|secondo|véase(?:\s+también)?|citado\s+en|según|ibid\.?|ibidem|op\.?\s*cit\.?|loc\.?\s*cit\.?|a\.?\s*a\.?|a\.?\s*st\.?|supra|infra|passim|p\.?|pp\.?|pag\.?|pagg\.?|pág\.?|págs\.?|s\.?|ss\.?|sid\.?|para\.?|¶|§+|chap\.?|ch\.?|kap\.?|cap\.?|sec\.?|art\.?|vol\.?|no\.?|nr\.?|note|notes|not|doi:|https?:\/\/|www\.|arxiv:|pmid:|pmcid:)(?=$|[\s,;:\d–—-]|[A-Za-z0-9/])/i;

const SURNAME_PARTICLE_RE =
  /^(?:van|von|de|del|della|degli|delle|di|da|du|d'|d’|la|le|el|los|las|al|bin|ibn|der|den|ten|ter|zu)(?=$|[\s'-]|[A-ZÅÄÖÁÉÍÓÚÀÈÌÒÙÑ])/i;

const URL_OR_DOI_CITATION_RE =
  /^(?:(?:see|cf\.?|se|jfr|source|källa|fonte|fuente|available\s+at|retrieved\s+from)[:\s]+)?(?:https?:\/\/\S+|www\.\S+|doi:\s*10\.\d{4,9}\/\S+|10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+|arxiv:\s*\d{4}\.\d{4,5}(?:v\d+)?|pmid:\s*\d+|pmcid:\s*pmc\d+)$/i;

const STANDALONE_SUPERSCRIPT_CITATION_RE =
  /^[⁰¹²³⁴⁵⁶⁷⁸⁹]+(?:[˒,–—⁻-][⁰¹²³⁴⁵⁶⁷⁸⁹]+)*[.,;:]?$/;

/**
 * Checks whether a text segment looks like natural prose rather than an author/org citation list.
 */
function containsProseClauseBeforeCitation(inner: string): boolean {
  if (containsQuotedPhrase(inner)) return true;

  const trimmed = inner.trim();
  if (URL_OR_DOI_CITATION_RE.test(trimmed)) return false;

  if (
    /^[a-zà-öø-ÿ]/.test(trimmed) &&
    !CITATION_PREFIX_RE.test(trimmed) &&
    !SURNAME_PARTICLE_RE.test(trimmed)
  ) {
    return true;
  }

  const allowedConnectorSet = new Set([
    'and',
    'or',
    'och',
    'eller',
    'samt',
    'et',
    'al',
    'm',
    'fl',
    'mfl',
    'ibid',
    'ibidem',
    'op',
    'cit',
    'loc',
    'supra',
    'infra',
    'passim',
    'seq',
    'ff',
    'see',
    'also',
    'compare',
    'cf',
    'eg',
    'ie',
    'viz',
    'ref',
    'refs',
    'se',
    'även',
    'jfr',
    'tex',
    'bla',
    'cited',
    'quoted',
    'adapted',
    'based',
    'reprinted',
    'in',
    'press',
    'forthcoming',
    'unpublished',
    'personal',
    'communication',
    'review',
    'note',
    'notes',
    'not',
    'no',
    'nr',
    'vol',
    'ch',
    'chap',
    'kap',
    'cap',
    'sec',
    'art',
    'para',
    'of',
    'for',
    'the',
    'on',
    'by',
    'from',
    'to',
    'with',
    'at',
    'as',
    'för',
    'av',
    'i',
    'på',
    'enligt',
    'van',
    'von',
    'de',
    'del',
    'della',
    'degli',
    'delle',
    'di',
    'da',
    'du',
    'la',
    'le',
    'el',
    'los',
    'las',
    'der',
    'den',
    'y',
    'e',
    'ed',
    'o',
    'cfr',
    'vedi',
    'anche',
    'véase',
    'también',
    'según',
    'secondo',
    'citado',
    'citato',
    'vgl',
    'vergl',
    'ca',
    'circa',
    'nd',
    'uå',
  ]);

  const tokens = trimmed.split(/\s+/);
  let consecutiveLowerProse = 0;
  for (const rawTok of tokens) {
    const clean = rawTok.replace(
      /^[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+|[^A-Za-zÀ-ÖØ-öø-ÿ0-9]+$/g,
      ''
    );
    if (!clean) continue;
    if (/^[a-zà-öø-ÿ]{2,}$/.test(clean) && !allowedConnectorSet.has(clean)) {
      consecutiveLowerProse++;
      if (consecutiveLowerProse >= 3) {
        return true;
      }
    } else {
      consecutiveLowerProse = 0;
    }
  }

  return false;
}

/**
 * Evaluates a single parenthetical citation clause (without outer parentheses) for
 * APA 7, Chicago author-date, Harvard, MLA, Vancouver, Swedish/EU legal, Latin locators,
 * or DOI/URL references.
 */
function isSingleParentheticalCitationClause(rawInner: string): boolean {
  const inner = rawInner.trim();
  if (!inner) return false;

  if (URL_OR_DOI_CITATION_RE.test(inner)) {
    return true;
  }

  if (containsProseClauseBeforeCitation(inner)) {
    return false;
  }

  if (
    /^(?:fig(?:ure|ur|\.)?|tab(?:le|ell|la|ella|\.)?|eq(?:uation|\.)?|ekv(?:ation|\.)?|ch(?:ap(?:ter)?|\.)?|kap(?:itel|\.)?|sec(?:tion|\.)?|avsnitt)\s+\d/i.test(
      inner
    )
  ) {
    return false;
  }

  // Multi-number Vancouver/AMA numeric lists like "(1, 2)" or "(1–4)"
  if (/^(?:(?:see|cf\.?|e\.g\.?,?|ref\.?|refs\.?|se|jfr)\s+)?\d{1,3}(?:\s*[,–—-]\s*\d{1,3})+$/i.test(inner)) {
    return true;
  }

  // Explicit Latin / Swedish scholarly shorthand markers
  if (
    /\b(?:et\s+al\.?|m\.?\s*fl\.?|ibid\.?|ibidem|op\.?\s*cit\.?|loc\.?\s*cit\.?|a\.?\s*a\.?|a\.?\s*st\.?)\b/i.test(
      inner
    )
  ) {
    return true;
  }

  // Pure page / paragraph / section / note locators: "(p. 14)", "(see p. 42)", "(supra, note 5)", "(s. 24–28)", "(§ 4)"
  if (
    /^(?:(?:see(?:\s+also)?|cf\.?|cfr\.?|se(?:\s+även)?|jfr\.?|supra|infra|vedi|véase)[,:\s]+)?(?:(?:p|pp|pag|pagg|pág|págs|s|ss|sid|para|¶|§+|note|notes|not|art|ch|chap|kap|cap|sec)\.?\s*\d+(?:[a-z])?(?:\s*[–—-]\s*\d+[a-z]?)?(?:\s*ff?\.?)?(?:\s*[,&]\s*(?:(?:p|pp|s|ss|sid|para|§+|note)\.?\s*)?\d+(?:\s*[–—-]\s*\d+)?)*)$/i.test(
      inner
    )
  ) {
    return true;
  }

  const hasYear =
    /\b(?:1[5-9]\d{2}|20\d{2})[a-z]?(?:\/\d{2,4})?\b(?!\s*(?:ms|s|min|h|Hz|kHz|MHz|kcal|cal|kJ|J|mg|µg|ug|g|kg|ml|mL|L|mmHg|kPa|mm|cm|m|km|px|MB|GB|%|°C|°F|K)\b)/.test(
      inner
    );
  const hasNoDateMarker =
    /\b(?:n\.?\s*d\.?|u\.?\s*å\.?|in\s+press|forthcoming|personal\s+communication)\b/i.test(
      inner
    );

  if (hasYear || hasNoDateMarker) {
    // Pure year(s) + optional page locator: "(2020)", "(2019, 2021)", "(2020, p. 14)"
    if (
      /^(?:(?:ca\.?|circa|see|cf\.?|se|jfr)\s+)?(?:1[5-9]\d{2}|20\d{2})[a-z]?(?:\/\d{2,4})?(?:\s*[,;:]\s*(?:(?:(?:p|pp|s|ss|sid|pág|pag|ch|chap|kap|sec|para|¶|§+)\.?\s*)?\d+(?:\s*[–—-]\s*\d+)?(?:\s*ff?\.?)?|(?:1[5-9]\d{2}|20\d{2})[a-z]?|[a-z]))*$/i.test(
        inner
      )
    ) {
      return true;
    }

    const hasCapitalizedAuthorOrOrg = /[\p{Lu}][\p{L}'’.\-]{1,}/u.test(inner);
    const wordCount = inner.split(/\s+/).length;

    if (hasCapitalizedAuthorOrOrg && wordCount <= 22) {
      const hasCitationStructure =
        // Comma/semicolon before year/no-date: "(Smith, 2020)", "(World Health Organization [WHO], 2020)"
        /[,;]\s*(?:(?:ca\.?\s*)?(?:1[5-9]\d{2}|20\d{2})|n\.?\s*d\.?|u\.?\s*å\.?|in\s+press|forthcoming|personal\s+communication)/i.test(
          inner
        ) ||
        // Space-separated Author Year (Chicago/Harvard): "(Smith 2020)", "(Smith 2020: 45–48)", "(Smith & Jones 2020, ch. 3)"
        /[\p{Lu}][\p{L}'’.\-\]]+\s+(?:1[5-9]\d{2}|20\d{2})[a-z]?(?:\/\d{2,4})?(?:\s*[,:;]\s*(?:(?:(?:p|pp|s|ss|sid|pág|pag|ch|chap|kap|cap|sec|para|¶|§+)\.?\s*)?\d+(?:\s*[–—-]\s*\d+)?(?:\s*ff?\.?)?|[a-z](?:\s*,\s*[a-z])*|ff?\.?)|\s*$)/u.test(
          inner
        ) ||
        // Swedish / Nordic / International legislative & clinical standards
        /\b(?:SOU|Prop\.?|SFS|Ds|NJA|HFD|COM|ISO|DSM|ICD)\b/i.test(inner);

      if (hasCitationStructure) {
        return true;
      }
    }
  }

  // MLA author + page locator without year: "(Smith 45)", "(García-López & Pérez 12–15)", "(Karlsson, s. 24)"
  if (
    /^(?:(?:see(?:\s+also)?|cf\.?|e\.g\.?,?|se|jfr)\s+)?(?:(?:van|von|de|del|la|le|di|da)\s+)?[\p{Lu}][\p{Ll}'’-]+(?:\s+(?:and|&|och|y|e)\s+(?:(?:van|von|de|del|la|le|di|da)\s+)?[\p{Lu}][\p{Ll}'’-]+)?(?:,?\s+(?:p\.|pp\.|s\.|ss\.|sid\.|pág\.|pag\.|§+))?\s+\d+(?:\s*[–—-]\s*\d+)?(?:\s*ff?\.?)?$/u.test(
      inner
    )
  ) {
    return true;
  }

  return false;
}

/**
 * Determines whether a parenthetical `(...)` or bracketed `[...]` segment is a PURE academic
 * source citation (APA 7, Chicago author-date, Harvard, MLA, IEEE, Vancouver, SFS/SOU, DOI/URL, etc.)
 * rather than normal parenthetical text or a mixed quote+citation.
 */
export function isAcademicCitationSegment(rawSegment: string): boolean {
  const trimmed = (rawSegment || '').trim();
  if (trimmed.length < 3) return false;

  const isBracket = trimmed.startsWith('[') && trimmed.endsWith(']');
  const isParen = trimmed.startsWith('(') && trimmed.endsWith(')');
  if (!isBracket && !isParen) return false;

  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return false;

  if (URL_OR_DOI_CITATION_RE.test(inner)) {
    return true;
  }

  if (
    /^(?:fig(?:ure|ur|\.)?|tab(?:le|ell|la|ella|\.)?|eq(?:uation|\.)?|ekv(?:ation|\.)?|ch(?:ap(?:ter)?|\.)?|kap(?:itel|\.)?|sec(?:tion|\.)?|avsnitt)\b/i.test(
      inner
    )
  ) {
    return false;
  }

  if (isBracket) {
    // IEEE / Vancouver numeric or supplement lists: "[1, 2, 5-8]", "[e.g., 1–4]", "[ref. 12]", "[S1, S2]", "[1a–1c]"
    if (
      /^(?:(?:see(?:\s+also)?|cf\.?|e\.g\.?,?|ref\.?|refs\.?|se|jfr)\s+)?[A-Za-z]?\d+[a-z]?(?:\s*[,;–—-]\s*[A-Za-z]?\d+[a-z]?)*$/i.test(
        inner
      )
    ) {
      return true;
    }
    if (
      /\b(?:1[5-9]\d{2}|20\d{2})[a-z]?\b/.test(inner) ||
      /\bet\s+al\.?\b|\bm\.?\s*fl\.?\b/i.test(inner) ||
      /^[\p{Lu}][\p{L}-]{1,22}\d{2,4}[a-z]?$/u.test(inner)
    ) {
      return !containsProseClauseBeforeCitation(inner);
    }
    if (inner.includes(';')) {
      const clauses = inner
        .split(';')
        .map((c) => c.trim())
        .filter(Boolean);
      if (
        clauses.length >= 2 &&
        clauses.every((c) => isSingleParentheticalCitationClause(c))
      ) {
        return true;
      }
    }
    return false;
  }

  // Semicolon-separated multi-citation lists of ANY length:
  // e.g. "(Smith, 2018; Jones & Lee, 2019; Karlsson et al., 2020; WHO, 2021; Anderson, 2022)"
  if (inner.includes(';') && !containsQuotedPhrase(inner)) {
    const clauses = inner
      .split(';')
      .map((c) => c.trim())
      .filter(Boolean);
    if (
      clauses.length >= 2 &&
      clauses.every((c) => isSingleParentheticalCitationClause(c))
    ) {
      return true;
    }
  }

  return isSingleParentheticalCitationClause(inner);
}

/**
 * Extracts sub-intervals to skip inside a MIXED parenthetical/bracketed segment
 * (e.g. preserving quotes while skipping trailing/leading Author-Year citations).
 */
function extractPartialCitationIntervals(
  segment: string,
  segOffset: number
): { start: number; end: number }[] {
  const results: { start: number; end: number }[] = [];
  if (segment.length < 6) return results;

  const openChar = segment[0];
  const closeChar = segment[segment.length - 1];
  if (
    !(openChar === '(' && closeChar === ')') &&
    !(openChar === '[' && closeChar === ']')
  ) {
    return results;
  }

  const inner = segment.slice(1, -1);

  const afterQuoteRe =
    /["”»']\s*(?:[,;:]\s*)?(?:([—–-])\s*)?([^"“”«»()\[\]]{3,85})$/;
  const quoteMatch = afterQuoteRe.exec(inner);
  if (quoteMatch) {
    const dashPart = quoteMatch[1] || '';
    const candidateTail = quoteMatch[2].trim();
    if (candidateTail && isAcademicCitationSegment(`(${candidateTail})`)) {
      const tailIndexInInner = dashPart
        ? inner.lastIndexOf(dashPart, inner.length - candidateTail.length)
        : inner.lastIndexOf(candidateTail);
      if (tailIndexInInner > 0) {
        results.push({
          start: segOffset + 1 + tailIndexInInner,
          end: segOffset + segment.length,
        });
        return results;
      }
    }
  }

  const beforeQuoteRe = /^([^"“”«»()\[\]]{3,80}?)\s*[,:;—–-]?\s*(?=["“«])/;
  const leadMatch = beforeQuoteRe.exec(inner);
  if (leadMatch) {
    const candidateLead = leadMatch[1].trim();
    if (candidateLead && isAcademicCitationSegment(`(${candidateLead})`)) {
      const quoteStartInInner = leadMatch[0].length;
      results.push({
        start: segOffset,
        end: segOffset + 1 + quoteStartInInner,
      });
      return results;
    }
  }

  const sepRe = /(?:;|[—–]|,)\s+/g;
  let sepMatch: RegExpExecArray | null;
  while ((sepMatch = sepRe.exec(inner)) !== null) {
    const sepChar = sepMatch[0].trim();
    const beforeSep = inner.slice(0, sepMatch.index).trim();
    const afterSep = inner.slice(sepMatch.index + sepMatch[0].length).trim();

    if (!beforeSep || !afterSep || beforeSep.split(/\s+/).length < 2) {
      continue;
    }

    if (
      /\b(?:by|to|with|from|in|of|for|see|cf|av|enligt|hos|från|se|jfr)\.?$/i.test(
        beforeSep
      )
    ) {
      continue;
    }

    if (
      isAcademicCitationSegment(`(${afterSep})`) &&
      !/^(?:p|pp|s|ss|sid|para|¶)\.?\s*\d+/i.test(afterSep)
    ) {
      const skipStartInInner =
        sepChar === '—' || sepChar === '–'
          ? sepMatch.index
          : sepMatch.index + sepMatch[0].length;
      results.push({
        start: segOffset + 1 + skipStartInInner,
        end: segOffset + segment.length,
      });
      return results;
    }
  }

  return results;
}

function findAllCitationIntervals(
  text: string
): { start: number; end: number }[] {
  const intervals: { start: number; end: number }[] = [];
  const stack: { char: '(' | '['; idx: number }[] = [];
  const spans: { start: number; end: number; depth: number }[] = [];

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '(' || ch === '[') {
      stack.push({ char: ch, idx: i });
    } else if (ch === ')' || ch === ']') {
      const expected = ch === ')' ? '(' : '[';
      for (let s = stack.length - 1; s >= 0; s--) {
        if (stack[s].char === expected) {
          const popped = stack.splice(s, 1)[0];
          spans.push({
            start: popped.idx,
            end: i + 1,
            depth: stack.length,
          });
          break;
        }
      }
    }
  }

  spans.sort((a, b) => a.start - b.start || b.end - a.end);

  for (const sp of spans) {
    const alreadyCovered = intervals.some(
      (iv) => sp.start >= iv.start && sp.end <= iv.end
    );
    if (alreadyCovered) continue;

    const candidate = text.slice(sp.start, sp.end);
    if (isAcademicCitationSegment(candidate)) {
      intervals.push({ start: sp.start, end: sp.end });
    } else if (sp.depth === 0) {
      const partials = extractPartialCitationIntervals(candidate, sp.start);
      for (const p of partials) {
        intervals.push(p);
      }
    }
  }

  return intervals;
}

/**
 * Identifies which tokens in sourceText belong to academic citations (APA7, Chicago, MLA, Harvard, Vancouver/IEEE)
 * so that TTS can skip reading them while keeping word-by-word highlighting in 1-to-1 sync.
 */
export function getSkippedCitationTokenMask(sourceText: string): boolean[] {
  const trimmed = (sourceText || '').trim();
  const tokens = tokenizeParagraphWords(trimmed);
  if (tokens.length === 0) return [];

  const intervals = findAllCitationIntervals(trimmed);
  const mask: boolean[] = new Array(tokens.length).fill(false);
  let cursor = 0;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const tokStart = trimmed.indexOf(tok, cursor);
    const tokEnd =
      tokStart !== -1 ? tokStart + tok.length : cursor + tok.length;
    if (tokStart !== -1) {
      cursor = tokEnd;

      // Standalone Unicode superscript footnote/reference token (e.g. "¹⁻³" or "¹˒²")
      if (STANDALONE_SUPERSCRIPT_CITATION_RE.test(tok)) {
        mask[i] = true;
        continue;
      }

      if (intervals.length > 0) {
        const overlapping = intervals.filter(
          (iv) => tokStart < iv.end && tokEnd > iv.start
        );
        if (overlapping.length > 0) {
          // Only mask the entire token when NO speakable word characters sit outside the citation interval
          // (prevents dropping the host word in glued forms like `hemoglobin[1,2].`).
          let outsideText = '';
          let pos = tokStart;
          const sortedOv = [...overlapping].sort((a, b) => a.start - b.start);
          for (const iv of sortedOv) {
            if (iv.start > pos) {
              outsideText += trimmed.slice(pos, Math.min(tokEnd, iv.start));
            }
            pos = Math.max(pos, Math.min(tokEnd, iv.end));
          }
          if (pos < tokEnd) {
            outsideText += trimmed.slice(pos, tokEnd);
          }
          if (!/[\p{L}\p{N}]/u.test(outsideText)) {
            mask[i] = true;
          }
        }
      }
    }
  }

  if (mask.every(Boolean)) {
    return new Array(tokens.length).fill(false);
  }

  return mask;
}

/**
 * Strips inline citations glued directly onto a spoken word without a space
 * (e.g. `hemoglobin[1,2].` -> `hemoglobin.`, `tissues¹⁻³.` -> `tissues.`)
 * while preserving scientific powers/units like `cm²`, `m³`, `10⁻³`, and `x²`.
 */
function stripAttachedInlineCitationFromToken(token: string): string {
  let out = token;

  // 1. Strip glued bracketed numeric/BibTeX citations like `hemoglobin[1,2].` or `cells[14],`
  out = out.replace(/\[([^\[\]]+)\]/g, (fullMatch) =>
    isAcademicCitationSegment(fullMatch) ? '' : fullMatch
  );

  // 2. Strip glued parenthetical citations like `tissues(2020).` or `cells(1,2)`
  out = out.replace(/\(([^()]+)\)/g, (fullMatch) =>
    isAcademicCitationSegment(fullMatch) ? '' : fullMatch
  );

  // 3. Strip trailing Unicode superscript footnote numbers attached to words (>= 3 letters)
  // or after closing punctuation (`results.¹⁻³` -> `results.`, `hemoglobin²` -> `hemoglobin`)
  out = out.replace(
    /^([\p{L}'’-]{3,}[.,;:!?”"'»]*|[.,;:!?”"'»]*[\p{L}\p{N}'’-]+[.,;:!?”"'»]+)[⁰¹²³⁴⁵⁶⁷⁸⁹]+(?:[˒,–—⁻-][⁰¹²³⁴⁵⁶⁷⁸⁹]+)*([.,;:!?”"'»]*)$/u,
    '$1$2'
  );

  return out.trim() ? out : token;
}

/**
 * Builds the spoken token mask combining skipped academic citations (when enabled)
 * and standalone decorative list bullets (`•`, `▪`, `▸`) so TTS never reads "bullet" aloud.
 */
function computeSilentSkippedMask(
  sourceText: string,
  allTokens: string[],
  skipCitations: boolean
): boolean[] {
  const citationMask = skipCitations
    ? getSkippedCitationTokenMask(sourceText)
    : new Array(allTokens.length).fill(false);

  const combined = citationMask.map(
    (isCit, idx) => isCit || isDecorativeBulletToken(allTokens[idx])
  );

  if (combined.every(Boolean)) {
    return new Array(allTokens.length).fill(false);
  }
  return combined;
}

/**
 * Builds the spoken tokens sent to the TTS engine while maintaining strict 1-to-1
 * correspondence with all non-masked source tokens.
 */
function buildSpokenTokensForTts(
  allTokens: string[],
  skipMask: boolean[],
  skipCitations: boolean = true,
  sourceText?: string
): string[] {
  const trimmedSource = sourceText ? sourceText.trim() : '';
  const citationIntervals =
    skipCitations && trimmedSource
      ? findAllCitationIntervals(trimmedSource)
      : [];

  const spoken: string[] = [];
  let cursor = 0;

  for (let i = 0; i < allTokens.length; i++) {
    const rawTok = allTokens[i];
    let tokStart = -1;
    let tokEnd = -1;
    if (trimmedSource) {
      tokStart = trimmedSource.indexOf(rawTok, cursor);
      if (tokStart !== -1) {
        tokEnd = tokStart + rawTok.length;
        cursor = tokEnd;
      }
    }

    if (!skipMask[i]) {
      let cleanedRaw = rawTok;
      if (
        skipCitations &&
        tokStart !== -1 &&
        citationIntervals.length > 0
      ) {
        const overlapping = citationIntervals.filter(
          (iv) => tokStart < iv.end && tokEnd > iv.start
        );
        if (overlapping.length > 0) {
          let outsideText = '';
          let pos = tokStart;
          const sortedOv = [...overlapping].sort((a, b) => a.start - b.start);
          for (const iv of sortedOv) {
            if (iv.start > pos) {
              outsideText += trimmedSource.slice(pos, Math.min(tokEnd, iv.start));
            }
            pos = Math.max(pos, Math.min(tokEnd, iv.end));
          }
          if (pos < tokEnd) {
            outsideText += trimmedSource.slice(pos, tokEnd);
          }
          if (/[\p{L}\p{N}]/u.test(outsideText)) {
            cleanedRaw = outsideText;
          }
        }
      }

      let tok = normalizeTokenForSpeech(
        skipCitations
          ? stripAttachedInlineCitationFromToken(cleanedRaw)
          : cleanedRaw
      );
      if (tok.startsWith('(') && !tok.includes(')')) {
        let hasClosingBeforeSkip = false;
        for (let j = i + 1; j < allTokens.length; j++) {
          if (skipMask[j]) break;
          if (allTokens[j].includes(')')) {
            hasClosingBeforeSkip = true;
            break;
          }
        }
        if (!hasClosingBeforeSkip && tok.length > 1) {
          tok = tok.slice(1);
        }
      }
      if (tok.includes(')') && !tok.includes('(')) {
        let hasOpeningBefore = false;
        for (let j = i - 1; j >= 0; j--) {
          if (skipMask[j]) break;
          if (allTokens[j].includes('(')) {
            hasOpeningBefore = true;
            break;
          }
        }
        if (!hasOpeningBefore) {
          const stripped = tok.replace(/\)(?=[.,!?;:]*$)/, '');
          if (stripped.length > 0) {
            tok = stripped;
          }
        }
      }
      spoken.push(tok);
    } else {
      // Preserve natural sentence/clause punctuation after a skipped parenthetical/bracketed/superscript citation
      const trailingMatch = rawTok.match(
        /(?:[\])}]|[⁰¹²³⁴⁵⁶⁷⁸⁹])([.,!?;:]+)$/
      );
      if (trailingMatch && spoken.length > 0) {
        const punct = trailingMatch[1];
        const prev = spoken[spoken.length - 1];
        if (/,([”"'»])$/.test(prev)) {
          spoken[spoken.length - 1] = prev.replace(/,([”"'»])$/, `${punct}$1`);
        } else if (!/[.,!?;:][”"'»]?$/.test(prev)) {
          spoken[spoken.length - 1] = prev + punct;
        }
      }
    }
  }
  return spoken;
}

/**
 * Returns the exact spoken text sent to the TTS engine after applying
 * citation skipping and decorative-bullet filtering.
 */
export function getSpokenTextWithCitationFilter(
  text: string,
  skipCitations: boolean = true
): string {
  const allTokens = tokenizeParagraphWords(text);
  if (allTokens.length === 0) return '';
  const skipMask = computeSilentSkippedMask(text, allTokens, skipCitations);
  const filteredTokens = buildSpokenTokensForTts(
    allTokens,
    skipMask,
    skipCitations,
    text
  );
  return filteredTokens.join(' ').trim();
}

/**
 * Returns true if `text` contains at least one actually speakable letter/number token
 * after applying citation skipping and decorative-bullet filtering.
 * Prevents the TTS engine from stalling or failing on horizontal rules, bullets, or pure citations.
 */
export function hasSpeakableSpeechText(
  text: string,
  skipCitations: boolean = true
): boolean {
  const trimmed = String(text || '').trim();
  if (!trimmed) return false;
  const allTokens = tokenizeParagraphWords(trimmed);
  if (allTokens.length === 0) return false;
  const skipMask = computeSilentSkippedMask(trimmed, allTokens, skipCitations);
  const spokenTokens = buildSpokenTokensForTts(
    allTokens,
    skipMask,
    skipCitations,
    trimmed
  );
  return spokenTokens.some(
    (tok) => !isDecorativeBulletToken(tok) && /[\p{L}\p{N}]/u.test(tok)
  );
}

function base64DataUrlToBlobUrl(dataUrl: string): string | null {
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return null;
  }
  try {
    const commaIdx = dataUrl.indexOf(',');
    const b64 = commaIdx !== -1 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    const blob = new Blob([bytes], { type: 'audio/mpeg' });
    return URL.createObjectURL(blob);
  } catch {
    return null;
  }
}

export class NeuralTTSEngine {
  private audioElement: HTMLAudioElement | null = null;
  private persistentAudio: HTMLAudioElement | null = null;
  private audioLeveler = new BroadcastAudioLeveler();
  private activeHighlightEls: HTMLElement[] = [];
  private hasPrimedAudio: boolean = false;
  private audioListenersAbort: AbortController | null = null;
  private rafId: number | null = null;
  private watchdogTimer: ReturnType<typeof setInterval> | null = null;
  private sessionCounter: number = 0;
  private rateUpdateCounter: number = 0;
  private rateDebounceTimer: ReturnType<typeof setTimeout> | null = null;

  private lastRawAudioTimeSec: number = -1;
  private lastPerfNowMs: number = 0;
  private seekFloorMergedIdx: number = -1;
  private seekFloorUntilPerfMs: number = 0;
  private acousticLatencyMs: number = DEFAULT_ACOUSTIC_LATENCY_MS;
  private hasProbedAudioLatency: boolean = false;

  private activeUnitId: string | null = null;
  private activeSegments: SpeechSegment[] | null = null;
  private activeMergedWordIndex: number = -1;
  private activeSuppressTrailingBreath: boolean = false;
  private activeParagraphText: string = '';
  private activeIsHeading: boolean = false;
  private activeHasExactBoundaries: boolean = false;
  private activeEngine: 'edge' | 'native' | 'fallback' = 'edge';
  private activeEarlyEndCallback: (() => void) | null = null;
  private activeCacheKey: string | null = null;
  private consecutiveFailureCount: number = 0;
  private errorSeq: number = 0;
  private hasNotifiedNativeFallback: boolean = false;
  private remoteServerState: 'unknown' | 'waking' | 'ready' = 'unknown';
  private remoteWakeupInFlight: boolean = false;
  private remoteWakeupRetryTimer: ReturnType<typeof setTimeout> | null = null;
  private remoteWakeupAbortController: AbortController | null = null;
  private remoteOnlineHandler: (() => void) | null = null;
  private nativeRemoteSynthesisTimeoutMs: number = 8_000;
  private remoteHealthProbeTimeoutMs: number = 65_000;
  private remoteWakeupRetryDelayMs: number = 4_000;
  private lastLookaheadArgs: {
    texts: string[];
    rate: number;
    lang: SupportedDocLang;
    voice?: SupportedNeuralVoice;
  } | null = null;

  private synthesisCache = new Map<string, CachedSynthesisEntry>();
  private inFlightHighSynthesis = new Map<
    string,
    Promise<CachedSynthesisEntry>
  >();
  private inFlightLowSynthesis = new Map<
    string,
    Promise<CachedSynthesisEntry>
  >();
  private readonly maxSynthesisCacheEntries: number = 300;
  private baseSynthesisRate: number = 1.0;
  private foregroundAbortController: AbortController | null = null;
  private hotSwapAbortController: AbortController | null = null;
  private prefetchAbortController: AbortController | null = null;
  private prefetchCacheKey: string | null = null;
  private prefetchTimer: ReturnType<typeof setTimeout> | null = null;
  private prefetchGeneration: number = 0;
  private lastPrewarmSignature: string | null = null;
  private prewarmAbortController: AbortController | null = null;
  private prewarmClientTimer: ReturnType<typeof setTimeout> | null = null;
  private prewarmClientAbortController: AbortController | null = null;
  private activeNativeSpeech: {
    session: number;
    paragraphId: string;
    cancel: () => void;
  } | null = null;
  private activeBrowserFallback: {
    session: number;
    paragraphId: string;
    cancel: () => void;
    pause: () => void;
    resume: () => void;
  } | null = null;
  private preferredVoiceByLang: Partial<
    Record<SupportedDocLang, SupportedNeuralVoice>
  > = {};

  constructor() {
    this.loadPreferredVoices();
  }

  private loadPreferredVoices() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const raw = window.localStorage.getItem(VOICE_PREFS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, string>;
      (['en-US', 'sv-SE', 'it-IT', 'es-ES'] as SupportedDocLang[]).forEach(
        (lang) => {
          const saved = parsed?.[lang];
          if (saved && isVoiceValidForLang(saved, lang)) {
            this.preferredVoiceByLang[lang] = saved;
          }
        }
      );
      const initialVoice = this.resolvePreferredVoice(this.state.lang);
      this.state.voice = initialVoice;
    } catch {
      // Ignore storage read errors
    }
  }

  private savePreferredVoices() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(
        VOICE_PREFS_STORAGE_KEY,
        JSON.stringify(this.preferredVoiceByLang)
      );
    } catch {
      // Ignore storage write errors
    }
  }

  private resolvePreferredVoice(lang: SupportedDocLang): SupportedNeuralVoice {
    const safeLang = normalizeDocLang(lang);
    const saved = this.preferredVoiceByLang[safeLang];
    if (saved && isVoiceValidForLang(saved, safeLang)) {
      return saved;
    }
    return getVoiceForLang(safeLang);
  }

  private cancelPendingPrefetch(preserveCacheKey?: string) {
    this.prefetchGeneration++;
    if (this.prefetchTimer !== null) {
      clearTimeout(this.prefetchTimer);
      this.prefetchTimer = null;
    }
    if (
      preserveCacheKey &&
      this.prefetchCacheKey &&
      this.prefetchCacheKey === preserveCacheKey
    ) {
      // Let the already-running prefetch for the exact paragraph we are about to speak
      // finish cleanly so foreground playback can adopt it instead of aborting it.
      this.prefetchAbortController = null;
      this.prefetchCacheKey = null;
      return;
    }
    if (this.prefetchCacheKey) {
      // Synchronously remove from inFlightLowSynthesis BEFORE aborting so no
      // foreground request can ever attach to an about-to-reject prefetch promise.
      this.inFlightLowSynthesis.delete(this.prefetchCacheKey);
      this.prefetchCacheKey = null;
    }
    if (this.prefetchAbortController) {
      this.prefetchAbortController.abort();
      this.prefetchAbortController = null;
    }
  }

  private state: ActiveSpeechState = {
    isPlaying: false,
    isPaused: false,
    isSynthesizing: false,
    isUpdatingRate: false,
    paragraphId: null,
    wordIndex: -1,
    totalWords: 0,
    currentWordText: '',
    currentTimeMs: 0,
    syncBufferMs: DEFAULT_SYNC_BUFFER_MS,
    words: [],
    rate: 1.0,
    edgeRateParam: '+0%',
    lang: 'en-US',
    voice: 'en-US-JennyNeural',
    skipCitations: true,
    lastError: null,
  };

  private listener: SpeechStateCallback | null = null;
  private onParagraphFinished: ((paragraphId: string) => void) | null = null;

  private probeHardwareAudioLatency() {
    if (this.hasProbedAudioLatency || typeof window === 'undefined') return;
    const estMs = this.audioLeveler.getEstimatedOutputLatencyMs();
    if (estMs !== null) {
      this.hasProbedAudioLatency = true;
      this.acousticLatencyMs = estMs;
    }
  }

  private setSynthesisCacheEntry(key: string, entry: CachedSynthesisEntry) {
    const existing = this.synthesisCache.get(key);
    if (existing) {
      if (existing.blobUrl && existing.blobUrl !== entry.blobUrl) {
        try {
          URL.revokeObjectURL(existing.blobUrl);
        } catch {}
      }
      this.synthesisCache.delete(key);
    } else if (this.synthesisCache.size >= this.maxSynthesisCacheEntries) {
      const oldestKey = this.synthesisCache.keys().next().value;
      if (oldestKey !== undefined) {
        const evicted = this.synthesisCache.get(oldestKey);
        if (evicted?.blobUrl) {
          try {
            URL.revokeObjectURL(evicted.blobUrl);
          } catch {}
        }
        this.synthesisCache.delete(oldestKey);
      }
    }
    this.synthesisCache.set(key, entry);
  }

  public getState(): ActiveSpeechState {
    return {
      ...this.state,
      words: [...this.state.words],
    };
  }

  public getCurrentWordText(): string {
    return this.state.currentWordText;
  }

  public subscribe(cb: SpeechStateCallback) {
    this.listener = cb;
    cb(this.getState());
  }

  private emit() {
    if (this.listener) {
      this.listener({
        ...this.state,
      });
    }
  }

  private reportSpeechError(message: string) {
    const clean = String(message || '').trim();
    if (!clean) return;
    this.errorSeq += 1;
    this.state.lastError = { message: clean, seq: this.errorSeq };
    this.emit();
  }

  public formatEdgeRate(rate: number): string {
    const clamped = Math.max(
      0.5,
      Math.min(2.0, Number.isFinite(rate) ? rate : 1.0)
    );
    const deltaPercent = Math.round((clamped - 1.0) * 100);
    return deltaPercent >= 0 ? `+${deltaPercent}%` : `${deltaPercent}%`;
  }

  /**
   * Aligns raw synthesizer word timings 1-to-1 onto every DOM word token (`allSourceTokens`),
   * inserting 0ms entries for skipped citations and decorative bullets so `#tts-word-${paraId}-${i}`
   * never drifts by even a single word.
   *
   * Note: When `hasExactBoundaries` is true (Microsoft Edge Neural WordBoundary events),
   * timestamps are already hardware-exact PCM offsets and MUST NOT be scaled by `audio.duration`
   * (which includes ~750ms of trailing MP3 silence).
   */
  private calibrateWordBoundaries(
    rawWords: SynthesizedWordTiming[],
    sourceText: string,
    hasExactBoundaries: boolean,
    actualAudioDurationMs?: number
  ): SynthesizedWordTiming[] {
    const allSourceTokens = tokenizeParagraphWords(sourceText);
    if (allSourceTokens.length === 0) return [];

    const skipMask = computeSilentSkippedMask(
      sourceText,
      allSourceTokens,
      this.state.skipCitations
    );
    const hasSkippedTokens = skipMask.some(Boolean);
    const spokenSourceTokens = allSourceTokens.filter(
      (_, idx) => !skipMask[idx]
    );

    const alignedSpoken = alignWordBoundariesToTokens(
      spokenSourceTokens,
      rawWords
    ).map((w) => ({
      text: w.text,
      start: w.start,
      end: w.end,
    }));

    // Only clamp/scale fallback non-exact timings if they exceed actual decoded MP3 duration
    if (
      !hasExactBoundaries &&
      actualAudioDurationMs &&
      Number.isFinite(actualAudioDurationMs) &&
      actualAudioDurationMs > 120 &&
      alignedSpoken.length > 0
    ) {
      const lastEnd = alignedSpoken[alignedSpoken.length - 1].end;
      const usableDuration = Math.max(80, actualAudioDurationMs - 40);
      if (lastEnd > 0) {
        const ratio = usableDuration / lastEnd;
        if (Number.isFinite(ratio) && (ratio < 0.96 || ratio > 1.06)) {
          for (let i = 0; i < alignedSpoken.length; i++) {
            alignedSpoken[i].start =
              Math.round(alignedSpoken[i].start * ratio * 100) / 100;
            alignedSpoken[i].end =
              Math.round(alignedSpoken[i].end * ratio * 100) / 100;
          }
        }
      }
    }

    if (!hasSkippedTokens) {
      return alignedSpoken;
    }

    // Re-expand 1:1 to `allSourceTokens` by inserting 0ms entries for skipped citations/bullets
    const expanded: SynthesizedWordTiming[] = new Array(allSourceTokens.length);
    let spokenCursor = 0;
    for (let i = 0; i < allSourceTokens.length; i++) {
      if (!skipMask[i] && spokenCursor < alignedSpoken.length) {
        const item = alignedSpoken[spokenCursor++];
        expanded[i] = {
          text: allSourceTokens[i],
          start: item.start,
          end: item.end,
        };
      } else {
        const anchorMs = i > 0 ? expanded[i - 1].end : 0;
        expanded[i] = {
          text: allSourceTokens[i],
          start: anchorMs,
          end: anchorMs,
        };
      }
    }

    return expanded;
  }

  /**
   * Computes sub-millisecond acoustic playhead position by combining `audio.currentTime`
   * with high-refresh frame interpolation and hardware output latency compensation.
   */
  private getHighPrecisionTimeMs(audio: HTMLAudioElement): number {
    const rawSec = Number.isFinite(audio.currentTime) ? audio.currentTime : 0;
    const nowPerf =
      typeof performance !== 'undefined' ? performance.now() : Date.now();

    if (rawSec !== this.lastRawAudioTimeSec) {
      this.lastRawAudioTimeSec = rawSec;
      this.lastPerfNowMs = nowPerf;
    }

    const playbackRate = Number.isFinite(audio.playbackRate)
      ? audio.playbackRate
      : 1.0;

    // Smoothly interpolate between browser media clock ticks (~15–45ms) without overshooting
    const isActivelyAdvancing = !audio.paused && audio.readyState >= 2;
    const elapsedSinceAudioTickMs =
      rawSec > 0 && isActivelyAdvancing
        ? Math.max(0, Math.min(45, (nowPerf - this.lastPerfNowMs) * playbackRate))
        : 0;

    const latencyCompensationMs =
      (this.state.syncBufferMs - this.acousticLatencyMs) * playbackRate;

    const rawInterpolatedMs =
      rawSec * 1000 + elapsedSinceAudioTickMs + latencyCompensationMs;
    const maxMediaMs =
      Number.isFinite(audio.duration) && audio.duration > 0
        ? audio.duration * 1000
        : Infinity;

    return Math.max(0, Math.min(maxMediaMs, rawInterpolatedMs));
  }

  /**
   * Binary-searches the exact spoken word matching `timeMs` without premature jumping.
   */
  private findMatchingWordIndex(
    words: SynthesizedWordTiming[],
    timeMs: number
  ): number {
    if (!Array.isArray(words) || words.length === 0 || !Number.isFinite(timeMs)) {
      return -1;
    }
    const n = words.length;

    // Locate first and last actually spoken words (`end > start`)
    let firstSpokenIdx = 0;
    while (
      firstSpokenIdx < n &&
      words[firstSpokenIdx].end <= words[firstSpokenIdx].start
    ) {
      firstSpokenIdx++;
    }
    if (firstSpokenIdx >= n) return -1;

    let lastSpokenIdx = n - 1;
    while (
      lastSpokenIdx > firstSpokenIdx &&
      words[lastSpokenIdx].end <= words[lastSpokenIdx].start
    ) {
      lastSpokenIdx--;
    }

    const firstSpoken = words[firstSpokenIdx];
    const lastSpoken = words[lastSpokenIdx];

    if (timeMs < firstSpoken.start) {
      return timeMs >= Math.max(0, firstSpoken.start - 10) ? firstSpokenIdx : -1;
    }

    if (timeMs > lastSpoken.end) {
      return timeMs <= lastSpoken.end + RING_OUT_AFTER_PAUSE_MS
        ? lastSpokenIdx
        : -1;
    }

    // Binary search for rightmost word with `start <= timeMs`
    let low = firstSpokenIdx;
    let high = lastSpokenIdx;
    let candidate = firstSpokenIdx;

    while (low <= high) {
      const mid = (low + high) >>> 1;
      if (words[mid].start <= timeMs) {
        candidate = mid;
        low = mid + 1;
      } else {
        high = mid - 1;
      }
    }

    // Step off any 0ms skipped citation/punctuation token onto the active spoken word
    if (words[candidate].end <= words[candidate].start) {
      let nextSpoken = candidate + 1;
      while (
        nextSpoken <= lastSpokenIdx &&
        words[nextSpoken].end <= words[nextSpoken].start
      ) {
        nextSpoken++;
      }
      if (nextSpoken <= lastSpokenIdx && timeMs >= words[nextSpoken].start) {
        candidate = nextSpoken;
      } else {
        let prevSpoken = candidate - 1;
        while (
          prevSpoken >= firstSpokenIdx &&
          words[prevSpoken].end <= words[prevSpoken].start
        ) {
          prevSpoken--;
        }
        if (prevSpoken >= firstSpokenIdx) {
          candidate = prevSpoken;
        } else {
          return -1;
        }
      }
    }

    const curr = words[candidate];
    if (!curr || curr.end <= curr.start) return -1;

    // Directly inside `[curr.start, curr.end]`
    if (timeMs >= curr.start && timeMs <= curr.end) {
      return candidate;
    }

    // Between `curr.end` and `nextSpoken.start` (e.g. a comma/period breath pause)
    if (timeMs <= curr.end + RING_OUT_AFTER_PAUSE_MS) {
      return candidate;
    }

    return -1;
  }

  public clearAllDomHighlights() {
    if (this.activeHighlightEls.length > 0) {
      for (let i = 0; i < this.activeHighlightEls.length; i++) {
        this.activeHighlightEls[i].classList.remove('highlight-word');
      }
      this.activeHighlightEls.length = 0;
    }
    if (typeof document === 'undefined') return;
    const leftover = document.querySelectorAll('.highlight-word');
    if (leftover.length > 0) {
      leftover.forEach((el) => el.classList.remove('highlight-word'));
    }
  }

  /**
   * Re-applies the active word highlight class in the DOM (e.g., after a React page
   * re-render triggered by zoom or layout changes while playback is active).
   */
  public reapplyActiveHighlight(): void {
    if (!this.state.isPlaying || this.state.isPaused) return;
    if (!this.state.paragraphId || this.state.wordIndex < 0) return;
    this.applyDomHighlight(this.state.paragraphId, this.state.wordIndex);
  }

  public getActiveUnitId(): string | null {
    return this.activeUnitId;
  }

  public getActiveMergedWordIndex(): number {
    return this.activeMergedWordIndex;
  }

  private resolveVisualWordPosition(mergedIdx: number): {
    paragraphId: string | null;
    wordIndex: number;
  } {
    if (!this.activeSegments || this.activeSegments.length === 0) {
      return { paragraphId: this.activeUnitId, wordIndex: mergedIdx };
    }
    if (mergedIdx < 0) {
      return {
        paragraphId: this.activeSegments[0].paragraphId,
        wordIndex: mergedIdx,
      };
    }
    for (let i = 0; i < this.activeSegments.length; i++) {
      const seg = this.activeSegments[i];
      if (mergedIdx >= seg.startTokenIndex && mergedIdx < seg.endTokenIndex) {
        return {
          paragraphId: seg.paragraphId,
          wordIndex: mergedIdx - seg.startTokenIndex,
        };
      }
    }
    const lastSeg = this.activeSegments[this.activeSegments.length - 1];
    return {
      paragraphId: lastSeg.paragraphId,
      wordIndex: Math.max(0, Math.min(lastSeg.tokenCount - 1, mergedIdx - lastSeg.startTokenIndex)),
    };
  }

  /**
   * O(1) active-word DOM highlight swap using cached element references instead of
   * scanning the entire document with `querySelectorAll('.highlight-word')` on every word.
   */
  private applyDomHighlight(paragraphId: string | null, activeIdx: number) {
    if (typeof document === 'undefined') return;

    if (!paragraphId || activeIdx < 0) {
      for (let i = 0; i < this.activeHighlightEls.length; i++) {
        this.activeHighlightEls[i].classList.remove('highlight-word');
      }
      this.activeHighlightEls.length = 0;
      return;
    }

    const targetId = `tts-word-${paragraphId}-${activeIdx}`;
    const targetEl = document.getElementById(targetId);

    const nextEls: HTMLElement[] = [];
    if (targetEl) {
      nextEls.push(targetEl);
      if (targetEl.dataset.hasCont === 'true') {
        const contEls = document.querySelectorAll<HTMLElement>(
          `[data-cont-for="${targetId}"]`
        );
        contEls.forEach((contEl) => nextEls.push(contEl));
      }
    }

    // Remove class only from previously highlighted elements no longer active
    for (let i = 0; i < this.activeHighlightEls.length; i++) {
      const prevEl = this.activeHighlightEls[i];
      if (!nextEls.includes(prevEl)) {
        prevEl.classList.remove('highlight-word');
      }
    }

    for (let i = 0; i < nextEls.length; i++) {
      if (!nextEls[i].classList.contains('highlight-word')) {
        nextEls[i].classList.add('highlight-word');
      }
    }

    this.activeHighlightEls = nextEls;
  }

  private stopWatchdog() {
    if (this.watchdogTimer !== null) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  private stopAnimationFrame() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stopWatchdog();
  }

  private detachAudioListeners() {
    if (this.audioListenersAbort) {
      this.audioListenersAbort.abort();
      this.audioListenersAbort = null;
    }
  }

  private ensurePersistentAudio(): HTMLAudioElement | null {
    if (typeof Audio === 'undefined') return null;
    if (!this.persistentAudio) {
      const el = new Audio();
      el.preload = 'auto';
      el.crossOrigin = 'anonymous';
      el.setAttribute('playsinline', 'true');
      el.setAttribute('webkit-playsinline', 'true');
      el.volume = 1.0;
      this.persistentAudio = el;
    }
    return this.persistentAudio;
  }

  /**
   * Synchronously primes the persistent HTMLAudioElement inside a user gesture
   * so asynchronous network synthesis and automatic paragraph-to-paragraph transitions
   * never hit mobile/desktop autoplay restrictions (`NotAllowedError`).
   */
  private primePersistentAudioForGesture() {
    this.audioLeveler.resumeIfNeeded();
    if (this.hasPrimedAudio) return;
    const el = this.ensurePersistentAudio();
    if (!el) return;
    this.hasPrimedAudio = true;
    try {
      // 1-sample silent PCM WAV (45 bytes)
      el.muted = true;
      el.volume = 1.0;
      el.src =
        'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';
      const p = el.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          try {
            el.pause();
            el.muted = false;
            el.volume = 1.0;
          } catch {}
        }).catch(() => {
          el.muted = false;
          el.volume = 1.0;
          this.hasPrimedAudio = false;
        });
      } else {
        el.muted = false;
        el.volume = 1.0;
      }
    } catch {
      el.muted = false;
      el.volume = 1.0;
      this.hasPrimedAudio = false;
    }
  }

  private clearRateDebounce() {
    if (this.rateDebounceTimer !== null) {
      clearTimeout(this.rateDebounceTimer);
      this.rateDebounceTimer = null;
    }
    if (this.hotSwapAbortController) {
      this.hotSwapAbortController.abort();
      this.hotSwapAbortController = null;
    }
  }

  private buildCacheKey(
    text: string,
    voice: string,
    rateStr: string,
    skipCitations: boolean
  ): string {
    return `${voice}::${rateStr}::skip=${skipCitations}::${text}`;
  }

  private buildSpokenText(text: string, skipCitations: boolean): string {
    return getSpokenTextWithCitationFilter(text, skipCitations);
  }

  private cancelClientPrewarmPull() {
    if (this.prewarmClientTimer !== null) {
      clearTimeout(this.prewarmClientTimer);
      this.prewarmClientTimer = null;
    }
    if (this.prewarmClientAbortController) {
      this.prewarmClientAbortController.abort();
      this.prewarmClientAbortController = null;
    }
  }

  /**
   * Sends a non-blocking `GET /api/health` ping when running in the installed APK
   * with a remote voice server configured (e.g. Render free tier). Keeps retrying
   * in the background until the server wakes up, then automatically restores
   * studio Microsoft Edge voices from the next paragraph onward.
   * No-op in standard web/browser sessions or when no remote server URL is set.
   */
  public wakeUpRemoteVoiceServer(): void {
    if (!isNativeWithRemoteVoiceServer()) return;

    this.ensureRemoteOnlineListener();

    if (this.remoteServerState === 'ready' || this.remoteWakeupInFlight) {
      return;
    }

    if (isDeviceOffline()) {
      this.remoteServerState = 'waking';
      return;
    }

    this.clearRemoteWakeupRetryTimer();
    this.remoteWakeupInFlight = true;

    const controller = new AbortController();
    this.remoteWakeupAbortController = controller;
    const timeoutId = setTimeout(() => {
      controller.abort();
    }, this.remoteHealthProbeTimeoutMs);

    void fetch(resolveApiUrl('/api/health'), {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then((res) => {
        if (!res.ok) {
          throw new Error(`Health check returned HTTP ${res.status}`);
        }
        this.markRemoteServerReady();
      })
      .catch(() => {
        if (this.remoteWakeupAbortController !== controller) {
          return;
        }
        if (this.remoteServerState !== 'ready') {
          this.remoteServerState = 'waking';
          this.scheduleRemoteWakeupRetry();
        }
      })
      .finally(() => {
        clearTimeout(timeoutId);
        if (this.remoteWakeupAbortController === controller) {
          this.remoteWakeupAbortController = null;
        }
        this.remoteWakeupInFlight = false;
      });
  }

  private ensureRemoteOnlineListener(): void {
    if (this.remoteOnlineHandler || typeof window === 'undefined') return;
    const handler = () => {
      if (
        isNativeWithRemoteVoiceServer() &&
        this.remoteServerState !== 'ready'
      ) {
        this.wakeUpRemoteVoiceServer();
      }
    };
    this.remoteOnlineHandler = handler;
    window.addEventListener('online', handler);
  }

  private clearRemoteWakeupRetryTimer(): void {
    if (this.remoteWakeupRetryTimer !== null) {
      clearTimeout(this.remoteWakeupRetryTimer);
      this.remoteWakeupRetryTimer = null;
    }
  }

  private scheduleRemoteWakeupRetry(): void {
    if (!isNativeWithRemoteVoiceServer()) return;
    if (this.remoteServerState === 'ready') return;
    if (isDeviceOffline()) return;
    if (this.remoteWakeupRetryTimer !== null) return;

    this.remoteWakeupRetryTimer = setTimeout(() => {
      this.remoteWakeupRetryTimer = null;
      if (
        isNativeWithRemoteVoiceServer() &&
        this.remoteServerState !== 'ready' &&
        !isDeviceOffline()
      ) {
        this.wakeUpRemoteVoiceServer();
      }
    }, this.remoteWakeupRetryDelayMs);
  }

  private markRemoteServerReady(): void {
    const wasWaking = this.remoteServerState === 'waking';
    this.remoteServerState = 'ready';
    this.hasNotifiedNativeFallback = false;
    this.clearRemoteWakeupRetryTimer();
    if (this.remoteWakeupAbortController) {
      const activeProbe = this.remoteWakeupAbortController;
      this.remoteWakeupAbortController = null;
      this.remoteWakeupInFlight = false;
      activeProbe.abort();
    }

    // If we are mid-paragraph on the tablet fallback voice and know the upcoming
    // paragraphs, pre-synthesize the next paragraph right away in the user's chosen
    // studio Edge voice so the handover at the next paragraph boundary is instant.
    if (
      wasWaking &&
      this.state.isPlaying &&
      this.activeEngine === 'native' &&
      this.lastLookaheadArgs
    ) {
      const lookahead = this.lastLookaheadArgs;
      this.prefetchParagraphs(
        lookahead.texts,
        this.state.rate,
        this.state.lang,
        this.state.voice
      );
    }
  }

  public getRemoteServerStateForTest(): 'unknown' | 'waking' | 'ready' {
    return this.remoteServerState;
  }

  public configureRemoteServerTimingsForTest(options: {
    synthesisTimeoutMs?: number;
    healthProbeTimeoutMs?: number;
    retryDelayMs?: number;
  }): void {
    if (options.synthesisTimeoutMs !== undefined) {
      this.nativeRemoteSynthesisTimeoutMs = options.synthesisTimeoutMs;
    }
    if (options.healthProbeTimeoutMs !== undefined) {
      this.remoteHealthProbeTimeoutMs = options.healthProbeTimeoutMs;
    }
    if (options.retryDelayMs !== undefined) {
      this.remoteWakeupRetryDelayMs = options.retryDelayMs;
    }
  }

  public resetRemoteServerWakeupForTest(): void {
    this.clearRemoteWakeupRetryTimer();
    if (this.remoteWakeupAbortController) {
      this.remoteWakeupAbortController.abort();
      this.remoteWakeupAbortController = null;
    }
    if (this.remoteOnlineHandler && typeof window !== 'undefined') {
      window.removeEventListener('online', this.remoteOnlineHandler);
      this.remoteOnlineHandler = null;
    }
    this.remoteWakeupInFlight = false;
    this.remoteServerState = 'unknown';
    this.hasNotifiedNativeFallback = false;
    this.lastLookaheadArgs = null;
  }

  /**
   * Asks the local server to pre-warm the opened document's paragraphs in the
   * background using the exact citation-masked spoken text and voice/rate settings.
   * Once the server acknowledges (202), waits briefly (800ms) and gently pulls the
   * first 2 speakable paragraphs into the browser's synthesisCache at low priority
   * so clicking Read Page 1 starts in <50ms.
   */
  public prewarmDocumentOnServer(
    documentId: string,
    paragraphs: string[],
    rate: number = this.state.rate,
    lang: SupportedDocLang = this.state.lang,
    voiceOverride?: SupportedNeuralVoice
  ) {
    if (shouldUseNativeDeviceTts()) return;
    if (isNativeWithRemoteVoiceServer()) {
      if (isDeviceOffline() || this.remoteServerState !== 'ready') {
        this.wakeUpRemoteVoiceServer();
        return;
      }
    }
    if (!Array.isArray(paragraphs) || paragraphs.length === 0) return;

    const clampedRate =
      Math.round(Math.max(0.5, Math.min(2.0, rate)) * 100) / 100;
    const edgeRateStr = this.formatEdgeRate(clampedRate);
    const safeLang = normalizeDocLang(lang);
    const voice =
      voiceOverride && isVoiceValidForLang(voiceOverride, safeLang)
        ? voiceOverride
        : this.resolvePreferredVoice(safeLang);
    const skipCitations = this.state.skipCitations;

    const spokenParagraphs: string[] = [];
    const clientWarmRawCandidates: string[] = [];
    const seen = new Set<string>();
    for (const raw of paragraphs) {
      if (spokenParagraphs.length >= 250) break;
      const trimmed = String(raw || '').trim();
      if (!trimmed) continue;
      const spoken = this.buildSpokenText(trimmed, skipCitations);
      if (!spoken || !/[\p{L}\p{N}]/u.test(spoken)) continue;
      if (seen.has(spoken)) continue;
      seen.add(spoken);
      spokenParagraphs.push(spoken);
      if (clientWarmRawCandidates.length < 2) {
        clientWarmRawCandidates.push(trimmed);
      }
    }

    if (spokenParagraphs.length === 0) return;

    const signature = `${documentId}::${voice}::${edgeRateStr}::${skipCitations ? 1 : 0}::${spokenParagraphs.length}`;
    if (signature === this.lastPrewarmSignature) return;
    this.lastPrewarmSignature = signature;

    this.cancelClientPrewarmPull();
    if (this.prewarmAbortController) {
      this.prewarmAbortController.abort();
    }
    const controller = new AbortController();
    this.prewarmAbortController = controller;

    void fetch(resolveApiUrl('/api/tts/prewarm'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        documentId,
        paragraphs: spokenParagraphs,
        voice,
        rate: edgeRateStr,
      }),
      signal: controller.signal,
    })
      .then((res) => {
        if (
          !res.ok ||
          controller.signal.aborted ||
          this.state.isPlaying ||
          clientWarmRawCandidates.length === 0
        ) {
          return;
        }
        this.prewarmClientTimer = setTimeout(() => {
          this.prewarmClientTimer = null;
          if (controller.signal.aborted || this.state.isPlaying) {
            return;
          }
          const clientController = new AbortController();
          this.prewarmClientAbortController = clientController;
          const onOuterAbort = () => clientController.abort();
          controller.signal.addEventListener('abort', onOuterAbort, { once: true });

          void (async () => {
            try {
              for (const rawText of clientWarmRawCandidates) {
                if (
                  clientController.signal.aborted ||
                  controller.signal.aborted ||
                  this.state.isPlaying
                ) {
                  break;
                }
                const key = this.buildCacheKey(
                  rawText,
                  voice,
                  edgeRateStr,
                  skipCitations
                );
                if (
                  this.synthesisCache.has(key) ||
                  this.inFlightHighSynthesis.has(key) ||
                  this.inFlightLowSynthesis.has(key)
                ) {
                  continue;
                }
                try {
                  await this.fetchOrGetCachedSynthesis(
                    rawText,
                    voice,
                    edgeRateStr,
                    skipCitations,
                    clientController.signal,
                    'low'
                  );
                } catch {
                  // Best-effort client cache warm: ignore aborts or deferred prefetches
                  if (clientController.signal.aborted) break;
                }
              }
            } finally {
              controller.signal.removeEventListener('abort', onOuterAbort);
              if (this.prewarmClientAbortController === clientController) {
                this.prewarmClientAbortController = null;
              }
            }
          })();
        }, 800);
      })
      .catch(() => {
        // Best-effort background prewarm: ignore offline or superseded requests silently
      });
  }

  /**
   * Fetches (or returns cached / safely adopts in-flight) neural synthesis for `text`
   * with strict priority isolation and bounded timeouts so hung network calls or
   * cancelled background prefetches never stall or poison foreground playback.
   */
  private async fetchOrGetCachedSynthesis(
    text: string,
    voice: string,
    rateStr: string,
    skipCitations: boolean,
    signal?: AbortSignal,
    priority: 'high' | 'low' = 'high',
    timeoutOverrideMs?: number
  ): Promise<CachedSynthesisEntry> {
    const cacheKey = this.buildCacheKey(text, voice, rateStr, skipCitations);
    const cached = this.synthesisCache.get(cacheKey);
    if (cached) {
      this.synthesisCache.delete(cacheKey);
      this.synthesisCache.set(cacheKey, cached);
      return cached;
    }

    const existingHigh = this.inFlightHighSynthesis.get(cacheKey);
    if (existingHigh) {
      if (!signal) {
        return existingHigh;
      }
      return new Promise<CachedSynthesisEntry>((resolve, reject) => {
        if (signal.aborted) {
          const abortErr = new Error('Foreground synthesis aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
          return;
        }
        const onAbort = () => {
          const abortErr = new Error('Foreground synthesis aborted.');
          abortErr.name = 'AbortError';
          reject(abortErr);
        };
        signal.addEventListener('abort', onAbort, { once: true });
        existingHigh.then(
          (val) => {
            signal.removeEventListener('abort', onAbort);
            resolve(val);
          },
          (err) => {
            signal.removeEventListener('abort', onAbort);
            reject(err);
          }
        );
      });
    }

    const existingLow = this.inFlightLowSynthesis.get(cacheKey);
    if (priority === 'low' && existingLow) {
      return existingLow;
    }

    const spokenText = this.buildSpokenText(text, skipCitations);

    if (!spokenText || !/[\p{L}\p{N}]/u.test(spokenText)) {
      return {
        audioBase64: '',
        blobUrl: null,
        rawWords: [],
        appliedServerRate: true,
        hasExactBoundaries: false,
        engine: 'edge',
        skipped: true,
      };
    }

    const startNetworkFetch = (): Promise<CachedSynthesisEntry> => {
      const targetMap =
        priority === 'high'
          ? this.inFlightHighSynthesis
          : this.inFlightLowSynthesis;

      const promise = (async (): Promise<CachedSynthesisEntry> => {
        const fetchController = new AbortController();
        let timedOut = false;
        const onCallerAbort = () => {
          if (targetMap.get(cacheKey) === promise) {
            targetMap.delete(cacheKey);
          }
          fetchController.abort();
        };
        if (signal) {
          if (signal.aborted) {
            fetchController.abort();
          } else {
            signal.addEventListener('abort', onCallerAbort, { once: true });
          }
        }
        // High-priority timeout (26s on web; ~8s in native APK with remote server)
        // so web playback allows full server recovery while APK falls back promptly
        // to tablet voice if the remote server is still waking up.
        const timeoutMs =
          timeoutOverrideMs !== undefined
            ? timeoutOverrideMs
            : priority === 'high'
              ? 26_000
              : 10_000;
        const timeoutHandle = setTimeout(() => {
          timedOut = true;
          fetchController.abort();
        }, timeoutMs);

        try {
          const serverRes = await fetch(resolveApiUrl('/synthesize'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: spokenText,
              voice,
              rate: rateStr,
              priority,
            }),
            signal: fetchController.signal,
          });

          if (!serverRes.ok) {
            const errData = await serverRes.json().catch(() => ({}));
            throw new Error(
              errData.error ||
                `Neural speech synthesis failed (HTTP ${serverRes.status}).`
            );
          }

          const data = (await serverRes.json()) as SynthesizeApiResponse;
          if (data.prefetchDeferred) {
            throw new Error('Neural TTS prefetch deferred.');
          }
          if (data.skipped || !data.audio_base64) {
            return {
              audioBase64: '',
              blobUrl: null,
              rawWords: [],
              appliedServerRate: true,
              hasExactBoundaries: false,
              engine: 'edge',
              skipped: true,
            };
          }

          const blobUrl = base64DataUrlToBlobUrl(data.audio_base64);
          const engine: 'edge' | 'fallback' =
            data.engine === 'fallback' || data.appliedServerRate === false
              ? 'fallback'
              : 'edge';
          const entry: CachedSynthesisEntry = {
            audioBase64: data.audio_base64,
            blobUrl,
            rawWords: Array.isArray(data.words) ? data.words : [],
            appliedServerRate: data.appliedServerRate === true,
            hasExactBoundaries: data.hasExactBoundaries === true,
            engine,
          };

          // Only cache primary studio EdgeTTS results so emergency fallback audio never sticks
          if (entry.engine === 'edge') {
            this.setSynthesisCacheEntry(cacheKey, entry);
          }
          return entry;
        } catch (err) {
          if (timedOut) {
            throw new Error('Neural speech synthesis request timed out.');
          }
          if (
            err instanceof Error &&
            err.name === 'AbortError' &&
            !signal?.aborted
          ) {
            throw new Error(
              'Neural speech synthesis connection was interrupted.'
            );
          }
          throw err;
        } finally {
          clearTimeout(timeoutHandle);
          if (signal) {
            signal.removeEventListener('abort', onCallerAbort);
          }
        }
      })().finally(() => {
        if (targetMap.get(cacheKey) === promise) {
          targetMap.delete(cacheKey);
        }
      });

      targetMap.set(cacheKey, promise);
      return promise;
    };

    // High-priority foreground requests can adopt an already-running low-priority
    // prefetch if it succeeds, and transparently start a fresh high-priority request
    // if the low-priority prefetch fails, times out, or was aborted.
    if (priority === 'high' && existingLow) {
      try {
        const adopted = await new Promise<CachedSynthesisEntry>(
          (resolve, reject) => {
            if (signal?.aborted) {
              const abortErr = new Error('Foreground synthesis aborted.');
              abortErr.name = 'AbortError';
              reject(abortErr);
              return;
            }
            const onAbort = () => {
              const abortErr = new Error('Foreground synthesis aborted.');
              abortErr.name = 'AbortError';
              reject(abortErr);
            };
            signal?.addEventListener('abort', onAbort, { once: true });
            existingLow.then(
              (val) => {
                signal?.removeEventListener('abort', onAbort);
                resolve(val);
              },
              (err) => {
                signal?.removeEventListener('abort', onAbort);
                reject(err);
              }
            );
          }
        );
        return adopted;
      } catch (adoptErr) {
        if (signal?.aborted) {
          throw adoptErr;
        }
        const nowCached = this.synthesisCache.get(cacheKey);
        if (nowCached) {
          return nowCached;
        }
        return startNetworkFetch();
      }
    }

    return startNetworkFetch();
  }

  /**
   * Lookahead background prefetch for up to the next 4 speakable paragraphs (including
   * across page boundaries) run strictly sequentially at low priority so page jumps
   * are instant without competing with foreground synthesis.
   */
  public prefetchParagraphs(
    texts: string[],
    rate: number = this.state.rate,
    lang: SupportedDocLang = this.state.lang,
    voiceOverride?: SupportedNeuralVoice
  ) {
    if (shouldUseNativeDeviceTts()) return;
    if (!Array.isArray(texts) || texts.length === 0) return;
    if (isNativeWithRemoteVoiceServer()) {
      this.lastLookaheadArgs = { texts, rate, lang, voice: voiceOverride };
      if (isDeviceOffline() || this.remoteServerState !== 'ready') {
        this.wakeUpRemoteVoiceServer();
        return;
      }
    }

    const clampedRate =
      Math.round(Math.max(0.5, Math.min(2.0, rate)) * 100) / 100;
    const edgeRateStr = this.formatEdgeRate(clampedRate);
    const safeLang = normalizeDocLang(lang);
    const voice =
      voiceOverride && isVoiceValidForLang(voiceOverride, safeLang)
        ? voiceOverride
        : this.resolvePreferredVoice(safeLang);
    const skipCitations = this.state.skipCitations;

    const queue: Array<{ text: string; cacheKey: string }> = [];
    const seenKeys = new Set<string>();
    for (const raw of texts) {
      if (queue.length >= 4) break;
      const trimmed = String(raw || '').trim();
      if (!trimmed) continue;
      const cacheKey = this.buildCacheKey(
        trimmed,
        voice,
        edgeRateStr,
        skipCitations
      );
      if (seenKeys.has(cacheKey)) continue;
      seenKeys.add(cacheKey);
      if (
        this.synthesisCache.has(cacheKey) ||
        this.inFlightHighSynthesis.has(cacheKey) ||
        this.inFlightLowSynthesis.has(cacheKey)
      ) {
        continue;
      }
      queue.push({ text: trimmed, cacheKey });
    }

    if (queue.length === 0) return;

    // Preserve active prefetch if it already targets our first desired lookahead item
    this.cancelPendingPrefetch(queue[0]?.cacheKey);
    const gen = this.prefetchGeneration;

    const runQueueItem = (index: number, delayMs: number) => {
      if (index >= queue.length) return;
      this.prefetchTimer = setTimeout(() => {
        this.prefetchTimer = null;
        if (gen !== this.prefetchGeneration || !this.state.isPlaying) return;

        const item = queue[index];
        if (
          this.synthesisCache.has(item.cacheKey) ||
          this.inFlightHighSynthesis.has(item.cacheKey) ||
          this.inFlightLowSynthesis.has(item.cacheKey)
        ) {
          runQueueItem(index + 1, 40);
          return;
        }

        const controller = new AbortController();
        this.prefetchAbortController = controller;
        this.prefetchCacheKey = item.cacheKey;

        void this.fetchOrGetCachedSynthesis(
          item.text,
          voice,
          edgeRateStr,
          skipCitations,
          controller.signal,
          'low'
        )
          .catch(() => {
            // Prefetch is best-effort; ignore aborts or busy 503s silently
          })
          .finally(() => {
            if (this.prefetchAbortController === controller) {
              this.prefetchAbortController = null;
            }
            if (this.prefetchCacheKey === item.cacheKey) {
              this.prefetchCacheKey = null;
            }
            if (
              gen === this.prefetchGeneration &&
              this.state.isPlaying &&
              index + 1 < queue.length
            ) {
              runQueueItem(index + 1, 80);
            }
          });
      }, delayMs);
    };

    // Short delay so foreground synthesis starts immediately while lookahead stays ahead
    runQueueItem(0, 60);
  }

  private getLastSpokenWordEndMs(words: SynthesizedWordTiming[]): number {
    for (let i = words.length - 1; i >= 0; i--) {
      if (words[i].end > words[i].start) {
        return words[i].end;
      }
    }
    return 0;
  }

  private syncCurrentTimeToWords(
    onEarlyNaturalEnd?: () => void,
    hasExactBoundaries: boolean = false
  ) {
    const audio = this.audioElement;
    if (!audio || audio.paused || !this.state.isPlaying || this.state.isPaused) {
      return;
    }

    const words = this.state.words;
    if (!Array.isArray(words) || words.length === 0) return;

    // Trim excessive trailing MP3 encoder silence (~800ms) down to a natural narrator breath (~210–300ms)
    // when advancing continuously to the next paragraph (0ms if continuing mid-sentence)
    if (onEarlyNaturalEnd && hasExactBoundaries && this.onParagraphFinished) {
      const lastSpokenEnd = this.getLastSpokenWordEndMs(words);
      if (lastSpokenEnd > 0) {
        const naturalBreathMs = this.activeSuppressTrailingBreath
          ? 0
          : Math.round(
              (this.activeIsHeading ? 300 : 210) / Math.max(0.75, this.state.rate)
            );
        const rawMediaMs =
          (Number.isFinite(audio.currentTime) ? audio.currentTime : 0) * 1000;
        if (rawMediaMs >= lastSpokenEnd + naturalBreathMs) {
          onEarlyNaturalEnd();
          return;
        }
      }
    }

    const currentMs = this.getHighPrecisionTimeMs(audio);
    this.state.currentTimeMs = Math.round(currentMs);

    let matchedIdx = this.findMatchingWordIndex(words, currentMs);

    // Prevent 8ms MP3 pre-roll + acoustic latency compensation from flashing the
    // yellow marker backwards onto the previous word right after a click-to-seek or resume.
    if (this.seekFloorMergedIdx >= 0) {
      const nowPerf =
        typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (
        matchedIdx >= this.seekFloorMergedIdx ||
        nowPerf >= this.seekFloorUntilPerfMs
      ) {
        this.seekFloorMergedIdx = -1;
        this.seekFloorUntilPerfMs = 0;
      } else if (this.seekFloorMergedIdx < words.length) {
        matchedIdx = this.seekFloorMergedIdx;
      }
    }

    const matchedWord = matchedIdx >= 0 ? words[matchedIdx] : null;

    if (matchedIdx !== this.activeMergedWordIndex) {
      this.activeMergedWordIndex = matchedIdx;
      const visual = this.resolveVisualWordPosition(matchedIdx);
      this.state.paragraphId = visual.paragraphId;
      this.state.wordIndex = visual.wordIndex;
      this.state.currentWordText = matchedWord
        ? String(matchedWord.text || '')
        : '';
      this.applyDomHighlight(visual.paragraphId, visual.wordIndex);
      this.emit();
    }
  }

  private startSyncLoop(
    sessionId: number,
    onEarlyNaturalEnd?: () => void,
    hasExactBoundaries: boolean = false
  ) {
    this.stopAnimationFrame();
    this.lastRawAudioTimeSec = -1;
    this.lastPerfNowMs =
      typeof performance !== 'undefined' ? performance.now() : Date.now();

    const tick = (nowPerf: number) => {
      if (
        sessionId !== this.sessionCounter ||
        !this.state.isPlaying ||
        this.state.isPaused
      ) {
        return;
      }
      this.audioLeveler.step(nowPerf);
      this.syncCurrentTimeToWords(onEarlyNaturalEnd, hasExactBoundaries);
      if (
        sessionId === this.sessionCounter &&
        this.state.isPlaying &&
        !this.state.isPaused
      ) {
        this.rafId = requestAnimationFrame(tick);
      }
    };

    this.rafId = requestAnimationFrame(tick);

    // Lightweight 500ms watchdog catches Chromium/mobile `ended` stalls and keeps
    // paragraph-to-paragraph transitions alive even when rAF is throttled in background tabs.
    let lastWatchdogTime = -1;
    let lastProgressAt = Date.now();
    let nudgedOnce = false;

    this.watchdogTimer = setInterval(() => {
      if (
        sessionId !== this.sessionCounter ||
        !this.state.isPlaying ||
        this.state.isPaused
      ) {
        this.stopWatchdog();
        return;
      }

      const audio = this.audioElement;
      if (!audio) return;

      if (audio.ended) {
        onEarlyNaturalEnd?.();
        return;
      }

      const dur = audio.duration;
      const cur = audio.currentTime;
      if (
        Number.isFinite(dur) &&
        dur > 0 &&
        Number.isFinite(cur) &&
        cur >= dur - 0.04
      ) {
        onEarlyNaturalEnd?.();
        return;
      }

      this.syncCurrentTimeToWords(onEarlyNaturalEnd, hasExactBoundaries);

      const now = Date.now();
      if (Number.isFinite(cur) && Math.abs(cur - lastWatchdogTime) > 0.01) {
        lastWatchdogTime = cur;
        lastProgressAt = now;
        nudgedOnce = false;
      } else if (!audio.paused) {
        const stalledMs = now - lastProgressAt;
        if (stalledMs > 3500 && !nudgedOnce && audio.readyState >= 2) {
          nudgedOnce = true;
          audio.play().catch(() => {});
        } else if (stalledMs > 7500) {
          onEarlyNaturalEnd?.();
        }
      }
    }, 500);
  }

  private findNearestSpokenIndex(
    words: SynthesizedWordTiming[],
    fromIdx: number
  ): number {
    if (words.length === 0) return 0;
    const clamped = Math.max(0, Math.min(fromIdx, words.length - 1));
    if (words[clamped].end > words[clamped].start) return clamped;

    for (let i = clamped + 1; i < words.length; i++) {
      if (words[i].end > words[i].start) return i;
    }
    for (let i = clamped - 1; i >= 0; i--) {
      if (words[i].end > words[i].start) return i;
    }
    return clamped;
  }

  private attachAndPlayAudio(
    entry: CachedSynthesisEntry,
    synthesizedAtRate: number,
    currentSession: number,
    resumeWordIndex: number,
    intraWordFraction: number = 0,
    shouldAutoPlay: boolean = true,
    cacheKey?: string
  ) {
    this.stopNativeCapacitorTts();
    this.stopBrowserSpeechFallback();
    this.detachAudioListeners();
    if (this.audioElement) {
      try {
        this.audioElement.pause();
      } catch {}
    }

    const audioSrc = entry.blobUrl || entry.audioBase64;
    const audio = this.ensurePersistentAudio();
    if (!audio || !audioSrc) {
      const finishedId = this.state.paragraphId;
      const doneCb = this.onParagraphFinished;
      if (finishedId && doneCb && currentSession === this.sessionCounter) {
        queueMicrotask(() => {
          if (currentSession === this.sessionCounter) {
            doneCb(finishedId);
          }
        });
      }
      return;
    }

    const listenerAbort = new AbortController();
    this.audioListenersAbort = listenerAbort;
    const listenerSignal = listenerAbort.signal;

    audio.muted = false;
    audio.volume = 1.0;
    audio.preload = 'auto';
    audio.src = audioSrc;
    this.audioLeveler.attach(audio);
    this.probeHardwareAudioLatency();

    const alignedWords = this.calibrateWordBoundaries(
      entry.rawWords,
      this.activeParagraphText,
      entry.hasExactBoundaries,
      undefined
    );

    const safeResumeIdx = this.findNearestSpokenIndex(
      alignedWords,
      resumeWordIndex
    );

    this.audioElement = audio;
    this.activeCacheKey = cacheKey || null;
    this.baseSynthesisRate = entry.appliedServerRate ? synthesizedAtRate : 1.0;
    this.activeHasExactBoundaries = entry.hasExactBoundaries;
    this.activeEngine = entry.engine;
    this.state.words = alignedWords;
    this.state.totalWords = alignedWords.length;
    this.activeMergedWordIndex = shouldAutoPlay ? -1 : safeResumeIdx;
    const visualResume = this.resolveVisualWordPosition(safeResumeIdx);
    this.state.paragraphId = visualResume.paragraphId;
    this.state.wordIndex = shouldAutoPlay ? -1 : visualResume.wordIndex;
    this.state.currentWordText = alignedWords[safeResumeIdx]?.text || '';

    const rawRatio = this.state.rate / (this.baseSynthesisRate || 1.0);
    const targetPlaybackRate = Math.max(
      0.5,
      Math.min(2.0, Number.isFinite(rawRatio) ? rawRatio : 1.0)
    );
    try {
      audio.preservesPitch = true;
      audio.playbackRate = targetPlaybackRate;
    } catch {}

    let hasAppliedInitialSeek = resumeWordIndex <= 0 && intraWordFraction <= 0;
    let hasFinishedParagraph = false;
    let hasAttemptedPlayRetry = false;

    const completeParagraphPlayback = () => {
      if (
        hasFinishedParagraph ||
        currentSession !== this.sessionCounter ||
        this.audioElement !== audio
      ) {
        return;
      }
      hasFinishedParagraph = true;
      this.activeEarlyEndCallback = null;
      this.detachAudioListeners();
      this.stopAnimationFrame();
      try {
        audio.pause();
      } catch {}
      this.clearAllDomHighlights();

      const finishedId = this.activeUnitId || this.state.paragraphId;
      const doneCb = this.onParagraphFinished;
      this.state.isPlaying = false;
      this.state.isPaused = false;
      this.state.isUpdatingRate = false;
      this.activeMergedWordIndex = -1;
      this.state.wordIndex = -1;
      this.state.currentWordText = '';
      this.state.currentTimeMs = 0;

      if (finishedId && doneCb) {
        const sessionBeforeCb = this.sessionCounter;
        doneCb(finishedId);
        // Only emit stopped state if doneCb did not synchronously advance to the next paragraph
        if (sessionBeforeCb === this.sessionCounter && !this.state.isPlaying) {
          this.emit();
        }
      } else {
        this.emit();
      }
    };
    this.activeEarlyEndCallback = completeParagraphPlayback;

    const seekToResumePosition = () => {
      if (safeResumeIdx >= 0 && this.state.words[safeResumeIdx]) {
        const targetWord = this.state.words[safeResumeIdx];
        const wordSpanMs = Math.max(0, targetWord.end - targetWord.start);
        const safeFraction = Number.isFinite(intraWordFraction)
          ? Math.max(0, Math.min(0.85, intraWordFraction))
          : 0;
        // Step 8ms before word start when seeking to word onset so MP3 granule windowing never clips initial plosives
        const preRollMs = safeFraction === 0 && safeResumeIdx > 0 ? 8 : 0;
        const offsetMs = Math.max(
          0,
          targetWord.start + wordSpanMs * safeFraction - preRollMs
        );
        const targetSec = offsetMs / 1000;

        if (Number.isFinite(targetSec) && targetSec >= 0) {
          try {
            if (Math.abs(audio.currentTime - targetSec) > 0.015) {
              audio.currentTime = targetSec;
            }
            const nowPerf =
              typeof performance !== 'undefined' ? performance.now() : Date.now();
            this.lastRawAudioTimeSec = targetSec;
            this.lastPerfNowMs = nowPerf;
            this.seekFloorMergedIdx = safeResumeIdx;
            this.seekFloorUntilPerfMs = nowPerf + 140;
            hasAppliedInitialSeek = true;
          } catch {
            // Retried in loadedmetadata / canplay if media wasn't seekable yet
          }
        }
        this.state.currentTimeMs = Math.round(targetWord.start);
      }
    };

    if (resumeWordIndex > 0 || intraWordFraction > 0) {
      seekToResumePosition();
    }

    audio.addEventListener(
      'loadedmetadata',
      () => {
        if (
          currentSession !== this.sessionCounter ||
          this.audioElement !== audio
        )
          return;
        if (!entry.hasExactBoundaries) {
          const actualDurationMs = audio.duration * 1000;
          this.state.words = this.calibrateWordBoundaries(
            entry.rawWords,
            this.activeParagraphText,
            false,
            actualDurationMs
          );
        }
        if (
          !hasAppliedInitialSeek &&
          (resumeWordIndex > 0 || intraWordFraction > 0)
        ) {
          seekToResumePosition();
        }
        this.emit();
      },
      { signal: listenerSignal }
    );

    audio.addEventListener(
      'canplay',
      () => {
        if (
          currentSession !== this.sessionCounter ||
          this.audioElement !== audio
        )
          return;
        if (
          !hasAppliedInitialSeek &&
          (resumeWordIndex > 0 || intraWordFraction > 0)
        ) {
          seekToResumePosition();
        }
      },
      { signal: listenerSignal }
    );

    audio.addEventListener(
      'timeupdate',
      () => {
        if (
          currentSession !== this.sessionCounter ||
          this.audioElement !== audio
        )
          return;
        if (
          !hasAppliedInitialSeek &&
          (resumeWordIndex > 0 || intraWordFraction > 0)
        ) {
          seekToResumePosition();
          return;
        }
        this.syncCurrentTimeToWords(
          completeParagraphPlayback,
          entry.hasExactBoundaries
        );
      },
      { signal: listenerSignal }
    );

    audio.addEventListener(
      'play',
      () => {
        if (
          currentSession !== this.sessionCounter ||
          this.audioElement !== audio
        )
          return;
        this.consecutiveFailureCount = 0;
        audio.muted = false;
        audio.volume = 1.0;
        this.audioLeveler.resumeIfNeeded();
        const playRatio = this.state.rate / (this.baseSynthesisRate || 1.0);
        try {
          audio.preservesPitch = true;
          audio.playbackRate = Math.max(
            0.5,
            Math.min(2.0, Number.isFinite(playRatio) ? playRatio : 1.0)
          );
        } catch {}
        if (
          !hasAppliedInitialSeek &&
          (resumeWordIndex > 0 || intraWordFraction > 0)
        ) {
          seekToResumePosition();
        }
        this.startSyncLoop(
          currentSession,
          completeParagraphPlayback,
          entry.hasExactBoundaries
        );
      },
      { signal: listenerSignal }
    );

    audio.addEventListener(
      'pause',
      () => {
        if (
          hasFinishedParagraph ||
          currentSession !== this.sessionCounter ||
          this.audioElement !== audio
        )
          return;
        this.stopAnimationFrame();
        this.clearAllDomHighlights();
      },
      { signal: listenerSignal }
    );

    audio.addEventListener(
      'ended',
      () => {
        completeParagraphPlayback();
      },
      { signal: listenerSignal }
    );

    audio.addEventListener(
      'error',
      () => {
        if (
          hasFinishedParagraph ||
          currentSession !== this.sessionCounter ||
          this.audioElement !== audio
        ) {
          return;
        }
        // Evict corrupted/revoked cache entry and gracefully advance so reading never stalls
        if (this.activeCacheKey) {
          this.synthesisCache.delete(this.activeCacheKey);
        }
        // Fallback from Blob URL to direct base64 data URI once if blob decode failed
        if (
          !hasAttemptedPlayRetry &&
          entry.blobUrl &&
          entry.audioBase64 &&
          audio.src !== entry.audioBase64
        ) {
          hasAttemptedPlayRetry = true;
          audio.src = entry.audioBase64;
          try {
            audio.load();
          } catch {}
          if (shouldAutoPlay && !this.state.isPaused) {
            audio.play().catch(() => {
              completeParagraphPlayback();
            });
          }
          return;
        }
        completeParagraphPlayback();
      },
      { signal: listenerSignal }
    );

    const attemptPlay = () => {
      audio
        .play()
        .then(() => {
          if (
            currentSession === this.sessionCounter &&
            this.audioElement === audio &&
            !hasFinishedParagraph
          ) {
            this.consecutiveFailureCount = 0;
            if (
              !hasAppliedInitialSeek &&
              (resumeWordIndex > 0 || intraWordFraction > 0)
            ) {
              seekToResumePosition();
            }
            this.startSyncLoop(
              currentSession,
              completeParagraphPlayback,
              entry.hasExactBoundaries
            );
          }
        })
        .catch((err) => {
          if (
            err?.name === 'AbortError' ||
            currentSession !== this.sessionCounter ||
            hasFinishedParagraph
          ) {
            return;
          }
          if (!hasAttemptedPlayRetry) {
            hasAttemptedPlayRetry = true;
            setTimeout(() => {
              if (
                currentSession === this.sessionCounter &&
                this.audioElement === audio &&
                !hasFinishedParagraph &&
                !this.state.isPaused
              ) {
                attemptPlay();
              }
            }, 250);
          } else if (err?.name === 'NotAllowedError') {
            // Browser explicitly paused autoplay (e.g. background policy): pause cleanly so user can tap Resume
            this.state.isPaused = true;
            this.emit();
          } else {
            console.warn('Audio play error, advancing paragraph:', err);
            completeParagraphPlayback();
          }
        });
    };

    if (shouldAutoPlay && !this.state.isPaused) {
      attemptPlay();
    }
  }

  private stopNativeCapacitorTts() {
    if (this.activeNativeSpeech) {
      const nativeHandle = this.activeNativeSpeech;
      this.activeNativeSpeech = null;
      try {
        nativeHandle.cancel();
      } catch {}
    }
  }

  private isUsingNativeSpeechEngine(): boolean {
    return (
      this.activeEngine === 'native' ||
      this.activeNativeSpeech !== null ||
      shouldUseNativeDeviceTts()
    );
  }

  /**
   * Native Android / iOS read-aloud engine backed by `@capacitor-community/text-to-speech`.
   * Uses the tablet's installed voices (Swedish, English, Spanish, Italian), preserves
   * skip-citations filtering, tracks exact `onRangeStart` word boundaries when available
   * with a character-weighted timing fallback, and advances seamlessly page by page.
   */
  private async speakWithNativeCapacitorTts(
    paragraphId: string,
    text: string,
    clampedRate: number,
    safeLang: SupportedDocLang,
    preferredVoice: SupportedNeuralVoice,
    currentSession: number,
    startWordIndex: number
  ) {
    if (currentSession !== this.sessionCounter) return;

    this.stopNativeCapacitorTts();
    this.stopBrowserSpeechFallback();
    this.detachAudioListeners();
    if (this.audioElement) {
      try {
        this.audioElement.pause();
      } catch {}
    }

    const allTokens = tokenizeParagraphWords(text);
    const skipMask = computeSilentSkippedMask(
      text,
      allTokens,
      this.state.skipCitations
    );
    const allSpokenTokens = buildSpokenTokensForTts(
      allTokens,
      skipMask,
      this.state.skipCitations,
      text
    );

    const allSpokenItems: Array<{ wordIdx: number; text: string }> = [];
    let spokenCursor = 0;
    for (let i = 0; i < allTokens.length; i++) {
      if (skipMask[i]) continue;
      const sanitized = allSpokenTokens[spokenCursor++] || '';
      if (sanitized) {
        allSpokenItems.push({ wordIdx: i, text: sanitized });
      }
    }

    // Build calibrated word-timing table so click-to-seek and skipped-citation markers
    // stay 1-to-1 aligned with the DOM tokens.
    const estimatedAllOffsets = estimateNativeWordOffsetsMs(
      allSpokenItems,
      clampedRate
    );
    const spokenTimingByIdx = new Map<number, { start: number; end: number }>();
    for (let i = 0; i < allSpokenItems.length; i++) {
      const start = estimatedAllOffsets[i];
      const nextStart =
        i + 1 < estimatedAllOffsets.length
          ? estimatedAllOffsets[i + 1]
          : start + Math.max(120, Math.round(280 / clampedRate));
      spokenTimingByIdx.set(allSpokenItems[i].wordIdx, {
        start,
        end: Math.max(start + 60, nextStart - 10),
      });
    }

    const expandedWords: SynthesizedWordTiming[] = new Array(allTokens.length);
    for (let i = 0; i < allTokens.length; i++) {
      const spokenTiming = spokenTimingByIdx.get(i);
      if (spokenTiming) {
        expandedWords[i] = {
          text: allTokens[i],
          start: spokenTiming.start,
          end: spokenTiming.end,
        };
      } else {
        const anchor = i > 0 ? expandedWords[i - 1].end : 0;
        expandedWords[i] = {
          text: allTokens[i],
          start: anchor,
          end: anchor,
        };
      }
    }

    const spokenItems = allSpokenItems.filter(
      (item) => item.wordIdx >= Math.max(0, startWordIndex)
    );

    this.activeEngine = 'native';
    this.activeHasExactBoundaries = false;
    this.state.words = expandedWords;
    this.state.totalWords = expandedWords.length;
    this.state.isSynthesizing = false;
    this.state.isUpdatingRate = false;

    const finishParagraph = () => {
      if (currentSession !== this.sessionCounter) return;
      this.stopNativeCapacitorTts();
      this.clearAllDomHighlights();
      this.consecutiveFailureCount = 0;

      const finishedId = this.activeUnitId || paragraphId;
      const doneCb = this.onParagraphFinished;
      this.state.isPlaying = false;
      this.state.isPaused = false;
      this.state.isUpdatingRate = false;
      this.activeMergedWordIndex = -1;
      this.state.wordIndex = -1;
      this.state.currentWordText = '';
      this.state.currentTimeMs = 0;

      if (finishedId && doneCb) {
        const sessionBeforeCb = this.sessionCounter;
        doneCb(finishedId);
        if (sessionBeforeCb === this.sessionCounter && !this.state.isPlaying) {
          this.emit();
        }
      } else {
        this.emit();
      }
    };

    if (spokenItems.length === 0) {
      queueMicrotask(() => {
        if (currentSession === this.sessionCounter) {
          finishParagraph();
        }
      });
      return;
    }

    const plugin = await loadNativeTtsPlugin();
    if (currentSession !== this.sessionCounter || this.state.isPaused) {
      return;
    }

    if (!plugin) {
      this.state.isPlaying = false;
      this.state.isPaused = false;
      this.state.isSynthesizing = false;
      this.clearAllDomHighlights();
      this.reportSpeechError(
        'Read-aloud voice engine is unavailable on this device.'
      );
      return;
    }

    const chunks = buildNativeSpeechChunks(spokenItems, 260);
    if (chunks.length === 0) {
      finishParagraph();
      return;
    }

    let cancelled = false;
    let chunkTimers: Array<ReturnType<typeof setTimeout>> = [];
    let activeChunkForRange: NativeSpeechChunk | null = null;
    let sawRangeStartForChunk = false;
    let rangeListenerHandle: { remove: () => Promise<void> } | null = null;

    const clearChunkTimers = () => {
      for (let i = 0; i < chunkTimers.length; i++) {
        clearTimeout(chunkTimers[i]);
      }
      chunkTimers = [];
    };

    const removeRangeListener = () => {
      if (rangeListenerHandle) {
        const handle = rangeListenerHandle;
        rangeListenerHandle = null;
        void handle.remove().catch(() => undefined);
      }
    };

    const handleCancel = () => {
      if (cancelled) return;
      cancelled = true;
      activeChunkForRange = null;
      clearChunkTimers();
      removeRangeListener();
      void plugin.stop().catch(() => undefined);
    };

    const nativeHandle = {
      session: currentSession,
      paragraphId,
      cancel: handleCancel,
    };
    this.activeNativeSpeech = nativeHandle;

    const highlightWord = (wordIdx: number) => {
      if (
        cancelled ||
        currentSession !== this.sessionCounter ||
        this.state.isPaused
      ) {
        return;
      }
      if (wordIdx !== this.activeMergedWordIndex) {
        this.activeMergedWordIndex = wordIdx;
        const visual = this.resolveVisualWordPosition(wordIdx);
        this.state.paragraphId = visual.paragraphId;
        this.state.wordIndex = visual.wordIndex;
        this.state.currentWordText =
          expandedWords[wordIdx]?.text || allTokens[wordIdx] || '';
        this.state.currentTimeMs = Math.round(expandedWords[wordIdx]?.start || 0);
        this.applyDomHighlight(visual.paragraphId, visual.wordIndex);
        this.emit();
      }
    };

    this.emit();

    const voices = await getCachedNativeVoices(plugin);
    if (cancelled || currentSession !== this.sessionCounter || this.state.isPaused) {
      return;
    }

    const langVoices = getVoicesForLang(safeLang);
    const voiceSlotIdx = Math.max(
      0,
      langVoices.findIndex((v) => v.id === preferredVoice)
    );
    const selectedVoiceIndex = resolveNativeVoiceIndex(
      voices,
      safeLang,
      voiceSlotIdx
    );

    if (typeof plugin.addListener === 'function') {
      try {
        const handle = await plugin.addListener('onRangeStart', (ev) => {
          if (
            cancelled ||
            currentSession !== this.sessionCounter ||
            this.state.isPaused ||
            !activeChunkForRange
          ) {
            return;
          }
          sawRangeStartForChunk = true;
          clearChunkTimers();
          const mappedIdx = mapRangeStartToWordIndex(
            activeChunkForRange,
            ev?.start ?? 0
          );
          if (mappedIdx >= 0) {
            highlightWord(mappedIdx);
          }
        });
        if (cancelled || currentSession !== this.sessionCounter) {
          void handle.remove().catch(() => undefined);
          return;
        }
        rangeListenerHandle = handle;
      } catch {
        // Proceed with estimated word highlighting when listener registration is unsupported
      }
    }

    try {
      await plugin.stop().catch(() => undefined);

      for (let c = 0; c < chunks.length; c++) {
        if (
          cancelled ||
          currentSession !== this.sessionCounter ||
          this.state.isPaused
        ) {
          return;
        }

        const chunk = chunks[c];
        activeChunkForRange = chunk;
        sawRangeStartForChunk = false;
        clearChunkTimers();

        if (chunk.items[0]) {
          highlightWord(chunk.items[0].wordIdx);
        }

        const estOffsets = estimateNativeWordOffsetsMs(chunk.items, clampedRate);
        for (let i = 1; i < chunk.items.length; i++) {
          const targetWordIdx = chunk.items[i].wordIdx;
          const delayMs = estOffsets[i];
          const timer = setTimeout(() => {
            if (
              cancelled ||
              sawRangeStartForChunk ||
              currentSession !== this.sessionCounter ||
              this.state.isPaused
            ) {
              return;
            }
            highlightWord(targetWordIdx);
          }, delayMs);
          chunkTimers.push(timer);
        }

        await plugin.speak({
          text: chunk.text,
          lang: safeLang,
          rate: clampedRate,
          pitch: 1.0,
          volume: 1.0,
          ...(selectedVoiceIndex !== undefined
            ? { voice: selectedVoiceIndex }
            : {}),
          queueStrategy: 0,
        });

        clearChunkTimers();
        activeChunkForRange = null;
      }

      if (
        !cancelled &&
        currentSession === this.sessionCounter &&
        !this.state.isPaused
      ) {
        removeRangeListener();
        if (this.activeNativeSpeech === nativeHandle) {
          this.activeNativeSpeech = null;
        }
        finishParagraph();
      }
    } catch (speakErr) {
      clearChunkTimers();
      removeRangeListener();
      if (this.activeNativeSpeech === nativeHandle) {
        this.activeNativeSpeech = null;
      }
      if (
        cancelled ||
        currentSession !== this.sessionCounter ||
        this.state.isPaused
      ) {
        return;
      }

      let languageUnsupported = false;
      if (typeof plugin.isLanguageSupported === 'function') {
        try {
          const check = await plugin.isLanguageSupported({ lang: safeLang });
          if (check && check.supported === false) {
            languageUnsupported = true;
          }
        } catch {}
      }

      this.clearAllDomHighlights();
      this.state.isPlaying = false;
      this.state.isPaused = false;
      this.state.isSynthesizing = false;
      this.state.isUpdatingRate = false;
      this.activeMergedWordIndex = -1;
      this.state.wordIndex = -1;
      this.reportSpeechError(
        formatNativeTtsErrorMessage(speakErr, safeLang, languageUnsupported)
      );
    }
  }

  private restartNativeSpeechFromCurrentPosition(
    targetWordIdx?: number,
    debounceMs: number = 0
  ) {
    if (
      !this.state.isPlaying ||
      !this.state.paragraphId ||
      !this.activeParagraphText
    ) {
      this.emit();
      return;
    }

    const startIdx = Math.max(
      0,
      targetWordIdx !== undefined
        ? targetWordIdx
        : this.activeMergedWordIndex >= 0
          ? this.activeMergedWordIndex
          : Math.max(0, this.state.wordIndex)
    );
    const unitId = this.activeUnitId || this.state.paragraphId;
    const text = this.activeParagraphText;

    this.clearRateDebounce();
    this.stopNativeCapacitorTts();

    if (this.state.isPaused) {
      this.state.isUpdatingRate = false;
      this.emit();
      return;
    }

    const runRestart = () => {
      if (!this.state.isPlaying || this.state.isPaused) return;
      const nextSession = ++this.sessionCounter;
      void this.speakWithNativeCapacitorTts(
        unitId,
        text,
        this.state.rate,
        this.state.lang,
        this.state.voice,
        nextSession,
        startIdx
      );
    };

    if (debounceMs > 0) {
      this.rateDebounceTimer = setTimeout(() => {
        this.rateDebounceTimer = null;
        runRestart();
      }, debounceMs);
      this.emit();
    } else {
      runRestart();
    }
  }

  private stopBrowserSpeechFallback() {
    if (this.activeBrowserFallback) {
      const fb = this.activeBrowserFallback;
      this.activeBrowserFallback = null;
      try {
        fb.cancel();
      } catch {}
    }
  }

  /**
   * Per-paragraph emergency continuity fallback using the browser's built-in
   * Web Speech API whenever the neural TTS server is temporarily unreachable.
   * Once the paragraph completes, normal playback resumes on the next paragraph
   * and automatically switches back to the studio neural EdgeTTS voice as soon
   * as server connectivity returns.
   */
  private speakWithBrowserSpeechFallback(
    paragraphId: string,
    text: string,
    clampedRate: number,
    safeLang: SupportedDocLang,
    currentSession: number,
    startWordIndex: number
  ) {
    if (currentSession !== this.sessionCounter) return;

    this.stopBrowserSpeechFallback();
    this.state.isSynthesizing = false;
    this.activeEngine = 'fallback';
    this.emit();

    const finishParagraph = (resetFailures: boolean) => {
      if (currentSession !== this.sessionCounter) return;
      this.stopBrowserSpeechFallback();
      this.clearAllDomHighlights();
      if (resetFailures) {
        this.consecutiveFailureCount = 0;
      }
      const doneCb = this.onParagraphFinished;
      if (doneCb) {
        setTimeout(() => {
          if (currentSession === this.sessionCounter) {
            doneCb(paragraphId);
          }
        }, 80);
      }
    };

    const hasBrowserSpeech =
      typeof window !== 'undefined' &&
      'speechSynthesis' in window &&
      typeof SpeechSynthesisUtterance !== 'undefined';

    if (!hasBrowserSpeech) {
      this.consecutiveFailureCount++;
      if (this.consecutiveFailureCount === 1) {
        this.reportSpeechError(
          'Voice server is unreachable and local browser speech is unavailable.'
        );
      }
      const doneCb = this.onParagraphFinished;
      if (doneCb && this.consecutiveFailureCount < 5) {
        setTimeout(() => {
          if (currentSession === this.sessionCounter) {
            doneCb(paragraphId);
          }
        }, 500);
      } else {
        // Pause cleanly rather than hanging on loading or racing silently through pages
        this.state.isPaused = true;
        this.emit();
      }
      return;
    }

    const synth = window.speechSynthesis;
    const allTokens = tokenizeParagraphWords(text);
    const skipMask = computeSilentSkippedMask(
      text,
      allTokens,
      this.state.skipCitations
    );
    const spokenTokens = buildSpokenTokensForTts(
      allTokens,
      skipMask,
      this.state.skipCitations,
      text
    );
    const spokenItems: Array<{ wordIdx: number; text: string }> = [];
    for (let i = Math.max(0, startWordIndex); i < allTokens.length; i++) {
      if (skipMask[i]) continue;
      const sanitized = spokenTokens[i];
      if (sanitized) {
        spokenItems.push({ wordIdx: i, text: sanitized });
      }
    }

    if (spokenItems.length === 0) {
      finishParagraph(true);
      return;
    }

    // Split into short sentence-sized chunks (<= 180 chars) so Chrome/Android
    // speechSynthesis never hits its silent 15-second pause bug on long paragraphs.
    const chunks: Array<Array<{ wordIdx: number; text: string }>> = [];
    let currentChunk: Array<{ wordIdx: number; text: string }> = [];
    let currentLen = 0;
    for (const item of spokenItems) {
      const nextLen = currentLen + item.text.length + 1;
      if (currentChunk.length > 0 && nextLen > 180) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentLen = 0;
      }
      currentChunk.push(item);
      currentLen += item.text.length + 1;
      if (/[.!?…]["”’')\]]*$/.test(item.text) && currentLen >= 60) {
        chunks.push(currentChunk);
        currentChunk = [];
        currentLen = 0;
      }
    }
    if (currentChunk.length > 0) {
      chunks.push(currentChunk);
    }

    let cancelled = false;
    let chunkIndex = 0;
    let progressTimer: ReturnType<typeof setInterval> | null = null;
    let chunkWatchdog: ReturnType<typeof setTimeout> | null = null;
    let startedAnySpeech = false;

    const clearTimers = () => {
      if (progressTimer !== null) {
        clearInterval(progressTimer);
        progressTimer = null;
      }
      if (chunkWatchdog !== null) {
        clearTimeout(chunkWatchdog);
        chunkWatchdog = null;
      }
    };

    const pickVoice = (): SpeechSynthesisVoice | null => {
      try {
        const voices = synth.getVoices();
        if (!voices || voices.length === 0) return null;
        const exact = safeLang.toLowerCase();
        const prefix = exact.split('-')[0];
        return (
          voices.find(
            (v) => v.lang.toLowerCase() === exact && v.localService
          ) ||
          voices.find((v) => v.lang.toLowerCase() === exact) ||
          voices.find(
            (v) =>
              v.lang.toLowerCase().startsWith(prefix) && v.localService
          ) ||
          voices.find((v) => v.lang.toLowerCase().startsWith(prefix)) ||
          null
        );
      } catch {
        return null;
      }
    };

    const highlightWord = (wordIdx: number) => {
      if (
        cancelled ||
        currentSession !== this.sessionCounter ||
        this.state.isPaused
      ) {
        return;
      }
      if (wordIdx !== this.activeMergedWordIndex) {
        this.activeMergedWordIndex = wordIdx;
        const visual = this.resolveVisualWordPosition(wordIdx);
        this.state.paragraphId = visual.paragraphId;
        this.state.wordIndex = visual.wordIndex;
        this.state.currentWordText =
          this.state.words[wordIdx]?.text || allTokens[wordIdx] || '';
        this.applyDomHighlight(visual.paragraphId, visual.wordIndex);
        this.emit();
      }
    };

    const speakNextChunk = () => {
      clearTimers();
      if (cancelled || currentSession !== this.sessionCounter) return;
      if (chunkIndex >= chunks.length) {
        finishParagraph(true);
        return;
      }

      const chunk = chunks[chunkIndex++];
      const offsets: Array<{ charStart: number; wordIdx: number }> = [];
      let chunkText = '';
      for (const item of chunk) {
        if (chunkText.length > 0) chunkText += ' ';
        offsets.push({ charStart: chunkText.length, wordIdx: item.wordIdx });
        chunkText += item.text;
      }

      const utterance = new SpeechSynthesisUtterance(chunkText);
      utterance.lang = safeLang;
      utterance.rate = Math.max(0.5, Math.min(2.0, clampedRate));
      const chosenVoice = pickVoice();
      if (chosenVoice) {
        utterance.voice = chosenVoice;
      }

      let chunkSettled = false;
      let sawBoundary = false;
      let fallbackCursor = 0;
      const chunkStartTime = Date.now();

      const settleChunk = (hadError: boolean, errorCode?: string) => {
        if (chunkSettled || cancelled || currentSession !== this.sessionCounter)
          return;
        chunkSettled = true;
        clearTimers();
        if (hadError && errorCode === 'not-allowed') {
          this.stopBrowserSpeechFallback();
          this.state.isPaused = true;
          this.reportSpeechError(
            'Audio playback was blocked by the browser. Tap Play to resume.'
          );
          return;
        }
        if (hadError && !startedAnySpeech && Date.now() - chunkStartTime < 250) {
          this.consecutiveFailureCount++;
          if (this.consecutiveFailureCount >= 3) {
            this.stopBrowserSpeechFallback();
            this.state.isPaused = true;
            this.reportSpeechError(
              'Read-aloud voice failed to start. Check device audio or voice settings.'
            );
            return;
          }
        }
        speakNextChunk();
      };

      utterance.onstart = () => {
        startedAnySpeech = true;
        if (chunk[0]) {
          highlightWord(chunk[0].wordIdx);
        }
        const msPerWord = Math.max(140, Math.round(320 / clampedRate));
        progressTimer = setInterval(() => {
          if (
            cancelled ||
            sawBoundary ||
            this.state.isPaused ||
            currentSession !== this.sessionCounter
          ) {
            return;
          }
          fallbackCursor = Math.min(chunk.length - 1, fallbackCursor + 1);
          highlightWord(chunk[fallbackCursor].wordIdx);
        }, msPerWord);
      };

      utterance.onboundary = (ev) => {
        if (cancelled || currentSession !== this.sessionCounter) return;
        if (ev.name && ev.name !== 'word') return;
        sawBoundary = true;
        const charIdx = typeof ev.charIndex === 'number' ? ev.charIndex : 0;
        let matched = offsets[0]?.wordIdx ?? 0;
        for (let i = 0; i < offsets.length; i++) {
          if (offsets[i].charStart <= charIdx) {
            matched = offsets[i].wordIdx;
          } else {
            break;
          }
        }
        highlightWord(matched);
      };

      utterance.onend = () => {
        startedAnySpeech = true;
        settleChunk(false);
      };

      utterance.onerror = (ev) => {
        const code = (ev as SpeechSynthesisErrorEvent)?.error;
        if (code === 'interrupted' || code === 'canceled') {
          return;
        }
        settleChunk(true, code);
      };

      // Safety watchdog in case a mobile browser silently drops `onend`
      const maxChunkMs = Math.max(
        9_000,
        Math.round((chunk.length * 1_100) / Math.max(0.5, clampedRate))
      );
      chunkWatchdog = setTimeout(() => {
        settleChunk(false);
      }, maxChunkMs);

      try {
        synth.speak(utterance);
      } catch {
        settleChunk(true);
      }
    };

    this.activeBrowserFallback = {
      session: currentSession,
      paragraphId,
      cancel: () => {
        cancelled = true;
        clearTimers();
        try {
          synth.cancel();
        } catch {}
      },
      pause: () => {
        try {
          synth.pause();
        } catch {}
      },
      resume: () => {
        try {
          synth.resume();
        } catch {}
      },
    };

    try {
      synth.cancel();
    } catch {}
    speakNextChunk();
  }

  public async speakParagraph(
    paragraphId: string,
    text: string,
    rate: number = this.state.rate,
    lang: SupportedDocLang = this.state.lang,
    onDone?: (paragraphId: string) => void,
    startWordIndex: number = 0,
    isHeading: boolean = false,
    segments?: SpeechSegment[],
    suppressTrailingBreath: boolean = false
  ) {
    const useNativeDeviceTts = shouldUseNativeDeviceTts();
    const nativeWithRemoteServer = isNativeWithRemoteVoiceServer();
    if (!useNativeDeviceTts) {
      this.probeHardwareAudioLatency();
      this.primePersistentAudioForGesture();
    }

    const clampedRate =
      Math.round(Math.max(0.5, Math.min(2.0, rate)) * 100) / 100;
    const edgeRateStr = this.formatEdgeRate(clampedRate);
    const safeLang = normalizeDocLang(lang);
    const voice = this.resolvePreferredVoice(safeLang);
    const cacheKey = this.buildCacheKey(
      text,
      voice,
      edgeRateStr,
      this.state.skipCitations
    );

    // Abort any idle client pre-pull immediately when user starts playing,
    // and preserve an in-flight lookahead prefetch if it matches this paragraph.
    this.cancelClientPrewarmPull();
    this.cancelPendingPrefetch(cacheKey);
    this.stopInternal(false, false);

    if (onDone !== undefined) {
      this.onParagraphFinished = onDone;
    }

    const currentSession = ++this.sessionCounter;

    // Immediately skip non-speakable blocks (e.g. horizontal rules, stray symbols, pure citations)
    if (!hasSpeakableSpeechText(text, this.state.skipCitations)) {
      const doneCb = this.onParagraphFinished;
      if (doneCb) {
        queueMicrotask(() => {
          if (currentSession === this.sessionCounter) {
            doneCb(paragraphId);
          }
        });
      }
      return;
    }

    this.activeUnitId = paragraphId;
    this.activeSegments =
      segments && segments.length > 0 ? segments : null;
    this.activeSuppressTrailingBreath = Boolean(suppressTrailingBreath);
    this.activeMergedWordIndex = -1;
    this.activeParagraphText = text;
    this.activeIsHeading = isHeading;

    const initialTokens = tokenizeParagraphWords(text);
    const initialWords: SynthesizedWordTiming[] = initialTokens.map((w, i) => ({
      text: w,
      start: Math.round((i * 250) / clampedRate),
      end: Math.round(((i + 1) * 250) / clampedRate),
    }));

    const clampedStartIdx =
      initialWords.length > 0
        ? Math.max(0, Math.min(startWordIndex, initialWords.length - 1))
        : 0;

    const initialVisual = this.resolveVisualWordPosition(clampedStartIdx);
    const alreadyCached = useNativeDeviceTts
      ? undefined
      : this.synthesisCache.get(cacheKey);

    const bypassRemoteForNow =
      nativeWithRemoteServer &&
      !alreadyCached &&
      (isDeviceOffline() || this.remoteServerState === 'waking');

    this.state = {
      isPlaying: true,
      isPaused: false,
      isSynthesizing:
        !useNativeDeviceTts && !bypassRemoteForNow && !alreadyCached,
      isUpdatingRate: false,
      paragraphId: initialVisual.paragraphId,
      // Wait for real audio playback before lighting up the active word marker!
      wordIndex: -1,
      totalWords: initialWords.length,
      currentWordText: initialWords[clampedStartIdx]?.text || '',
      currentTimeMs: 0,
      syncBufferMs: this.state.syncBufferMs,
      words: initialWords,
      rate: clampedRate,
      edgeRateParam: edgeRateStr,
      lang: safeLang,
      voice,
      skipCitations: this.state.skipCitations,
      lastError: null,
    };
    this.clearAllDomHighlights();

    // Native APK without a configured external TTS server: speak directly on device
    // using `@capacitor-community/text-to-speech` without hitting `/synthesize`.
    if (useNativeDeviceTts) {
      void this.speakWithNativeCapacitorTts(
        paragraphId,
        text,
        clampedRate,
        safeLang,
        voice,
        currentSession,
        clampedStartIdx
      );
      return;
    }

    // Native APK WITH remote server configured, while offline or server is waking up:
    // speak this paragraph immediately with the tablet's voice and keep polling /api/health
    // in the background so studio voices take over automatically on the next paragraph.
    if (bypassRemoteForNow) {
      this.wakeUpRemoteVoiceServer();
      if (!this.hasNotifiedNativeFallback) {
        this.hasNotifiedNativeFallback = true;
        this.reportSpeechError(
          isDeviceOffline()
            ? 'Offline — using tablet voice.'
            : 'Voice server is waking up — using tablet voice for now.'
        );
      }
      void this.speakWithNativeCapacitorTts(
        paragraphId,
        text,
        clampedRate,
        safeLang,
        voice,
        currentSession,
        clampedStartIdx
      );
      return;
    }

    // Track desired start index in case user clicks another word while synthesizing
    let pendingTargetWordIdx = clampedStartIdx;

    if (alreadyCached) {
      this.attachAndPlayAudio(
        alreadyCached,
        clampedRate,
        currentSession,
        pendingTargetWordIdx,
        0,
        true,
        cacheKey
      );
      this.emit();
      return;
    }

    this.emit();

    const controller = new AbortController();
    this.foregroundAbortController = controller;

    const advanceAfterSkipped = () => {
      if (currentSession !== this.sessionCounter) return;
      const doneCb = this.onParagraphFinished;
      if (doneCb) {
        setTimeout(() => {
          if (currentSession === this.sessionCounter) {
            doneCb(paragraphId);
          }
        }, 0);
      } else {
        this.stopInternal(false);
      }
    };

    const fallbackToNativeWhileWaking = () => {
      if (nativeWithRemoteServer) {
        this.remoteServerState = 'waking';
        this.wakeUpRemoteVoiceServer();
      }
      if (!this.hasNotifiedNativeFallback) {
        this.hasNotifiedNativeFallback = true;
        this.reportSpeechError(
          isDeviceOffline()
            ? 'Offline — using tablet voice.'
            : nativeWithRemoteServer
              ? 'Voice server is waking up — using tablet voice for now.'
              : 'Voice server unreachable — using device voice.'
        );
      }
      void this.speakWithNativeCapacitorTts(
        paragraphId,
        text,
        clampedRate,
        safeLang,
        voice,
        currentSession,
        pendingTargetWordIdx
      );
    };

    try {
      let entry: CachedSynthesisEntry | null = null;
      let lastErr: unknown = null;
      // On APK with remote server, allow a single ~8s attempt so cold-starting
      // servers never create long silences; web keeps its resilient multi-retry loop.
      const retryDelaysMs = nativeWithRemoteServer ? [] : [550, 1350];
      const foregroundTimeoutMs = nativeWithRemoteServer
        ? this.nativeRemoteSynthesisTimeoutMs
        : undefined;

      for (let attempt = 0; attempt <= retryDelaysMs.length; attempt++) {
        if (currentSession !== this.sessionCounter || controller.signal.aborted) {
          return;
        }
        try {
          entry = await this.fetchOrGetCachedSynthesis(
            text,
            voice,
            edgeRateStr,
            this.state.skipCitations,
            controller.signal,
            'high',
            foregroundTimeoutMs
          );
          break;
        } catch (attemptErr: unknown) {
          lastErr = attemptErr;
          // ONLY exit silently when THIS foreground session was genuinely cancelled/replaced
          if (
            currentSession !== this.sessionCounter ||
            controller.signal.aborted
          ) {
            return;
          }
          const errMsg = attemptErr instanceof Error ? attemptErr.message : '';
          if (/HTTP 400|Text cannot be empty/i.test(errMsg)) {
            break;
          }
          if (attempt < retryDelaysMs.length) {
            console.warn(
              `Neural TTS attempt ${attempt + 1} failed, retrying in ${retryDelaysMs[attempt]}ms:`,
              attemptErr
            );
            await new Promise((r) => setTimeout(r, retryDelaysMs[attempt]));
          }
        }
      }

      if (currentSession !== this.sessionCounter || controller.signal.aborted) {
        return;
      }

      if (!entry) {
        console.warn(
          'Neural TTS server unreachable after retries; switching to local voice for this paragraph:',
          lastErr
        );
        if (this.state.paragraphId === paragraphId && this.state.wordIndex >= 0) {
          pendingTargetWordIdx = this.state.wordIndex;
        }
        if (isCapacitorNativePlatform()) {
          fallbackToNativeWhileWaking();
          return;
        }
        this.speakWithBrowserSpeechFallback(
          paragraphId,
          text,
          clampedRate,
          safeLang,
          currentSession,
          pendingTargetWordIdx
        );
        return;
      }

      if (nativeWithRemoteServer) {
        this.markRemoteServerReady();
      }

      if (entry.skipped || !entry.audioBase64) {
        this.state.isSynthesizing = false;
        this.emit();
        advanceAfterSkipped();
        return;
      }

      if (this.state.paragraphId === paragraphId && this.state.wordIndex >= 0) {
        pendingTargetWordIdx = this.state.wordIndex;
      }

      this.consecutiveFailureCount = 0;
      this.hasNotifiedNativeFallback = false;
      this.state.isSynthesizing = false;
      this.attachAndPlayAudio(
        entry,
        clampedRate,
        currentSession,
        pendingTargetWordIdx,
        0,
        true,
        cacheKey
      );
      this.emit();
    } catch (err: unknown) {
      if (currentSession !== this.sessionCounter || controller.signal.aborted) {
        return;
      }
      console.error('Unexpected neural TTS error, using local fallback:', err);
      if (isCapacitorNativePlatform()) {
        fallbackToNativeWhileWaking();
        return;
      }
      this.speakWithBrowserSpeechFallback(
        paragraphId,
        text,
        clampedRate,
        safeLang,
        currentSession,
        pendingTargetWordIdx
      );
    }
  }

  public pause() {
    if (!this.state.isPlaying || this.state.isPaused) return;
    this.stopAnimationFrame();
    if (this.activeNativeSpeech) {
      this.stopNativeCapacitorTts();
    }
    if (this.audioElement && !this.audioElement.paused) {
      this.audioElement.pause();
    }
    if (this.activeBrowserFallback) {
      this.activeBrowserFallback.pause();
    }
    this.clearAllDomHighlights();
    this.state.isPaused = true;
    this.emit();
  }

  public resume() {
    if (!this.state.isPlaying || !this.state.isPaused) return;
    this.state.isPaused = false;
    if (this.state.paragraphId && this.state.wordIndex >= 0) {
      this.applyDomHighlight(this.state.paragraphId, this.state.wordIndex);
      if (this.activeMergedWordIndex >= 0) {
        const nowPerf =
          typeof performance !== 'undefined' ? performance.now() : Date.now();
        this.seekFloorMergedIdx = this.activeMergedWordIndex;
        this.seekFloorUntilPerfMs = nowPerf + 120;
      }
    }
    this.emit();
    if (
      this.activeEngine === 'native' &&
      this.state.paragraphId &&
      this.activeParagraphText
    ) {
      const resumeIdx = Math.max(
        0,
        this.activeMergedWordIndex >= 0
          ? this.activeMergedWordIndex
          : Math.max(0, this.state.wordIndex)
      );
      const nextSession = ++this.sessionCounter;
      void this.speakWithNativeCapacitorTts(
        this.activeUnitId || this.state.paragraphId,
        this.activeParagraphText,
        this.state.rate,
        this.state.lang,
        this.state.voice,
        nextSession,
        resumeIdx
      );
    } else if (this.activeBrowserFallback) {
      this.activeBrowserFallback.resume();
    } else if (this.audioElement) {
      this.audioElement.muted = false;
      this.audioElement.volume = 1.0;
      this.audioLeveler.resumeIfNeeded();
      this.audioElement.play().catch(() => {});
      this.startSyncLoop(
        this.sessionCounter,
        this.activeEarlyEndCallback ?? undefined,
        this.activeHasExactBoundaries
      );
    } else if (this.state.paragraphId && this.activeParagraphText) {
      // Recover cleanly if paused during a transient outage without an active audio handle
      void this.speakParagraph(
        this.activeUnitId || this.state.paragraphId,
        this.activeParagraphText,
        this.state.rate,
        this.state.lang,
        undefined,
        Math.max(0, this.activeMergedWordIndex >= 0 ? this.activeMergedWordIndex : this.state.wordIndex),
        this.activeIsHeading,
        this.activeSegments ?? undefined,
        this.activeSuppressTrailingBreath
      );
    }
  }

  private stopInternal(clearCallback: boolean, shouldEmit: boolean = true) {
    this.sessionCounter++;
    this.rateUpdateCounter++;
    if (this.foregroundAbortController) {
      this.foregroundAbortController.abort();
      this.foregroundAbortController = null;
    }
    this.stopNativeCapacitorTts();
    this.stopBrowserSpeechFallback();
    this.detachAudioListeners();
    this.clearRateDebounce();
    this.stopAnimationFrame();
    this.clearAllDomHighlights();
    this.activeUnitId = null;
    this.activeSegments = null;
    this.activeMergedWordIndex = -1;
    this.activeSuppressTrailingBreath = false;
    this.activeParagraphText = '';
    this.activeIsHeading = false;
    this.activeEarlyEndCallback = null;
    this.activeHasExactBoundaries = false;
    this.activeCacheKey = null;
    this.lastRawAudioTimeSec = -1;
    this.seekFloorMergedIdx = -1;
    this.seekFloorUntilPerfMs = 0;

    if (this.audioElement) {
      try {
        this.audioElement.pause();
      } catch {}
      this.audioElement = null;
    }

    if (clearCallback) {
      this.audioLeveler.resetToUnity();
      this.consecutiveFailureCount = 0;
      this.hasNotifiedNativeFallback = false;
      this.lastLookaheadArgs = null;
      this.onParagraphFinished = null;
      this.cancelPendingPrefetch();
      this.cancelClientPrewarmPull();
    }

    this.state = {
      ...this.state,
      isPlaying: false,
      isPaused: false,
      isSynthesizing: false,
      isUpdatingRate: false,
      paragraphId: null,
      wordIndex: -1,
      totalWords: 0,
      currentWordText: '',
      currentTimeMs: 0,
      words: [],
    };
    if (shouldEmit) {
      this.emit();
    }
  }

  public stop() {
    this.stopInternal(true);
  }

  public setSyncBufferMs(bufferMs: number) {
    const clamped = Math.round(Math.max(-120, Math.min(120, bufferMs)));
    this.state.syncBufferMs = clamped;
    if (this.state.isPlaying && !this.state.isPaused) {
      this.syncCurrentTimeToWords();
    }
    this.emit();
  }

  public setRate(newRate: number) {
    const clampedRate =
      Math.round(Math.max(0.5, Math.min(2.0, newRate)) * 100) / 100;
    const edgeRateStr = this.formatEdgeRate(clampedRate);

    this.cancelClientPrewarmPull();
    this.state.rate = clampedRate;
    this.state.edgeRateParam = edgeRateStr;

    // 1. Instant pitch-preserved playbackRate adjustment for zero-latency responsiveness
    if (this.audioElement) {
      const relativeRate = clampedRate / (this.baseSynthesisRate || 1.0);
      try {
        this.audioElement.preservesPitch = true;
        this.audioElement.playbackRate = Math.max(
          0.5,
          Math.min(2.0, relativeRate)
        );
        this.lastRawAudioTimeSec = -1;
      } catch {}
    }

    // 2. Seamlessly apply the new speed on native device TTS or re-synthesize on neural server
    if (
      this.state.isPlaying &&
      this.state.paragraphId &&
      this.activeParagraphText
    ) {
      if (this.isUsingNativeSpeechEngine()) {
        this.restartNativeSpeechFromCurrentPosition(undefined, 140);
        return;
      }
      if (this.activeBrowserFallback) {
        if (!this.state.isPaused) {
          this.restartBrowserFallbackFromCurrentPosition();
        } else {
          this.emit();
        }
        return;
      }
      this.clearRateDebounce();
      const updateId = ++this.rateUpdateCounter;
      const activeSession = this.sessionCounter;
      const textToSynthesize = this.activeParagraphText;
      const activeVoice = this.state.voice;
      const skipCitations = this.state.skipCitations;

      this.state.isUpdatingRate = true;
      this.emit();

      this.rateDebounceTimer = setTimeout(async () => {
        const hotSwapController = new AbortController();
        this.hotSwapAbortController = hotSwapController;
        try {
          const entry = await this.fetchOrGetCachedSynthesis(
            textToSynthesize,
            activeVoice,
            edgeRateStr,
            skipCitations,
            hotSwapController.signal,
            'high',
            isNativeWithRemoteVoiceServer()
              ? this.nativeRemoteSynthesisTimeoutMs
              : undefined
          );

          if (
            hotSwapController.signal.aborted ||
            activeSession !== this.sessionCounter ||
            updateId !== this.rateUpdateCounter ||
            !this.state.isPlaying
          ) {
            return;
          }

          this.state.isUpdatingRate = false;

          if (!entry.rawWords || entry.rawWords.length === 0) {
            this.emit();
            return;
          }

          // Voice-lock: never hot-swap an active studio EdgeTTS voice to a fallback voice mid-paragraph!
          if (this.activeEngine === 'edge' && entry.engine !== 'edge') {
            this.emit();
            return;
          }

          const currentWordIdx = Math.max(
            0,
            this.activeMergedWordIndex >= 0
              ? this.activeMergedWordIndex
              : this.state.wordIndex
          );
          let intraFraction = 0;
          if (this.audioElement && this.state.words[currentWordIdx]) {
            const oldW = this.state.words[currentWordIdx];
            const oldDur = oldW.end - oldW.start;
            const currentMs = this.getHighPrecisionTimeMs(this.audioElement);
            if (oldDur > 0 && currentMs >= oldW.start) {
              intraFraction = Math.max(
                0,
                Math.min(0.85, (currentMs - oldW.start) / oldDur)
              );
            }
          }

          this.attachAndPlayAudio(
            entry,
            clampedRate,
            activeSession,
            currentWordIdx,
            intraFraction,
            !this.state.isPaused,
            this.buildCacheKey(
              textToSynthesize,
              activeVoice,
              edgeRateStr,
              skipCitations
            )
          );
          this.emit();
        } catch (err) {
          if (
            hotSwapController.signal.aborted ||
            activeSession !== this.sessionCounter ||
            updateId !== this.rateUpdateCounter
          ) {
            return;
          }
          console.warn(
            'Dynamic neural rate update fell back to pitch-preserved playbackRate:',
            err
          );
          if (updateId === this.rateUpdateCounter) {
            this.state.isUpdatingRate = false;
            this.emit();
          }
        } finally {
          if (this.hotSwapAbortController === hotSwapController) {
            this.hotSwapAbortController = null;
          }
        }
      }, 360);
    } else {
      this.emit();
    }
  }

  public seekToWordIndex(wordIdx: number, autoResume: boolean = false) {
    const words = this.state.words;
    if (!Array.isArray(words) || words.length === 0) return;

    const spokenIdx = this.findNearestSpokenIndex(words, wordIdx);
    const targetWord = words[spokenIdx];
    if (!targetWord) return;

    this.activeMergedWordIndex = spokenIdx;
    const visual = this.resolveVisualWordPosition(spokenIdx);
    this.state.paragraphId = visual.paragraphId;
    this.state.wordIndex = visual.wordIndex;
    this.state.currentWordText = String(targetWord.text || '');
    this.state.currentTimeMs = Math.round(targetWord.start || 0);
    if (!this.state.isPaused && !this.state.isSynthesizing) {
      this.applyDomHighlight(visual.paragraphId, visual.wordIndex);
    }

    if (this.isUsingNativeSpeechEngine() && this.state.isPlaying) {
      if (autoResume && this.state.isPaused) {
        this.state.isPaused = false;
      }
      if (!this.state.isPaused) {
        this.restartNativeSpeechFromCurrentPosition(spokenIdx, 0);
        return;
      }
      this.emit();
      return;
    }

    if (this.activeBrowserFallback && this.state.isPlaying) {
      if (autoResume && this.state.isPaused) {
        this.state.isPaused = false;
      }
      if (!this.state.isPaused) {
        this.restartBrowserFallbackFromCurrentPosition(spokenIdx);
        return;
      }
      this.emit();
      return;
    }

    if (this.audioElement) {
      if (Number.isFinite(targetWord.start) && targetWord.start >= 0) {
        try {
          const preRollSec = Math.max(0, (targetWord.start - 8) / 1000);
          const nowPerf =
            typeof performance !== 'undefined' ? performance.now() : Date.now();
          this.audioElement.currentTime = preRollSec;
          this.lastRawAudioTimeSec = this.audioElement.currentTime;
          this.lastPerfNowMs = nowPerf;
          this.seekFloorMergedIdx = spokenIdx;
          this.seekFloorUntilPerfMs = nowPerf + 140;
        } catch {}
      }
      if (autoResume && this.state.isPaused) {
        this.resume();
        return;
      }
    }

    this.emit();
  }

  public setLang(newLang: SupportedDocLang) {
    const safeLang = normalizeDocLang(newLang);
    const newVoice = this.resolvePreferredVoice(safeLang);

    this.cancelClientPrewarmPull();
    this.state.lang = safeLang;
    this.state.voice = newVoice;
    this.cancelPendingPrefetch();

    if (
      this.state.isPlaying &&
      this.state.paragraphId &&
      this.activeParagraphText
    ) {
      this.hotSwapActiveVoice(newVoice);
    } else {
      this.emit();
    }
  }

  public getPreferredVoiceForLang(lang: SupportedDocLang): SupportedNeuralVoice {
    return this.resolvePreferredVoice(lang);
  }

  public setPreferredVoiceForLang(
    lang: SupportedDocLang,
    newVoice: SupportedNeuralVoice
  ) {
    const safeLang = normalizeDocLang(lang);
    if (!isVoiceValidForLang(newVoice, safeLang)) return;

    this.preferredVoiceByLang[safeLang] = newVoice;
    this.savePreferredVoices();

    if (normalizeDocLang(this.state.lang) === safeLang) {
      this.setVoice(newVoice);
    } else {
      this.emit();
    }
  }

  public setVoice(newVoice: SupportedNeuralVoice) {
    const safeLang = normalizeDocLang(this.state.lang);
    if (!isVoiceValidForLang(newVoice, safeLang)) return;

    this.cancelClientPrewarmPull();
    this.preferredVoiceByLang[safeLang] = newVoice;
    this.savePreferredVoices();
    this.state.voice = newVoice;
    this.cancelPendingPrefetch();

    if (
      this.state.isPlaying &&
      this.state.paragraphId &&
      this.activeParagraphText
    ) {
      this.hotSwapActiveVoice(newVoice);
    } else {
      this.emit();
    }
  }

  private restartBrowserFallbackFromCurrentPosition(overrideWordIndex?: number) {
    if (
      !this.state.isPlaying ||
      !this.state.paragraphId ||
      !this.activeParagraphText
    ) {
      return;
    }
    const startIdx = Math.max(
      0,
      overrideWordIndex !== undefined
        ? overrideWordIndex
        : this.activeMergedWordIndex >= 0
          ? this.activeMergedWordIndex
          : this.state.wordIndex
    );
    this.speakWithBrowserSpeechFallback(
      this.state.paragraphId,
      this.activeParagraphText,
      this.state.rate,
      this.state.lang,
      this.sessionCounter,
      startIdx
    );
  }

  private hotSwapActiveVoice(newVoice: SupportedNeuralVoice) {
    if (this.isUsingNativeSpeechEngine()) {
      this.restartNativeSpeechFromCurrentPosition(undefined, 0);
      return;
    }
    if (this.activeBrowserFallback) {
      if (!this.state.isPaused) {
        this.restartBrowserFallbackFromCurrentPosition();
      } else {
        this.emit();
      }
      return;
    }
    this.clearRateDebounce();
    const updateId = ++this.rateUpdateCounter;
    const activeSession = this.sessionCounter;
    const textToSynthesize = this.activeParagraphText;
    const edgeRateStr = this.state.edgeRateParam;
    const currentRate = this.state.rate;
    const skipCitations = this.state.skipCitations;

    const hotSwapController = new AbortController();
    this.hotSwapAbortController = hotSwapController;
    this.state.isUpdatingRate = true;
    this.emit();

    void (async () => {
      try {
        const entry = await this.fetchOrGetCachedSynthesis(
          textToSynthesize,
          newVoice,
          edgeRateStr,
          skipCitations,
          hotSwapController.signal,
          'high',
          isNativeWithRemoteVoiceServer()
            ? this.nativeRemoteSynthesisTimeoutMs
            : undefined
        );

        if (
          hotSwapController.signal.aborted ||
          activeSession !== this.sessionCounter ||
          updateId !== this.rateUpdateCounter ||
          !this.state.isPlaying
        ) {
          return;
        }

        this.state.isUpdatingRate = false;

        if (!entry.rawWords || entry.rawWords.length === 0) {
          this.emit();
          return;
        }

        const currentWordIdx = Math.max(
          0,
          this.activeMergedWordIndex >= 0
            ? this.activeMergedWordIndex
            : this.state.wordIndex
        );
        this.attachAndPlayAudio(
          entry,
          currentRate,
          activeSession,
          currentWordIdx,
          0,
          !this.state.isPaused,
          this.buildCacheKey(
            textToSynthesize,
            newVoice,
            edgeRateStr,
            skipCitations
          )
        );
        this.emit();
      } catch (err) {
        if (
          hotSwapController.signal.aborted ||
          activeSession !== this.sessionCounter ||
          updateId !== this.rateUpdateCounter
        ) {
          return;
        }
        console.warn('Could not switch voice mid-paragraph:', err);
        if (updateId === this.rateUpdateCounter) {
          this.state.isUpdatingRate = false;
          this.emit();
        }
      } finally {
        if (this.hotSwapAbortController === hotSwapController) {
          this.hotSwapAbortController = null;
        }
      }
    })();
  }

  public setSkipCitations(skip: boolean) {
    this.cancelClientPrewarmPull();
    this.cancelPendingPrefetch();
    this.lastPrewarmSignature = '';
    if (this.prewarmAbortController) {
      this.prewarmAbortController.abort();
      this.prewarmAbortController = null;
    }
    this.state.skipCitations = Boolean(skip);

    if (
      this.state.isPlaying &&
      this.state.paragraphId &&
      this.activeParagraphText
    ) {
      if (this.isUsingNativeSpeechEngine()) {
        this.restartNativeSpeechFromCurrentPosition(undefined, 0);
        return;
      }
      if (this.activeBrowserFallback) {
        if (!this.state.isPaused) {
          this.restartBrowserFallbackFromCurrentPosition();
        } else {
          this.emit();
        }
        return;
      }
      this.clearRateDebounce();
      const updateId = ++this.rateUpdateCounter;
      const activeSession = this.sessionCounter;
      const textToSynthesize = this.activeParagraphText;
      const activeVoice = this.state.voice;
      const edgeRateStr = this.state.edgeRateParam;
      const currentRate = this.state.rate;
      const skipCitations = this.state.skipCitations;

      const hotSwapController = new AbortController();
      this.hotSwapAbortController = hotSwapController;
      this.state.isUpdatingRate = true;
      this.emit();

      void (async () => {
        try {
          const entry = await this.fetchOrGetCachedSynthesis(
            textToSynthesize,
            activeVoice,
            edgeRateStr,
            skipCitations,
            hotSwapController.signal,
            'high',
            isNativeWithRemoteVoiceServer()
              ? this.nativeRemoteSynthesisTimeoutMs
              : undefined
          );

          if (
            hotSwapController.signal.aborted ||
            activeSession !== this.sessionCounter ||
            updateId !== this.rateUpdateCounter ||
            !this.state.isPlaying
          ) {
            return;
          }

          this.state.isUpdatingRate = false;

          if (!entry.rawWords || entry.rawWords.length === 0) {
            this.emit();
            return;
          }

          const currentWordIdx = Math.max(
            0,
            this.activeMergedWordIndex >= 0
              ? this.activeMergedWordIndex
              : this.state.wordIndex
          );
          this.attachAndPlayAudio(
            entry,
            currentRate,
            activeSession,
            currentWordIdx,
            0,
            !this.state.isPaused,
            this.buildCacheKey(
              textToSynthesize,
              activeVoice,
              edgeRateStr,
              skipCitations
            )
          );
          this.emit();
        } catch (err) {
          if (
            hotSwapController.signal.aborted ||
            activeSession !== this.sessionCounter ||
            updateId !== this.rateUpdateCounter
          ) {
            return;
          }
          console.warn('Could not toggle skipCitations mid-paragraph:', err);
          if (updateId === this.rateUpdateCounter) {
            this.state.isUpdatingRate = false;
            this.emit();
          }
        } finally {
          if (this.hotSwapAbortController === hotSwapController) {
            this.hotSwapAbortController = null;
          }
        }
      })();
    } else {
      this.emit();
    }
  }
}

export const ttsEngine = new NeuralTTSEngine();
