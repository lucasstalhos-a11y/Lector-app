import test from 'node:test';
import assert from 'node:assert/strict';

import {
  isAcademicCitationSegment,
  getSkippedCitationTokenMask,
  ttsEngine,
} from '../src/services/ttsEngine.ts';
import {
  alignWordBoundariesToTokens,
  normalizeTokenForSpeech,
  tokenizeParagraphWords,
} from '../src/services/wordAlignment.ts';
import {
  classifySelectionAgainstUnderlines,
  getCleanHighlightNote,
  resolveHighlightRangesInParagraph,
  snapRangeToWordBoundaries,
} from '../src/services/underlineUtils.ts';
import {
  levenshteinDistance,
  executeAdvancedSearch,
  findDocumentOccurrences,
} from '../src/services/searchEngine.ts';
import {
  detectWordLanguage,
  guessLemmaAndPos,
  getVerifiedInstantExplanation,
  buildInstantRichWordExplanation,
} from '../src/services/wordLexicon.ts';
import {
  INITIAL_DOCUMENTS,
  INITIAL_GLOSSARY,
} from '../src/data/demoDocuments.ts';
import { detectEnvironmentFromSignals } from '../src/services/environmentDetector.ts';

test('TTS Citation Detection: identifies APA, IEEE, Harvard, MLA & Swedish legal citations while preserving non-citations', () => {
  // Academic citations should return true
  assert.equal(isAcademicCitationSegment('(Bohr, 1904)'), true);
  assert.equal(
    isAcademicCitationSegment('(Bohr, Hasselbalch, & Krogh, 1904)'),
    true
  );
  assert.equal(isAcademicCitationSegment('(Smith et al., 2021, p. 14)'), true);
  assert.equal(isAcademicCitationSegment('[1, 2, 5-8]'), true);
  assert.equal(isAcademicCitationSegment('[Vaswani2017]'), true);
  assert.equal(isAcademicCitationSegment('(SOU 2020:14)'), true);
  assert.equal(isAcademicCitationSegment('(s. 24–28)'), true);

  // Physiological units, figures, and normal parenthetical explanations should return false
  assert.equal(isAcademicCitationSegment('(pO2 < 40 mmHg)'), false);
  assert.equal(isAcademicCitationSegment('(Fig. 1.1)'), false);
  assert.equal(isAcademicCitationSegment('(Table 2)'), false);
  assert.equal(
    isAcademicCitationSegment('(fysiologisk vävnadshypoxi)'),
    false
  );
  assert.equal(isAcademicCitationSegment('(2000 kcal)'), false);
  // Mixed quote + citation in parentheses should NOT be treated as a pure full-skip citation
  assert.equal(
    isAcademicCitationSegment(
      '(“the most widely read statistics book in the history of the world,” Steele 2005)'
    ),
    false
  );
});

test('TTS Token Masking: masks only citation tokens in a mixed academic sentence and preserves quotes inside parentheses', () => {
  const sentence =
    'Oxygen unloading increases in active tissues (Bohr et al., 1904) at low pH (pO2 < 40 mmHg).';
  const tokens = sentence.trim().split(/\s+/);
  const mask = getSkippedCitationTokenMask(sentence);

  assert.equal(mask.length, tokens.length);
  // "(Bohr", "et", "al.,", "1904)" are at indices 6, 7, 8, 9
  assert.equal(mask[5], false); // "tissues"
  assert.equal(mask[6], true); // "(Bohr"
  assert.equal(mask[7], true); // "et"
  assert.equal(mask[8], true); // "al.,"
  assert.equal(mask[9], true); // "1904)"
  assert.equal(mask[10], false); // "at"
  // "(pO2 < 40 mmHg)." should NOT be masked
  assert.equal(mask[13], false);
  assert.equal(mask[16], false);

  // Quote + Author Year inside parentheses: ONLY "Steele" and "2005)" should be skipped!
  const quoteSentence =
    'It became famous (“the most widely read statistics book in the history of the world,” Steele 2005) among scholars.';
  const quoteTokens = quoteSentence.trim().split(/\s+/);
  const quoteMask = getSkippedCitationTokenMask(quoteSentence);

  assert.equal(quoteMask.length, quoteTokens.length);
  const skippedWords = quoteTokens.filter((_, idx) => quoteMask[idx]);
  const spokenWords = quoteTokens.filter((_, idx) => !quoteMask[idx]);

  assert.deepEqual(skippedWords, ['Steele', '2005)']);
  assert.ok(spokenWords.includes('(“the'));
  assert.ok(spokenWords.includes('statistics'));
  assert.ok(spokenWords.includes('world,”'));

  // Straight quotes + dash + page locator inside parentheses
  const dashQuoteSentence =
    'He called it essential ("a landmark clinical study" — Pocock, 1983, p. 14).';
  const dashTokens = dashQuoteSentence.trim().split(/\s+/);
  const dashMask = getSkippedCitationTokenMask(dashQuoteSentence);
  const dashSkipped = dashTokens.filter((_, idx) => dashMask[idx]);
  assert.deepEqual(dashSkipped, ['—', 'Pocock,', '1983,', 'p.', '14).']);
});

test('TTS Engine Rate Formatting: formats playback speeds into EdgeTTS percentage strings', () => {
  assert.equal(ttsEngine.formatEdgeRate(1.0), '+0%');
  assert.equal(ttsEngine.formatEdgeRate(1.25), '+25%');
  assert.equal(ttsEngine.formatEdgeRate(0.75), '-25%');
  assert.equal(ttsEngine.formatEdgeRate(2.0), '+100%');
  assert.equal(ttsEngine.formatEdgeRate(0.5), '-50%');
});

test('Search Engine: computes Levenshtein edit distance accurately', () => {
  assert.equal(levenshteinDistance('hemoglobin', 'hemoglobin'), 0);
  assert.equal(levenshteinDistance('hemoglobin', 'hemoglobn'), 1);
  assert.equal(levenshteinDistance('transformer', 'transfromer'), 2);
  assert.equal(levenshteinDistance('', 'abc'), 3);
});

test('Search Engine: finds exact, fuzzy, OCR, and annotation matches across documents', () => {
  const sampleHighlights = [
    {
      id: 'hl-test-1',
      documentId: INITIAL_DOCUMENTS[0].id,
      pageNumber: 1,
      paragraphId: INITIAL_DOCUMENTS[0].pages[0].paragraphs[0].id,
      selectedText: 'sigmoidal mättnadskurva',
      note: 'Viktig tentamensfråga om kooperativitet',
      color: 'yellow' as const,
      createdAt: new Date().toISOString(),
    },
  ];

  // 1. Exact & fuzzy body text search
  const exactResults = executeAdvancedSearch(
    INITIAL_DOCUMENTS,
    sampleHighlights,
    {
      query: 'Bohr-effekten',
      fuzzyMode: true,
      maxDistance: 1,
      scope: 'all',
      currentDocumentId: INITIAL_DOCUMENTS[0].id,
      fileNameFilter: '',
      dateRange: 'all',
      includeText: true,
      includeOcr: true,
      includeMetadata: true,
      includeAnnotations: true,
    }
  );
  assert.ok(exactResults.length > 0, 'Expected matches for Bohr-effekten');
  assert.equal(exactResults[0].documentId, 'doc-physio-2026');

  // 2. OCR search on scanned diagram text
  const ocrResults = executeAdvancedSearch(
    INITIAL_DOCUMENTS,
    sampleHighlights,
    {
      query: 'högerförskjutning',
      fuzzyMode: true,
      maxDistance: 1,
      scope: 'all',
      currentDocumentId: INITIAL_DOCUMENTS[0].id,
      fileNameFilter: '',
      dateRange: 'all',
      includeText: false,
      includeOcr: true,
      includeMetadata: false,
      includeAnnotations: false,
    }
  );
  assert.ok(ocrResults.length > 0, 'Expected OCR match for högerförskjutning');
  assert.equal(ocrResults[0].matchType, 'ocr');

  // 3. Highlight annotation search
  const annotationResults = executeAdvancedSearch(
    INITIAL_DOCUMENTS,
    sampleHighlights,
    {
      query: 'tentamensfråga',
      fuzzyMode: true,
      maxDistance: 1,
      scope: 'all',
      currentDocumentId: INITIAL_DOCUMENTS[0].id,
      fileNameFilter: '',
      dateRange: 'all',
      includeText: false,
      includeOcr: false,
      includeMetadata: false,
      includeAnnotations: true,
    }
  );
  assert.equal(annotationResults.length, 1);
  assert.equal(annotationResults[0].matchType, 'annotation');
});

test('Word Lexicon: detects word language, infers lemma/POS, and builds complete fallback explanations', () => {
  assert.equal(
    detectWordLanguage(
      'vävnadshypoxi',
      'Detta leder till lokal vävnadshypoxi i muskulaturen.'
    ),
    'sv'
  );
  assert.equal(
    detectWordLanguage(
      'autoregressive',
      'The decoder generates tokens in an autoregressive manner.'
    ),
    'en'
  );

  const svMorph = guessLemmaAndPos('konformationsförändringen', 'sv');
  assert.ok(svMorph.lemma.length > 0);
  assert.ok(svMorph.partOfSpeech.includes('Substantiv'));

  const enMorph = guessLemmaAndPos('representations', 'en');
  assert.equal(enMorph.lemma, 'representation');
  assert.ok(enMorph.partOfSpeech.includes('Noun'));

  // Instant verified lexicon hit (English & Swedish)
  const verifiedEn = getVerifiedInstantExplanation(
    'tokens',
    'Language models break long sentences into smaller subword tokens.',
    'en'
  );
  assert.ok(verifiedEn !== null);
  assert.equal(verifiedEn.examples.length, 3);

  const verifiedSv = getVerifiedInstantExplanation(
    'hemoglobin',
    'Hemoglobin transporterar syre i röda blodkroppar.',
    'sv'
  );
  assert.ok(verifiedSv !== null);
  assert.equal(verifiedSv.examples.length, 3);

  // Offline / unknown word fallback must never return empty meaning or examples
  const fallback = buildInstantRichWordExplanation(
    'allosterisk',
    'En allosterisk modulator binder utanför det aktiva sätet.',
    'sv'
  );
  assert.ok(fallback.meaning.length > 20);
  assert.ok(fallback.usageContext.length > 20);
  assert.equal(fallback.examples.length, 3);
  assert.ok(fallback.examples.every((ex) => ex.length > 10));
});

test('Demo Documents & Glossary: initial study data has valid pages, paragraphs, and bilingual glossary terms', () => {
  assert.ok(INITIAL_DOCUMENTS.length >= 2);
  for (const doc of INITIAL_DOCUMENTS) {
    assert.ok(doc.pages.length > 0);
    assert.equal(doc.pageCount, doc.pages.length);
    for (const page of doc.pages) {
      assert.ok(page.paragraphs.length > 0);
    }
  }
  assert.ok(INITIAL_GLOSSARY.length >= 3);
});

test('Sequential Word Search: finds every individual occurrence in reading order with exact token indices', () => {
  const testDoc = {
    ...INITIAL_DOCUMENTS[0],
    id: 'doc-seq-search-test',
    pageCount: 2,
    pages: [
      {
        pageNumber: 1,
        title: '',
        paragraphs: [
          {
            id: 'p1-1',
            text: 'The oxygen curve shifts when oxygen unloads in active tissue, releasing oxygen.',
          },
          {
            id: 'p1-2',
            text: 'Carbon dioxide lowers blood pH.',
          },
        ],
      },
      {
        pageNumber: 2,
        title: '',
        paragraphs: [
          {
            id: 'p2-1',
            text: 'Arterial oxygen saturation remains high in the lungs.',
          },
        ],
      },
    ],
  };

  const hits = findDocumentOccurrences(testDoc, 'oxygen');
  // 3 occurrences in p1-1 + 1 occurrence in p2-1 = 4 sequential hits
  assert.equal(hits.length, 4);

  assert.equal(hits[0].pageNumber, 1);
  assert.equal(hits[0].paragraphId, 'p1-1');
  assert.equal(hits[0].wordIndex, 1); // "oxygen" (index 1)

  assert.equal(hits[1].pageNumber, 1);
  assert.equal(hits[1].paragraphId, 'p1-1');
  assert.equal(hits[1].wordIndex, 5); // second "oxygen" (index 5)

  assert.equal(hits[2].pageNumber, 1);
  assert.equal(hits[2].paragraphId, 'p1-1');
  assert.equal(hits[2].wordIndex, 11); // "oxygen." (index 11)

  assert.equal(hits[3].pageNumber, 2);
  assert.equal(hits[3].paragraphId, 'p2-1');
  assert.equal(hits[3].wordIndex, 1); // "oxygen" on page 2 (index 1)
});

