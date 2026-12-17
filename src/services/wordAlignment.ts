export interface WordBoundaryTiming {
  text: string;
  start: number; // milliseconds
  end: number;   // milliseconds
}

const ABBREVIATION_EXPANSIONS: Record<string, string[]> = {
  dr: ['doctor', 'doktor', 'dottore', 'dottor'],
  dra: ['doctora'],
  dott: ['dottore', 'dottoressa', 'dottor'],
  prof: ['professor', 'professore', 'profesor', 'profesora'],
  mr: ['mister'],
  mrs: ['missus', 'mistress'],
  ms: ['miss'],
  sr: ['señor', 'senor'],
  sra: ['señora', 'senora'],
  sig: ['signor', 'signore', 'signora'],
  fig: ['figure', 'figur', 'figura'],
  eq: ['equation', 'ekvation', 'equazione', 'ecuación', 'ecuacion'],
  vs: ['versus', 'mot', 'contro', 'contra'],
  etc: ['etcetera', 'etcétera'],
  ecc: ['eccetera'],
  es: ['esempio'],
  ej: ['ejemplo'],
  cfr: ['confronta', 'compárese', 'comparese'],
  approx: ['approximately'],
  dept: ['department'],
  st: ['saint', 'street'],
  no: ['number', 'nummer', 'numero', 'número'],
  num: ['numero', 'número'],
  núm: ['número', 'numero'],
  vol: ['volume', 'volym', 'volumen'],
  ch: ['chapter'],
  kap: ['kapitel'],
  cap: ['capitolo', 'capítulo', 'capitulo'],
  pag: ['pagina', 'página'],
  pagg: ['pagine'],
  pág: ['página', 'pagina'],
  págs: ['páginas', 'paginas'],
  art: ['articolo', 'artículo', 'articulo'],
};

/**
 * Unescapes XML/SSML entities frequently emitted in EdgeTTS WordBoundary events
 * (e.g. `&amp;` -> `&`, `&lt; 40 mmHg` -> `< 40 mmHg`).
 */
export function unescapeXmlEntities(input: string): string {
  if (!input || !input.includes('&')) return input || '';
  return input
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : _m;
    });
}

/**
 * Normalizes Unicode diacritics (NFC), PDF typographic ligatures (ﬁ, ﬂ, ﬀ, ﬃ, ﬄ),
 * Italian/Romance curly apostrophes, and strips invisible soft-hyphens, zero-width
 * characters, and footnote daggers so TTS voices pronounce words cleanly without
 * stumbling, pausing awkwardly, or switching accent mid-phrase.
 */
export function normalizeTokenForSpeech(token: string): string {
  if (!token) return '';
  return token
    .normalize('NFC')
    .replace(/\uFB00/g, 'ff')
    .replace(/\uFB01/g, 'fi')
    .replace(/\uFB02/g, 'fl')
    .replace(/\uFB03/g, 'ffi')
    .replace(/\uFB04/g, 'ffl')
    .replace(/\uFB05|\uFB06/g, 'st')
    .replace(/[\u00AD\u200B\u200C\u200D\uFEFF]/g, '')
    .replace(/[\u2018\u2019\u02BC]/g, "'")
    .replace(/[†‡]/g, '');
}

/**
 * Splits a paragraph into non-whitespace tokens using the exact same ordering
 * as DOM word spans (`#tts-word-${paraId}-${wordIdx}`).
 */
export function tokenizeParagraphWords(text: string): string[] {
  const parts = String(text || '').split(/(\s+)/);
  const words: string[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p && !/^\s+$/.test(p)) {
      words.push(p);
    }
  }
  return words;
}

/**
 * Returns true if a token consists purely of silent punctuation or decorative bullets
 * (e.g. `—`, `–`, `-`, `•`, `"`, `(`, `)`) for which neural TTS emits no WordBoundary.
 * Spoken symbols (`%`, `&`, `<`, `>`, `=`, `+`, `$`, `€`, `£`, `§`, `@`, `#`) return false.
 */
export function isSilentPunctuationToken(token: string): boolean {
  const cleaned = normalizeTokenForSpeech(unescapeXmlEntities(token)).trim();
  if (!cleaned) return true;
  return !/[\p{L}\p{N}%&<>=+±×÷$€£¥§@#°µμ]/u.test(cleaned);
}

/**
 * Returns true if a token is a standalone list bullet (`•`, `▪`, `◦`, `▸`, `►`)
 * that should not be spoken aloud as "bullet" by TTS.
 */
export function isDecorativeBulletToken(token: string): boolean {
  return /^[•▪◦▸►◆◇‣⁃]+$/.test(String(token || '').trim());
}

/**
 * Canonical comparison key for aligning PDF tokens against TTS WordBoundary text.
 */
export function normalizeAlignKey(raw: string): string {
  const unescaped = normalizeTokenForSpeech(unescapeXmlEntities(String(raw || '')));
  return unescaped
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}%&<>=+±×÷$€£¥§@#°]/gu, '');
}

