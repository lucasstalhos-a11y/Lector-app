import {
  buildInstantRichWordExplanation,
  CURATED_LEXICON,
  condenseDefinitionToPunchy,
  detectWordLanguage,
  guessLemmaAndPos,
  type RichWordExplanation,
  type SupportedWordLang,
} from './wordLexicon.ts';

export interface WordLookupRequest {
  word: string;
  sentenceContext?: string;
  preferredLanguage?: string;
  docLang?: string;
}

export interface WordLookupResult {
  explanation: RichWordExplanation;
  source: 'curated' | 'live' | 'fallback';
  lookupError?: string;
}

export interface WordLookupFetchOptions {
  signal?: AbortSignal;
  fetchImpl?: typeof fetch;
}

export function stripHtmlTags(raw: string): string {
  return String(raw || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

export function mapEnglishPosToTargetLang(
  posEn: string,
  targetLang: SupportedWordLang
): string {
  const lower = String(posEn || '').toLowerCase();
  if (targetLang === 'en') {
    if (lower.includes('noun')) return 'Noun';
    if (lower.includes('verb')) return 'Verb';
    if (lower.includes('adjective')) return 'Adjective';
    if (lower.includes('adverb')) return 'Adverb';
    if (lower.includes('preposition')) return 'Preposition';
    if (lower.includes('conjunction')) return 'Conjunction';
    if (lower.includes('pronoun')) return 'Pronoun';
    return 'Lexical Term';
  }
  if (targetLang === 'it') {
    if (lower.includes('noun')) return 'Sostantivo';
    if (lower.includes('verb')) return 'Verbo';
    if (lower.includes('adjective')) return 'Aggettivo';
    if (lower.includes('adverb')) return 'Avverbio';
    if (lower.includes('preposition')) return 'Preposizione';
    if (lower.includes('conjunction')) return 'Congiunzione';
    if (lower.includes('pronoun')) return 'Pronome';
    return 'Termine';
  }
  if (targetLang === 'es') {
    if (lower.includes('noun')) return 'Sustantivo';
    if (lower.includes('verb')) return 'Verbo';
    if (lower.includes('adjective')) return 'Adjetivo';
    if (lower.includes('adverb')) return 'Adverbio';
    if (lower.includes('preposition')) return 'Preposición';
    if (lower.includes('conjunction')) return 'Conjunción';
    if (lower.includes('pronoun')) return 'Pronombre';
    return 'Término';
  }
  if (lower.includes('noun')) return 'Substantiv';
  if (lower.includes('verb')) return 'Verb';
  if (lower.includes('adjective')) return 'Adjektiv';
  if (lower.includes('adverb')) return 'Adverb';
  if (lower.includes('preposition')) return 'Preposition';
  if (lower.includes('conjunction')) return 'Konjunktion';
  if (lower.includes('pronoun')) return 'Pronomen';
  return 'Begrepp / Ord';
}

function isNodeRuntime(): boolean {
  return (
    typeof process !== 'undefined' &&
    Boolean(process.versions && process.versions.node)
  );
}

function isCapacitorNativeRuntime(): boolean {
  try {
    return (
      typeof window !== 'undefined' &&
      Boolean(
        (
          window as unknown as {
            Capacitor?: { isNativePlatform?: () => boolean };
          }
        ).Capacitor?.isNativePlatform?.()
      )
    );
  } catch {
    return false;
  }
}

interface JsonFetchOutcome {
  ok: boolean;
  data: any;
  networkFailed: boolean;
}

async function fetchJsonWithTimeout(
  url: string,
  timeoutMs: number,
  options?: {
    withWikiUserAgent?: boolean;
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
  }
): Promise<JsonFetchOutcome> {
  const fetcher = options?.fetchImpl ?? globalThis.fetch;
  if (typeof fetcher !== 'function') {
    return { ok: false, data: null, networkFailed: true };
  }

  if (options?.signal?.aborted) {
    return { ok: false, data: null, networkFailed: false };
  }

  const controller = new AbortController();
  let timedOut = false;
  let timeoutId: ReturnType<typeof setTimeout> | null = null;

  const onExternalAbort = () => controller.abort();
  if (options?.signal) {
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options?.withWikiUserAgent && (isNodeRuntime() || isCapacitorNativeRuntime())) {
    headers['User-Agent'] = 'LectorAI/1.0 (Academic Study Reader)';
  }

  const parseJsonResponse = async (res: Response): Promise<JsonFetchOutcome> => {
    if (!res.ok) {
      return { ok: false, data: null, networkFailed: false };
    }
    try {
      const rawText =
        typeof res.text === 'function'
          ? await res.text()
          : JSON.stringify(await res.json());
      if (!rawText || !rawText.trim()) {
        return { ok: false, data: null, networkFailed: false };
      }
      const parsed = JSON.parse(rawText);
      return { ok: parsed !== null && parsed !== undefined, data: parsed, networkFailed: false };
    } catch {
      return { ok: false, data: null, networkFailed: false };
    }
  };

  try {
    const timeoutPromise = new Promise<null>((resolve) => {
      timeoutId = setTimeout(() => {
        timedOut = true;
        try {
          controller.abort();
        } catch {}
        resolve(null);
      }, timeoutMs);
    });

    const fetchPromise = fetcher(url, {
      headers,
      signal: controller.signal,
    })
      .then(parseJsonResponse)
      .catch(async (err) => {
        // Some Android WebView / CapacitorHttp builds reject requests when AbortSignal
        // cannot be serialized across the bridge; retry once without signal (still timeout-bounded).
        if (!controller.signal.aborted && !options?.signal?.aborted && !options?.fetchImpl) {
          const retryRes = await fetcher(url, { headers });
          return parseJsonResponse(retryRes);
        }
        throw err;
      });

    const winner = await Promise.race([fetchPromise, timeoutPromise]);
    if (winner === null) {
      return { ok: false, data: null, networkFailed: timedOut };
    }
    return winner;
  } catch {
    return {
      ok: false,
      data: null,
      networkFailed: !options?.signal?.aborted,
    };
  } finally {
    if (timeoutId !== null) {
      clearTimeout(timeoutId);
    }
    if (options?.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function isGenericWordMeaning(meaning: string): boolean {
  return (
    meaning.includes('(base form:') ||
    meaning.includes('(grundform:') ||
    meaning.includes('(forma base:') ||
    meaning.includes('(lema:') ||
    meaning.startsWith('English ') ||
    meaning.startsWith('Svenskt ') ||
    meaning.startsWith('Termine italiano') ||
    meaning.startsWith('Término español')
  );
}

/**
 * Fetches a live dictionary/Wikipedia definition, part of speech, synonyms, and contextual examples
 * in the target language ('sv', 'en', 'it', or 'es'). Shared by server.ts and the native Android APK.
 */
export async function lookupLiveDictionaryExplanation(
  cleanWord: string,
  sentenceContext: string,
  targetLang: SupportedWordLang,
  docLangHint?: SupportedWordLang,
  options?: WordLookupFetchOptions
): Promise<{ explanation: RichWordExplanation; anyNetworkSuccess: boolean }> {
  const lower = cleanWord.toLowerCase();
  let anyNetworkSuccess = false;

  const trackFetch = async (
    url: string,
    timeoutMs: number,
    withWikiUserAgent: boolean = false
  ): Promise<any> => {
    const res = await fetchJsonWithTimeout(url, timeoutMs, {
      withWikiUserAgent,
      signal: options?.signal,
      fetchImpl: options?.fetchImpl,
    });
    if (!res.networkFailed) {
      anyNetworkSuccess = true;
    }
    return res.ok ? res.data : null;
  };

  const { lemma: guessedLemma, partOfSpeech: guessedPos } = guessLemmaAndPos(
    cleanWord,
    targetLang
  );

  // 1. Target language is ENGLISH ('en')
  if (targetLang === 'en') {
    let lemma = guessedLemma;
    let partOfSpeech = guessedPos;
    let translationEquivalent = '';
    let synonyms: string[] = [];
    const definitions: { text: string; pos?: string; source?: string }[] = [];
    const rawExamples: string[] = [];
    let matchedSourceName = 'Google Dictionary';

    const addUniqueExample = (candidate: string) => {
      const cleaned = String(candidate || '')
        .replace(/<\/?b>/gi, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned || cleaned.length < 15) return;
      const formatted =
        cleaned.charAt(0).toUpperCase() +
        cleaned.slice(1) +
        (/[.!?]$/.test(cleaned) ? '' : '.');
      if (
        !rawExamples.some(
          (existing) => existing.toLowerCase() === formatted.toLowerCase()
        )
      ) {
        rawExamples.push(formatted);
      }
    };

    const addUniqueDefinition = (
      candidate: string,
      posLabel?: string,
      sourceLabel?: string
    ) => {
      const cleaned = String(candidate || '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!cleaned || cleaned.length < 8) return;
      const formatted =
        cleaned.charAt(0).toUpperCase() +
        cleaned.slice(1) +
        (/[.!?]$/.test(cleaned) ? '' : '.');
      if (
        !definitions.some(
          (existing) => existing.text.toLowerCase() === formatted.toLowerCase()
        )
      ) {
        definitions.push({ text: formatted, pos: posLabel, source: sourceLabel });
      }
    };

    const extractFromGtxEnglishDict = (d: any) => {
      if (!d) return;
      const exBlock = d?.[13]?.[0];
      if (Array.isArray(exBlock)) {
        for (const exItem of exBlock) {
          if (exItem?.[0]) {
            addUniqueExample(String(exItem[0]));
          }
        }
      }

      const mdBlocks = Array.isArray(d?.[12]) ? d[12] : [];
      if (mdBlocks.length > 0) {
        const firstMd = mdBlocks[0];
        if (firstMd?.[0]) {
          partOfSpeech = mapEnglishPosToTargetLang(firstMd[0], 'en');
        }
        if (firstMd?.[2]) {
          lemma = String(firstMd[2]);
        }
        for (const block of mdBlocks) {
          const blockPos = block?.[0]
            ? mapEnglishPosToTargetLang(block[0], 'en')
            : undefined;
          const defList = Array.isArray(block?.[1]) ? block[1] : [];
          for (const defItem of defList) {
            if (defItem?.[0]) {
              addUniqueDefinition(
                String(defItem[0]),
                blockPos,
                'Google Dictionary'
              );
            }
            if (defItem?.[2]) {
              addUniqueExample(String(defItem[2]));
            }
          }
        }
      }

      const synBlock = d?.[11]?.[0]?.[1]?.[0]?.[0];
      if (Array.isArray(synBlock) && synonyms.length === 0) {
        synonyms = synBlock.slice(0, 5).map(String);
      }
    };

    const extractFromFreeDictionaryApi = (dictData: any) => {
      if (!Array.isArray(dictData)) return;
      for (const entry of dictData) {
        if (entry?.word && lemma === guessedLemma) {
          lemma = String(entry.word);
        }
        for (const m of entry?.meanings || []) {
          const mPos = m.partOfSpeech
            ? mapEnglishPosToTargetLang(m.partOfSpeech, 'en')
            : undefined;
          if (mPos && partOfSpeech === guessedPos) {
            partOfSpeech = mPos;
          }
          if (Array.isArray(m.synonyms) && synonyms.length === 0) {
            synonyms = m.synonyms.slice(0, 5).map(String);
          }
          for (const defObj of m.definitions || []) {
            if (defObj?.definition && definitions.length < 4) {
              addUniqueDefinition(
                String(defObj.definition),
                mPos,
                'Google Dictionary'
              );
            }
            if (defObj?.example) {
              addUniqueExample(String(defObj.example));
            }
          }
        }
      }
    };

    const extractFromWiktionaryEn = (wiktData: any) => {
      const enSections = Array.isArray(wiktData?.en) ? wiktData.en : [];
      for (const sec of enSections) {
        const secPos = sec?.partOfSpeech
          ? mapEnglishPosToTargetLang(sec.partOfSpeech, 'en')
          : undefined;
        for (const dItem of sec?.definitions || []) {
          const cleanDef = stripHtmlTags(String(dItem?.definition || ''));
          if (cleanDef && definitions.length < 4) {
            addUniqueDefinition(cleanDef, secPos, 'Wiktionary');
          }
        }
      }
    };

    let enLookupWord = lower;

    try {
      const [autoEnData, autoSvData] = await Promise.all([
        trackFetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=en&dt=t&dt=bd&q=${encodeURIComponent(
            lower
          )}`,
          2800
        ),
        trackFetch(
          `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=sv&dt=t&dt=bd&q=${encodeURIComponent(
            lower
          )}`,
          2800
        ),
      ]);

      const detectedSrcLang = String(autoEnData?.[2] || '').toLowerCase();
      const naturalWordLang = detectWordLanguage(cleanWord, sentenceContext);

      if (
        detectedSrcLang === 'sv' ||
        detectedSrcLang === 'it' ||
        detectedSrcLang === 'es' ||
        naturalWordLang !== 'en'
      ) {
        const dictBlock = autoEnData?.[1]?.[0];
        const rawEnTrans = String(
          dictBlock?.[1]?.[0] || autoEnData?.[0]?.[0]?.[0] || cleanWord
        ).trim();
        const cleanedEnTrans = rawEnTrans
          .replace(/^(to|a|an|the)\s+/i, '')
          .trim()
          .toLowerCase();
        if (cleanedEnTrans) {
          enLookupWord = cleanedEnTrans;
          lemma = cleanedEnTrans;
        }
        if (rawEnTrans && rawEnTrans.toLowerCase() !== cleanWord.toLowerCase()) {
          translationEquivalent = `${cleanWord} → ${rawEnTrans}`;
        }
        if (dictBlock?.[0]) {
          partOfSpeech = mapEnglishPosToTargetLang(dictBlock[0], 'en');
        }
        const dictTerms = dictBlock?.[1];
        if (Array.isArray(dictTerms) && dictTerms.length > 1) {
          synonyms = dictTerms
            .slice(1, 6)
            .map(String)
            .filter((s) => s.toLowerCase() !== enLookupWord);
        }
      } else {
        const svTrans = String(
          autoSvData?.[1]?.[0]?.[1]?.[0] || autoSvData?.[0]?.[0]?.[0] || ''
        ).trim();
        if (svTrans) {
          translationEquivalent = svTrans;
        }
      }

      const wikiTitle =
        enLookupWord.charAt(0).toUpperCase() +
        enLookupWord.slice(1).toLowerCase();

      const [enDictData, freeDictData, wiktData, enWikiData] =
        await Promise.all([
          trackFetch(
            `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=en&dt=t&dt=bd&dt=md&dt=ex&dt=ss&q=${encodeURIComponent(
              enLookupWord.toLowerCase()
            )}`,
            2800
          ),
          trackFetch(
            `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(
              enLookupWord.toLowerCase()
            )}`,
            2800
          ),
          trackFetch(
            `https://en.wiktionary.org/api/rest_v1/page/definition/${encodeURIComponent(
              enLookupWord.toLowerCase()
            )}`,
            2800,
            true
          ),
          trackFetch(
            `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
              wikiTitle
            )}`,
            2500,
            true
          ),
        ]);

      if (enDictData) {
        extractFromGtxEnglishDict(enDictData);
      }

      if (freeDictData) {
        extractFromFreeDictionaryApi(freeDictData);
      }

      if (definitions.length === 0 && wiktData) {
        extractFromWiktionaryEn(wiktData);
      }

      const normalizedLemma = lemma.toLowerCase().trim();
      if (
        normalizedLemma &&
        normalizedLemma !== enLookupWord.toLowerCase() &&
        (rawExamples.length < 3 || definitions.length === 0)
      ) {
        const [lemmaGtxData, lemmaFreeData] = await Promise.all([
          trackFetch(
            `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=en&dt=t&dt=bd&dt=md&dt=ex&dt=ss&q=${encodeURIComponent(
              normalizedLemma
            )}`,
            2400
          ),
          trackFetch(
            `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(
              normalizedLemma
            )}`,
            2400
          ),
        ]);

        if (lemmaGtxData) {
          extractFromGtxEnglishDict(lemmaGtxData);
        }
        if (lemmaFreeData) {
          extractFromFreeDictionaryApi(lemmaFreeData);
        }
      }

      if (enWikiData) {
        if (
          enWikiData?.extract &&
          enWikiData.type !== 'disambiguation' &&
          !String(enWikiData.extract).includes('may refer to:')
        ) {
          const wikiSentences = String(enWikiData.extract)
            .split(/(?<=[.!?])\s+/)
            .map((s) => s.trim())
            .filter((s) => s.length > 25);

          if (definitions.length === 0 && wikiSentences.length > 0) {
            addUniqueDefinition(wikiSentences[0], partOfSpeech, 'Wikipedia');
          }
          for (
            let i = 1;
            i < wikiSentences.length && rawExamples.length < 3;
            i++
          ) {
            addUniqueExample(wikiSentences[i]);
          }
          if (rawExamples.length < 3 && wikiSentences[0]) {
            addUniqueExample(wikiSentences[0]);
          }
        }
      }

      if (
        rawExamples.length < 3 &&
        sentenceContext &&
        sentenceContext.trim().length > 20
      ) {
        const cleanCtx = sentenceContext.trim();
        if (
          detectWordLanguage(cleanWord, cleanCtx) === 'en' &&
          !/[åäö]/i.test(cleanCtx)
        ) {
          addUniqueExample(cleanCtx);
        }
      }
    } catch {
      // Continue to assemble fallback below
    }

    const bestDefItem =
      definitions.find(
        (d) =>
          !d.text.toLowerCase().includes(enLookupWord.toLowerCase()) &&
          d.text.trim().split(/\s+/).length >= 4
      ) || definitions[0];

    if (bestDefItem?.pos) {
      partOfSpeech = bestDefItem.pos;
    }
    if (bestDefItem?.source) {
      matchedSourceName = bestDefItem.source;
    }

    const meaning = bestDefItem?.text
      ? condenseDefinitionToPunchy(bestDefItem.text, 155)
      : translationEquivalent
        ? `English ${partOfSpeech.toLowerCase()} — "${translationEquivalent}".`
        : `English ${partOfSpeech.toLowerCase()} (base form: ${lemma}).`;

    const usageContext = `Used as a ${partOfSpeech.toLowerCase()} in English across general communication, formal writing, and technical or academic contexts${
      synonyms.length > 0
        ? ` (closely related in meaning to: ${synonyms.slice(0, 4).join(', ')})`
        : ''
    }.`;

    const targetExampleWord = enLookupWord || lemma || cleanWord;
    const finalExamples: [string, string, string] = [
      rawExamples[0] ||
        (synonyms.length > 0
          ? `In everyday communication, "${targetExampleWord}" is frequently used in the sense of ${synonyms
              .slice(0, 2)
              .join(' or ')}.`
          : `In everyday communication, "${targetExampleWord}" describes a clear and specific action, state, or concept.`),
      rawExamples[1] ||
        `In professional and analytical contexts, understanding how "${targetExampleWord}" operates is essential for accurate interpretation.`,
      rawExamples[2] ||
        `In academic and scientific literature, "${targetExampleWord}" is used to characterize a key mechanism or relationship.`,
    ];

    return {
      anyNetworkSuccess,
      explanation: {
        word: cleanWord,
        lemma,
        language: 'en',
        partOfSpeech,
        translationEquivalent: translationEquivalent || lemma,
        synonyms,
        meaning,
        usageContext,
        registerProfile: {
          everyday: enLookupWord.length <= 7 ? 85 : 55,
          formal: 85,
          specialized: enLookupWord.length >= 8 ? 90 : 70,
          domainLabel: 'English Vocabulary & Academic Usage',
        },
        examples: finalExamples,
        sourceName: matchedSourceName,
        sourceUrl: `https://www.google.com/search?q=${encodeURIComponent(`define ${enLookupWord || cleanWord}`)}`,
      },
    };
  }

  // 2. Target language is SWEDISH ('sv'), ITALIAN ('it'), or SPANISH ('es')
  let targetLemma = guessedLemma;
  let targetPos = guessedPos;
  let enEquivalent = '';
  let targetSynonyms: string[] = [];
  const targetDefinitions: string[] = [];
  const targetExamples: string[] = [];
  let wikiFallback = '';

  const disambiguationHintByLang: Record<SupportedWordLang, string> = {
    sv: 'kan syfta på:',
    it: 'può riferirsi a',
    es: 'puede referirse a',
    en: 'may refer to:',
  };

  try {
    const naturalWordLang = detectWordLanguage(
      cleanWord,
      sentenceContext,
      undefined,
      docLangHint
    );
    let targetLookupWord = cleanWord;
    if (naturalWordLang !== targetLang) {
      const autoToTargetRes = await trackFetch(
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${targetLang}&dt=t&dt=bd&q=${encodeURIComponent(
          cleanWord
        )}`,
        2800
      );

      const autoSrcLang = String(autoToTargetRes?.[2] || '').toLowerCase();
      if (autoSrcLang && autoSrcLang !== targetLang) {
        const translatedTarget = String(
          autoToTargetRes?.[1]?.[0]?.[1]?.[0] ||
            autoToTargetRes?.[0]?.[0]?.[0] ||
            cleanWord
        ).trim();
        if (translatedTarget) {
          targetLookupWord = translatedTarget;
          targetLemma = translatedTarget;
        }
      }
    }

    const wikiLookupTitle =
      targetLookupWord.charAt(0).toUpperCase() +
      targetLookupWord.slice(1).toLowerCase();

    const [targetGtxData, targetWikiData] = await Promise.all([
      trackFetch(
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${targetLang}&tl=en&dt=t&dt=bd&q=${encodeURIComponent(
          targetLookupWord
        )}`,
        3000
      ),
      trackFetch(
        `https://${targetLang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
          wikiLookupTitle
        )}`,
        2500,
        true
      ),
    ]);

    if (targetWikiData) {
      const disambigHint = disambiguationHintByLang[targetLang];
      if (
        targetWikiData?.extract &&
        targetWikiData.type !== 'disambiguation' &&
        !String(targetWikiData.extract).toLowerCase().includes(disambigHint)
      ) {
        const firstSentence = String(targetWikiData.extract)
          .split(/(?<=[.!?])\s+/)
          .find((s) => s.trim().length > 20);
        if (firstSentence) {
          wikiFallback = firstSentence.trim();
        }
      }
    }

    if (targetGtxData) {
      const d1 = targetGtxData;
      const dictBlock = d1?.[1]?.[0];
      enEquivalent = String(
        dictBlock?.[1]?.[0] || d1?.[0]?.[0]?.[0] || ''
      ).trim();

      if (dictBlock) {
        targetPos = mapEnglishPosToTargetLang(dictBlock[0], targetLang);
        const dictHeadword = dictBlock[3] ? String(dictBlock[3]).trim() : '';
        if (
          dictHeadword &&
          dictHeadword.length <= targetLookupWord.length &&
          dictHeadword
            .toLowerCase()
            .startsWith(targetLookupWord.slice(0, 3).toLowerCase())
        ) {
          targetLemma = dictHeadword;
        }
        const synList = dictBlock?.[2]?.[0]?.[1];
        if (Array.isArray(synList)) {
          targetSynonyms = synList
            .map(String)
            .filter(
              (s) =>
                s.toLowerCase() !== cleanWord.toLowerCase() &&
                s.toLowerCase() !== targetLookupWord.toLowerCase()
            )
            .slice(0, 5);
        }
      }

      if (enEquivalent) {
        const cleanEnQuery = enEquivalent
          .replace(/^(to|a|an|the)\s+/i, '')
          .trim()
          .toLowerCase();
        const wikiEnTitle =
          cleanEnQuery.charAt(0).toUpperCase() +
          cleanEnQuery.slice(1).replace(/\s+/g, '_');

        const [d2, enWikiFallbackData] = await Promise.all([
          trackFetch(
            `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=en&dt=t&dt=bd&dt=md&dt=ex&dt=ss&q=${encodeURIComponent(
              cleanEnQuery
            )}`,
            2800
          ),
          !wikiFallback
            ? trackFetch(
                `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
                  wikiEnTitle
                )}`,
                2200,
                true
              )
            : Promise.resolve(null),
        ]);

        if (d2) {
          const mdBlock = d2?.[12]?.[0];
          if (
            mdBlock?.[0] &&
            (targetPos === guessedPos ||
              targetPos.includes('Begrepp') ||
              targetPos.includes('Termine') ||
              targetPos.includes('Término'))
          ) {
            targetPos = mapEnglishPosToTargetLang(mdBlock[0], targetLang);
          }
          const rawDefs: string[] = Array.isArray(mdBlock?.[1])
            ? mdBlock[1]
                .map((x: any) => String(x?.[0] || '').trim())
                .filter(Boolean)
                .slice(0, 2)
            : [];

          if (
            rawDefs.length === 0 &&
            !wikiFallback &&
            enWikiFallbackData?.extract &&
            enWikiFallbackData.type !== 'disambiguation' &&
            !String(enWikiFallbackData.extract).includes('may refer to:')
          ) {
            const firstEnWikiSentence = String(enWikiFallbackData.extract)
              .split(/(?<=[.!?])\s+/)
              .find((s) => s.trim().length > 20);
            if (firstEnWikiSentence) {
              rawDefs.push(firstEnWikiSentence.trim());
            }
          }

          const rawExCandidates: string[] = [];
          if (Array.isArray(d2?.[13]?.[0])) {
            for (const x of d2[13][0]) {
              const s = String(x?.[0] || '')
                .replace(/<\/?b>/gi, '')
                .trim();
              if (s.length > 14 && !rawExCandidates.includes(s)) {
                rawExCandidates.push(s);
              }
            }
          }
          if (Array.isArray(d2?.[12])) {
            for (const block of d2[12]) {
              for (const defItem of block?.[1] || []) {
                const inlineEx = String(defItem?.[2] || '')
                  .replace(/<\/?b>/gi, '')
                  .trim();
                if (inlineEx.length > 14 && !rawExCandidates.includes(inlineEx)) {
                  rawExCandidates.push(inlineEx);
                }
              }
            }
          }
          const rawExs = rawExCandidates.slice(0, 3);

          if (rawDefs.length > 0 || rawExs.length > 0) {
            const payload = [...rawDefs, ...rawExs].join('\n|||\n');
            const d3 = await trackFetch(
              `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=${targetLang}&dt=t&q=${encodeURIComponent(
                payload
              )}`,
              2800
            );
            if (d3) {
              const fullTranslated = Array.isArray(d3?.[0])
                ? d3[0].map((x: any) => String(x?.[0] || '')).join('')
                : '';
              const parts = fullTranslated
                .split(/\s*\|\|\|\s*/)
                .map((s) => s.trim())
                .filter(Boolean);

              const defCount = rawDefs.length;
              for (let i = 0; i < defCount && i < parts.length; i++) {
                const dStr = parts[i];
                targetDefinitions.push(
                  dStr.charAt(0).toUpperCase() +
                    dStr.slice(1) +
                    (/[.!?]$/.test(dStr) ? '' : '.')
                );
              }
              for (let i = defCount; i < parts.length; i++) {
                const exStr = parts[i];
                targetExamples.push(
                  exStr.charAt(0).toUpperCase() +
                    exStr.slice(1) +
                    (/[.!?]$/.test(exStr) ? '' : '.')
                );
              }
            }
          }
        }
      }
    }
  } catch {
    // Continue to assemble fallback below
  }

  const primaryDef = targetDefinitions[0] || wikiFallback;
  const fallbackBase = buildInstantRichWordExplanation(
    cleanWord,
    sentenceContext,
    targetLang
  );
  const meaning = primaryDef
    ? condenseDefinitionToPunchy(primaryDef, 145)
    : targetSynonyms.length > 0
      ? `${targetSynonyms.slice(0, 3).join(', ')}.`
      : enEquivalent
        ? `${targetPos} — "${enEquivalent}".`
        : fallbackBase.meaning;

  const finalExamples: [string, string, string] = [
    targetExamples[0] || fallbackBase.examples[0],
    targetExamples[1] || fallbackBase.examples[1],
    targetExamples[2] || fallbackBase.examples[2],
  ];

  const domainLabelByLang: Record<SupportedWordLang, string> = {
    sv:
      cleanWord.length >= 10
        ? 'Fackspråk, Vetenskap & Formell svenska'
        : 'Allmänspråk & Skriftspråk',
    it: 'Treccani / Dizionario Italiano & Uso Accademico',
    es: 'RAE / Diccionario Español y Uso Académico',
    en: 'English Vocabulary & Academic Usage',
  };

  return {
    anyNetworkSuccess,
    explanation: {
      word: cleanWord,
      lemma: targetLemma,
      language: targetLang,
      partOfSpeech: targetPos,
      translationEquivalent: enEquivalent || targetLemma,
      synonyms: targetSynonyms,
      meaning,
      usageContext: fallbackBase.usageContext,
      registerProfile: {
        everyday: cleanWord.length <= 8 ? 85 : 45,
        formal: 88,
        specialized: cleanWord.length >= 9 ? 95 : 70,
        domainLabel: domainLabelByLang[targetLang],
      },
      examples: finalExamples,
      sourceName:
        wikiFallback && !targetDefinitions[0]
          ? 'Wikipedia'
          : 'Google Dictionary',
      sourceUrl: `https://www.google.com/search?q=${encodeURIComponent(`define ${cleanWord}`)}`,
    },
  };
}