test('TTS Word Alignment: maintains strict 1-to-1 word marker lock across silent em-dashes, XML entities, 1-to-many merged boundaries, and many-to-1 split words', () => {
  const paragraph =
    'In 98.5% of cases — e.g., self-attention & Bohr-effect (pO2 < 40 mmHg) — Dr. Smith’s input/output model works.';
  const tokens = tokenizeParagraphWords(paragraph);
  assert.equal(tokens.length, 19);

  // Real EdgeTTS en-US-JennyNeural WordBoundary event stream for the paragraph above:
  // Note: no boundary for standalone `—` (indices 4 and 13), XML `&amp;` for `&`,
  // single merged `&lt; 40 mmHg` boundary for `<`, `40`, `mmHg)`, and split `input` + `output` for `input/output`.
  const edgeRawBoundaries = [
    { text: 'In', start: 100, end: 262.5 },
    { text: '98.5%', start: 262.5, end: 1387.5 },
    { text: 'of', start: 1387.5, end: 1537.5 },
    { text: 'cases', start: 1537.5, end: 2112.5 },
    { text: 'e.g.', start: 2425, end: 2925 },
    { text: 'self-attention', start: 3175, end: 3987.5 },
    { text: '&amp;', start: 3987.5, end: 4200 },
    { text: 'Bohr-effect', start: 4200, end: 4937.5 },
    { text: 'pO2', start: 5187.5, end: 5662.5 },
    { text: '&lt; 40 mmHg', start: 5662.5, end: 7800 },
    { text: 'Dr.', start: 8050, end: 8412.5 },
    { text: 'Smith’s', start: 8412.5, end: 8850 },
    { text: 'input', start: 8850, end: 9175 },
    { text: 'output', start: 9175, end: 9525 },
    { text: 'model', start: 9525, end: 9875 },
    { text: 'works', start: 9875, end: 10425 },
  ];

  const aligned = alignWordBoundariesToTokens(tokens, edgeRawBoundaries);
  assert.equal(aligned.length, tokens.length);

  // Silent em-dash at index 4 does NOT steal `e.g.,`'s timestamp!
  assert.equal(aligned[4].text, '—');
  assert.equal(aligned[4].start, aligned[4].end);

  // `e.g.,` at index 5 stays locked to [2425, 2925]
  assert.equal(aligned[5].text, 'e.g.,');
  assert.equal(aligned[5].start, 2425);
  assert.equal(aligned[5].end, 2925);

  // `&` at index 7 aligns cleanly with `&amp;`
  assert.equal(aligned[7].text, '&');
  assert.equal(aligned[7].start, 3987.5);
  assert.equal(aligned[7].end, 4200);

  // `<`, `40`, `mmHg)` (indices 10, 11, 12) subdivide [5662.5, 7800] proportionally
  assert.equal(aligned[10].text, '<');
  assert.equal(aligned[10].start, 5662.5);
  assert.ok(aligned[11].start > aligned[10].start);
  assert.equal(aligned[12].text, 'mmHg)');
  assert.equal(aligned[12].end, 7800);

  // Second silent em-dash at index 13 has zero duration and does not shift `Dr.`
  assert.equal(aligned[13].text, '—');
  assert.equal(aligned[13].start, aligned[13].end);
  assert.equal(aligned[14].text, 'Dr.');
  assert.equal(aligned[14].start, 8050);

  // `input/output` at index 16 merges `input` [8850, 9175] + `output` [9175, 9525] -> [8850, 9525]
  assert.equal(aligned[16].text, 'input/output');
  assert.equal(aligned[16].start, 8850);
  assert.equal(aligned[16].end, 9525);

  // Final word `works.` at index 18 lands with zero drift at [9875, 10425]
  assert.equal(aligned[18].text, 'works.');
  assert.equal(aligned[18].start, 9875);
  assert.equal(aligned[18].end, 10425);
});

test('TTS Speech Normalization: expands PDF ligatures and strips invisible soft-hyphens for smooth voice delivery', () => {
  assert.equal(
    normalizeTokenForSpeech('speci\uFB01c \uFB02ow e\uFB00ect o\uFB03ce'),
    'specific flow effect office'
  );
  assert.equal(
    normalizeTokenForSpeech('auto\u00ADregressive\u200B'),
    'autoregressive'
  );
});

test('Underline Utils: snaps partial drags to whole words, resolves exact ranges, toggles removals, and merges overlapping comments', () => {
  const paragraph =
    'Oxygen unloading increases in active tissues when tissue acidity rises.';

  // 1. Snapping partial word selection (`gen unload`) -> `Oxygen unloading`
  const snapped = snapRangeToWordBoundaries(paragraph, 3, 13);
  assert.deepEqual(snapped, {
    start: 0,
    end: 16,
    text: 'Oxygen unloading',
  });

  // 2. Clean note ignores legacy placeholder 'Yellow Underline'
  assert.equal(getCleanHighlightNote('Yellow Underline'), undefined);
  assert.equal(getCleanHighlightNote('   '), undefined);
  assert.equal(
    getCleanHighlightNote('Important for exam'),
    'Important for exam'
  );

  // 3. Symmetric toggle removal when dragging over already-underlined text
  const existing = [
    {
      id: 'hl-1',
      documentId: 'doc-1',
      pageNumber: 1,
      paragraphId: 'p1',
      selectedText: 'Oxygen unloading increases',
      charStart: 0,
      charEnd: 26,
      note: 'Check Bohr curve',
      color: 'yellow' as const,
      createdAt: '2026-11-12T00:00:00.000Z',
    },
  ];
  const resolved = resolveHighlightRangesInParagraph(paragraph, existing);
  assert.equal(resolved.length, 1);

  const insideAction = classifySelectionAgainstUnderlines(
    paragraph,
    7,
    26,
    resolved
  );
  assert.deepEqual(insideAction, {
    action: 'remove',
    removeIds: ['hl-1'],
  });

  // 4. Extending past an existing underline merges into a single range and preserves its comment
  const extendAction = classifySelectionAgainstUnderlines(
    paragraph,
    17,
    44,
    resolved
  );
  assert.deepEqual(extendAction, {
    action: 'merge',
    start: 0,
    end: 44,
    text: 'Oxygen unloading increases in active tissues',
    removeIds: ['hl-1'],
    preservedNote: 'Check Bohr curve',
  });
});

test('Slider Magnetic Detents: auto homes-in on speed and zoom targets, rounds to clean 0.05x/5% steps, and steps standard zoom presets', async () => {
  const {
    STANDARD_ZOOM_STEPS,
    snapSpeedRate,
    snapZoomLevel,
    stepZoomLevel,
  } = await import('../src/services/sliderUtils.ts');

  // Speed snaps smoothly onto 0.75x, 1x, 1.25x, 1.5x, etc.
  assert.equal(snapSpeedRate(0.97), 1.0);
  assert.equal(snapSpeedRate(1.03), 1.0);
  assert.equal(snapSpeedRate(1.22), 1.25);
  assert.equal(snapSpeedRate(1.28), 1.25);
  assert.equal(snapSpeedRate(1.52), 1.5);
  // Outside snap zone, rounds cleanly to nearest 0.05x (never 1.13x or 1.37x)
  assert.equal(snapSpeedRate(1.13), 1.15);
  assert.equal(snapSpeedRate(1.37), 1.35);
  assert.equal(snapSpeedRate(1.16), 1.15);
  assert.equal(snapSpeedRate(1.63), 1.65);

  // Zoom snaps smoothly onto [50, 75, 100, 125, 150, 175, 200, 250] (tolerance 3)
  assert.equal(snapZoomLevel(97), 100);
  assert.equal(snapZoomLevel(103), 100);
  assert.equal(snapZoomLevel(123), 125);
  assert.equal(snapZoomLevel(127), 125);
  assert.equal(snapZoomLevel(148), 150);
  assert.equal(snapZoomLevel(173), 175);
  // Outside snap zone, rounds cleanly to nearest 5% (never 117% or 108%)
  assert.equal(snapZoomLevel(105), 105);
  assert.equal(snapZoomLevel(117), 115);
  assert.equal(snapZoomLevel(108), 110);
  assert.equal(snapZoomLevel(134), 135);

  // stepZoomLevel traverses STANDARD_ZOOM_STEPS cleanly in both directions
  assert.deepEqual([...STANDARD_ZOOM_STEPS], [50, 60, 75, 80, 90, 100, 110, 125, 150, 175, 200, 225, 250]);
  const forwardPath: number[] = [50];
  while (forwardPath[forwardPath.length - 1] < 250) {
    forwardPath.push(stepZoomLevel(forwardPath[forwardPath.length - 1], 1));
  }
  assert.deepEqual(forwardPath, [...STANDARD_ZOOM_STEPS]);

  const backwardPath: number[] = [250];
  while (backwardPath[backwardPath.length - 1] > 50) {
    backwardPath.push(stepZoomLevel(backwardPath[backwardPath.length - 1], -1));
  }
  assert.deepEqual(backwardPath, [...STANDARD_ZOOM_STEPS].reverse());

  // Bounds & intermediate multiples
  assert.equal(stepZoomLevel(250, 1), 250);
  assert.equal(stepZoomLevel(50, -1), 50);
  assert.equal(stepZoomLevel(115, 1), 125);
  assert.equal(stepZoomLevel(115, -1), 110);
});

test('Reading Timer: formats active session seconds into clean minute badges and tooltips', async () => {
  const { formatSessionReadingMinutes, formatSessionReadingTooltip } =
    await import('../src/services/readingTimer.ts');

  assert.equal(formatSessionReadingMinutes(0), '0m');
  assert.equal(formatSessionReadingMinutes(59), '0m');
  assert.equal(formatSessionReadingMinutes(60), '1m');
  assert.equal(formatSessionReadingMinutes(750), '12m');
  assert.equal(formatSessionReadingMinutes(3600), '1h 0m');
  assert.equal(formatSessionReadingMinutes(3905), '1h 5m');
  assert.equal(formatSessionReadingMinutes(-12), '0m');

  assert.equal(formatSessionReadingTooltip(42), '42 sec');
  assert.equal(formatSessionReadingTooltip(125), '2 min 5 sec');
  assert.equal(formatSessionReadingTooltip(3900), '1 hr 5 min');
});