/**
 * Estimates relative acoustic speaking duration of a token when subdividing
 * a multi-token WordBoundary (e.g. `< 40 mmHg` -> `<`, `40`, `mmHg)`).
 */
export function estimateSpokenTokenWeight(token: string): number {
  const clean = normalizeTokenForSpeech(unescapeXmlEntities(String(token || ''))).trim();
  if (!clean || isSilentPunctuationToken(clean)) return 0.1;

  let weight = 0.55;

  // Spoken mathematical / unit / symbol expansions
  const symbolMatches = clean.match(/[%&<>=+±×÷$€£¥§@#°]/g);
  if (symbolMatches) {
    weight += symbolMatches.length * 1.85;
  }

  // Spoken digits (each digit typically expands to 1–2 syllables, e.g. "forty", "point five")
  const digitMatches = clean.match(/\d/g);
  if (digitMatches) {
    weight += digitMatches.length * 1.25;
  }

  // Letters & vowel nuclei (syllables)
  const lettersOnly = clean.replace(/[^\p{L}]/gu, '');
  if (lettersOnly.length > 0) {
    const vowelClusters = lettersOnly.match(/[aeiouyåäöæøüáéíóúàèìòù]+/gi);
    const syllables = vowelClusters ? vowelClusters.length : 1;
    // All-caps or mixed-case technical units like mmHg, pO2, ATP, RNA take longer per char
    const isAcronymOrUnit =
      lettersOnly.length <= 5 &&
      /[A-Z]/.test(lettersOnly) &&
      (!vowelClusters || /[A-Z]{2,}|[a-z][A-Z]/.test(lettersOnly));

    if (isAcronymOrUnit) {
      weight += lettersOnly.length * 1.15;
    } else {
      weight += syllables * 1.1 + lettersOnly.length * 0.24;
    }
  }

  // Clause-final lengthening before punctuation
  if (/[.!?;:][”"')\]}]*$/.test(clean)) {
    weight += 0.45;
  } else if (/[,—–][”"')\]}]*$/.test(clean)) {
    weight += 0.25;
  }

  return Math.max(0.25, weight);
}

function charEditDistance(a: string, b: string): number {
  if (a === b) return 0;
  const la = a.length;
  const lb = b.length;
  if (la === 0) return lb;
  if (lb === 0) return la;

  let prev = new Uint16Array(lb + 1);
  let curr = new Uint16Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;

  for (let i = 1; i <= la; i++) {
    curr[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      const sub = prev[j - 1] + cost;
      const ins = curr[j - 1] + 1;
      const del = prev[j] + 1;
      curr[j] = sub < ins ? (sub < del ? sub : del) : ins < del ? ins : del;
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }
  return prev[lb];
}

function tokenMatchCost(srcKey: string, rawKey: string): number {
  if (srcKey === rawKey) return 0;
  if (!srcKey || !rawKey) return 1.0;

  // Check common academic abbreviations expanded by TTS (e.g. "dr" <-> "doctor")
  const expansions = ABBREVIATION_EXPANSIONS[srcKey];
  if (expansions && expansions.includes(rawKey)) {
    return 0.03;
  }

  const maxLen = Math.max(srcKey.length, rawKey.length);
  const dist = charEditDistance(srcKey, rawKey);
  let normCost = dist / maxLen;

  // Prefix/stem bonus if TTS normalized suffixes or symbols
  if (
    srcKey.length >= 2 &&
    rawKey.length >= 2 &&
    (srcKey.startsWith(rawKey) || rawKey.startsWith(srcKey))
  ) {
    normCost *= 0.65;
  }

  return Math.min(1.0, normCost);
}

const OP_MATCH_1_1 = 1;
const OP_SKIP_SRC = 2;
const OP_SKIP_RAW = 3;
// Encoded multi-step ops:
// 10 + m (m = 2..5): 1 source token spans m raw boundaries (many-to-1, e.g. `input/output` <- `input` + `output`)
// 20 + k (k = 2..5): k source tokens share 1 raw boundary (1-to-many, e.g. `<`, `40`, `mmHg)` <- `< 40 mmHg`)

/**
 * Globally aligns `sourceTokens` (whitespace-delimited tokens spoken in a paragraph)
 * to `rawWords` (WordBoundary events from neural TTS) using monotonic dynamic programming.
 *
 * Handles:
 * - Silent punctuation tokens (`—`, `–`, `"`, bullets) without shifting subsequent words
 * - XML entities (`&amp;`, `&lt;`, `&gt;`)
 * - 1-to-many compound boundaries (`&lt; 40 mmHg` -> `<`, `40`, `mmHg)`)
 * - Many-to-1 split words (`input/output` <- `input` + `output`, hyphenated compounds)
 * - Coarticulation micro-gap bridging for seamless visual flow
 */
export function alignWordBoundariesToTokens(
  sourceTokens: string[],
  rawWords: WordBoundaryTiming[]
): WordBoundaryTiming[] {
  const totalSrc = sourceTokens.length;
  if (totalSrc === 0) return [];

  const cleanRaw: WordBoundaryTiming[] = Array.isArray(rawWords)
    ? rawWords
        .filter((w) => w && typeof w.text === 'string')
        .map((w) => {
          const start = Math.max(0, Number(w.start) || 0);
          const end = Math.max(start + 28, Number(w.end) || start + 80);
          return {
            text: unescapeXmlEntities(w.text),
            start,
            end,
          };
        })
    : [];

  if (cleanRaw.length === 0) {
    let cursorMs = 0;
    return sourceTokens.map((tok) => {
      if (isSilentPunctuationToken(tok)) {
        return { text: tok, start: cursorMs, end: cursorMs };
      }
      const dur = Math.round(estimateSpokenTokenWeight(tok) * 145);
      const item = { text: tok, start: cursorMs, end: cursorMs + dur };
      cursorMs += dur;
      return item;
    });
  }

  // Separate spoken source tokens from silent punctuation tokens (`—`, etc.)
  const spokenSrcIndices: number[] = [];
  const srcKeys: string[] = [];
  for (let idx = 0; idx < totalSrc; idx++) {
    const tok = sourceTokens[idx];
    if (!isSilentPunctuationToken(tok)) {
      const key = normalizeAlignKey(tok);
      if (key.length > 0) {
        spokenSrcIndices.push(idx);
        srcKeys.push(key);
      }
    }
  }

  // Filter out any completely empty raw boundary tokens
  const validRaw: WordBoundaryTiming[] = [];
  const rawKeys: string[] = [];
  for (let j = 0; j < cleanRaw.length; j++) {
    const rk = normalizeAlignKey(cleanRaw[j].text);
    if (rk.length > 0) {
      validRaw.push(cleanRaw[j]);
      rawKeys.push(rk);
    }
  }

  const A = spokenSrcIndices.length;
  const B = validRaw.length;

  if (A === 0) {
    const start0 = cleanRaw[0].start;
    return sourceTokens.map((tok) => ({ text: tok, start: start0, end: start0 }));
  }

  // Spoken alignment array of length A (filled with matched or interpolated intervals)
  const spokenTimings: { start: number; end: number; matched: boolean }[] =
    new Array(A);

  // Ultra-fast exact 1:1 path when counts and keys match directly
  let isDirectOneToOne = A === B;
  if (isDirectOneToOne) {
    for (let i = 0; i < A; i++) {
      if (srcKeys[i] !== rawKeys[i]) {
        isDirectOneToOne = false;
        break;
      }
    }
  }

  if (isDirectOneToOne) {
    for (let i = 0; i < A; i++) {
      spokenTimings[i] = {
        start: validRaw[i].start,
        end: validRaw[i].end,
        matched: true,
      };
    }
  } else if (B === 0) {
    let cursor = cleanRaw[0].start;
    for (let i = 0; i < A; i++) {
      const dur = estimateSpokenTokenWeight(sourceTokens[spokenSrcIndices[i]]) * 140;
      spokenTimings[i] = { start: cursor, end: cursor + dur, matched: false };
      cursor += dur;
    }
  } else {
    // Dynamic Programming over (A + 1) x (B + 1)
    const stride = B + 1;
    const size = (A + 1) * stride;
    const dp = new Float64Array(size);
    const backOp = new Uint8Array(size);
    dp.fill(1e9);
    dp[0] = 0;

    const SKIP_PENALTY = 0.88;
    const MAX_GROUP = 5;

    for (let i = 0; i <= A; i++) {
      for (let j = 0; j <= B; j++) {
        const baseCost = dp[i * stride + j];
        if (baseCost >= 1e8) continue;

        // 1. (1, 1) match
        if (i < A && j < B) {
          const c = baseCost + tokenMatchCost(srcKeys[i], rawKeys[j]);
          const nextIdx = (i + 1) * stride + (j + 1);
          if (c < dp[nextIdx]) {
            dp[nextIdx] = c;
            backOp[nextIdx] = OP_MATCH_1_1;
          }
        }

        // 2. (1, m) merge: 1 source token spans m raw boundaries (e.g. `input/output` <- `input` + `output`)
        if (i < A && j + 1 < B) {
          let concatRaw = rawKeys[j];
          const maxM = Math.min(MAX_GROUP, B - j);
          for (let m = 2; m <= maxM; m++) {
            concatRaw += rawKeys[j + m - 1];
            const sim = tokenMatchCost(srcKeys[i], concatRaw);
            if (sim <= 0.45) {
              const c = baseCost + sim + 0.035 * (m - 1);
              const nextIdx = (i + 1) * stride + (j + m);
              if (c < dp[nextIdx]) {
                dp[nextIdx] = c;
                backOp[nextIdx] = 10 + m;
              }
            }
          }
        }

        // 3. (k, 1) split: k source tokens share 1 raw boundary (e.g. `<`, `40`, `mmHg)` <- `< 40 mmHg`)
        if (i + 1 < A && j < B) {
          let concatSrc = srcKeys[i];
          const maxK = Math.min(MAX_GROUP, A - i);
          for (let k = 2; k <= maxK; k++) {
            concatSrc += srcKeys[i + k - 1];
            const sim = tokenMatchCost(concatSrc, rawKeys[j]);
            if (sim <= 0.45) {
              const c = baseCost + sim + 0.035 * (k - 1);
              const nextIdx = (i + k) * stride + (j + 1);
              if (c < dp[nextIdx]) {
                dp[nextIdx] = c;
                backOp[nextIdx] = 20 + k;
              }
            }
          }
        }

        // 4. Skip source token (unspoken or elided)
        if (i < A) {
          const c = baseCost + SKIP_PENALTY;
          const nextIdx = (i + 1) * stride + j;
          if (c < dp[nextIdx]) {
            dp[nextIdx] = c;
            backOp[nextIdx] = OP_SKIP_SRC;
          }
        }

        // 5. Skip raw boundary (extra vocalized sub-token)
        if (j < B) {
          const c = baseCost + SKIP_PENALTY;
          const nextIdx = i * stride + (j + 1);
          if (c < dp[nextIdx]) {
            dp[nextIdx] = c;
            backOp[nextIdx] = OP_SKIP_RAW;
          }
        }
      }
    }

    // Backtrack from (A, B) to (0, 0)
    let ci = A;
    let cj = B;
    while (ci > 0 || cj > 0) {
      const op = backOp[ci * stride + cj];
      if (op === OP_MATCH_1_1 && ci > 0 && cj > 0) {
        spokenTimings[ci - 1] = {
          start: validRaw[cj - 1].start,
          end: validRaw[cj - 1].end,
          matched: true,
        };
        ci--;
        cj--;
      } else if (op >= 12 && op <= 15 && ci > 0) {
        const m = op - 10;
        const firstRaw = validRaw[cj - m];
        const lastRaw = validRaw[cj - 1];
        spokenTimings[ci - 1] = {
          start: firstRaw.start,
          end: Math.max(firstRaw.start + 35, lastRaw.end),
          matched: true,
        };
        ci--;
        cj -= m;
      } else if (op >= 22 && op <= 25 && cj > 0) {
        const k = op - 20;
        const rawSpan = validRaw[cj - 1];
        const spanStart = rawSpan.start;
        const spanDur = Math.max(k * 32, rawSpan.end - rawSpan.start);

        const weights: number[] = [];
        let totalW = 0;
        for (let s = 0; s < k; s++) {
          const w = estimateSpokenTokenWeight(
            sourceTokens[spokenSrcIndices[ci - k + s]]
          );
          weights.push(w);
          totalW += w;
        }
        totalW = totalW || k;

        let cursor = spanStart;
        for (let s = 0; s < k; s++) {
          const share = (weights[s] / totalW) * spanDur;
          const nextCursor = s === k - 1 ? spanStart + spanDur : cursor + share;
          spokenTimings[ci - k + s] = {
            start: cursor,
            end: Math.max(cursor + 25, nextCursor),
            matched: true,
          };
          cursor = nextCursor;
        }
        ci -= k;
        cj--;
      } else if (op === OP_SKIP_SRC && ci > 0) {
        spokenTimings[ci - 1] = { start: -1, end: -1, matched: false };
        ci--;
      } else if (op === OP_SKIP_RAW && cj > 0) {
        // Extend neighboring matched word if adjacent
        if (ci < A && spokenTimings[ci]?.matched) {
          spokenTimings[ci].start = Math.min(
            spokenTimings[ci].start,
            validRaw[cj - 1].start
          );
        }
        cj--;
      } else {
        // Safety fallback
        if (ci > 0 && cj > 0) {
          spokenTimings[ci - 1] = {
            start: validRaw[cj - 1].start,
            end: validRaw[cj - 1].end,
            matched: true,
          };
          ci--;
          cj--;
        } else if (ci > 0) {
          spokenTimings[ci - 1] = { start: -1, end: -1, matched: false };
          ci--;
        } else {
          cj--;
        }
      }
    }

    // Interpolate any rare unmatched spoken source tokens smoothly between matched neighbors
    let idx = 0;
    while (idx < A) {
      if (spokenTimings[idx].matched) {
        idx++;
        continue;
      }
      let runEnd = idx;
      while (runEnd < A && !spokenTimings[runEnd].matched) {
        runEnd++;
      }
      const prevMatched = idx > 0 ? spokenTimings[idx - 1] : null;
      const nextMatched = runEnd < A ? spokenTimings[runEnd] : null;

      const windowStart = prevMatched
        ? prevMatched.end
        : Math.max(0, (nextMatched?.start ?? validRaw[0].start) - (runEnd - idx) * 140);
      const windowEnd = nextMatched
        ? Math.max(windowStart + (runEnd - idx) * 35, nextMatched.start)
        : Math.max(
            windowStart + (runEnd - idx) * 130,
            validRaw[B - 1].end
          );

      // If prevMatched.end touched nextMatched.start directly, carve a small shared boundary window
      let adjStart = windowStart;
      let adjEnd = windowEnd;
      if (adjEnd - adjStart < (runEnd - idx) * 35 && prevMatched) {
        const borrow = Math.min(
          65,
          Math.max(20, (prevMatched.end - prevMatched.start) * 0.35)
        );
        prevMatched.end -= borrow;
        adjStart = prevMatched.end;
        adjEnd = Math.max(adjStart + (runEnd - idx) * 35, windowEnd);
      }

      const count = runEnd - idx;
      const step = (adjEnd - adjStart) / count;
      for (let k = 0; k < count; k++) {
        spokenTimings[idx + k] = {
          start: adjStart + k * step,
          end: adjStart + (k + 1) * step,
          matched: true,
        };
      }
      idx = runEnd;
    }
  }

  // Enforce strict monotonic progression & bridge tiny coarticulation gaps (< 80 ms)
  // while preserving genuine punctuation pauses (. , ; : —)
  for (let i = 0; i < A - 1; i++) {
    const curr = spokenTimings[i];
    const next = spokenTimings[i + 1];
    if (next.start < curr.start + 20) {
      next.start = curr.start + 20;
    }
    if (next.end < next.start + 28) {
      next.end = next.start + 28;
    }
    if (curr.end > next.start) {
      curr.end = Math.max(curr.start + 20, next.start);
    } else {
      const gap = next.start - curr.end;
      const srcWord = sourceTokens[spokenSrcIndices[i]];
      const hasClausePausePunct = /[.!?;:,—–][”"')\]}]*$/.test(srcWord);
      if (gap > 0 && gap <= 120 && !hasClausePausePunct) {
        curr.end = next.start;
      }
    }
  }

  // Reconstruct full `sourceTokens` array (inserting 0ms silent entries for `—`, bullets, etc.)
  const fullAligned: WordBoundaryTiming[] = new Array(totalSrc);
  let spokenPtr = 0;
  for (let idx = 0; idx < totalSrc; idx++) {
    if (spokenPtr < A && spokenSrcIndices[spokenPtr] === idx) {
      const st = spokenTimings[spokenPtr++];
      fullAligned[idx] = {
        text: sourceTokens[idx],
        start: Math.round(st.start * 100) / 100,
        end: Math.round(st.end * 100) / 100,
      };
    } else {
      const anchorMs =
        idx > 0
          ? fullAligned[idx - 1].end
          : Math.round(spokenTimings[0].start * 100) / 100;
      fullAligned[idx] = {
        text: sourceTokens[idx],
        start: anchorMs,
        end: anchorMs,
      };
    }
  }

  return fullAligned;
}