/**
 * Full shared word-explanation pipeline used by both Express `/api/word-explain`
 * and direct on-device Capacitor APK lookups:
 * 1. Curated academic lexicon (0ms offline)
 * 2. Live public sources (Google Translate/Dictionary, Free Dictionary API, Wiktionary, Wikipedia)
 * 3. Morphological fallback with a clear error reason if online sources could not be reached
 */
export async function resolveWordExplanation(
  req: WordLookupRequest,
  options?: WordLookupFetchOptions
): Promise<WordLookupResult | null> {
  const rawCleaned = String(req.word || '')
    .replace(/^[("""'«»¿¡([{]+|[.,!?;:"""'«»)\]}]+$/g, '')
    .trim()
    .slice(0, 120);

  if (!rawCleaned) {
    return null;
  }

  const validPreferred =
    req.preferredLanguage === 'sv' ||
    req.preferredLanguage === 'en' ||
    req.preferredLanguage === 'it' ||
    req.preferredLanguage === 'es'
      ? (req.preferredLanguage as SupportedWordLang)
      : undefined;

  const validDocLangHint =
    req.docLang === 'sv' ||
    req.docLang === 'en' ||
    req.docLang === 'it' ||
    req.docLang === 'es'
      ? (req.docLang as SupportedWordLang)
      : undefined;

  const sentenceContext = String(req.sentenceContext || '');
  const targetLang: SupportedWordLang = detectWordLanguage(
    rawCleaned,
    sentenceContext,
    validPreferred,
    validDocLangHint
  );

  // Strip Italian elision article/preposition prefixes like l', dell', all', nell', sull', dall'
  const cleanWord =
    targetLang === 'it'
      ? rawCleaned.replace(
          /^(?:l|un|d|dell|nell|all|sull|dall|quell|c)['’]/i,
          ''
        ) || rawCleaned
      : rawCleaned;

  // 1. Curated academic lexicon (verified, 0ms local definitions)
  const lower = cleanWord.toLowerCase();
  const curatedDirect = CURATED_LEXICON[lower];
  if (curatedDirect && curatedDirect.language === targetLang) {
    return {
      explanation: { word: cleanWord, ...curatedDirect },
      source: 'curated',
    };
  }

  const { lemma } = guessLemmaAndPos(cleanWord, targetLang);
  const curatedLemma = CURATED_LEXICON[lemma.toLowerCase()];
  if (curatedLemma && curatedLemma.language === targetLang) {
    return {
      explanation: { word: cleanWord, ...curatedLemma },
      source: 'curated',
    };
  }

  // 2. Public dictionary / Wikipedia lookup
  let weakLiveStub: RichWordExplanation | null = null;
  let hadAnyNetworkSuccess = false;
  try {
    const { explanation: liveResult, anyNetworkSuccess } =
      await lookupLiveDictionaryExplanation(
        cleanWord,
        sentenceContext,
        targetLang,
        validDocLangHint,
        options
      );
    hadAnyNetworkSuccess = anyNetworkSuccess;

    const generic = isGenericWordMeaning(liveResult.meaning);
    const isTranslationOnlyStub = liveResult.meaning.includes('— "');

    if (!generic && !isTranslationOnlyStub) {
      return {
        explanation: liveResult,
        source: 'live',
      };
    }
    if (isTranslationOnlyStub) {
      weakLiveStub = liveResult;
    }
  } catch {
    hadAnyNetworkSuccess = false;
  }

  if (weakLiveStub) {
    return {
      explanation: weakLiveStub,
      source: 'live',
    };
  }

  return {
    explanation: buildInstantRichWordExplanation(
      cleanWord,
      sentenceContext,
      targetLang
    ),
    source: 'fallback',
    lookupError: hadAnyNetworkSuccess
      ? 'No detailed dictionary entry found — showing basic info.'
      : 'Could not reach online dictionary — showing basic offline info.',
  };
}