test('Italian & Spanish Support: detects document/word languages, maps neural voices, inflects lemmas, and builds authentic explanations', async () => {
  const { detectDocumentLanguage } = await import(
    '../src/services/languageDetector.ts'
  );
  const { getVoiceForLang, normalizeDocLang } = await import(
    '../src/services/ttsEngine.ts'
  );

  // 1. Document language auto-detection across all 4 languages
  assert.equal(
    detectDocumentLanguage(
      "L'ossigeno è trasportato nel sangue attraverso gli eritrociti e questo processo è fondamentale per i tessuti."
    ),
    'it-IT'
  );
  assert.equal(
    detectDocumentLanguage(
      'El oxígeno es transportado en la sangre mediante los eritrocitos y este proceso también depende del pH.'
    ),
    'es-ES'
  );
  assert.equal(
    detectDocumentLanguage(
      'Syre transporteras i blodet med hjälp av röda blodkroppar och detta regleras av pH-värdet.'
    ),
    'sv-SE'
  );
  assert.equal(
    detectDocumentLanguage(
      'Oxygen transport in blood depends on hemoglobin affinity and local tissue metabolism.'
    ),
    'en-US'
  );

  // 2. TTS Neural Voice mapping
  assert.equal(getVoiceForLang('it-IT'), 'it-IT-ElsaNeural');
  assert.equal(getVoiceForLang('es-ES'), 'es-ES-ElviraNeural');
  assert.equal(getVoiceForLang('sv-SE'), 'sv-SE-SofieNeural');
  assert.equal(getVoiceForLang('en-US'), 'en-US-JennyNeural');
  assert.equal(normalizeDocLang('it-IT'), 'it-IT');
  assert.equal(normalizeDocLang('es-ES'), 'es-ES');

  // 3. Word language detection & morphology
  assert.equal(
    detectWordLanguage(
      'concentrazione',
      'La concentrazione di ossigeno nei tessuti è molto elevata.'
    ),
    'it'
  );
  assert.equal(
    detectWordLanguage(
      'concentración',
      'La concentración de oxígeno en los tejidos también aumenta.'
    ),
    'es'
  );

  const itMorph = guessLemmaAndPos('variazioni', 'it');
  assert.equal(itMorph.lemma, 'variazione');
  assert.ok(itMorph.partOfSpeech.includes('Sostantivo'));

  const esMorph = guessLemmaAndPos('variaciones', 'es');
  assert.equal(esMorph.lemma, 'variación');
  assert.ok(esMorph.partOfSpeech.includes('Sustantivo'));

  // 4. Instant fallback explanations in Italian & Spanish
  const itExplanation = buildInstantRichWordExplanation(
    'ossigeno',
    "L'ossigeno si lega all'emoglobina.",
    'it'
  );
  assert.equal(itExplanation.language, 'it');
  assert.ok(itExplanation.meaning.length > 20);
  assert.equal(itExplanation.examples.length, 3);

  const esExplanation = buildInstantRichWordExplanation(
    'oxígeno',
    'El oxígeno se une a la hemoglobina.',
    'es'
  );
  assert.equal(esExplanation.language, 'es');
  assert.ok(esExplanation.meaning.length > 20);
  assert.equal(esExplanation.examples.length, 3);
});

test('Language Detection Robustness: resolves tricky Italian/Spanish/English/Swedish ambiguities, elisions, scanned placeholders, and docLang hints', async () => {
  const { detectDocumentLanguage } = await import(
    '../src/services/languageDetector.ts'
  );

  // 1. Italian without grave accents and with frequent "in", "per", "i", "e"
  assert.equal(
    detectDocumentLanguage(
      'In questo studio si analizza la funzione del sistema nervoso e il ruolo delle cellule per i tessuti.'
    ),
    'it-IT'
  );

  // 2. Spanish without ñ/¿/¡ and with frequent "en", "de", "y", "el", "para"
  assert.equal(
    detectDocumentLanguage(
      'En este estudio se analiza la función del sistema nervioso y el papel de las células para los tejidos.'
    ),
    'es-ES'
  );

  // 3. Scanned Italian document whose page 1 has the English scanned placeholder, but OCR extracted Italian
  assert.equal(
    detectDocumentLanguage({
      id: 'doc-scanned-it',
      title: 'Capitolo 1',
      fileName: 'scan.pdf',
      author: 'Test',
      courseCode: 'PDF',
      addedAt: '2026-11-15T00:00:00.000Z',
      lastOpenedAt: '2026-11-15T00:00:00.000Z',
      pageCount: 1,
      syncStatus: 'cached_offline',
      workspaceFolder: 'Workspace',
      pages: [
        {
          pageNumber: 1,
          title: '',
          paragraphs: [
            {
              id: 'p1',
              text: 'This PDF page contains a scanned image or figure without an embedded text layer. Click "OCR Page" above to extract text with Gemini Vision.',
            },
          ],
          ocrText:
            'Nel sangue umano il trasporto dei gas dipende dalla pressione parziale e non solo dalla temperatura.',
        },
      ],
    }),
    'it-IT'
  );

  // 4. Italian words with "qu", elisions, and ambiguous short tokens inside Italian context must remain 'it'
  assert.equal(
    detectWordLanguage(
      "L'acqua",
      "L'acqua ha un equilibrio chimico essenziale per la vita e in ogni cellula."
    ),
    'it'
  );
  assert.equal(
    detectWordLanguage(
      'per',
      "L'acqua ha un equilibrio chimico essenziale per la vita e in ogni cellula."
    ),
    'it'
  );
  assert.equal(
    detectWordLanguage(
      'in',
      "L'acqua ha un equilibrio chimico essenziale per la vita e in ogni cellula."
    ),
    'it'
  );

  // 5. Spanish words with "qu", acute accents (í, ó), and "en"/"son" inside Spanish context must remain 'es'
  assert.equal(
    detectWordLanguage(
      'química',
      'La química orgánica y el oxígeno son fundamentales en la biología celular.'
    ),
    'es'
  );
  assert.equal(
    detectWordLanguage(
      'oxígeno',
      'La química orgánica y el oxígeno son fundamentales en la biología celular.'
    ),
    'es'
  );
  assert.equal(
    detectWordLanguage(
      'son',
      'Los eritrocitos son células especializadas para el transporte.'
    ),
    'es'
  );

  // 6. Shared scientific cognate "hemoglobin" resolves to 'en' inside English prose and 'sv' inside Swedish prose
  assert.equal(
    detectWordLanguage(
      'hemoglobin',
      'Oxygen binds reversibly to hemoglobin in red blood cells.'
    ),
    'en'
  );
  assert.equal(
    detectWordLanguage(
      'hemoglobin',
      'Syre binder reversibelt till hemoglobin i röda blodkroppar.'
    ),
    'sv'
  );

  // 7. Ambiguous 1-word heading falls back cleanly to docLangHint instead of hardcoding 'sv'
  assert.equal(detectWordLanguage('Sistema', 'Sistema', undefined, 'es'), 'es');
  assert.equal(detectWordLanguage('Sistema', 'Sistema', undefined, 'it'), 'it');
});

test('Android / Capacitor API Client: resolves relative web routes and hosted Capacitor base URLs', async () => {
  const { normalizeApiBaseUrl, isCapacitorOrigin, resolveApiUrl } = await import(
    '../src/services/apiClient.ts'
  );

  assert.equal(
    normalizeApiBaseUrl('https://lector.run.app/'),
    'https://lector.run.app'
  );
  assert.equal(normalizeApiBaseUrl('ftp://invalid'), '');
  assert.equal(isCapacitorOrigin('https://localhost'), true);
  assert.equal(isCapacitorOrigin('capacitor://localhost'), true);
  assert.equal(isCapacitorOrigin('https://lector.run.app'), false);

  // Standard Web / Android PWA keeps relative routes
  assert.equal(
    resolveApiUrl('/synthesize', {
      envBaseUrl: '',
      storedBaseUrl: '',
      windowOrigin: 'https://lector.run.app',
      isNativeCapacitor: false,
    }),
    '/synthesize'
  );

  // Native Capacitor Android shell resolves against configured hosted backend origin
  assert.equal(
    resolveApiUrl('api/ai/chat', {
      envBaseUrl: 'https://lector.run.app/',
      storedBaseUrl: '',
      windowOrigin: 'https://localhost',
      isNativeCapacitor: true,
    }),
    'https://lector.run.app/api/ai/chat'
  );

  // Stored custom server override takes priority over build env
  assert.equal(
    resolveApiUrl('/api/ai/word-explain', {
      envBaseUrl: 'https://default.run.app',
      storedBaseUrl: 'http://192.168.1.42:3000/',
      windowOrigin: 'https://localhost',
      isNativeCapacitor: true,
    }),
    'http://192.168.1.42:3000/api/ai/word-explain'
  );
});

test('1-to-1 PDF Layout Extractor: preserves multi-column reading order, table gap splits, kerning merges, de-hyphenation cont boxes, and alignment', async () => {
  const { extractStructuredParagraphsFromItems } = await import(
    '../src/services/pdfLayout.ts'
  );

  // Landscape slide/academic page (842 x 595), using default bottom-left PDF transform fallback (no viewportTransform)
  const pageWidth = 842;
  const pageHeight = 595;

  // Helper to construct PDF text items in standard PDF bottom-left coordinates (y measured from bottom)
  const item = (
    str: string,
    x: number,
    yTop: number,
    width: number,
    fontH = 11,
    fontName = 'g_d0_f1'
  ) => ({
    str,
    transform: [fontH, 0, 0, fontH, x, pageHeight - yTop],
    width,
    height: fontH,
    fontName,
    hasEOL: true,
  });

  const rawItems = [
    // Centered bold title spanning near top center
    item('Cellular Oxygen Transport', 310, 52, 222, 16, 'Times-Bold'),

    // Left column (x: 60..370) — 4 lines with justified edges and a hyphenated wrap (`trans-\nport`) + kerning split (`fi` + `gure`)
    item('Oxygen delivery in active tissues relies', 60, 110, 310, 11),
    item('heavily on trans-', 60, 125, 310, 11),
    item('port across capillary membranes. See ', 60, 140, 220, 11),
    item('fi', 282, 140, 8, 11),
    item('gure one', 290, 140, 80, 11),
    item('for detailed hemodynamic flow curves.', 60, 155, 310, 11),

    // Right column (x: 470..780) at the EXACT same Y baselines (interleaved in raw PDF stream)
    item('Metabolic acidosis lowers hemoglobin', 470, 110, 210, 11),
    item('affinity during exercise.', 470, 125, 140, 11),
    item('This physiological shift increases', 470, 140, 195, 11),
    item('unloading at low pH.', 470, 155, 130, 11),

    // Table / key-value row separated by a wide horizontal gap below columns (must not merge horizontally)
    item('Metric', 60, 260, 42, 11, 'Helvetica-Bold'),
    item('Arterial pO2', 60, 280, 75, 11),
    item('95 mmHg', 240, 280, 58, 11),
    item('Venous pO2', 60, 300, 72, 11),
    item('40 mmHg', 240, 300, 58, 11),
  ];

  const result = extractStructuredParagraphsFromItems(rawItems, 'doc-layout', 1, {
    pageWidth,
    pageHeight,
    styles: {
      'Times-Bold': { fontFamily: 'serif' },
      'Helvetica-Bold': { fontFamily: 'sans-serif' },
    },
  });

  assert.equal(result.pageWidth, 842);
  assert.equal(result.pageHeight, 595);
  assert.ok(result.paragraphs.length >= 4);

  // 1. Heading is first, centered, bold, serif
  const heading = result.paragraphs[0];
  assert.equal(heading.text, 'Cellular Oxygen Transport');
  assert.equal(heading.isHeading, true);
  assert.equal(heading.layout?.align, 'center');
  assert.equal(heading.layout?.isBold, true);
  assert.equal(heading.layout?.fontCategory, 'serif');

  // 2. Column 1 finishes completely BEFORE Column 2 begins
  const col1Idx = result.paragraphs.findIndex((p) =>
    p.text.includes('Oxygen delivery in active tissues')
  );
  const col2Idx = result.paragraphs.findIndex((p) =>
    p.text.includes('Metabolic acidosis lowers hemoglobin')
  );
  assert.ok(col1Idx !== -1 && col2Idx !== -1);
  assert.ok(
    col1Idx < col2Idx,
    `Expected left column (${col1Idx}) before right column (${col2Idx})`
  );

  // 3. Kerning split ('fi' + 'gure') merged cleanly, de-hyphenation ('trans-' + 'port' -> 'transport') preserved cont rect, and justify detected
  const col1 = result.paragraphs[col1Idx];
  assert.ok(col1.text.includes('transport across'), 'Expected de-hyphenated transport');
  assert.ok(col1.text.includes('figure one'), 'Expected kerning-merged figure');
  assert.equal(col1.layout?.align, 'justify');

  // Strict 1-to-1 token box invariant
  const col1Tokens = col1.text.trim().split(/\s+/);
  assert.equal(col1.layout?.wordBoxes?.length, col1Tokens.length);

  const transportTokenIdx = col1Tokens.indexOf('transport');
  assert.ok(transportTokenIdx !== -1);
  assert.ok(
    col1.layout?.wordBoxes?.[transportTokenIdx]?.cont,
    'Expected continuation bounding box on de-hyphenated wrapped word'
  );

  // 4. Table cells separated by horizontal gap were NOT merged into one paragraph
  const metricCell = result.paragraphs.find((p) => p.text.includes('Arterial pO2'));
  assert.ok(metricCell);
  assert.equal(metricCell.text.includes('95 mmHg'), false);
});

test('Studio Neural TTS (ES/IT): builds locale-accurate SSML, normalizes Romance PDF typography, strips ID3 headers, and aligns elisions/abbreviations 1:1', async () => {
  const {
    buildLangAwareSSML,
    extractVoiceLocale,
    formatSpeechTextForTts,
    stripId3TagsFromMp3,
  } = await import('../src/services/ttsSsml.ts');
  const { getVoicesForLang } = await import('../src/services/ttsEngine.ts');

  // 1. Locale extraction and SSML xml:lang accuracy (never hardcoded en-US for ES/IT/SV)
  assert.equal(extractVoiceLocale('es-ES-ElviraNeural'), 'es-ES');
  assert.equal(extractVoiceLocale('it-IT-ElsaNeural'), 'it-IT');
  assert.equal(extractVoiceLocale('sv-SE-SofieNeural'), 'sv-SE');

  // Decomposed NFD accents (`o\u0301`, `n\u0303`) normalize cleanly to NFC precomposed characters inside SSML
  const decomposedSpanish = 'El oxi\u0301geno y la concentracio\u0301n en Espan\u0303a.';
  const esSsml = buildLangAwareSSML(decomposedSpanish, 'es-ES-ElviraNeural', '+0Hz', '+10%', '+0%');
  assert.ok(esSsml.includes('xml:lang="es-ES"'));
  assert.ok(!esSsml.includes('xml:lang="en-US"'));
  assert.ok(esSsml.includes('<voice name="es-ES-ElviraNeural">'));
  assert.ok(esSsml.includes('oxígeno') && esSsml.includes('España'));
  assert.equal(esSsml.includes('\n'), false, 'Compact SSML must not contain stray indentation newlines');

  const itSsml = buildLangAwareSSML("L'ossigeno è fondamentale.", 'it-IT-ElsaNeural');
  assert.ok(itSsml.includes('xml:lang="it-IT"'));
  assert.ok(itSsml.includes('<voice name="it-IT-ElsaNeural">'));

  // 2. Romance PDF typography normalization (detached elisions, curly apostrophes, inverted punctuation, daggers)
  const itFormatted = formatSpeechTextForTts(
    tokenizeParagraphWords("L’ ossigeno† e dell’ emoglobina , un' analisi.")
  );
  assert.equal(itFormatted, "L'ossigeno e dell'emoglobina, un'analisi.");

  const esFormatted = formatSpeechTextForTts(
    tokenizeParagraphWords('¿ Por qué ocurre esto ? ¡ Atención !')
  );
  assert.equal(esFormatted, '¿Por qué ocurre esto? ¡Atención!');

  // 3. ID3v2 + ID3v1 tag stripping for seamless MP3 frame concatenation
  const fakePayload = Buffer.from([0xff, 0xfb, 0x90, 0x64, 0x11, 0x22, 0x33, 0x44]);
  const id3v2Header = Buffer.from([
    0x49, 0x44, 0x33, // "ID3"
    0x03, 0x00, // v2.3
    0x00, // flags
    0x00, 0x00, 0x00, 0x04, // synchsafe size = 4
    0x01, 0x02, 0x03, 0x04, // 4-byte tag body
  ]);
  const id3v1Tag = Buffer.alloc(128, 0x20);
  id3v1Tag.write('TAG', 0, 'ascii');
  const wrappedMp3 = Buffer.concat([id3v2Header, fakePayload, id3v1Tag]);
  const stripped = stripId3TagsFromMp3(wrappedMp3);
  assert.deepEqual(stripped, fakePayload);

  // 4. Italian elisions & abbreviations align strictly 1:1 onto DOM tokens
  const itSource = tokenizeParagraphWords("L' ossigeno è studiato dal dott. Rossi, ecc.");
  const itRawBoundaries = [
    { text: "L'ossigeno", start: 40, end: 460 },
    { text: 'è', start: 470, end: 560 },
    { text: 'studiato', start: 570, end: 1020 },
    { text: 'dal', start: 1030, end: 1180 },
    { text: 'dottore', start: 1190, end: 1580 },
    { text: 'Rossi', start: 1600, end: 1960 },
    { text: 'eccetera', start: 2050, end: 2520 },
  ];
  const itAligned = alignWordBoundariesToTokens(itSource, itRawBoundaries);
  assert.equal(itAligned.length, itSource.length);
  assert.equal(itAligned[0].text, "L'");
  assert.equal(itAligned[1].text, 'ossigeno');
  assert.equal(itAligned[0].start, 40);
  assert.ok(itAligned[0].end <= itAligned[1].start);
  assert.ok(itAligned[1].end >= 460 && itAligned[1].end <= 470);
  assert.equal(itAligned[5].text, 'dott.');
  assert.equal(itAligned[5].start, 1190);
  assert.equal(itAligned[7].text, 'ecc.');
  assert.equal(itAligned[7].start, 2050);

  // 5. Curated single-locale voice roster never exposes code-switching MultilingualNeural voices
  for (const lang of ['en-US', 'sv-SE', 'it-IT', 'es-ES'] as const) {
    const voices = getVoicesForLang(lang);
    assert.ok(voices.length >= 2, `Expected multiple native voice options for ${lang}`);
    for (const v of voices) {
      assert.ok(v.id.startsWith(`${lang}-`), `Voice ${v.id} must match locale ${lang}`);
      assert.equal(
        v.id.includes('Multilingual'),
        false,
        `Voice ${v.id} must be single-locale to prevent mid-phrase accent switching`
      );
    }
  }
});

test('Environment Detector: accurately classifies phone, tablet, desktop monitors, orientations, and runtimes', () => {
  // 1. Phone in Portrait (Android native app)
  const phonePortrait = detectEnvironmentFromSignals({
    width: 390,
    height: 844,
    dpr: 3,
    coarsePointer: true,
    finePointer: false,
    canHover: false,
    maxTouchPoints: 5,
    orientationType: 'portrait-primary',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile',
    isNativeCapacitor: true,
    capacitorPlatform: 'android',
  });
  assert.equal(phonePortrait.device, 'phone');
  assert.equal(phonePortrait.orientation, 'portrait');
  assert.equal(phonePortrait.runtime, 'native-android');
  assert.equal(phonePortrait.inputMode, 'touch');
  assert.equal(phonePortrait.layout.chromeMode, 'phone');
  assert.equal(phonePortrait.layout.isCompactLandscape, false);
  assert.ok(phonePortrait.layout.minTouchTargetPx >= 44);
  assert.ok(phonePortrait.layout.headerHeightPx <= 44);
  assert.ok(phonePortrait.layout.footerHeightPx <= 48);
  assert.ok(phonePortrait.layout.reflowFontBasePx <= 14);

  // 2. Same Phone rotated horizontally into Landscape (including large 932x430 modern phones)
  const phoneLandscape = detectEnvironmentFromSignals({
    width: 932,
    height: 430,
    dpr: 3,
    coarsePointer: true,
    finePointer: false,
    canHover: false,
    maxTouchPoints: 5,
    orientationType: 'landscape-primary',
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) Mobile',
    isNativeCapacitor: true,
    capacitorPlatform: 'android',
  });
  assert.equal(phoneLandscape.device, 'phone');
  assert.equal(phoneLandscape.orientation, 'landscape');
  assert.equal(phoneLandscape.layout.chromeMode, 'compact-landscape');
  assert.equal(phoneLandscape.layout.isCompactLandscape, true);
  assert.ok(
    phoneLandscape.layout.headerHeightPx < phonePortrait.layout.headerHeightPx,
    'Compact landscape phone should slim top bar for reading space'
  );
  assert.ok(
    phoneLandscape.layout.readerTopPaddingPx <
      phonePortrait.layout.readerTopPaddingPx
  );
  assert.ok(phoneLandscape.layout.reflowFontBasePx <= 13.5);

  // 3. Tablet in Portrait (iPadOS / Android tablet in browser)
  const tabletPortrait = detectEnvironmentFromSignals({
    width: 820,
    height: 1180,
    dpr: 2,
    coarsePointer: true,
    finePointer: false,
    canHover: false,
    maxTouchPoints: 5,
    orientationType: 'portrait-primary',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
  });
  assert.equal(tabletPortrait.device, 'tablet');
  assert.equal(tabletPortrait.orientation, 'portrait');
  assert.equal(tabletPortrait.runtime, 'browser');
  assert.equal(tabletPortrait.layout.chromeMode, 'tablet');

  // 4. Same Tablet rotated horizontally into Landscape
  const tabletLandscape = detectEnvironmentFromSignals({
    width: 1180,
    height: 820,
    dpr: 2,
    coarsePointer: true,
    finePointer: false,
    canHover: false,
    maxTouchPoints: 5,
    orientationType: 'landscape-primary',
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15',
  });
  assert.equal(tabletLandscape.device, 'tablet');
  assert.equal(tabletLandscape.orientation, 'landscape');
  assert.equal(tabletLandscape.layout.chromeMode, 'tablet');
  assert.equal(tabletLandscape.layout.isCompactLandscape, false);
  assert.equal(tabletLandscape.layout.canDockWordSidebarInline, true);

  // 5. Desktop / External Wide Monitor in Web Browser (and touchscreen laptop hybrid)
  const wideMonitor = detectEnvironmentFromSignals({
    width: 1920,
    height: 1080,
    dpr: 1,
    coarsePointer: false,
    finePointer: true,
    canHover: true,
    maxTouchPoints: 0,
    orientationType: 'landscape-primary',
    userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/126.0',
  });
  assert.equal(wideMonitor.device, 'desktop');
  assert.equal(wideMonitor.orientation, 'landscape');
  assert.equal(wideMonitor.runtime, 'browser');
  assert.equal(wideMonitor.inputMode, 'mouse');
  assert.equal(wideMonitor.layout.isWideMonitor, true);
  assert.equal(wideMonitor.layout.reflowFontBasePx, 16);
  assert.ok(
    wideMonitor.layout.portraitPageBaseWidthPx > 760,
    'Wide monitors should scale document pages generously'
  );

  // 6. Touchscreen laptop stays desktop (hybrid input), not misclassified as tablet
  const touchLaptop = detectEnvironmentFromSignals({
    width: 1440,
    height: 900,
    dpr: 2,
    coarsePointer: false,
    finePointer: true,
    anyCoarsePointer: true,
    canHover: true,
    maxTouchPoints: 10,
    isStandalonePwa: true,
  });
  assert.equal(touchLaptop.device, 'desktop');
  assert.equal(touchLaptop.inputMode, 'hybrid');
  assert.equal(touchLaptop.runtime, 'pwa');
  assert.equal(touchLaptop.isPwa, true);
});

test('2-Up PDF Reading Order: reads two pages on one sheet (side-by-side landscape, 2-col sub-pages, and stacked vertical) in strict visual order', async () => {
  const { extractStructuredParagraphsFromItems } = await import(
    '../src/services/pdfLayout.ts'
  );

  // Case 1: Side-by-side 2-up landscape book spread (842 x 595) with small 7pt shrunk font,
  // tight 13pt center spine gap (below old 16pt floor), interleaved stream, and short right page
  const pageW = 842;
  const pageH = 595;
  const mkLandscape = (
    str: string,
    x: number,
    yTop: number,
    width: number,
    fontH = 7
  ) => ({
    str,
    transform: [fontH, 0, 0, fontH, x, pageH - yTop],
    width,
    height: fontH,
    fontName: 'Times-Roman',
    hasEOL: true,
  });

  // Left page x: 40..414 (right=414), Right page x: 427..800 (gap = 13pt across center spine!)
  const twoUpSideBySideItems = [
    // Interleaved lines from both pages at identical Y baselines
    mkLandscape('Left page opening sentence about cellular respiration.', 40, 80, 374, 7),
    mkLandscape('Right page chapter summary starts here.', 427, 80, 260, 7),
    mkLandscape('Left page second line continues smoothly down.', 40, 92, 374, 7),
    mkLandscape('Right page second and final closing line.', 427, 92, 240, 7),
    mkLandscape('Left page third line stays on left page.', 40, 104, 374, 7),
    mkLandscape('Left page bottom conclusion after right page ended.', 40, 220, 340, 7),
  ];

  const spreadResult = extractStructuredParagraphsFromItems(
    twoUpSideBySideItems,
    'doc-2up-h',
    1,
    { pageWidth: pageW, pageHeight: pageH }
  );

  const spreadJoined = spreadResult.paragraphs.map((p) => p.text).join(' | ');
  const idxLeftOpen = spreadJoined.indexOf('Left page opening');
  const idxLeftBottom = spreadJoined.indexOf('Left page bottom conclusion');
  const idxRightStart = spreadJoined.indexOf('Right page chapter summary');
  const idxRightEnd = spreadJoined.indexOf('Right page second and final');

  assert.ok(idxLeftOpen !== -1 && idxLeftBottom !== -1 && idxRightStart !== -1 && idxRightEnd !== -1);
  assert.ok(
    idxLeftOpen < idxLeftBottom && idxLeftBottom < idxRightStart && idxRightStart < idxRightEnd,
    `Expected ALL of Left Page before ANY of Right Page, got: ${spreadJoined}`
  );
  // Ensure Left & Right lines at the same baseline were never fused into one paragraph
  assert.equal(
    spreadResult.paragraphs.some(
      (p) => p.text.includes('Left page opening') && p.text.includes('Right page chapter')
    ),
    false,
    'Left page and right page lines must never fuse across the center spine'
  );

  // Case 2: 2-Up landscape sheet where EACH sub-page itself has 2 columns (4 columns total!)
  const fourColItems = [
    // Left Page -> Col 1 (x: 35..195) & Col 2 (x: 215..380)
    mkLandscape('LP-C1 line one starts left subpage.', 35, 90, 160, 7),
    mkLandscape('LP-C2 line one starts second col.', 215, 90, 165, 7),
    mkLandscape('RP-C1 line one starts right subpage.', 450, 90, 160, 7),
    mkLandscape('RP-C2 line one starts final col.', 630, 90, 165, 7),

    mkLandscape('LP-C1 line two continues first col.', 35, 102, 160, 7),
    mkLandscape('LP-C2 line two continues second col.', 215, 102, 165, 7),
    mkLandscape('RP-C1 line two continues third col.', 450, 102, 160, 7),
    mkLandscape('RP-C2 line two finishes sheet.', 630, 102, 165, 7),

    mkLandscape('LP-C1 line three ends first col.', 35, 114, 155, 7),
    mkLandscape('LP-C2 line three ends second col.', 215, 114, 155, 7),
    mkLandscape('RP-C1 line three ends third col.', 450, 114, 155, 7),
    mkLandscape('RP-C2 line three ends fourth col.', 630, 114, 155, 7),
  ];

  const fourColResult = extractStructuredParagraphsFromItems(
    fourColItems,
    'doc-2up-4col',
    1,
    { pageWidth: pageW, pageHeight: pageH }
  );
  const fourColText = fourColResult.paragraphs.map((p) => p.text).join(' | ');
  const i1 = fourColText.indexOf('LP-C1 line three');
  const i2 = fourColText.indexOf('LP-C2 line one');
  const i3 = fourColText.indexOf('LP-C2 line three');
  const i4 = fourColText.indexOf('RP-C1 line one');
  const i5 = fourColText.indexOf('RP-C1 line three');
  const i6 = fourColText.indexOf('RP-C2 line one');
  assert.ok(
    i1 !== -1 && i1 < i2 && i2 < i3 && i3 < i4 && i4 < i5 && i5 < i6,
    `Expected LP-C1 -> LP-C2 -> RP-C1 -> RP-C2 order, got: ${fourColText}`
  );

  // Case 3: Vertically stacked 2-up portrait sheet (595 x 842) — Top Slide (2 cols) then Bottom Slide (2 cols)
  const portW = 595;
  const portH = 842;
  const mkPortrait = (
    str: string,
    x: number,
    yTop: number,
    width: number,
    fontH = 8
  ) => ({
    str,
    transform: [fontH, 0, 0, fontH, x, portH - yTop],
    width,
    height: fontH,
    fontName: 'Helvetica',
    hasEOL: true,
  });

  const stackedVerticalItems = [
    // Top slide (y: 80..220) with 2 columns
    mkPortrait('Top slide left column first line.', 45, 100, 220, 8),
    mkPortrait('Top slide right column first line.', 315, 100, 220, 8),
    mkPortrait('Top slide left column second line.', 45, 115, 220, 8),
    mkPortrait('Top slide right column second line.', 315, 115, 220, 8),
    mkPortrait('Top slide left column third line.', 45, 130, 210, 8),
    mkPortrait('Top slide right column third line.', 315, 130, 210, 8),

    // Bottom slide (y: 500..650 — large empty horizontal band between slides across center)
    mkPortrait('Bottom slide left column first line.', 45, 520, 220, 8),
    mkPortrait('Bottom slide right column first line.', 315, 520, 220, 8),
    mkPortrait('Bottom slide left column second line.', 45, 535, 220, 8),
    mkPortrait('Bottom slide right column second line.', 315, 535, 220, 8),
    mkPortrait('Bottom slide left column third line.', 45, 550, 210, 8),
    mkPortrait('Bottom slide right column third line.', 315, 550, 210, 8),
  ];

  const verticalResult = extractStructuredParagraphsFromItems(
    stackedVerticalItems,
    'doc-2up-v',
    1,
    { pageWidth: portW, pageHeight: portH }
  );
  const vText = verticalResult.paragraphs.map((p) => p.text).join(' | ');
  const vTopL = vText.indexOf('Top slide left column third');
  const vTopR = vText.indexOf('Top slide right column first');
  const vTopREnd = vText.indexOf('Top slide right column third');
  const vBotL = vText.indexOf('Bottom slide left column first');
  const vBotLEnd = vText.indexOf('Bottom slide left column third');
  const vBotR = vText.indexOf('Bottom slide right column first');
  assert.ok(
    vTopL !== -1 &&
      vTopL < vTopR &&
      vTopR < vTopREnd &&
      vTopREnd < vBotL &&
      vBotL < vBotLEnd &&
      vBotLEnd < vBotR,
    `Expected Top-Left -> Top-Right -> Bottom-Left -> Bottom-Right order, got: ${vText}`
  );
});

test('TTS Continuous Reading Guard: detects non-speakable decorative/symbol-only paragraphs so playback never stalls', async () => {
  const { hasSpeakableSpeechText } = await import('../src/services/ttsEngine.ts');

  assert.equal(hasSpeakableSpeechText(''), false);
  assert.equal(hasSpeakableSpeechText('   ---   '), false);
  assert.equal(hasSpeakableSpeechText('• ◦ ▪'), false);
  assert.equal(hasSpeakableSpeechText('© ‡ † ...'), false);
  assert.equal(hasSpeakableSpeechText('___|___'), false);
  assert.equal(hasSpeakableSpeechText('Page 12', true), true);
  assert.equal(hasSpeakableSpeechText('(Smith et al., 2020)', true), true);
  assert.equal(
    hasSpeakableSpeechText('Oxygen binds reversibly to hemoglobin (Smith, 2020).', true),
    true
  );
});

test('Local Markdown Notes Export: buildStudyNotesMarkdown formats highlights, notes, and empty states cleanly', async () => {
  const { buildStudyNotesMarkdown } = await import(
    '../src/services/localExport.ts'
  );
  const sampleDoc = INITIAL_DOCUMENTS[0];

  const emptyMd = buildStudyNotesMarkdown(sampleDoc, []);
  assert.ok(emptyMd.includes(`# ${sampleDoc.title}`));
  assert.ok(emptyMd.includes('**Highlights & Notes:** 0'));
  assert.ok(emptyMd.includes('No highlights or notes'));

  const withNotesMd = buildStudyNotesMarkdown(sampleDoc, [
    {
      id: 'h-2',
      documentId: sampleDoc.id,
      pageNumber: 2,
      paragraphId: 'p2',
      selectedText: 'Second page excerpt',
      charStart: 0,
      charEnd: 19,
      color: 'yellow',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'h-1',
      documentId: sampleDoc.id,
      pageNumber: 1,
      paragraphId: 'p1',
      selectedText: 'Bohreffekten minskar affiniteten',
      charStart: 5,
      charEnd: 37,
      note: 'Viktigt inför tentan',
      color: 'yellow',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
    {
      id: 'h-other',
      documentId: 'other-doc',
      pageNumber: 1,
      paragraphId: 'p9',
      selectedText: 'Should not appear',
      color: 'yellow',
      createdAt: '2026-01-01T00:00:00.000Z',
    },
  ]);

  assert.ok(withNotesMd.includes('**Highlights & Notes:** 2'));
  assert.ok(withNotesMd.includes('## Page 1'));
  assert.ok(withNotesMd.includes('> Bohreffekten minskar affiniteten'));
  assert.ok(withNotesMd.includes('**Note:** Viktigt inför tentan'));
  assert.ok(withNotesMd.includes('## Page 2'));
  assert.ok(!withNotesMd.includes('Should not appear'));
  assert.ok(withNotesMd.indexOf('## Page 1') < withNotesMd.indexOf('## Page 2'));
});

test('Standalone Install Box Visibility: appears once in a fresh standalone browser, hides in AI Studio iframe, post-download, and installed apps', async () => {
  const { shouldShowInstallPromptBox } = await import(
    '../src/services/installPromptPolicy.ts'
  );

  // 1. Fresh standalone browser (not inside AI Studio, not installed yet, first visit) -> SHOWN
  assert.equal(
    shouldShowInstallPromptBox({
      isInIframe: false,
      isInstalled: false,
      isNativeApp: false,
      hasCompletedOrDismissed: false,
    }),
    true
  );

  // 2. Embedded inside AI Studio preview iframe -> HIDDEN
  assert.equal(
    shouldShowInstallPromptBox({
      isInIframe: true,
      isInstalled: false,
      isNativeApp: false,
      hasCompletedOrDismissed: false,
    }),
    false
  );

  // 3. After user pressed Download/Install or dismissed it -> HIDDEN
  assert.equal(
    shouldShowInstallPromptBox({
      isInIframe: false,
      isInstalled: false,
      isNativeApp: false,
      hasCompletedOrDismissed: true,
    }),
    false
  );

  // 4. Opened later inside the installed Samsung WebAPK / Chrome PWA -> HIDDEN
  assert.equal(
    shouldShowInstallPromptBox({
      isInIframe: false,
      isInstalled: true,
      isNativeApp: false,
      hasCompletedOrDismissed: false,
    }),
    false
  );

  // 5. Opened inside native Capacitor Android app -> HIDDEN
  assert.equal(
    shouldShowInstallPromptBox({
      isInIframe: false,
      isInstalled: false,
      isNativeApp: true,
      hasCompletedOrDismissed: false,
    }),
    false
  );
});

test('Real-World 2-Page PDFs & Consensus: handles off-center scanned spines, binding noise, merged single-string rows, and sparse chapter openers', async () => {
  const {
    extractStructuredParagraphsFromItems,
    analyzePageTwoUpSignature,
    inferDocumentTwoUpConsensus,
  } = await import('../src/services/pdfLayout.ts');

  const W = 842;
  const H = 595;
  const mk = (str: string, x: number, yTop: number, width: number, fontH = 9) => ({
    str,
    transform: [fontH, 0, 0, fontH, x, H - yTop],
    width,
    height: fontH,
    fontName: 'Times-Roman',
    hasEOL: true,
  });

  // Off-center scanned book spread: Left page x=30..365, spine around x=382 (45.4% of W!), Right page x=400..800
  // Includes:
  //  - binding crease noise specks ("|" and "·") right along x=380
  //  - a single OCR textItem spanning across BOTH pages with spaces in between
  //  - bottom-left corner page number "142" on Left Page and bottom-right corner page number "143" on Right Page
  const messySpreadItems = [
    // Normal interleaved lines on off-center spread
    mk('Left chapter opens with cellular transport.', 30, 80, 325, 9),
    mk('Right page discusses neural plasticity.', 400, 80, 340, 9),
    mk('|', 381, 80, 3, 9),
    mk('Second left line continues smoothly here.', 30, 94, 328, 9),
    mk('Second right line explains synaptic gain.', 400, 94, 342, 9),
    mk('·', 382, 108, 3, 9),
    // Single combined PDF/OCR string containing BOTH left & right text separated by wide spaces
    mk('Third left line wraps across.          Third right line continues cleanly.', 30, 108, 710, 9),
    mk('Fourth left line concludes left page near bottom.', 30, 505, 330, 9),
    mk('Fourth right line concludes right page near bottom.', 400, 505, 345, 9),
    // Bottom-left corner of Left Page (close enough vertically that naive mergers would glue it!)
    mk('142', 32, 535, 18, 9),
    // Bottom-right corner of Right Page
    mk('143', 782, 535, 18, 9),
  ];

  const sig1 = analyzePageTwoUpSignature(messySpreadItems, { pageWidth: W, pageHeight: H });
  assert.equal(sig1.mode, 'horizontal');
  assert.ok(sig1.splitRatio && sig1.splitRatio > 0.42 && sig1.splitRatio < 0.49);

  const res = extractStructuredParagraphsFromItems(messySpreadItems, 'doc-messy-2up', 1, {
    pageWidth: W,
    pageHeight: H,
  });

  // 1. Bottom-corner page numbers 142 and 143 MUST be tagged isPageNumber=true and NEVER merged into body text
  const pageNumBlocks = res.paragraphs.filter((p) => p.isPageNumber);
  assert.deepEqual(
    pageNumBlocks.map((p) => p.text).sort(),
    ['142', '143'],
    `Expected corner page numbers 142 and 143 to be tagged, got: ${JSON.stringify(res.paragraphs.map((p) => ({ t: p.text, pn: p.isPageNumber })))}`
  );

  // 2. Speakable prose reads ALL of Left Page before ANY of Right Page (even the OCR-combined line!)
  const spokenText = res.paragraphs
    .filter((p) => !p.isPageNumber)
    .map((p) => p.text)
    .join(' | ');
  assert.equal(spokenText.includes('142'), false, 'Page number 142 must not leak into prose');
  assert.equal(spokenText.includes('143'), false, 'Page number 143 must not leak into prose');

  const iL1 = spokenText.indexOf('Left chapter opens');
  const iL3 = spokenText.indexOf('Third left line wraps');
  const iL4 = spokenText.indexOf('Fourth left line concludes');
  const iR1 = spokenText.indexOf('Right page discusses');
  const iR3 = spokenText.indexOf('Third right line continues');
  const iR4 = spokenText.indexOf('Fourth right line concludes');

  assert.ok(
    iL1 !== -1 && iL1 < iL3 && iL3 < iL4 && iL4 < iR1 && iR1 < iR3 && iR3 < iR4,
    `Expected strict Left Page -> Right Page order, got: ${spokenText}`
  );

  // 3. Document-wide 2-up consensus forces a sparse chapter-opener page to follow the same spine
  const consensus = inferDocumentTwoUpConsensus([sig1, sig1]);
  assert.ok(consensus !== null && consensus.mode === 'horizontal');

  const sparseOpener = [
    mk('Epigraph on left page.', 80, 120, 140, 9),
    mk('Chapter Four: Memory', 420, 90, 210, 14),
    mk('Long-term potentiation strengthens neural pathways.', 420, 120, 340, 9),
  ];
  const sparseRes = extractStructuredParagraphsFromItems(sparseOpener, 'doc-messy-2up', 2, {
    pageWidth: W,
    pageHeight: H,
    documentTwoUpHint: consensus,
  });
  const sparseSpoken = sparseRes.paragraphs.map((p) => p.text).join(' | ');
  assert.ok(
    sparseSpoken.indexOf('Epigraph on left page.') <
      sparseSpoken.indexOf('Chapter Four: Memory'),
    `Expected sparse chapter opener to read Left Page before Right Page, got: ${sparseSpoken}`
  );
});

test('Corner Page Number Detection: skips bottom-left, bottom-right, inner 2-up corners, and labeled footers while keeping numbers inside body text', async () => {
  const {
    extractStructuredParagraphsFromItems,
    isParagraphCornerPageNumber,
    matchesPageNumberText,
  } = await import('../src/services/pdfLayout.ts');

  assert.equal(matchesPageNumberText('12'), true);
  assert.equal(matchesPageNumberText('- 14 -'), true);
  assert.equal(matchesPageNumberText('Page 7 of 24'), true);
  assert.equal(matchesPageNumberText('Sida 3 av 12'), true);
  assert.equal(matchesPageNumberText('xii'), true);
  assert.equal(matchesPageNumberText('42 mg/dL'), false);
  assert.equal(matchesPageNumberText('Chapter 4'), false);

  const W = 595;
  const H = 842;
  const mk = (str: string, x: number, yTop: number, width: number, fontH = 11) => ({
    str,
    transform: [fontH, 0, 0, fontH, x, H - yTop],
    width,
    height: fontH,
    fontName: 'Times-Roman',
    hasEOL: true,
  });

  const singlePageWithCornerNum = [
    mk('Normal paragraph discussing results.', 60, 120, 280, 11),
    // Standalone number in the MIDDLE of the page (e.g. a table value) must NOT be skipped as a page number!
    mk('2026', 60, 320, 28, 11),
    mk('Final paragraph at lower portion of the page.', 60, 720, 320, 11),
    // Bottom-right corner page number
    mk('87', 535, 792, 16, 10),
  ];

  const extracted = extractStructuredParagraphsFromItems(
    singlePageWithCornerNum,
    'doc-pgnum',
    1,
    { pageWidth: W, pageHeight: H }
  );

  const num87 = extracted.paragraphs.find((p) => p.text === '87');
  const mid2026 = extracted.paragraphs.find((p) => p.text === '2026');
  assert.ok(num87, 'Expected page number 87 block to exist with isPageNumber tag');
  assert.equal(num87.isPageNumber, true);
  assert.equal(isParagraphCornerPageNumber(num87), true);

  assert.ok(mid2026, 'Expected mid-page value 2026 to remain speakable');
  assert.equal(Boolean(mid2026.isPageNumber), false);
  assert.equal(isParagraphCornerPageNumber(mid2026), false);
});

test('TTS Page-Jump Continuity: adopts in-flight prefetch, isolates low-priority 503/abort errors, retries disconnects, and never freezes on loading', async () => {
  const { NeuralTTSEngine } = await import('../src/services/ttsEngine.ts');

  const originalFetch = globalThis.fetch;
  const makeSuccessResponse = () =>
    new Response(
      JSON.stringify({
        audio_base64: 'data:audio/mpeg;base64,SUQz',
        words: [{ text: 'Hello', start: 0, end: 300 }],
        appliedServerRate: true,
        hasExactBoundaries: true,
        engine: 'edge',
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );

  try {
    // 1. Low-priority prefetch in flight for next page fails with 503 right as user jumps to Page 2:
    //    Foreground speakParagraph MUST NOT inherit AbortError/503 or freeze with isSynthesizing=true.
    {
      const engine = new NeuralTTSEngine();
      const seenPriorities: string[] = [];
      let resolveLowStarted: () => void = () => {};
      const lowStarted = new Promise<void>((r) => {
        resolveLowStarted = r;
      });
      let finishLowWith503: () => void = () => {};

      globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        seenPriorities.push(body.priority);
        if (body.priority === 'low') {
          resolveLowStarted();
          await new Promise<void>((r) => {
            finishLowWith503 = r;
          });
          return new Response(JSON.stringify({ error: 'Busy' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return makeSuccessResponse();
      }) as typeof fetch;

      // Put engine in playing state via Page 1 paragraph
      await engine.speakParagraph('p1', 'Last sentence on page one.', 1.0, 'en-US');
      // Kick off lookahead prefetch for Page 2 first paragraph
      engine.prefetchParagraphs(['First paragraph on page two.'], 1.0, 'en-US');
      await lowStarted;

      // Immediately jump to Page 2 while low-priority prefetch is still in flight!
      let finishedP2 = false;
      const speakPromise = engine.speakParagraph(
        'p2',
        'First paragraph on page two.',
        1.0,
        'en-US',
        (id) => {
          if (id === 'p2') finishedP2 = true;
        }
      );

      // Now the low-priority prefetch returns 503
      finishLowWith503();
      await speakPromise;
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(
        engine.getState().isSynthesizing,
        false,
        'Engine must never remain frozen in isSynthesizing=true after low-priority 503'
      );
      assert.equal(finishedP2, true, 'Page 2 paragraph must play and complete cleanly');
      assert.ok(
        seenPriorities.includes('low') && seenPriorities.includes('high'),
        `Expected low prefetch followed by high recovery, got: ${seenPriorities.join(', ')}`
      );
      engine.stop();
    }

    // 2. Transient server disconnect on first high-priority attempt retries and recovers seamlessly
    {
      const engine = new NeuralTTSEngine();
      let highAttempts = 0;

      globalThis.fetch = (async () => {
        highAttempts++;
        if (highAttempts === 1) {
          throw new TypeError('Failed to fetch');
        }
        return makeSuccessResponse();
      }) as typeof fetch;

      let finishedP3 = false;
      await engine.speakParagraph(
        'p3',
        'Recovered paragraph after brief disconnect.',
        1.0,
        'en-US',
        (id) => {
          if (id === 'p3') finishedP3 = true;
        }
      );
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(highAttempts, 2, 'Expected automatic retry after transient disconnect');
      assert.equal(engine.getState().isSynthesizing, false);
      assert.equal(finishedP3, true);
      engine.stop();
    }

    // 3. Complete server outage (all 3 attempts fail) still clears isSynthesizing and advances via fallback
    {
      const engine = new NeuralTTSEngine();
      let attempts = 0;

      globalThis.fetch = (async () => {
        attempts++;
        throw new Error('Server offline');
      }) as typeof fetch;

      let advancedParagraph = false;
      await engine.speakParagraph(
        'p4',
        'Paragraph spoken during server outage.',
        1.0,
        'en-US',
        (id) => {
          if (id === 'p4') advancedParagraph = true;
        }
      );

      assert.equal(attempts, 3, 'Expected 3 resilient foreground attempts before fallback');
      assert.equal(
        engine.getState().isSynthesizing,
        false,
        'Must clear loading spinner even when server is completely offline'
      );
      await new Promise((r) => setTimeout(r, 600));
      assert.equal(
        advancedParagraph,
        true,
        'Fallback must continue advancing playback instead of stalling permanently'
      );
      engine.stop();
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Smooth Ctrl+Wheel Zoom & GPU-Safe Canvas Caps: scales symmetrically across deltaModes, respects 50%-250% bounds, and caps canvas pixels', async () => {
  const {
    MIN_ZOOM,
    MAX_ZOOM,
    computeWheelZoomTarget,
    computeSafeCanvasRenderDimensions,
    snapZoomLevel,
  } = await import('../src/services/sliderUtils.ts');

  // 1. Symmetric zoom-in and zoom-out (one wheel notch up then down returns cleanly to 100%)
  const zoomedIn = computeWheelZoomTarget(100, -100, 0);
  assert.ok(zoomedIn > 110 && zoomedIn < 120, `Expected gentle notch zoom-in, got ${zoomedIn}`);
  const zoomedBack = computeWheelZoomTarget(zoomedIn, 100, 0);
  assert.ok(
    Math.abs(zoomedBack - 100) < 0.001,
    `Expected exact symmetry back to 100%, got ${zoomedBack}`
  );

  // 1b. Committing wheel zoom via snapZoomLevel always produces clean 5% increments (zero uneven numbers)
  for (const delta of [-180, -100, -45, -18, 18, 45, 100, 180]) {
    const snappedWheel = snapZoomLevel(computeWheelZoomTarget(100, delta, 0));
    assert.equal(snappedWheel % 5, 0, `Expected 5% multiple for delta ${delta}, got ${snappedWheel}`);
    assert.ok(snappedWheel >= MIN_ZOOM && snappedWheel <= MAX_ZOOM);
  }

  // 2. Normalizes Firefox line-mode wheel events (deltaMode = 1)
  const firefoxZoomIn = computeWheelZoomTarget(100, -3, 1);
  assert.ok(firefoxZoomIn > 105 && firefoxZoomIn < 112);

  // 3. Respects MIN_ZOOM (50%) and MAX_ZOOM (250%) bounds even on huge wheel spikes
  assert.equal(computeWheelZoomTarget(MAX_ZOOM, -5000, 0), MAX_ZOOM);
  assert.equal(computeWheelZoomTarget(MIN_ZOOM, 5000, 0), MIN_ZOOM);

  // 4. Safe canvas pixel/edge caps at 250% zoom on HiDPI displays prevent GPU memory freezes
  const capped = computeSafeCanvasRenderDimensions(595.28, 841.89, 2200, 2.5);
  assert.ok(capped.targetW <= 2800 && capped.targetH <= 2800);
  assert.ok(
    capped.targetW * capped.targetH <= 6_000_000,
    `Expected canvas pixels <= 6M, got ${capped.targetW * capped.targetH}`
  );
  assert.ok(capped.targetW > 1500 && capped.targetH > 2000, 'Should still remain razor-sharp');

  // 5. Normal 100% display width stays un-throttled at full HiDPI resolution
  const normal = computeSafeCanvasRenderDimensions(595.28, 841.89, 760, 2.0);
  assert.equal(normal.targetW, 1520);
});

test('TTS Rapid Hot-Swap & Validation Guard: aborts superseded voice/rate/skip fetches and skips retries on HTTP 400', async () => {
  const { NeuralTTSEngine } = await import('../src/services/ttsEngine.ts');
  const { normalizeSsmlRate } = await import('../src/services/ttsSsml.ts');

  assert.equal(normalizeSsmlRate('150'), '+100%');
  assert.equal(normalizeSsmlRate('-75%'), '-50%');
  assert.equal(normalizeSsmlRate('bad'), '+0%');

  const originalFetch = globalThis.fetch;
  try {
    // 1. Rapid voice switch aborts the first in-flight hot-swap fetch
    {
      const engine = new NeuralTTSEngine();
      const signalsByVoice: Record<string, AbortSignal | undefined> = {};
      let firstVoiceFetchStarted!: () => void;
      const firstStarted = new Promise<void>((r) => {
        firstVoiceFetchStarted = r;
      });

      globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        signalsByVoice[body.voice] = init?.signal ?? undefined;
        if (body.voice === 'en-US-AriaNeural') {
          firstVoiceFetchStarted();
          await new Promise<void>((_resolve, reject) => {
            init?.signal?.addEventListener(
              'abort',
              () => reject(Object.assign(new Error('Aborted'), { name: 'AbortError' })),
              { once: true }
            );
          });
        }
        return new Response(
          JSON.stringify({
            audio_base64: 'data:audio/mpeg;base64,SUQz',
            words: [{ text: 'Testing', start: 0, end: 220 }],
            appliedServerRate: true,
            hasExactBoundaries: true,
            engine: 'edge',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      // Put engine in active playing state (simulate ongoing paragraph)
      (engine as unknown as {
        state: { isPlaying: boolean; paragraphId: string | null; lang: string; voice: string; rate: number; edgeRateParam: string; skipCitations: boolean; wordIndex: number; words: unknown[] };
        activeParagraphText: string;
      }).state.isPlaying = true;
      (engine as unknown as { state: { paragraphId: string | null } }).state.paragraphId = 'p-hot';
      (engine as unknown as { activeParagraphText: string }).activeParagraphText = 'Testing voice switching.';

      engine.setVoice('en-US-AriaNeural');
      await firstStarted;
      assert.equal(signalsByVoice['en-US-AriaNeural']?.aborted, false);

      // Immediately switch to Guy before Aria responds
      engine.setVoice('en-US-GuyNeural');
      assert.equal(
        signalsByVoice['en-US-AriaNeural']?.aborted,
        true,
        'Expected superseded voice fetch signal to be aborted immediately'
      );

      await new Promise((r) => setTimeout(r, 30));
      assert.equal(engine.getState().voice, 'en-US-GuyNeural');
      assert.equal(engine.getState().isUpdatingRate, false);
      engine.stop();
    }

    // 2. HTTP 400 validation errors are not retried 3 times
    {
      const engine = new NeuralTTSEngine();
      let attempts = 0;
      globalThis.fetch = (async () => {
        attempts++;
        return new Response(JSON.stringify({ error: 'Text cannot be empty.' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      await engine.speakParagraph('p-400', 'Valid text', 1.0, 'unknown-lang' as unknown as 'en-US');
      assert.equal(attempts, 1, 'HTTP 400 should not retry');
      assert.equal(engine.getState().lang, 'en-US', 'Expected normalized safeLang in state');
      engine.stop();
    }

    // 3. Low-priority prefetch returning HTTP 200 { prefetchDeferred: true } must not be treated as skipped
    {
      const engine = new NeuralTTSEngine();
      const seenPriorities: string[] = [];
      let resolveLowStarted!: () => void;
      const lowStarted = new Promise<void>((r) => {
        resolveLowStarted = r;
      });
      let finishLowDeferred!: () => void;

      globalThis.fetch = (async (_input: unknown, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}'));
        seenPriorities.push(body.priority);
        if (body.priority === 'low') {
          resolveLowStarted();
          await new Promise<void>((r) => {
            finishLowDeferred = r;
          });
          return new Response(
            JSON.stringify({
              audio_base64: '',
              words: [],
              appliedServerRate: true,
              hasExactBoundaries: false,
              engine: 'edge',
              prefetchDeferred: true,
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(
          JSON.stringify({
            audio_base64: 'data:audio/mpeg;base64,SUQz',
            words: [{ text: 'Recovered', start: 0, end: 250 }],
            appliedServerRate: true,
            hasExactBoundaries: true,
            engine: 'edge',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      await engine.speakParagraph('p1-def', 'First sentence.', 1.0, 'en-US');
      engine.prefetchParagraphs(['Second paragraph deferred.'], 1.0, 'en-US');
      await lowStarted;

      let finishedP2 = false;
      const speakPromise = engine.speakParagraph(
        'p2-def',
        'Second paragraph deferred.',
        1.0,
        'en-US',
        (id) => {
          if (id === 'p2-def') finishedP2 = true;
        }
      );
      finishLowDeferred();
      await speakPromise;
      await new Promise((r) => setTimeout(r, 20));

      assert.equal(finishedP2, true, 'Foreground playback must recover via high-priority fetch when prefetch is deferred');
      assert.deepEqual(seenPriorities, ['high', 'low', 'high']);
      engine.stop();
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Swedish Biomedical Morphology & Lexicon: strips definite genitives and resolves Hemoglobinets, syrebindning, and kooperativitet accurately', () => {
  // 1. Definite neuter/common genitive lemmatization
  const hemoMorph = guessLemmaAndPos('Hemoglobinets', 'sv');
  assert.equal(hemoMorph.lemma.toLowerCase(), 'hemoglobin');
  assert.ok(hemoMorph.partOfSpeech.toLowerCase().includes('genitiv'));

  const proteinetMorph = guessLemmaAndPos('proteinets', 'sv');
  assert.equal(proteinetMorph.lemma, 'protein');

  const vavnadMorph = guessLemmaAndPos('vävnadernas', 'sv');
  assert.equal(vavnadMorph.lemma, 'vävnad');

  // 2. Verified instant explanations for QA-reported terms
  const hemo = getVerifiedInstantExplanation(
    'Hemoglobinets',
    '1.1 Hemoglobinets allosteriska reglering och syrebindning',
    'sv'
  );
  assert.ok(hemo !== null);
  assert.equal(hemo.lemma, 'hemoglobin');
  assert.equal(hemo.translationEquivalent, 'of the hemoglobin');
  assert.ok(!hemo.meaning.includes('Hemoglobinites'));

  const syre = getVerifiedInstantExplanation(
    'syrebindning',
    '1.1 Hemoglobinets allosteriska reglering och syrebindning',
    'sv'
  );
  assert.ok(syre !== null);
  assert.equal(syre.lemma, 'syrebindning');
  assert.equal(syre.translationEquivalent, 'oxygen binding');
  assert.ok(!syre.lemma.includes('syra'));

  const koop = getVerifiedInstantExplanation(
    'kooperativitet',
    'Bindningen av syre uppvisar positiv kooperativitet.',
    'sv'
  );
  assert.ok(koop !== null);
  assert.equal(koop.lemma, 'kooperativitet');
  assert.equal(koop.translationEquivalent, 'cooperativity');
  assert.ok(koop.meaning.length > 40);

  const hypoxi = getVerifiedInstantExplanation(
    'vävnadshypoxi',
    'Detta leder till lokal vävnadshypoxi.',
    'sv'
  );
  assert.ok(hypoxi !== null);
  assert.equal(hypoxi.translationEquivalent, 'tissue hypoxia');

  // 3. English curated term resolves cleanly with zero network dependency
  const attn = getVerifiedInstantExplanation(
    'attention',
    'The attention mechanism weights token relationships.',
    'en'
  );
  assert.ok(attn !== null);
  assert.equal(attn.language, 'en');
  assert.equal(attn.lemma, 'attention');
});

test('TTS Whole-Document Prewarm: posts citation-masked paragraphs to /api/tts/prewarm and deduplicates identical requests', async () => {
  const { NeuralTTSEngine } = await import('../src/services/ttsEngine.ts');
  const originalFetch = globalThis.fetch;
  const capturedBodies: Array<{
    url: string;
    documentId: string;
    paragraphs: string[];
    voice: string;
    rate: string;
  }> = [];

  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body || '{}'));
    capturedBodies.push({
      url: String(input),
      documentId: body.documentId,
      paragraphs: body.paragraphs,
      voice: body.voice,
      rate: body.rate,
    });
    return new Response(
      JSON.stringify({ ok: true, queued: body.paragraphs.length, alreadyCached: 0, total: body.paragraphs.length }),
      { status: 202, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const engine = new NeuralTTSEngine();
  try {
    engine.prewarmDocumentOnServer(
      'doc-prewarm-test',
      [
        'Oxygen binds reversibly (Perutz, 1970).',
        '---',
        'Oxygen binds reversibly (Perutz, 1970).',
        'Second paragraph text.',
      ],
      1.0,
      'en-US',
      'en-US-JennyNeural'
    );
    // Identical call should be deduplicated immediately
    engine.prewarmDocumentOnServer(
      'doc-prewarm-test',
      [
        'Oxygen binds reversibly (Perutz, 1970).',
        '---',
        'Oxygen binds reversibly (Perutz, 1970).',
        'Second paragraph text.',
      ],
      1.0,
      'en-US',
      'en-US-JennyNeural'
    );

    await new Promise((r) => setTimeout(r, 20));
    assert.equal(capturedBodies.length, 1);
    assert.ok(capturedBodies[0].url.endsWith('/api/tts/prewarm'));
    assert.equal(capturedBodies[0].documentId, 'doc-prewarm-test');
    assert.equal(capturedBodies[0].voice, 'en-US-JennyNeural');
    assert.equal(capturedBodies[0].rate, '+0%');
    assert.deepEqual(capturedBodies[0].paragraphs, [
      'Oxygen binds reversibly.',
      'Second paragraph text.',
    ]);
  } finally {
    engine.stop();
    globalThis.fetch = originalFetch;
  }
});

test('TTS Client Pre-Pull & Transition Stability: pulls first 2 speakable paragraphs after 800ms for instant start, aborts on voice/play changes, and avoids transition flicker', async () => {
  const { NeuralTTSEngine } = await import('../src/services/ttsEngine.ts');
  const originalFetch = globalThis.fetch;

  try {
    // 1. After 202 ack + 800ms, first 2 speakable paragraphs are pulled at low priority using raw cache keys
    {
      const engine = new NeuralTTSEngine();
      const synthCalls: Array<{ text: string; priority: string; voice: string }> = [];

      globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body || '{}'));
        if (url.endsWith('/api/tts/prewarm')) {
          return new Response(
            JSON.stringify({ ok: true, queued: body.paragraphs.length, alreadyCached: 0, total: body.paragraphs.length }),
            { status: 202, headers: { 'Content-Type': 'application/json' } }
          );
        }
        synthCalls.push({ text: body.text, priority: body.priority, voice: body.voice });
        return new Response(
          JSON.stringify({
            audio_base64: 'data:audio/mpeg;base64,SUQz',
            words: [{ text: body.text.split(' ')[0] || 'Word', start: 0, end: 220 }],
            appliedServerRate: true,
            hasExactBoundaries: true,
            engine: 'edge',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      engine.prewarmDocumentOnServer(
        'doc-instant-start',
        [
          '---',
          'First paragraph (Smith, 2020).',
          'Second paragraph text.',
          'Third paragraph stays server-only.',
        ],
        1.0,
        'en-US',
        'en-US-JennyNeural'
      );

      // Before 800ms, no client /synthesize pre-pull should have fired yet
      await new Promise((r) => setTimeout(r, 120));
      assert.equal(synthCalls.length, 0);

      // Wait past 800ms so both first paragraphs populate synthesisCache
      await new Promise((r) => setTimeout(r, 820));
      assert.equal(synthCalls.length, 2);
      assert.deepEqual(
        synthCalls.map((c) => c.text),
        ['First paragraph.', 'Second paragraph text.']
      );
      assert.ok(synthCalls.every((c) => c.priority === 'low'));

      // Clicking Read Page 1 on the raw paragraph hits synthesisCache with 0 extra /synthesize requests
      let finishedP1 = false;
      const observedStates: Array<{ isPlaying: boolean; isSynthesizing: boolean; paragraphId: string | null }> = [];
      engine.subscribe((st) => {
        observedStates.push({
          isPlaying: st.isPlaying,
          isSynthesizing: st.isSynthesizing,
          paragraphId: st.paragraphId,
        });
      });

      await engine.speakParagraph(
        'p1',
        'First paragraph (Smith, 2020).',
        1.0,
        'en-US',
        (finishedId) => {
          if (finishedId === 'p1') {
            finishedP1 = true;
            void engine.speakParagraph('p2', 'Second paragraph text.', 1.0, 'en-US');
          }
        }
      );

      assert.equal(synthCalls.length, 2, 'Expected 0 additional /synthesize calls when hitting pre-pulled cache');
      assert.equal(
        observedStates.some((s) => s.paragraphId === 'p1' && s.isSynthesizing),
        false,
        'Cached first click must not enter isSynthesizing loading state'
      );

      await new Promise((r) => setTimeout(r, 30));
      assert.equal(finishedP1, true);
      // Verify no transient isPlaying=false flicker between p1 and p2
      const p1StartIdx = observedStates.findIndex((s) => s.paragraphId === 'p1' && s.isPlaying);
      const p2StartIdx = observedStates.findIndex((s) => s.paragraphId === 'p2' && s.isPlaying);
      assert.ok(p1StartIdx >= 0 && p2StartIdx > p1StartIdx);
      const between = observedStates.slice(p1StartIdx, p2StartIdx + 1);
      assert.equal(
        between.some((s) => !s.isPlaying),
        false,
        'Continuous paragraph transition must not flicker isPlaying=false'
      );

      engine.stop();
    }

    // 2. Changing voice/rate cancels pending 800ms client pre-pull immediately
    {
      const engine = new NeuralTTSEngine();
      const synthCalls: string[] = [];

      globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
        const url = String(input);
        const body = JSON.parse(String(init?.body || '{}'));
        if (url.endsWith('/api/tts/prewarm')) {
          return new Response(
            JSON.stringify({ ok: true, queued: body.paragraphs.length, alreadyCached: 0, total: body.paragraphs.length }),
            { status: 202, headers: { 'Content-Type': 'application/json' } }
          );
        }
        synthCalls.push(body.voice);
        return new Response(
          JSON.stringify({
            audio_base64: 'data:audio/mpeg;base64,SUQz',
            words: [{ text: 'Hello', start: 0, end: 200 }],
            appliedServerRate: true,
            hasExactBoundaries: true,
            engine: 'edge',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }) as typeof fetch;

      engine.prewarmDocumentOnServer(
        'doc-abort-prepull',
        ['Alpha sentence.', 'Beta sentence.'],
        1.0,
        'en-US',
        'en-US-JennyNeural'
      );
      await new Promise((r) => setTimeout(r, 60));
      engine.setVoice('en-US-GuyNeural');
      await new Promise((r) => setTimeout(r, 850));
      assert.equal(synthCalls.length, 0, 'Changing voice must cancel pending idle client pre-pull');

      // reapplyActiveHighlight should safely no-op when not playing / no DOM
      engine.reapplyActiveHighlight();
      engine.stop();
    }

    // 3. subscribe() must pass a cloned snapshot (never mutable internal state) so React prev-vs-next comparators update
    {
      const engine = new NeuralTTSEngine();
      let prevState = engine.getState();
      let renderCount = 0;

      engine.subscribe((st) => {
        if (renderCount === 0) {
          prevState = st;
          renderCount++;
          return;
        }
        const unchanged =
          prevState.rate === st.rate &&
          prevState.skipCitations === st.skipCitations &&
          prevState.lang === st.lang &&
          prevState.voice === st.voice;
        if (!unchanged) {
          prevState = st;
          renderCount++;
        }
      });

      const initialSnapshot = prevState;
      engine.setRate(1.35);
      assert.equal(initialSnapshot.rate, 1.0, 'Initial snapshot must stay immutable after setRate');
      assert.equal(prevState.rate, 1.35);

      engine.setSkipCitations(false);
      assert.equal(prevState.skipCitations, false);

      engine.setLang('sv-SE');
      assert.equal(prevState.lang, 'sv-SE');
      assert.equal(prevState.voice, 'sv-SE-SofieNeural');

      engine.setVoice('sv-SE-MattiasNeural');
      assert.equal(prevState.voice, 'sv-SE-MattiasNeural');
      assert.equal(renderCount, 5);
      engine.stop();
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Cross-Page Sentence Continuation: merges unfinished cross-page sentences, skips repeated headers, and maps tokens 1:1', async () => {
  const {
    endsWithCompleteSentence,
    detectRepeatedRunningMarginTexts,
    buildMergedSpeechUnits,
  } = await import('../src/services/ttsReadingFlow.ts');
  const { hasSpeakableSpeechText } = await import('../src/services/ttsEngine.ts');

  // 1. Sentence completion detection
  assert.equal(endsWithCompleteSentence('This sentence finishes cleanly.'), true);
  assert.equal(endsWithCompleteSentence('He said "stop now!"'), true);
  assert.equal(endsWithCompleteSentence('Does this work? [1]'), true);
  assert.equal(endsWithCompleteSentence('Important point:'), true);
  assert.equal(endsWithCompleteSentence('The tissue receives oxygen, which'), false);
  assert.equal(endsWithCompleteSentence('For example, e.g.'), false);
  assert.equal(endsWithCompleteSentence('Det beror bland annat på t.ex.'), false);
  assert.equal(endsWithCompleteSentence('See Dr.'), false);

  // 2. Repeated running header/footer detection across >= 3 pages
  const pages = [
    {
      pageNumber: 1,
      title: 'Page 1',
      paragraphs: [
        { id: 'h1', text: 'MSC Speeches 2025 | Page 1', layout: { xPct: 10, yPct: 3, wPct: 40, hPct: 3, fontSizePt: 9, lineHeightRatio: 1.2, align: 'left' as const } },
        { id: 'p1', text: 'When oxygen binds to hemoglobin in the lungs, the conformational' },
      ],
    },
    {
      pageNumber: 2,
      title: 'Page 2',
      paragraphs: [
        { id: 'h2', text: 'MSC Speeches 2025 | Page 2', layout: { xPct: 10, yPct: 3, wPct: 40, hPct: 3, fontSizePt: 9, lineHeightRatio: 1.2, align: 'left' as const } },
        { id: 'p2', text: 'shift increases oxygen affinity across all remaining subunits.' },
        { id: 'p3', text: 'Next Chapter' },
      ],
    },
    {
      pageNumber: 3,
      title: 'Page 3',
      paragraphs: [
        { id: 'h3', text: 'MSC Speeches 2025 | Page 3', layout: { xPct: 10, yPct: 3, wPct: 40, hPct: 3, fontSizePt: 9, lineHeightRatio: 1.2, align: 'left' as const } },
        { id: 'p4', text: 'Final paragraph completes properly.' },
      ],
    },
  ];
  const repeated = detectRepeatedRunningMarginTexts(pages);
  assert.equal(repeated.has('msc speeches # | page #'), true);

  // 3. Merging unfinished cross-page sentence while keeping headings & completed sentences separate
  const flat = [
    { id: 'h1', pageNumber: 1, text: 'MSC Speeches 2025 | Page 1', layout: { yPct: 3, hPct: 3 } },
    { id: 'p1', pageNumber: 1, text: 'When oxygen binds to hemoglobin in the lungs, the conformational' },
    { id: 'pn2', pageNumber: 2, text: '2', isPageNumber: true },
    { id: 'h2', pageNumber: 2, text: 'MSC Speeches 2025 | Page 2', layout: { yPct: 3, hPct: 3 } },
    { id: 'p2', pageNumber: 2, text: 'shift increases oxygen affinity across all remaining subunits.' },
    { id: 'p3', pageNumber: 2, text: 'Next Heading', isHeading: true },
    { id: 'h3', pageNumber: 3, text: 'MSC Speeches 2025 | Page 3', layout: { yPct: 3, hPct: 3 } },
    { id: 'p4', pageNumber: 3, text: 'Final paragraph completes properly.' },
  ];
  const plan = buildMergedSpeechUnits(flat, true, hasSpeakableSpeechText, repeated);
  assert.equal(plan.units.length, 3);
  assert.equal(
    plan.units[0].text,
    'When oxygen binds to hemoglobin in the lungs, the conformational shift increases oxygen affinity across all remaining subunits.'
  );
  assert.equal(plan.units[0].segments.length, 2);
  assert.deepEqual(plan.units[0].segments[0], {
    paragraphId: 'p1',
    pageNumber: 1,
    startTokenIndex: 0,
    endTokenIndex: 10,
    tokenCount: 10,
  });
  assert.deepEqual(plan.units[0].segments[1], {
    paragraphId: 'p2',
    pageNumber: 2,
    startTokenIndex: 10,
    endTokenIndex: 18,
    tokenCount: 8,
  });
  assert.equal(plan.units[0].suppressTrailingBreath, false);
  assert.equal(plan.lookupByParagraphId.has('h1'), false);
  assert.equal(plan.lookupByParagraphId.has('pn2'), false);
  assert.equal(plan.lookupByParagraphId.get('p2')?.unitIndex, 0);
  assert.equal(plan.lookupByParagraphId.get('p2')?.segment.pageNumber, 2);
});

test('TTS Multi-Segment Cross-Page Highlight & Seek: maps merged token indices back to exact visual paragraphId and wordIndex', async () => {
  const { NeuralTTSEngine } = await import('../src/services/ttsEngine.ts');
  const originalFetch = globalThis.fetch;

  try {
    const engine = new NeuralTTSEngine();
    const mergedText = 'First page unfinished second page end.';
    const tokens = mergedText.split(/\s+/);
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          audio_base64: 'data:audio/mpeg;base64,SUQz',
          words: tokens.map((t, i) => ({
            text: t,
            start: i * 250,
            end: (i + 1) * 250,
          })),
          appliedServerRate: true,
          hasExactBoundaries: true,
          engine: 'edge',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )) as typeof fetch;

    const segments = [
      { paragraphId: 'p-page-1', pageNumber: 1, startTokenIndex: 0, endTokenIndex: 3, tokenCount: 3 },
      { paragraphId: 'p-page-2', pageNumber: 2, startTokenIndex: 3, endTokenIndex: 6, tokenCount: 3 },
    ];

    await engine.speakParagraph(
      'p-page-1',
      mergedText,
      1.0,
      'en-US',
      undefined,
      0,
      false,
      segments,
      false
    );

    assert.equal(engine.getActiveUnitId(), 'p-page-1');

    // Seek to token 1 (segment 0 -> p-page-1, local word 1)
    engine.seekToWordIndex(1, false);
    assert.equal(engine.getState().paragraphId, 'p-page-1');
    assert.equal(engine.getState().wordIndex, 1);

    // Seek across the page break to token 4 (segment 1 -> p-page-2, local word 1)
    engine.seekToWordIndex(4, false);
    assert.equal(engine.getState().paragraphId, 'p-page-2');
    assert.equal(engine.getState().wordIndex, 1);
    assert.equal(engine.getActiveMergedWordIndex(), 4);

    engine.stop();
  } finally {
    globalThis.fetch = originalFetch;
  }
});
