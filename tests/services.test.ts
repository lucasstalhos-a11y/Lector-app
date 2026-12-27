import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';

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
import fs from 'node:fs';
import {
  isLegacyDemoDocumentId,
  resolveStartupDocumentSelection,
  validateWorkspaceBundle,
} from '../src/services/db.ts';
import type { SavedWordEntry, StudyDocument } from '../src/types/study.ts';
import { detectEnvironmentFromSignals } from '../src/services/environmentDetector.ts';
import {
  pageHasExtractableText,
  resolveEffectivePageViewMode,
  computeAdaptiveReflowStyle,
  buildReflowCssVars,
  stepFluidZoom,
} from '../src/services/zoomReflowPolicy.ts';
import {
  NATIVE_HOVER_REAL_POINTER_SUPPRESSION_MS,
  TOUCH_MOUSE_COMPAT_SUPPRESSION_MS,
  convertNativeHoverCoordsToCss,
  parseWebViewVersion,
  shouldAcceptHoverEvent,
  shouldAcceptNativeHoverEvent,
} from '../src/services/hoverWordPolicy.ts';
import {
  getMaxZoomForDevice,
  getZoomSnapTargets,
  getZoomStepPresets,
  stepZoomLevel,
  snapZoomLevel,
  computePinchZoomTarget,
} from '../src/services/sliderUtils.ts';
import {
  DEFAULT_USER_SETTINGS,
  getLineSpacingMultiplier,
  sanitizeUserSettings,
} from '../src/services/userSettings.ts';
import {
  buildVocabularyCsv,
  buildVocabularyMarkdown,
} from '../src/services/localExport.ts';
import {
  BOOT_ANIMATION_DURATION_MS,
  createBootSplashController,
} from '../src/services/bootSplash.ts';
import { resolveWordExplanation } from '../src/services/wordLookup.ts';
import {
  convertElementTitle,
  stripTitlesInSubtree,
  installNativeTitleSuppressor,
  type TitleMutationRecordLike,
} from '../src/services/nativeTitleSuppressor.ts';

const TEST_FIXTURE_DOCUMENTS: StudyDocument[] = [
  {
    id: 'doc-fixture-physio',
    title: 'Människans Fysiologi & Kognitiva Processer',
    fileName: 'Manniskans_Fysiologi_Kompendium_v4.pdf',
    author: 'Prof. Karin Lindström',
    courseCode: 'PDF',
    addedAt: '2026-11-08T09:15:00.000Z',
    lastOpenedAt: '2026-11-10T05:30:00.000Z',
    pageCount: 2,
    syncStatus: 'cached_offline',
    workspaceFolder: 'StudieLäsare AI Workspace',
    pages: [
      {
        pageNumber: 1,
        title: 'Kapitel 1: Syretransport & Bohreffekten',
        paragraphs: [
          {
            id: 'p1-1',
            text: '1.1 Hemoglobinets syrebindning',
            isHeading: true,
          },
          {
            id: 'p1-2',
            text: 'Bohreffekten beskriver hur ett sänkt pH-värde minskar hemoglobinets affinitet för syre.',
          },
        ],
        ocrText:
          'TABELL 1.1: P50-värde stiger vid pH 7,20 (högerförskjutning enligt Christian Bohr).',
        isOcrScanned: true,
      },
      {
        pageNumber: 2,
        title: 'Kapitel 2: Synaptisk Plasticitet',
        paragraphs: [
          {
            id: 'p2-1',
            text: 'Långtidspotentiering (LTP) i hippocampus.',
          },
        ],
      },
    ],
  },
  {
    id: 'doc-fixture-ml',
    title: 'Tillämpad Maskininlärning',
    fileName: 'Maskininlarning_Transformers.pdf',
    author: 'Docent Erik Sjöberg',
    courseCode: 'PDF',
    addedAt: '2026-11-02T14:20:00.000Z',
    lastOpenedAt: '2026-11-09T18:10:00.000Z',
    pageCount: 1,
    syncStatus: 'synced',
    workspaceFolder: 'StudieLäsare AI Workspace',
    pages: [
      {
        pageNumber: 1,
        title: 'Self-Attention',
        paragraphs: [
          {
            id: 'ml1-1',
            text: 'Transformer-modellen bearbetar sekvenser av tokens parallellt.',
          },
        ],
      },
    ],
  },
];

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
      documentId: TEST_FIXTURE_DOCUMENTS[0].id,
      pageNumber: 1,
      paragraphId: TEST_FIXTURE_DOCUMENTS[0].pages[0].paragraphs[0].id,
      selectedText: 'sigmoidal mättnadskurva',
      note: 'Viktig tentamensfråga om kooperativitet',
      color: 'yellow' as const,
      createdAt: new Date().toISOString(),
    },
  ];

  // 1. Exact & fuzzy body text search
  const exactResults = executeAdvancedSearch(
    TEST_FIXTURE_DOCUMENTS,
    sampleHighlights,
    {
      query: 'Bohr-effekten',
      fuzzyMode: true,
      maxDistance: 1,
      scope: 'all',
      currentDocumentId: TEST_FIXTURE_DOCUMENTS[0].id,
      fileNameFilter: '',
      dateRange: 'all',
      includeText: true,
      includeOcr: true,
      includeMetadata: true,
      includeAnnotations: true,
    }
  );
  assert.ok(exactResults.length > 0, 'Expected matches for Bohr-effekten');
  assert.equal(exactResults[0].documentId, TEST_FIXTURE_DOCUMENTS[0].id);

  // 2. OCR search on scanned diagram text
  const ocrResults = executeAdvancedSearch(
    TEST_FIXTURE_DOCUMENTS,
    sampleHighlights,
    {
      query: 'högerförskjutning',
      fuzzyMode: true,
      maxDistance: 1,
      scope: 'all',
      currentDocumentId: TEST_FIXTURE_DOCUMENTS[0].id,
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
    TEST_FIXTURE_DOCUMENTS,
    sampleHighlights,
    {
      query: 'tentamensfråga',
      fuzzyMode: true,
      maxDistance: 1,
      scope: 'all',
      currentDocumentId: TEST_FIXTURE_DOCUMENTS[0].id,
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

test('Startup Document Selection & Demo Removal: restores saved document/page without demo fallback and handles empty first-run library', () => {
  // Bundled demo file must no longer exist in src/data
  assert.equal(
    fs.existsSync(path.resolve('src/data/demoDocuments.ts')),
    false,
    'src/data/demoDocuments.ts should be removed'
  );

  // Legacy demo IDs are recognized for upgrade cleanup while user IDs are preserved
  assert.equal(isLegacyDemoDocumentId('doc-physio-2026'), true);
  assert.equal(isLegacyDemoDocumentId('doc-ml-2026'), true);
  assert.equal(isLegacyDemoDocumentId('doc-1735000000000-ab12c'), false);
  assert.equal(isLegacyDemoDocumentId(null), false);

  // Empty first-time user library resolves cleanly to null (no demo document)
  assert.deepEqual(
    resolveStartupDocumentSelection([], 'doc-physio-2026', 3),
    { documentId: null, pageNumber: 1 }
  );

  // Restores the exact last-opened user document and clamps page safely
  const docsWithMultiPage: StudyDocument[] = [
    {
      ...TEST_FIXTURE_DOCUMENTS[0],
      id: 'doc-older',
      pageCount: 2,
      lastOpenedAt: '2026-11-01T10:00:00.000Z',
    },
    {
      ...TEST_FIXTURE_DOCUMENTS[1],
      id: 'doc-active-session',
      pageCount: 12,
      lastOpenedAt: '2026-11-05T10:00:00.000Z',
    },
  ];

  assert.deepEqual(
    resolveStartupDocumentSelection(docsWithMultiPage, 'doc-active-session', 7),
    { documentId: 'doc-active-session', pageNumber: 7 }
  );
  assert.deepEqual(
    resolveStartupDocumentSelection(docsWithMultiPage, 'doc-active-session', 99),
    { documentId: 'doc-active-session', pageNumber: 12 }
  );

  // If saved ID was deleted or was a legacy demo ID, picks the most recently opened user document at page 1
  assert.deepEqual(
    resolveStartupDocumentSelection(docsWithMultiPage, 'doc-physio-2026', 4),
    { documentId: 'doc-active-session', pageNumber: 1 }
  );
  assert.deepEqual(
    resolveStartupDocumentSelection(docsWithMultiPage, null, null),
    { documentId: 'doc-active-session', pageNumber: 1 }
  );
});

test('Sequential Word Search: finds every individual occurrence in reading order with exact token indices', () => {
  const testDoc = {
    ...TEST_FIXTURE_DOCUMENTS[0],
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
  assert.ok(
    phonePortrait.layout.reflowFontBasePx >= 15 &&
      phonePortrait.layout.reflowFontBasePx <= 16.5
  );

  // 1b. Samsung Galaxy S25 Ultra Portrait (412x915 CSS px, high-DPI Android native)
  const s25UltraPortrait = detectEnvironmentFromSignals({
    width: 412,
    height: 915,
    dpr: 3.5,
    coarsePointer: true,
    finePointer: false,
    canHover: false,
    maxTouchPoints: 5,
    orientationType: 'portrait-primary',
    userAgent: 'Mozilla/5.0 (Linux; Android 15; SM-S938B) Mobile',
    isNativeCapacitor: true,
    capacitorPlatform: 'android',
  });
  assert.equal(s25UltraPortrait.device, 'phone');
  assert.equal(s25UltraPortrait.orientation, 'portrait');
  assert.equal(s25UltraPortrait.layout.reflowFontBasePx, 16);
  assert.ok(s25UltraPortrait.layout.headerHeightPx <= 44);
  assert.ok(s25UltraPortrait.layout.minTouchTargetPx >= 44);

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
  assert.ok(
    phoneLandscape.layout.reflowFontBasePx >= 14 &&
      phoneLandscape.layout.reflowFontBasePx <= 15
  );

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
  const sampleDoc = TEST_FIXTURE_DOCUMENTS[0];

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

test('PDF.js v6 Bundled Decoders & Blank-Page Detection: verifies local WASM/CMap/ICC/font assets and blank-canvas pixel detector', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { areRgbaPixelsVisuallyBlank } = await import('../src/services/localOcr.ts');

  const publicPdfjs = path.resolve(process.cwd(), 'public', 'pdfjs');
  assert.ok(
    fs.existsSync(path.join(publicPdfjs, 'wasm', 'jbig2.wasm')),
    'jbig2.wasm must be bundled in public/pdfjs/wasm/'
  );
  assert.ok(
    fs.existsSync(path.join(publicPdfjs, 'wasm', 'openjpeg.wasm')),
    'openjpeg.wasm must be bundled in public/pdfjs/wasm/'
  );
  assert.ok(
    fs.existsSync(path.join(publicPdfjs, 'wasm', 'qcms_bg.wasm')),
    'qcms_bg.wasm must be bundled in public/pdfjs/wasm/'
  );
  assert.ok(
    fs.existsSync(path.join(publicPdfjs, 'cmaps')),
    'cmaps/ directory must be bundled in public/pdfjs/'
  );
  assert.ok(
    fs.existsSync(path.join(publicPdfjs, 'standard_fonts')),
    'standard_fonts/ directory must be bundled in public/pdfjs/'
  );
  assert.ok(
    fs.existsSync(path.join(publicPdfjs, 'iccs')),
    'iccs/ directory must be bundled in public/pdfjs/'
  );

  // Solid white RGBA buffer -> detected as visually blank
  const allWhite = new Uint8ClampedArray(16 * 4).fill(255);
  assert.equal(areRgbaPixelsVisuallyBlank(allWhite), true);

  // Single dark ink pixel among white pixels -> NOT blank
  const withInk = new Uint8ClampedArray(16 * 4).fill(255);
  withInk[8 * 4] = 30;
  withInk[8 * 4 + 1] = 30;
  withInk[8 * 4 + 2] = 30;
  assert.equal(areRgbaPixelsVisuallyBlank(withInk), false);
});

test('PDF Missing-Text Fixes: preserves rotated text, merges combining Spanish accents, guards Spanish prose & multi-line margins, and deduplicates local OCR recovery', async () => {
  const {
    CURRENT_PDF_LAYOUT_VERSION,
    extractStructuredParagraphsFromItems,
    matchesPageNumberText,
  } = await import('../src/services/pdfLayout.ts');
  const { isAcademicCitationSegment } = await import('../src/services/ttsEngine.ts');
  const { detectRepeatedRunningMarginTexts } = await import(
    '../src/services/ttsReadingFlow.ts'
  );
  const { mergeOcrWordsWithExistingLayout } = await import(
    '../src/services/localOcr.ts'
  );

  assert.ok(
    CURRENT_PDF_LAYOUT_VERSION >= 4,
    'Layout version must advance so existing IndexedDB PDFs auto-reextract'
  );

  // 1. Rotated body text must NOT be wiped out just because one horizontal page number exists
  const rotatedPageItems = [
    { str: '12', transform: [10, 0, 0, 10, 520, 40], width: 14, height: 10 },
    { str: 'De los cerros altos del sur', transform: [0, 12, -12, 0, 200, 600], width: 160, height: 12 },
    { str: 'el de Luvina es el más alto', transform: [0, 12, -12, 0, 220, 580], width: 160, height: 12 },
  ];
  const rotatedRes = extractStructuredParagraphsFromItems(
    rotatedPageItems,
    'doc-rot',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  const rotatedJoined = rotatedRes.paragraphs.map((p) => p.text).join(' ');
  assert.ok(
    rotatedJoined.includes('Luvina'),
    `Expected rotated body text to be preserved, got: "${rotatedJoined}"`
  );

  // 2. Detached combining diacritics merge cleanly into NFC Spanish words
  const accentItems = [
    { str: 'ma', transform: [12, 0, 0, 12, 72, 700], width: 18, height: 12 },
    { str: '\u0301', transform: [12, 0, 0, 12, 84, 700], width: 4, height: 12 },
    { str: 's', transform: [12, 0, 0, 12, 90, 700], width: 6, height: 12 },
    { str: ' alla', transform: [12, 0, 0, 12, 100, 700], width: 26, height: 12 },
    { str: '\u0301', transform: [12, 0, 0, 12, 122, 700], width: 4, height: 12 },
  ];
  const accentRes = extractStructuredParagraphsFromItems(
    accentItems,
    'doc-acc',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  assert.equal(accentRes.paragraphs[0]?.text, 'más allá');

  // 3. Spanish punctuated "vi," / "¿vi?" must not match as Roman page numbers, and Spanish prose parens are never citations
  assert.equal(matchesPageNumberText('vi,'), false);
  assert.equal(matchesPageNumberText('¿vi?'), false);
  assert.equal(
    isAcademicCitationSegment('(allá arriba en el cerro donde el viento sopla fuerte)'),
    false
  );

  // 4. Multi-line paragraphs near top/bottom (hPct > 5.5) must never be misclassified as running margin headers/footers
  const tallFooterPages = [1, 2, 3].map((pageNumber) => ({
    pageNumber,
    title: '',
    paragraphs: [
      {
        id: `tall-p-${pageNumber}`,
        text: 'Repeated refrain line spanning two lines at the bottom of the page.',
        layout: {
          xPct: 10,
          yPct: 82,
          wPct: 80,
          hPct: 8.5,
          fontSizePt: 11,
          lineHeightRatio: 1.3,
          align: 'left' as const,
          fontCategory: 'serif' as const,
          isBold: false,
          isItalic: false,
          wordBoxes: [],
        },
      },
    ],
  }));
  const repeatedTall = detectRepeatedRunningMarginTexts(tallFooterPages);
  assert.equal(repeatedTall.size, 0);

  // 5. Local OCR merger preserves native PDF words without duplicating them and recovers missing regions in reading order
  const nativeOnly = extractStructuredParagraphsFromItems(
    [
      {
        str: 'De los cerros altos del sur.',
        transform: [12, 0, 0, 12, 72, 720],
        width: 220,
        height: 12,
      },
    ],
    'doc-luvina',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  const ocrRecovered = mergeOcrWordsWithExistingLayout(
    [
      // Overlapping duplicate of native word -> should be ignored
      { text: 'cerros', x: 115, yTop: 112, w: 36, h: 13, confidence: 92 },
      // Missing paragraph below native text -> should be recovered!
      { text: 'San', x: 72, yTop: 220, w: 24, h: 13, confidence: 95 },
      { text: 'Juan', x: 102, yTop: 220, w: 30, h: 13, confidence: 94 },
      { text: 'Luvina.', x: 138, yTop: 220, w: 46, h: 13, confidence: 93 },
    ],
    nativeOnly.paragraphs,
    595,
    842,
    'doc-luvina',
    1
  );
  assert.equal(ocrRecovered.addedWordCount, 3);
  const mergedText = ocrRecovered.paragraphs.map((p) => p.text).join(' ');
  assert.ok(mergedText.includes('De los cerros altos del sur.'));
  assert.ok(mergedText.includes('San Juan Luvina.'));
  assert.equal(
    (mergedText.match(/cerros/g) || []).length,
    1,
    'Native words overlapped by OCR must not be duplicated'
  );
});

test('Context-Aware Auto-OCR & High-Recall Word Extraction (v5): merges spacing accents, deduplicates fake-bold overprints, preserves 1:1 wordBoxes, detects uncovered ink, and repairs garbled glyphs', async () => {
  const {
    CURRENT_PDF_LAYOUT_VERSION,
    extractStructuredParagraphsFromItems,
    isGarbledPdfToken,
    isParagraphCornerPageNumber,
  } = await import('../src/services/pdfLayout.ts');
  const {
    detectUncoveredTextInkInRgba,
    hasGarbledPdfText,
    mergeOcrWordsWithExistingLayout,
  } = await import('../src/services/localOcr.ts');

  assert.ok(
    CURRENT_PDF_LAYOUT_VERSION >= 5,
    'Layout version must advance to >= 5 so stored IndexedDB PDFs auto-reextract'
  );

  // 1. Garbled token detection flags broken CMap / PUA / cid glyphs while passing normal multilingual words
  assert.equal(isGarbledPdfToken('Luvin\uFFFD'), true);
  assert.equal(isGarbledPdfToken('\uE012pueblo'), true);
  assert.equal(isGarbledPdfToken('(cid:42)'), true);
  assert.equal(isGarbledPdfToken('Luvina'), false);
  assert.equal(isGarbledPdfToken('corazón'), false);
  assert.equal(isGarbledPdfToken('förändring'), false);

  // 2. Legacy Type1 spacing accents merge cleanly in BOTH base+accent and accent+base orders,
  // fake-bold overprinted duplicates collapse to 1 word, and justified wide spaces stay joined.
  const complexItems = [
    // Accent-before-base: "´" + "el" -> "él"
    { str: '´', transform: [12, 0, 0, 12, 72, 720], width: 3, height: 12 },
    { str: 'el', transform: [12, 0, 0, 12, 74, 720], width: 12, height: 12 },
    // Fake-bold double-printed word at near-identical coordinates -> must collapse to 1 copy
    { str: 'dijo', transform: [12, 0, 0, 12, 92, 720], width: 22, height: 12 },
    { str: 'dijo', transform: [12, 0, 0, 12, 92.3, 720.1], width: 22, height: 12 },
    // Base-before-spacing-accent: "ma" + "´" + "s" -> "más"
    { str: 'ma', transform: [12, 0, 0, 12, 120, 720], width: 18, height: 12 },
    { str: '´', transform: [12, 0, 0, 12, 134, 720], width: 3, height: 12 },
    { str: 's', transform: [12, 0, 0, 12, 138, 720], width: 6, height: 12 },
    // Justified wide gap (20pt at 12pt font = 1.67x fontH) must stay in the same paragraph!
    { str: 'tarde', transform: [12, 0, 0, 12, 164, 720], width: 30, height: 12 },
  ];
  const complexRes = extractStructuredParagraphsFromItems(
    complexItems,
    'doc-v5-accent',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  assert.equal(complexRes.paragraphs.length, 1);
  assert.equal(complexRes.paragraphs[0].text, 'él dijo más tarde');
  assert.equal(
    complexRes.paragraphs[0].layout?.wordBoxes?.length,
    tokenizeParagraphWords(complexRes.paragraphs[0].text).length,
    'wordBoxes must match tokenized words strictly 1-to-1'
  );

  // 3. Spanish short word "vi" near bottom body margin (yPct=86) must NOT be misclassified as Roman page number
  assert.equal(
    isParagraphCornerPageNumber({
      text: 'vi',
      layout: {
        xPct: 12,
        yPct: 86,
        wPct: 4,
        hPct: 1.8,
        fontSizePt: 11,
        lineHeightRatio: 1.25,
        align: 'left',
        fontCategory: 'serif',
        isBold: false,
        isItalic: false,
        wordBoxes: [],
      },
    }),
    false
  );

  // 4. Uncovered printed text ink detector: distinguishes printed letter strokes from blank paper & flat bars
  const w = 120;
  const h = 80;
  const blankBuf = new Uint8ClampedArray(w * h * 4).fill(255);
  assert.equal(detectUncoveredTextInkInRgba(blankBuf, w, h).hasUncoveredTextInk, false);

  // Flat solid black border/bar has only 2 transitions per row -> NOT printed text
  const flatBarBuf = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 30; y < 35; y++) {
    for (let x = 20; x < 70; x++) {
      const idx = (y * w + x) * 4;
      flatBarBuf[idx] = 20;
      flatBarBuf[idx + 1] = 20;
      flatBarBuf[idx + 2] = 20;
    }
  }
  assert.equal(detectUncoveredTextInkInRgba(flatBarBuf, w, h).hasUncoveredTextInk, false);

  // Synthetic printed text line with alternating dark letter stems & white gaps -> DETECTED!
  const textLineBuf = new Uint8ClampedArray(w * h * 4).fill(255);
  for (let y = 30; y < 34; y++) {
    for (let x = 20; x < 64; x++) {
      if ((x - 20) % 4 < 2) {
        const idx = (y * w + x) * 4;
        textLineBuf[idx] = 25;
        textLineBuf[idx + 1] = 25;
        textLineBuf[idx + 2] = 25;
      }
    }
  }
  const inkCheck = detectUncoveredTextInkInRgba(textLineBuf, w, h);
  assert.equal(inkCheck.hasUncoveredTextInk, true);
  assert.ok(inkCheck.uncoveredTextRows >= 3);

  // 5. High-recall OCR merger repairs garbled native tokens, preserves low-confidence short words,
  // aligns x-height words via lineBaselineY, and never drops an adjacent missing word next to a wide native box.
  const garbledNative = extractStructuredParagraphsFromItems(
    [
      { str: 'Allá', transform: [12, 0, 0, 12, 72, 720], width: 28, height: 12 },
      { str: 'Luvin\uFFFD', transform: [12, 0, 0, 12, 128, 720], width: 42, height: 12 },
    ],
    'doc-garbled',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  assert.equal(hasGarbledPdfText(garbledNative.paragraphs), true);

  const repaired = mergeOcrWordsWithExistingLayout(
    [
      // Adjacent missing short low-confidence word "en" between "Allá" (72..100) and "Luvina" (128..170)
      {
        text: 'en',
        x: 105,
        yTop: 114,
        w: 16,
        h: 7,
        lineH: 13,
        lineBaselineY: 122,
        confidence: 15,
      },
      // Clean OCR replacement directly over garbled "Luvin\uFFFD"
      {
        text: 'Luvina',
        x: 128,
        yTop: 110,
        w: 42,
        h: 13,
        lineH: 13,
        lineBaselineY: 122,
        confidence: 88,
      },
    ],
    garbledNative.paragraphs,
    595,
    842,
    'doc-garbled',
    1
  );

  assert.equal(repaired.addedWordCount, 2);
  const repairedText = repaired.paragraphs.map((p) => p.text).join(' ');
  assert.equal(repairedText, 'Allá en Luvina');
  assert.equal(hasGarbledPdfText(repaired.paragraphs), false);
});

test('Word Marker Precision & 1-to-1 Voice Sync: proportional boxes, justified spacing, kerning separation, overlap trim, plosive bridge & seek anti-backlash', async () => {
  const {
    CURRENT_PDF_LAYOUT_VERSION,
    computeProportionalPartSpans,
    extractStructuredParagraphsFromItems,
  } = await import('../src/services/pdfLayout.ts');

  // 1. Layout version bumped to >= 6 so stored PDFs re-extract accurate proportional word boxes
  assert.ok(CURRENT_PDF_LAYOUT_VERSION >= 6);

  // 2. Proportional glyph-advance spans: "mww" must be significantly wider than "ill",
  // and trailing space on "word " must not shrink the word box by 15-20%
  const propSpans = computeProportionalPartSpans(
    ['ill', ' ', 'mww'],
    60,
    12,
    'serif',
    false
  );
  assert.equal(propSpans.length, 3);
  assert.ok(
    propSpans[2].width > propSpans[0].width * 2.1,
    `Expected "mww" (${propSpans[2].width.toFixed(2)}) to be >2.1x wider than "ill" (${propSpans[0].width.toFixed(2)})`
  );
  assert.ok(Math.abs(propSpans[2].offsetX + propSpans[2].width - 60) < 0.05);

  // Combining diacritic does not add phantom advance width
  const plainSpan = computeProportionalPartSpans(['el'], 20, 12, 'serif', false);
  const diacriticSpan = computeProportionalPartSpans(
    ['e\u0301l'],
    20,
    12,
    'serif',
    false
  );
  assert.ok(Math.abs(plainSpan[0].width - diacriticSpan[0].width) < 0.01);

  // Justified multi-word PDF item (Tw stretch): extra horizontal width goes into internal spaces,
  // keeping each word box tightly fitted instead of ballooning across the whitespace gap
  const justifiedItem = extractStructuredParagraphsFromItems(
    [
      {
        str: 'ill in mww',
        transform: [12, 0, 0, 12, 72, 720],
        width: 140, // heavily justified wider than natural ~56pt
        height: 12,
      },
    ],
    'doc-justified',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  assert.equal(justifiedItem.paragraphs.length, 1);
  const jBoxes = justifiedItem.paragraphs[0].layout?.wordBoxes || [];
  assert.equal(jBoxes.length, 3);
  // Natural width of "ill" at 12pt is ~10pt (~1.7% of 595pt), NOT ~7% (uniform stretched)
  assert.ok(
    jBoxes[0].wPct < 3.0,
    `Justified "ill" box should stay tight (<3% width), got ${jBoxes[0].wPct.toFixed(2)}%`
  );
  // Wide word "mww" should be meaningfully wider than "ill"
  assert.ok(
    jBoxes[2].wPct > jBoxes[0].wPct * 2.0,
    `Justified "mww" (${jBoxes[2].wPct.toFixed(2)}%) should be >2x wider than "ill" (${jBoxes[0].wPct.toFixed(2)}%)`
  );
  // And there should be clear whitespace between the justified words
  assert.ok(
    jBoxes[1].xPct - (jBoxes[0].xPct + jBoxes[0].wPct) > 4.0,
    'Justified inter-word gap should remain uncovered whitespace between word boxes'
  );

  // 3. Tight inter-word spacing (0.13 * fontH without a space char) MUST NOT merge two words,
  // while genuine kerning split ("fi" + "gure" at 0pt gap) MUST merge into one word
  const tightSpacing = extractStructuredParagraphsFromItems(
    [
      { str: 'cat', transform: [12, 0, 0, 12, 72, 720], width: 16, height: 12 },
      // gap = 89.56 - 88 = 1.56pt = 0.13 * 12pt -> separate word
      { str: 'dog', transform: [12, 0, 0, 12, 89.56, 720], width: 18, height: 12 },
      // normal gap -> "fi" + "gure" at 0pt gap -> merged word "figure"
      { str: 'fi', transform: [12, 0, 0, 12, 114, 720], width: 7, height: 12 },
      { str: 'gure', transform: [12, 0, 0, 12, 121, 720], width: 20, height: 12 },
    ],
    'doc-kerning',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  assert.equal(tightSpacing.paragraphs[0].text, 'cat dog figure');
  assert.equal(tightSpacing.paragraphs[0].layout?.wordBoxes?.length, 3);

  // 4. Same-line adjacent overlapping word boxes are trimmed cleanly so boxes never bleed over each other
  const overlapping = extractStructuredParagraphsFromItems(
    [
      { str: 'alpha ', transform: [12, 0, 0, 12, 72, 720], width: 42, height: 12 },
      // Starts at 104 (overlaps alpha's box which extends past 104)
      { str: 'beta', transform: [12, 0, 0, 12, 104, 720], width: 26, height: 12 },
    ],
    'doc-overlap',
    1,
    { pageWidth: 595, pageHeight: 842 }
  );
  const ovBoxes = overlapping.paragraphs[0].layout?.wordBoxes || [];
  assert.equal(ovBoxes.length, 2);
  assert.ok(
    ovBoxes[0].xPct + ovBoxes[0].wPct <= ovBoxes[1].xPct + 0.01,
    `Adjacent word boxes must not overlap: ${ovBoxes[0].xPct + ovBoxes[0].wPct} > ${ovBoxes[1].xPct}`
  );

  // 5. Voice sync: non-punctuation 105ms plosive closure is bridged smoothly,
  // while punctuation 105ms pause gap is preserved accurately
  const plosiveAligned = alignWordBoundariesToTokens(
    ['rapid', 'clock', 'ticks'],
    [
      { text: 'rapid', start: 0, end: 220 },
      { text: 'clock', start: 325, end: 540 }, // 105ms plosive closure (no punctuation)
      { text: 'ticks', start: 645, end: 860 }, // 105ms plosive closure
    ]
  );
  assert.equal(plosiveAligned[0].end, 325);
  assert.equal(plosiveAligned[1].end, 645);

  const punctAligned = alignWordBoundariesToTokens(
    ['Wait,', 'listen.'],
    [
      { text: 'Wait', start: 0, end: 240 },
      { text: 'listen', start: 345, end: 600 }, // 105ms comma pause -> preserved!
    ]
  );
  assert.equal(punctAligned[0].end, 240);
  assert.equal(punctAligned[1].start, 345);

  // 6. Anti-backlash seek floor in NeuralTTSEngine: pre-roll (-8ms) + acoustic latency
  // must never flash the yellow marker backwards onto word 1 right after seeking to word 2
  const engineAny = ttsEngine as unknown as Record<string, unknown>;
  const prevState = ttsEngine.getState();
  const fakeAudio = {
    currentTime: 0.492, // 492ms -> 8ms before word 2 start (500ms)
    duration: 2.0,
    paused: false,
    readyState: 4,
    playbackRate: 1.0,
  };
  try {
    engineAny.audioElement = fakeAudio;
    engineAny.state = {
      ...prevState,
      isPlaying: true,
      isPaused: false,
      paragraphId: 'p-seek-test',
      wordIndex: 2,
      currentWordText: 'gamma',
      syncBufferMs: 0,
      words: [
        { text: 'alpha', start: 0, end: 240 },
        { text: 'beta', start: 250, end: 495 },
        { text: 'gamma', start: 500, end: 760 },
      ],
    };
    engineAny.activeUnitId = 'p-seek-test';
    engineAny.activeSegments = null;
    engineAny.activeMergedWordIndex = 2;
    engineAny.acousticLatencyMs = 15;
    engineAny.seekFloorMergedIdx = 2;
    engineAny.seekFloorUntilPerfMs =
      (typeof performance !== 'undefined' ? performance.now() : Date.now()) + 140;

    (engineAny.syncCurrentTimeToWords as () => void)();
    // Without seekFloorMergedIdx, 492ms - 15ms = 477ms would flash back to word 1 ("beta")!
    assert.equal(ttsEngine.getState().wordIndex, 2);
    assert.equal(ttsEngine.getState().currentWordText, 'gamma');

    // Once audio crosses into word 2 (530ms - 15ms = 515ms >= 500ms), floor clears cleanly
    fakeAudio.currentTime = 0.53;
    (engineAny.syncCurrentTimeToWords as () => void)();
    assert.equal(ttsEngine.getState().wordIndex, 2);
    assert.equal(engineAny.seekFloorMergedIdx, -1);
  } finally {
    engineAny.audioElement = null;
    engineAny.seekFloorMergedIdx = -1;
    engineAny.seekFloorUntilPerfMs = 0;
    engineAny.activeMergedWordIndex = -1;
    engineAny.state = prevState;
  }
});

test('Broadcast Loudness Leveler, Layout v7 Width Precision & Hover Encyclopedia Policy', async () => {
  const {
    VOICE_GATE_RMS,
    MIN_AGC_GAIN,
    MAX_AGC_GAIN,
    computeSpeechRms,
    computeTargetLoudnessGain,
  } = await import('../src/services/audioLoudness.ts');
  const {
    CURRENT_PDF_LAYOUT_VERSION,
    computeProportionalPartSpans,
  } = await import('../src/services/pdfLayout.ts');
  const {
    HOVER_ENCYCLOPEDIA_DELAY_MS,
    HOVER_POINTER_MOVE_DEADZONE_PX,
    isHoverableWordToken,
    hasPointerMovedPastDeadzone,
    shouldDismissSidebarOnPointerMove,
  } = await import('../src/services/hoverWordPolicy.ts');

  // 1. Broadcast Loudness Leveler: lifts quiet mid-sentence speech dips while keeping silence unboosted
  const silentBuf = new Float32Array(256).fill(0.002);
  assert.ok(computeSpeechRms(silentBuf) < VOICE_GATE_RMS);

  const quietSpeechBuf = new Float32Array(256).fill(0.05);
  const quietRms = computeSpeechRms(quietSpeechBuf);
  assert.ok(Math.abs(quietRms - 0.05) < 0.001);

  let gain = 1.0;
  for (let i = 0; i < 30; i++) {
    gain = computeTargetLoudnessGain(quietRms, gain, 0.016);
  }
  assert.ok(
    gain > 1.7 && gain <= MAX_AGC_GAIN,
    `Quiet speech should be boosted smoothly toward broadcast level, got gain=${gain.toFixed(3)}`
  );

  // During a silent pause right after boosted quiet speech, gain relaxes toward 1.0 (never pumps up!)
  const gainAfterPause = computeTargetLoudnessGain(0.001, gain, 0.1);
  assert.ok(gainAfterPause < gain && gainAfterPause >= 1.0);

  // Loud syllable peaks are tamed rapidly without dropping below MIN_AGC_GAIN
  let peakGain = 1.5;
  for (let i = 0; i < 15; i++) {
    peakGain = computeTargetLoudnessGain(0.4, peakGain, 0.016);
  }
  assert.ok(peakGain < 0.9 && peakGain >= MIN_AGC_GAIN);

  // 2. Layout v7 word-box precision: justified single-word with trailing space + outlier clamping
  assert.ok(CURRENT_PDF_LAYOUT_VERSION >= 7);

  // Justified single-word item `"The "` with stretched trailing space (total 34pt at 12pt font)
  // must keep `"The"` tightly fitted (~19-21pt) rather than inflating it to ~28pt
  const singleJustified = computeProportionalPartSpans(
    ['The', ' '],
    34,
    12,
    'serif',
    false
  );
  assert.ok(
    singleJustified[0].width < 24,
    `Justified "The " word box should stay tight (<24pt), got ${singleJustified[0].width.toFixed(2)}pt`
  );
  assert.ok(
    singleJustified[1].width > 10,
    `Stretched trailing space should absorb justification surplus, got ${singleJustified[1].width.toFixed(2)}pt`
  );

  // Standalone single-word extreme overshoot ("in" at 12pt reported as 36pt) is trimmed cleanly
  const oversizedSingle = computeProportionalPartSpans(
    ['in'],
    36,
    12,
    'serif',
    false
  );
  assert.ok(
    oversizedSingle[0].width < 20,
    `Oversized single word "in" should be clamped (<20pt), got ${oversizedSingle[0].width.toFixed(2)}pt`
  );

  // Severely collapsed single-word italic/subset width ("equilibrium" at 12pt reported as 20pt) is gently expanded
  const undersizedSingle = computeProportionalPartSpans(
    ['equilibrium'],
    20,
    12,
    'serif',
    false,
    true
  );
  assert.ok(
    undersizedSingle[0].width > 30,
    `Undersized single word "equilibrium" should expand (>30pt), got ${undersizedSingle[0].width.toFixed(2)}pt`
  );

  // 3. Hover Encyclopedia Policy: responsive 700ms default dwell, lexical filtering, 6px deadzone & pinned protection
  assert.equal(HOVER_ENCYCLOPEDIA_DELAY_MS, 700);
  assert.equal(HOVER_POINTER_MOVE_DEADZONE_PX, 6);

  assert.equal(isHoverableWordToken('hemoglobin,'), true);
  assert.equal(isHoverableWordToken('«Luvina»'), true);
  assert.equal(isHoverableWordToken('är'), true);
  assert.equal(isHoverableWordToken('—'), false);
  assert.equal(isHoverableWordToken('a'), false);
  assert.equal(isHoverableWordToken('...'), false);

  // Sub-6px micro-jitter stays inside deadzone; real movement exceeds it
  assert.equal(hasPointerMovedPastDeadzone(100, 100, 103, 104), false); // dist 5 <= 6
  assert.equal(hasPointerMovedPastDeadzone(100, 100, 106, 103), true); // dist 6.7 > 6

  // Only temporary 'hover' previews dismiss on pointer movement; 'pinned' panels stay open
  assert.equal(
    shouldDismissSidebarOnPointerMove('hover', true, { x: 100, y: 100 }, 103, 103),
    false
  );
  assert.equal(
    shouldDismissSidebarOnPointerMove('hover', true, { x: 100, y: 100 }, 112, 100),
    true
  );
  assert.equal(
    shouldDismissSidebarOnPointerMove('pinned', true, { x: 100, y: 100 }, 300, 300),
    false
  );
});

test('PDF Table Reading Order: reads 3-column tables and 2-column tables row-by-row left-to-right while keeping wrapped cells intact', async () => {
  const {
    CURRENT_PDF_LAYOUT_VERSION,
    extractStructuredParagraphsFromItems,
  } = await import('../src/services/pdfLayout.ts');

  assert.ok(
    CURRENT_PDF_LAYOUT_VERSION >= 8,
    `Expected CURRENT_PDF_LAYOUT_VERSION >= 8, got ${CURRENT_PDF_LAYOUT_VERSION}`
  );

  const W = 612;
  const H = 792;
  const mk = (
    str: string,
    x: number,
    yTop: number,
    width: number,
    height = 11,
    fontName = 'Helvetica'
  ) => ({
    str,
    transform: [height, 0, 0, height, x, H - yTop],
    width,
    height,
    fontName,
  });

  // 1. 3-column academic table with header row, numeric data, and a 2-line wrapped cell in Row 2 Col 1
  const tableItems = [
    mk('Table 1. Oxygen affinity across physiological conditions.', 60, 100, 310, 11, 'Helvetica-Bold'),
    // Header row
    mk('Condition', 60, 130, 80, 11, 'Helvetica-Bold'),
    mk('P50 (mmHg)', 250, 130, 80, 11, 'Helvetica-Bold'),
    mk('Change (%)', 420, 130, 80, 11, 'Helvetica-Bold'),
    // Row 1
    mk('Normal resting arterial', 60, 152, 135, 11),
    mk('26.8', 250, 152, 26, 11),
    mk('0.0%', 420, 152, 30, 11),
    // Row 2 (Col 1 wraps onto 2 lines)
    mk('Acute metabolic', 60, 174, 110, 11),
    mk('acidosis state', 60, 187, 95, 11),
    mk('31.4', 250, 174, 26, 11),
    mk('+17.2%', 420, 174, 42, 11),
    // Row 3
    mk('High altitude', 60, 210, 85, 11),
    mk('29.1', 250, 210, 26, 11),
    mk('+8.6%', 420, 210, 36, 11),
    // Body prose below table
    mk('These findings confirm the classic Bohr shift response in vivo.', 60, 260, 360, 11),
  ];

  const extracted = extractStructuredParagraphsFromItems(
    tableItems,
    'doc-table-3col',
    1,
    { pageWidth: W, pageHeight: H }
  );

  const texts = extracted.paragraphs.map((p) => p.text);
  const idxCondition = texts.findIndex((t) => t.includes('Condition'));
  const idxP50 = texts.findIndex((t) => t.includes('P50'));
  const idxChange = texts.findIndex((t) => t.includes('Change'));
  const idxNormal = texts.findIndex((t) => t.includes('Normal resting'));
  const idx268 = texts.findIndex((t) => t.includes('26.8'));
  const idx00 = texts.findIndex((t) => t.includes('0.0%'));
  const idxAcute = texts.findIndex((t) => t.includes('Acute metabolic'));
  const idxAcidosis = texts.findIndex((t) => t.includes('acidosis state'));
  const idx314 = texts.findIndex((t) => t.includes('31.4'));
  const idx172 = texts.findIndex((t) => t.includes('+17.2%'));
  const idxAlt = texts.findIndex((t) => t.includes('High altitude'));
  const idx291 = texts.findIndex((t) => t.includes('29.1'));

  assert.ok(
    idxCondition >= 0 && idxP50 > idxCondition && idxChange > idxP50,
    `Header row must read left-to-right: ${JSON.stringify(texts)}`
  );
  assert.ok(
    idxNormal > idxChange && idx268 > idxNormal && idx00 > idx268,
    `Row 1 must read left-to-right after header: ${JSON.stringify(texts)}`
  );
  assert.ok(
    idxAcute > idx00 && idxAcidosis >= idxAcute && idx314 > idxAcidosis && idx172 > idx314,
    `Row 2 wrapped cell must stay before its row values 31.4 and +17.2%: ${JSON.stringify(texts)}`
  );
  assert.ok(
    idxAlt > idx172 && idx291 > idxAlt,
    `Row 3 must follow Row 2 row-by-row: ${JSON.stringify(texts)}`
  );
  // Ensure Row 1 Col 1 was NOT merged with Row 1 Col 2 into one cell
  assert.equal(
    texts[idxNormal].includes('26.8'),
    false,
    `Adjacent table columns must remain distinct cells: ${texts[idxNormal]}`
  );

  // 2. 2-column asymmetric Term | Definition table under a Table caption reads row-by-row
  const twoColTableItems = [
    mk('Tabell 2. Centrala begrepp', 60, 100, 180, 11, 'Helvetica-Bold'),
    mk('Term', 60, 126, 40, 11, 'Helvetica-Bold'),
    mk('Beskrivning', 200, 126, 90, 11, 'Helvetica-Bold'),
    mk('Hypoxi', 60, 148, 45, 11),
    mk('Syrebrist i vävnaderna vid låg syrgasmättnad.', 200, 148, 280, 11),
    mk('Acidos', 60, 170, 45, 11),
    mk('Sänkt pH-värde i arteriellt blod.', 200, 170, 230, 11),
    mk('Alkalois', 60, 192, 50, 11),
    mk('Förhöjt pH-värde i blodet.', 200, 192, 190, 11),
  ];

  const extracted2Col = extractStructuredParagraphsFromItems(
    twoColTableItems,
    'doc-table-2col',
    1,
    { pageWidth: W, pageHeight: H }
  );
  const t2 = extracted2Col.paragraphs.map((p) => p.text);
  const iHypoxi = t2.findIndex((t) => t.includes('Hypoxi'));
  const iSyre = t2.findIndex((t) => t.includes('Syrebrist'));
  const iAcidos = t2.findIndex((t) => t.includes('Acidos'));
  const iSankt = t2.findIndex((t) => t.includes('Sänkt pH'));
  assert.ok(
    iHypoxi >= 0 && iSyre > iHypoxi && iAcidos > iSyre && iSankt > iAcidos,
    `2-column term/definition table must read row-by-row: ${JSON.stringify(t2)}`
  );
});

test('Speed Regulator: crisp magnetic snapping and +/- preset stepping match zoom ergonomics', async () => {
  const {
    snapSpeedRate,
    stepSpeedRate,
    STANDARD_SPEED_STEPS,
    MIN_SPEED,
    MAX_SPEED,
  } = await import('../src/services/sliderUtils.ts');

  // Snaps cleanly onto standard presets (0.5, 0.75, 1.0, 1.25, 1.5, 1.75, 2.0)
  assert.equal(snapSpeedRate(0.95), 1.0);
  assert.equal(snapSpeedRate(1.05), 1.0);
  assert.equal(snapSpeedRate(1.20), 1.25);
  assert.equal(snapSpeedRate(1.45), 1.5);
  assert.equal(snapSpeedRate(1.70), 1.75);

  // +/- button stepping traverses STANDARD_SPEED_STEPS cleanly and respects bounds
  assert.equal(stepSpeedRate(1.0, 1), 1.1);
  assert.equal(stepSpeedRate(1.1, 1), 1.25);
  assert.equal(stepSpeedRate(1.0, -1), 0.9);
  assert.equal(stepSpeedRate(0.9, -1), 0.85);
  assert.equal(stepSpeedRate(MIN_SPEED, -1), MIN_SPEED);
  assert.equal(stepSpeedRate(MAX_SPEED, 1), MAX_SPEED);
  assert.equal(STANDARD_SPEED_STEPS[0], MIN_SPEED);
  assert.equal(STANDARD_SPEED_STEPS[STANDARD_SPEED_STEPS.length - 1], MAX_SPEED);
});

test('Skip References Upgrade: handles long multi-citations, Chicago style, glued citations, superscripts, DOIs, and legal locators', async () => {
  const { getSpokenTextWithCitationFilter } = await import(
    '../src/services/ttsEngine.ts'
  );

  // 1. Long semicolon-separated multi-citation list (>20 words)
  const longMulti =
    '(Anderson & Brown, 2018; Chen, Patel, & Kumar, 2019; Eriksson et al., 2020; García-López, 2021; Novak, Smith, & Zhang, 2022; Östergren, 2023)';
  assert.equal(isAcademicCitationSegment(longMulti), true);

  // 2. Chicago / Harvard space-separated author-year lists
  assert.equal(isAcademicCitationSegment('(Smith 2020; Jones 2021)'), true);
  assert.equal(isAcademicCitationSegment('(World Health Organization [WHO], 2020)'), true);

  // 3. URLs, DOIs, arXiv & PMID parentheticals
  assert.equal(
    isAcademicCitationSegment('(https://doi.org/10.1038/s41586-020-2008-3)'),
    true
  );
  assert.equal(isAcademicCitationSegment('(doi: 10.1126/science.abc1234)'), true);
  assert.equal(isAcademicCitationSegment('[arXiv:2305.12345]'), true);

  // 4. Latin & Swedish/European academic locators
  assert.equal(isAcademicCitationSegment('(ibid., p. 14)'), true);
  assert.equal(isAcademicCitationSegment('(supra, note 5)'), true);
  assert.equal(isAcademicCitationSegment('(a.a., s. 42)'), true);
  assert.equal(isAcademicCitationSegment('[e.g., 1–4]'), true);

  // 5. Glued citations preserve the host word while omitting the citation itself
  const glued =
    'Oxygen binds hemoglobin[1,2] inside red cells(Smith, 2020) rapidly.';
  const gluedMask = getSkippedCitationTokenMask(glued);
  assert.equal(gluedMask[2], false, 'Host word glued to [1,2] must NOT be fully masked');
  const gluedSpoken = getSpokenTextWithCitationFilter(glued, true);
  assert.ok(
    gluedSpoken.includes('hemoglobin') &&
      gluedSpoken.includes('cells') &&
      !gluedSpoken.includes('1,2') &&
      !gluedSpoken.includes('Smith'),
    `Expected host words preserved and glued citations stripped, got: "${gluedSpoken}"`
  );

  // 6. Unicode superscript footnote numbers stripped without touching scientific exponents
  const supText = 'The clinical trial showed strong results.¹⁻³ Area was 4 cm² at 10⁻³ M.';
  const supSpoken = getSpokenTextWithCitationFilter(supText, true);
  assert.ok(
    supSpoken.includes('results.') &&
      !supSpoken.includes('¹') &&
      supSpoken.includes('cm²') &&
      supSpoken.includes('10⁻³'),
    `Expected footnote superscripts stripped and scientific powers preserved, got: "${supSpoken}"`
  );
});

test('APK On-Device Word Lookup: uses curated lexicon first, resolves live public sources directly, and surfaces short notice on failure', async () => {
  const { resolveWordExplanation } = await import(
    '../src/services/wordLookup.ts'
  );

  // 1. Curated lexicon hit never performs network requests
  let fetchCalledForCurated = false;
  const curated = await resolveWordExplanation(
    {
      word: 'hemoglobin',
      sentenceContext: 'Hemoglobin transports oxygen in red blood cells.',
      docLang: 'en-US',
    },
    {
      fetchImpl: (async () => {
        fetchCalledForCurated = true;
        throw new Error('Should not fetch for curated lexicon entry');
      }) as unknown as typeof fetch,
    }
  );
  assert.equal(fetchCalledForCurated, false);
  assert.ok(curated !== null);
  assert.equal(curated.source, 'curated');
  assert.ok(curated.explanation.meaning.length > 15);
  assert.equal(curated.lookupError, undefined);

  // 2. Live dictionary lookup works directly on-device via fetchImpl
  const live = await resolveWordExplanation(
    {
      word: 'serendipity',
      sentenceContext: 'The discovery happened by pure serendipity in the lab.',
      docLang: 'en-US',
    },
    {
      fetchImpl: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('api.dictionaryapi.dev')) {
          return new Response(
            JSON.stringify([
              {
                word: 'serendipity',
                phonetic: '/ˌsɛɹənˈdɪpɪti/',
                meanings: [
                  {
                    partOfSpeech: 'noun',
                    definitions: [
                      {
                        definition:
                          'An unsought, unintended, and unexpected but fortunate discovery.',
                        example: 'Finding the archive was pure serendipity.',
                      },
                    ],
                    synonyms: ['fortuity', 'chance'],
                  },
                ],
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response('{}', { status: 404 });
      }) as unknown as typeof fetch,
    }
  );
  assert.ok(live !== null);
  assert.equal(live.source, 'live');
  assert.ok(live.explanation.meaning.includes('fortunate discovery'));
  assert.equal(live.lookupError, undefined);

  // 3. Offline/failing lookup returns fallback with a clear short notice
  const failed = await resolveWordExplanation(
    {
      word: 'zyzzxword',
      sentenceContext: 'A completely invented zyzzxword appeared in the note.',
      docLang: 'en-US',
    },
    {
      fetchImpl: (async () => {
        throw new Error('Network unreachable');
      }) as unknown as typeof fetch,
    }
  );
  assert.ok(failed !== null);
  assert.equal(failed.source, 'fallback');
  assert.ok(failed.explanation.meaning.length > 10);
  assert.ok(
    typeof failed.lookupError === 'string' && failed.lookupError.length > 10,
    'Expected clear short lookupError when live sources fail'
  );
});

test('APK Native Capacitor TTS: routes native APK without server URL to device voices, preserves server override, tracks word highlights, and reports voice errors', async () => {
  const { hasExplicitApiServerUrl } = await import(
    '../src/services/apiClient.ts'
  );
  const {
    shouldUseNativeDeviceTts,
    resolveNativeVoiceIndex,
    setNativePlatformOverrideForTest,
    setNativeTtsPluginForTest,
  } = await import('../src/services/nativeTts.ts');
  const { NeuralTTSEngine } = await import('../src/services/ttsEngine.ts');

  // 1. Engine routing policy: native without server URL -> device TTS; native with server URL -> Edge server
  assert.equal(hasExplicitApiServerUrl({ envBaseUrl: '', storedBaseUrl: '' }), false);
  assert.equal(
    hasExplicitApiServerUrl({ envBaseUrl: 'https://lector.run.app', storedBaseUrl: '' }),
    true
  );
  assert.equal(
    shouldUseNativeDeviceTts({ isNative: false, hasServerUrl: false }),
    false
  );
  assert.equal(
    shouldUseNativeDeviceTts({ isNative: true, hasServerUrl: false }),
    true
  );
  assert.equal(
    shouldUseNativeDeviceTts({ isNative: true, hasServerUrl: true }),
    false
  );

  // 2. Voice selection picks matching installed tablet voice per language
  const deviceVoices = [
    { name: 'English US', lang: 'en-US', localService: true },
    { name: 'Swedish SE', lang: 'sv-SE', localService: true },
    { name: 'Spanish ES', lang: 'es-ES', localService: true },
    { name: 'Italian IT', lang: 'it-IT', localService: true },
  ];
  assert.equal(resolveNativeVoiceIndex(deviceVoices, 'sv-SE', 0), 1);
  assert.equal(resolveNativeVoiceIndex(deviceVoices, 'es-ES', 0), 2);
  assert.equal(resolveNativeVoiceIndex(deviceVoices, 'it-IT', 0), 3);

  // 3. End-to-end NeuralTTSEngine playback on native APK with mocked Capacitor TextToSpeech plugin
  const spokenCalls: Array<{ text: string; lang?: string; rate?: number; voice?: number }> = [];
  let rangeCb: ((ev: { start: number; end: number }) => void) | null = null;
  let shouldRejectNext = false;

  setNativePlatformOverrideForTest(true);
  setNativeTtsPluginForTest({
    getSupportedVoices: async () => ({ voices: deviceVoices }),
    isLanguageSupported: async ({ lang }) => ({
      supported: lang !== 'sv-SE' || !shouldRejectNext,
    }),
    addListener: async (_eventName, cb) => {
      rangeCb = cb;
      return {
        remove: async () => {
          rangeCb = null;
        },
      };
    },
    stop: async () => {},
    speak: async (opts) => {
      if (shouldRejectNext) {
        throw new Error('Language not supported on device');
      }
      spokenCalls.push({
        text: opts.text,
        lang: opts.lang,
        rate: opts.rate,
        voice: opts.voice,
      });
      // Emit onRangeStart on the 2nd word ("transporterar")
      const secondWordPos = opts.text.indexOf('transporterar');
      if (secondWordPos >= 0 && rangeCb) {
        rangeCb({ start: secondWordPos, end: secondWordPos + 13 });
      }
    },
  });

  const engine = new NeuralTTSEngine();
  const seenWordIndices: number[] = [];
  let lastErrorMsg = '';
  engine.subscribe((st) => {
    if (st.wordIndex >= 0) {
      seenWordIndices.push(st.wordIndex);
    }
    if (st.lastError?.message) {
      lastErrorMsg = st.lastError.message;
    }
  });

  try {
    let finishedId = '';
    const donePromise = new Promise<void>((resolve) => {
      void engine.speakParagraph(
        'p-native-1',
        'Hemoglobin transporterar syre (Bohr, 1904) i blodet.',
        1.25,
        'sv-SE',
        (id) => {
          finishedId = id;
          resolve();
        }
      );
    });

    await donePromise;
    assert.equal(finishedId, 'p-native-1');
    assert.equal(spokenCalls.length, 1);
    assert.equal(spokenCalls[0].lang, 'sv-SE');
    assert.equal(spokenCalls[0].rate, 1.25);
    assert.equal(spokenCalls[0].voice, 1);
    assert.equal(
      spokenCalls[0].text.includes('Bohr'),
      false,
      'Skip references must filter out citations on native Capacitor TTS'
    );
    assert.ok(
      seenWordIndices.includes(0) && seenWordIndices.includes(1),
      `Expected word highlight updates from native TTS, got: ${JSON.stringify(seenWordIndices)}`
    );

    // 4. Voice failure emits clear short error message instead of failing silently
    shouldRejectNext = true;
    await engine.speakParagraph(
      'p-native-err',
      'Detta saknar svensk röst.',
      1.0,
      'sv-SE'
    );
    // Allow microtasks from async speakWithNativeCapacitorTts to settle
    await new Promise((r) => setTimeout(r, 30));
    assert.ok(
      lastErrorMsg.includes('Swedish voice is not available'),
      `Expected clear Swedish voice error notice, got: "${lastErrorMsg}"`
    );
  } finally {
    engine.stop();
    setNativeTtsPluginForTest(null);
    setNativePlatformOverrideForTest(null);
  }
});

test('APK Remote Studio Voice Server: wakes up /api/health on start, falls back to tablet voice on timeout/offline, and switches back to chosen Edge voice once awake', async () => {
  const {
    setNativePlatformOverrideForTest,
    setNativeTtsPluginForTest,
    setRemoteServerOverrideForTest,
    setDeviceOfflineOverrideForTest,
  } = await import('../src/services/nativeTts.ts');
  const { NeuralTTSEngine } = await import('../src/services/ttsEngine.ts');

  const originalFetch = globalThis.fetch;
  const nativeSpoken: Array<{ text: string; lang?: string }> = [];
  const synthRequests: Array<{ text: string; voice: string }> = [];
  let healthCalls = 0;
  let serverAwake = false;
  let synthShouldHang = true;

  setNativePlatformOverrideForTest(true);
  setRemoteServerOverrideForTest(true);
  setDeviceOfflineOverrideForTest(false);
  setNativeTtsPluginForTest({
    getSupportedVoices: async () => ({
      voices: [{ name: 'Swedish SE', lang: 'sv-SE', localService: true }],
    }),
    stop: async () => {},
    speak: async (opts) => {
      nativeSpoken.push({ text: opts.text, lang: opts.lang });
    },
  });

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/health')) {
      healthCalls++;
      if (!serverAwake) {
        return new Response('Waking up', { status: 503 });
      }
      return new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/synthesize')) {
      if (synthShouldHang) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            },
            { once: true }
          );
        });
      }
      const parsed = JSON.parse(String(init?.body || '{}')) as {
        text: string;
        voice: string;
      };
      synthRequests.push({ text: parsed.text, voice: parsed.voice });
      return new Response(
        JSON.stringify({
          audio_base64: 'data:audio/mp3;base64,SUQz',
          words: [{ text: 'Andra', start: 0, end: 250 }],
          appliedServerRate: true,
          hasExactBoundaries: true,
          engine: 'edge',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;

  const engine = new NeuralTTSEngine();
  engine.configureRemoteServerTimingsForTest({
    synthesisTimeoutMs: 45,
    healthProbeTimeoutMs: 120,
    retryDelayMs: 35,
  });

  try {
    // User selects a specific studio Edge voice (Mattias)
    engine.setLang('sv-SE');
    engine.setVoice('sv-SE-MattiasNeural');

    // 1. App start pings GET /api/health to begin waking up Render
    engine.wakeUpRemoteVoiceServer();
    await new Promise((r) => setTimeout(r, 20));
    assert.ok(healthCalls >= 1, 'Expected GET /api/health ping on app start');

    // Reset state to 'unknown' to verify the ~8s synthesis timeout fallback path directly
    engine.resetRemoteServerWakeupForTest();
    const healthBeforePlay = healthCalls;

    // 2. Server is still asleep (hangs past timeout): Paragraph 1 falls back to tablet voice
    let finishedP1 = false;
    await new Promise<void>((resolve) => {
      void engine.speakParagraph(
        'p-render-1',
        'Första stycket läses medan servern vaknar.',
        1.0,
        'sv-SE',
        (id) => {
          if (id === 'p-render-1') finishedP1 = true;
          resolve();
        }
      );
    });
    assert.equal(finishedP1, true);
    assert.equal(nativeSpoken.length, 1);
    assert.equal(nativeSpoken[0].lang, 'sv-SE');
    assert.equal(engine.getRemoteServerStateForTest(), 'waking');
    assert.ok(
      healthCalls > healthBeforePlay,
      'Expected background /api/health retry to start after synthesis timeout'
    );

    // 3. Server finishes waking up -> background /api/health retry marks server ready
    serverAwake = true;
    synthShouldHang = false;
    await new Promise((r) => setTimeout(r, 95));
    assert.equal(engine.getRemoteServerStateForTest(), 'ready');

    // 4. Paragraph 2 automatically switches back to studio Edge server using Mattias
    let finishedP2 = false;
    await new Promise<void>((resolve) => {
      void engine.speakParagraph(
        'p-render-2',
        'Andra stycket läses med studioröst.',
        1.0,
        'sv-SE',
        (id) => {
          if (id === 'p-render-2') finishedP2 = true;
          resolve();
        }
      );
    });
    assert.equal(finishedP2, true);
    assert.equal(
      nativeSpoken.length,
      1,
      'Paragraph 2 must NOT fall back to tablet voice once server is awake'
    );
    assert.equal(synthRequests.length, 1);
    assert.equal(
      synthRequests[0].voice,
      'sv-SE-MattiasNeural',
      'Must preserve the exact studio Edge voice chosen by the user'
    );

    // 5. Offline mode immediately uses tablet voice without hitting /synthesize
    setDeviceOfflineOverrideForTest(true);
    let finishedOffline = false;
    await new Promise<void>((resolve) => {
      void engine.speakParagraph(
        'p-render-offline',
        'Tredje stycket läses utan internet.',
        1.0,
        'sv-SE',
        (id) => {
          if (id === 'p-render-offline') finishedOffline = true;
          resolve();
        }
      );
    });
    assert.equal(finishedOffline, true);
    assert.equal(nativeSpoken.length, 2);
    assert.equal(
      synthRequests.length,
      1,
      'Offline reading must not wait on remote /synthesize'
    );
  } finally {
    engine.stop();
    engine.resetRemoteServerWakeupForTest();
    globalThis.fetch = originalFetch;
    setNativeTtsPluginForTest(null);
    setNativePlatformOverrideForTest(null);
    setRemoteServerOverrideForTest(null);
    setDeviceOfflineOverrideForTest(null);
  }
});

test('Bookmarks Service: toggles sorted bookmarks, updates labels, removes by document, merges, and extracts snippets', async () => {
  const {
    extractPageBookmarkSnippet,
    togglePageBookmark,
    updateBookmarkLabel,
    removeBookmarksForDocument,
    mergeBookmarks,
  } = await import('../src/services/bookmarks.ts');

  // 1. Toggle add (out of page order -> sorted ascending) and remove
  const addPage5 = togglePageBookmark([], {
    documentId: 'doc-a',
    pageNumber: 5,
    snippet: '  Oxygen   binding  curve  ',
  });
  assert.equal(addPage5.added, true);
  assert.ok(addPage5.bookmark);
  assert.equal(addPage5.bookmark.pageNumber, 5);
  assert.equal(addPage5.bookmark.snippet, 'Oxygen binding curve');

  const addPage2 = togglePageBookmark(addPage5.bookmarks, {
    documentId: 'doc-a',
    pageNumber: 2,
    snippet: 'Introduction',
  });
  assert.equal(addPage2.added, true);
  assert.deepEqual(
    addPage2.bookmarks.map((b) => b.pageNumber),
    [2, 5]
  );

  const removePage5 = togglePageBookmark(addPage2.bookmarks, {
    documentId: 'doc-a',
    pageNumber: 5,
  });
  assert.equal(removePage5.added, false);
  assert.equal(removePage5.bookmark, undefined);
  assert.deepEqual(
    removePage5.bookmarks.map((b) => b.pageNumber),
    [2]
  );

  // 2. Update label (set, trim, clear when blank)
  const bmId = addPage2.bookmarks[0].id;
  const labeled = updateBookmarkLabel(addPage2.bookmarks, bmId, '  Exam Key  ');
  assert.equal(labeled.find((b) => b.id === bmId)?.label, 'Exam Key');

  const cleared = updateBookmarkLabel(labeled, bmId, '   ');
  assert.equal(cleared.find((b) => b.id === bmId)?.label, undefined);

  // 3. Remove bookmarks for a single document while keeping other documents
  const withOtherDoc = togglePageBookmark(labeled, {
    documentId: 'doc-b',
    pageNumber: 1,
    snippet: 'Other doc',
  }).bookmarks;
  const afterRemoveDocA = removeBookmarksForDocument(withOtherDoc, 'doc-a');
  assert.equal(afterRemoveDocA.length, 1);
  assert.equal(afterRemoveDocA[0].documentId, 'doc-b');

  // 4. Merge: incoming wins on non-empty label/snippet, blank does not erase, untouched docs kept
  const existing = [
    {
      id: 'bm-1',
      documentId: 'doc-a',
      pageNumber: 3,
      label: 'Existing label',
      snippet: 'Existing snippet',
      createdAt: '2026-12-01T10:00:00.000Z',
    },
    {
      id: 'bm-2',
      documentId: 'doc-c',
      pageNumber: 7,
      label: 'Untouched',
      createdAt: '2026-12-01T11:00:00.000Z',
    },
  ];
  const incoming = [
    {
      id: 'bm-1-new',
      documentId: 'doc-a',
      pageNumber: 3,
      label: 'Updated label',
      snippet: '',
      createdAt: '2026-12-02T10:00:00.000Z',
    },
    {
      id: 'bm-3',
      documentId: 'doc-a',
      pageNumber: 1,
      snippet: 'First page',
      createdAt: '2026-12-02T09:00:00.000Z',
    },
  ];
  const merged = mergeBookmarks(existing, incoming);
  assert.deepEqual(
    merged.map((b) => `${b.documentId}:${b.pageNumber}`),
    ['doc-a:1', 'doc-a:3', 'doc-c:7']
  );
  const mergedA3 = merged.find((b) => b.documentId === 'doc-a' && b.pageNumber === 3);
  assert.equal(mergedA3?.label, 'Updated label');
  assert.equal(mergedA3?.snippet, 'Existing snippet');

  // 5. Snippet extraction skips page numbers, falls back to title/ocrText, caps at 90 chars
  assert.equal(extractPageBookmarkSnippet(undefined), '');
  assert.equal(
    extractPageBookmarkSnippet({
      pageNumber: 1,
      title: 'Fallback Title',
      paragraphs: [
        { id: 'pn', text: '1', isPageNumber: true },
        { id: 'empty', text: '   ' },
      ],
    }),
    'Fallback Title'
  );
  assert.equal(
    extractPageBookmarkSnippet({
      pageNumber: 2,
      title: '',
      paragraphs: [],
      ocrText: '  Scanned   diagram   text  ',
    }),
    'Scanned diagram text'
  );
  const longSnippet = extractPageBookmarkSnippet({
    pageNumber: 3,
    title: '',
    paragraphs: [
      { id: 'p-long', text: 'A'.repeat(120) },
    ],
  });
  assert.equal(longSnippet.length, 90);
  assert.ok(longSnippet.endsWith('…'));
});

test('Outline Utils: extracts nested PDF outlines with resilience, caps depth, clamps pages, and falls back to headings', async () => {
  const { buildHeadingOutline, extractPdfOutline } = await import(
    '../src/services/outlineUtils.ts'
  );

  const sampleDoc = {
    ...TEST_FIXTURE_DOCUMENTS[0],
    id: 'doc-outline-test',
    pageCount: 5,
    pages: [
      {
        pageNumber: 1,
        title: '',
        paragraphs: [
          { id: 'p-num', text: '1', isHeading: true, isPageNumber: true },
          { id: 'h-1', text: 'Chapter 1: Foundations', isHeading: true },
          { id: 'b-1', text: 'Body paragraph text.' },
        ],
      },
      {
        pageNumber: 2,
        title: '',
        paragraphs: [
          { id: 'h-2', text: 'chapter 1: foundations', isHeading: true }, // duplicate title
          { id: 'h-3', text: 'Methods', isHeading: true },
        ],
      },
    ],
  };

  // 1. Nested PDF outline with named destination, array ref, bad item, out-of-range page, and depth > 4
  const nestedOutline = [
    {
      title: '1. Overview',
      dest: 'dest-overview',
      items: [
        {
          title: '1.1 Nested',
          dest: [{ num: 11 }],
          items: [
            {
              title: '1.1.1 Level 2',
              dest: [{ num: 12 }],
              items: [
                {
                  title: '1.1.1.1 Level 3',
                  dest: [{ num: 13 }],
                  items: [
                    {
                      title: '1.1.1.1.1 Too Deep',
                      dest: [{ num: 14 }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
    {
      title: 'Broken Entry',
      dest: 'dest-throws',
    },
    {
      title: '2. Summary',
      dest: [{ num: 99 }], // resolves past pageCount -> clamped to 5
    },
  ];

  const mockProxy = {
    async getOutline() {
      return nestedOutline;
    },
    async getDestination(name: string) {
      if (name === 'dest-overview') return [{ num: 10 }];
      if (name === 'dest-throws') throw new Error('Corrupt destination');
      return null;
    },
    async getPageIndex(ref: unknown) {
      const obj = ref as { num?: number };
      if (obj.num === 10) return 0;
      if (obj.num === 11) return 1;
      if (obj.num === 12) return 2;
      if (obj.num === 13) return 3;
      if (obj.num === 14) return 4;
      if (obj.num === 99) return 42;
      throw new Error('Unknown ref');
    },
  };

  const pdfItems = await extractPdfOutline(mockProxy, sampleDoc);
  assert.deepEqual(
    pdfItems.map((i) => ({ title: i.title, pageNumber: i.pageNumber, level: i.level, source: i.source })),
    [
      { title: '1. Overview', pageNumber: 1, level: 0, source: 'pdf-outline' },
      { title: '1.1 Nested', pageNumber: 2, level: 1, source: 'pdf-outline' },
      { title: '1.1.1 Level 2', pageNumber: 3, level: 2, source: 'pdf-outline' },
      { title: '1.1.1.1 Level 3', pageNumber: 4, level: 3, source: 'pdf-outline' },
      { title: '2. Summary', pageNumber: 5, level: 0, source: 'pdf-outline' },
    ]
  );

  // 2. Fallback to headings when proxy is null, outline is empty, or all destinations fail
  const expectedHeadings = buildHeadingOutline(sampleDoc);
  assert.deepEqual(
    expectedHeadings.map((h) => ({ title: h.title, pageNumber: h.pageNumber, paragraphId: h.paragraphId, level: h.level, source: h.source })),
    [
      { title: 'Chapter 1: Foundations', pageNumber: 1, paragraphId: 'h-1', level: 0, source: 'headings' },
      { title: 'Methods', pageNumber: 2, paragraphId: 'h-3', level: 0, source: 'headings' },
    ]
  );

  assert.deepEqual(await extractPdfOutline(null, sampleDoc), expectedHeadings);
  assert.deepEqual(
    await extractPdfOutline({ async getOutline() { return []; } }, sampleDoc),
    expectedHeadings
  );
  assert.deepEqual(
    await extractPdfOutline(
      {
        async getOutline() { return [{ title: 'Bad', dest: 'missing' }]; },
        async getDestination() { throw new Error('boom'); },
      },
      sampleDoc
    ),
    expectedHeadings
  );
});

test('DB validateWorkspaceBundle: stays backwards-compatible with v1 bundles and sanitizes v2 folders/bookmarks', async () => {
  const { validateWorkspaceBundle } = await import('../src/services/db.ts');

  const baseDoc = {
    id: 'doc-bundle-1',
    title: 'Neurobiology',
    pages: [
      {
        pageNumber: 1,
        title: 'Intro',
        paragraphs: [{ id: 'p1', text: 'Action potentials propagate rapidly.' }],
      },
    ],
  };

  // 1. Legacy v1 bundle (no folders or bookmarks keys)
  const v1 = validateWorkspaceBundle({
    folderName: 'Legacy Backup',
    exportedAt: '2026-10-01T00:00:00.000Z',
    version: '1.0.0',
    documents: [baseDoc],
    highlights: [],
    flashcards: [],
    glossary: [],
  });
  assert.equal(v1.documents.length, 1);
  assert.equal(v1.folders, undefined);
  assert.equal(v1.bookmarks, undefined);

  // 2. v2 bundle with duplicate/empty folders and mixed valid/invalid bookmarks
  const v2 = validateWorkspaceBundle({
    documents: [baseDoc],
    folders: ['  Anatomy  ', '', 'Anatomy', 'Physiology', 42],
    bookmarks: [
      {
        id: 'bm-valid',
        documentId: 'doc-bundle-1',
        pageNumber: 2.9,
        label: '  Key Diagram  ',
        snippet: '  Spike  ',
        createdAt: '2026-12-10T08:00:00.000Z',
      },
      {
        id: '',
        documentId: 'doc-bundle-1',
        pageNumber: 1,
      },
      {
        id: 'bm-bad-page',
        documentId: 'doc-bundle-1',
        pageNumber: 0,
      },
      null,
    ],
  });
  assert.deepEqual(v2.folders, ['Anatomy', 'Physiology']);
  assert.deepEqual(v2.bookmarks, [
    {
      id: 'bm-valid',
      documentId: 'doc-bundle-1',
      pageNumber: 2,
      label: 'Key Diagram',
      snippet: 'Spike',
      createdAt: '2026-12-10T08:00:00.000Z',
    },
  ]);

  // 3. Rejects invalid bundles
  assert.throws(() => validateWorkspaceBundle(null));
  assert.throws(() => validateWorkspaceBundle({ documents: [] }));
});

test('Local Export: sanitizes filenames, downloads on desktop, cascades mobile share fallbacks, handles AbortError, and serializes workspace JSON', async () => {
  const {
    sanitizeExportFilename,
    exportTextFile,
    exportWorkspaceJsonString,
  } = await import('../src/services/localExport.ts');

  // 1. Filename sanitization
  assert.equal(
    sanitizeExportFilename('My: Weird/Title?*', '.md'),
    'My_-Weird_Title__.md'
  );
  assert.equal(
    sanitizeExportFilename('notes.MD', 'md'),
    'notes.MD'
  );
  assert.equal(
    sanitizeExportFilename('   ', '.json', 'backup'),
    'backup.json'
  );

  // 2. JSON string serialization
  const sampleBundle = {
    folderName: 'Workspace',
    exportedAt: '2026-12-22T10:00:00.000Z',
    version: '1.0.0',
    documents: [TEST_FIXTURE_DOCUMENTS[0]],
    highlights: [],
    flashcards: [],
    glossary: [],
    folders: ['Term 1'],
    bookmarks: [
      {
        id: 'bm-j1',
        documentId: TEST_FIXTURE_DOCUMENTS[0].id,
        pageNumber: 1,
        label: 'Start',
        createdAt: '2026-12-22T09:59:00.000Z',
      },
    ],
  };
  const jsonText = exportWorkspaceJsonString(sampleBundle);
  assert.deepEqual(JSON.parse(jsonText), sampleBundle);

  // 3. Desktop direct download (mock minimal document & URL safely)
  const originalDocDesc = Object.getOwnPropertyDescriptor(globalThis, 'document');
  const originalNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const originalCreateObjectURL = URL.createObjectURL;
  const originalRevokeObjectURL = URL.revokeObjectURL;

  try {
    let clicked = false;
    let appended = false;
    let removed = false;
    const anchor = {
      href: '',
      download: '',
      style: { display: '' },
      click() {
        clicked = true;
      },
    };
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        createElement(tag: string) {
          assert.equal(tag, 'a');
          return anchor;
        },
        body: {
          appendChild(el: unknown) {
            assert.equal(el, anchor);
            appended = true;
          },
          removeChild(el: unknown) {
            assert.equal(el, anchor);
            removed = true;
          },
        },
      },
    });
    URL.createObjectURL = () => 'blob:mock-url';
    URL.revokeObjectURL = () => undefined;

    const dlRes = await exportTextFile({
      filename: 'Study Notes',
      content: '# Notes',
      mimeType: 'text/markdown;charset=utf-8',
      preferMobileShare: false,
    });
    assert.deepEqual(dlRes, { method: 'download', filename: 'Study-Notes.md' });
    assert.equal(anchor.href, 'blob:mock-url');
    assert.equal(anchor.download, 'Study-Notes.md');
    assert.equal(appended, true);
    assert.equal(clicked, true);
    assert.equal(removed, true);

    // 4. Mobile Web Share: file share succeeds
    let shareCalls: Array<Record<string, unknown>> = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        canShare: () => true,
        share: async (data: Record<string, unknown>) => {
          shareCalls.push(data);
        },
        clipboard: {
          writeText: async () => undefined,
        },
      },
    });
    const fileShareRes = await exportTextFile({
      filename: 'notes',
      content: '# Hello',
      mimeType: 'text/markdown;charset=utf-8',
      title: 'Notes',
      preferMobileShare: true,
    });
    assert.deepEqual(fileShareRes, { method: 'share', filename: 'notes.md' });
    assert.equal(shareCalls.length, 1);
    assert.ok(Array.isArray(shareCalls[0].files));

    // 5. Mobile Web Share: AbortError on file share returns 'share' with NO fallback sheet
    shareCalls = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        canShare: () => true,
        share: async (data: Record<string, unknown>) => {
          shareCalls.push(data);
          const err = new Error('User cancelled');
          err.name = 'AbortError';
          throw err;
        },
      },
    });
    const abortRes = await exportTextFile({
      filename: 'notes',
      content: '# Hello',
      mimeType: 'text/markdown;charset=utf-8',
      preferMobileShare: true,
    });
    assert.deepEqual(abortRes, { method: 'cancelled', filename: 'notes.md' });
    assert.equal(shareCalls.length, 1);

    // 6. Mobile Web Share: file share fails (non-AbortError) -> falls back to text share
    shareCalls = [];
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        canShare: () => true,
        share: async (data: Record<string, unknown>) => {
          shareCalls.push(data);
          if (data.files) {
            throw new Error('File sharing blocked in WebView');
          }
        },
      },
    });
    const textShareRes = await exportTextFile({
      filename: 'notes',
      content: '# Fallback text',
      mimeType: 'text/markdown;charset=utf-8',
      preferMobileShare: true,
    });
    assert.deepEqual(textShareRes, { method: 'share', filename: 'notes.md' });
    assert.equal(shareCalls.length, 2);
    assert.equal(shareCalls[1].text, '# Fallback text');

    // 7. Mobile Web Share: both fail -> clipboard + fallback sheet
    let copiedContent = '';
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        canShare: () => false,
        share: async () => {
          throw new Error('Share unavailable');
        },
        clipboard: {
          writeText: async (text: string) => {
            copiedContent = text;
          },
        },
      },
    });
    const clipRes = await exportTextFile({
      filename: 'backup',
      content: '{"ok":true}',
      mimeType: 'application/json;charset=utf-8',
      preferMobileShare: true,
    });
    assert.deepEqual(clipRes, {
      method: 'clipboard',
      filename: 'backup.json',
      copiedToClipboard: true,
      needsFallbackSheet: true,
    });
    assert.equal(copiedContent, '{"ok":true}');

    // 8. Mobile Web Share: no share & clipboard throws -> fallback sheet with copiedToClipboard: false
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        clipboard: {
          writeText: async () => {
            throw new Error('Permission denied');
          },
        },
      },
    });
    const fallbackRes = await exportTextFile({
      filename: 'backup',
      content: '{"ok":false}',
      mimeType: 'application/json;charset=utf-8',
      preferMobileShare: true,
    });
    assert.deepEqual(fallbackRes, {
      method: 'fallback',
      filename: 'backup.json',
      copiedToClipboard: false,
      needsFallbackSheet: true,
    });
  } finally {
    if (originalDocDesc) {
      Object.defineProperty(globalThis, 'document', originalDocDesc);
    } else {
      delete (globalThis as Record<string, unknown>).document;
    }
    if (originalNavDesc) {
      Object.defineProperty(globalThis, 'navigator', originalNavDesc);
    } else {
      delete (globalThis as Record<string, unknown>).navigator;
    }
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
  }
});

test('Environment Detector: classifies desktop-app runtime and remains backwards-compatible when omitted', () => {
  const baseSignals = {
    width: 1280,
    height: 840,
    coarsePointer: false,
    finePointer: true,
    canHover: true,
    maxTouchPoints: 0,
    userAgent:
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
  };

  const desktopAppEnv = detectEnvironmentFromSignals({
    ...baseSignals,
    isDesktopApp: true,
  });
  assert.equal(desktopAppEnv.runtime, 'desktop-app');
  assert.equal(desktopAppEnv.isDesktopApp, true);
  assert.equal(desktopAppEnv.isNative, false);
  assert.equal(desktopAppEnv.isBrowser, false);
  assert.equal(desktopAppEnv.isPwa, false);

  const browserEnv = detectEnvironmentFromSignals(baseSignals);
  assert.equal(browserEnv.runtime, 'browser');
  assert.equal(browserEnv.isDesktopApp, false);
  assert.equal(browserEnv.isNative, false);
  assert.equal(browserEnv.isBrowser, true);
});

test('Audio Loudness iOS WebKit Bypass: detects iPhone, iPad, iPod, and iPadOS desktop UA without bypassing desktop or Android', async () => {
  const { shouldBypassWebAudioForIosWebKit } = await import(
    '../src/services/audioLoudness.ts'
  );

  // iOS / iPadOS user agents should bypass Web Audio
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      5
    ),
    true
  );
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (iPad; CPU OS 17_6 like Mac OS X) AppleWebKit/605.1.15 Version/17.6 Mobile/15E148 Safari/604.1',
      5
    ),
    true
  );
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (iPod touch; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1',
      5
    ),
    true
  );
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
      5
    ),
    true
  );

  // Desktop macOS, Windows, Linux, and Android must NOT bypass Web Audio
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15',
      0
    ),
    false
  );
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      10
    ),
    false
  );
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      0
    ),
    false
  );
  assert.equal(
    shouldBypassWebAudioForIosWebKit(
      'Mozilla/5.0 (Linux; Android 15; SM-X910) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36',
      5
    ),
    false
  );
});

test('Native TTS Error Formatting: returns platform-specific Settings guidance for iOS and Android', async () => {
  const { formatNativeTtsErrorMessage } = await import(
    '../src/services/nativeTts.ts'
  );

  const iosMsg = formatNativeTtsErrorMessage(
    new Error('Language not supported'),
    'sv-SE',
    true,
    'ios'
  );
  assert.equal(
    iosMsg,
    'Swedish voice is not available on this device. Install Swedish voices in iOS Settings → Accessibility → Spoken Content → Voices.'
  );

  const androidMsg = formatNativeTtsErrorMessage(
    new Error('Language not supported'),
    'sv-SE',
    true,
    'android'
  );
  assert.equal(
    androidMsg,
    'Swedish voice is not available on this device. Install Swedish speech data in Android settings.'
  );

  const genericMsg = formatNativeTtsErrorMessage(
    new Error('Unknown failure'),
    'it-IT',
    false,
    'ios'
  );
  assert.equal(
    genericMsg,
    'Read-aloud voice failed to start on this device (Italian).'
  );
});

test('Desktop App API Client: identifies lector:// origins and preserves relative /synthesize proxy path', async () => {
  const { isDesktopAppOrigin, resolveApiUrl } = await import(
    '../src/services/apiClient.ts'
  );

  assert.equal(isDesktopAppOrigin('lector://app'), true);
  assert.equal(isDesktopAppOrigin('https://example.com'), false);
  assert.equal(isDesktopAppOrigin(undefined), false);

  assert.equal(
    resolveApiUrl('/synthesize', {
      windowOrigin: 'lector://app',
      envBaseUrl: '',
      storedBaseUrl: '',
    }),
    '/synthesize'
  );

  assert.equal(
    resolveApiUrl('/synthesize', {
      windowOrigin: 'lector://app',
      envBaseUrl: 'https://lector-voice-server.onrender.com/',
      storedBaseUrl: '',
    }),
    'https://lector-voice-server.onrender.com/synthesize'
  );
});

test('Desktop Protocol Utils: handles MIME types, proxied API paths, server URL normalization, and traversal-safe file resolution', () => {
  const require = createRequire(import.meta.url);
  const protocolUtils = require('../desktop/protocolUtils.cjs') as {
    DEFAULT_VOICE_SERVER_URL: string;
    getMimeTypeForPath: (filePath: string) => string;
    isProxiedApiPath: (pathname: string) => boolean;
    normalizeServerBaseUrl: (raw: unknown) => string;
    resolveDistFilePath: (distRoot: string, urlPathname: string) => string | null;
  };

  // MIME types
  assert.equal(
    protocolUtils.getMimeTypeForPath('/assets/tesseract.wasm'),
    'application/wasm'
  );
  assert.equal(
    protocolUtils.getMimeTypeForPath('/assets/pdf.worker.mjs'),
    'text/javascript; charset=utf-8'
  );
  assert.equal(
    protocolUtils.getMimeTypeForPath('/cmaps/Identity-H.bcmap'),
    'application/octet-stream'
  );
  assert.equal(
    protocolUtils.getMimeTypeForPath('/index.html'),
    'text/html; charset=utf-8'
  );
  assert.equal(
    protocolUtils.getMimeTypeForPath('/icons/logo.svg'),
    'image/svg+xml'
  );
  assert.equal(
    protocolUtils.getMimeTypeForPath('/file.unknownext'),
    'application/octet-stream'
  );

  // Proxied API path matching
  assert.equal(protocolUtils.isProxiedApiPath('/synthesize'), true);
  assert.equal(protocolUtils.isProxiedApiPath('/api/health'), true);
  assert.equal(protocolUtils.isProxiedApiPath('/assets/app.js'), false);

  // Server base URL normalization
  assert.equal(
    protocolUtils.normalizeServerBaseUrl('https://voice.example.com///'),
    'https://voice.example.com'
  );
  assert.equal(
    protocolUtils.normalizeServerBaseUrl('http://localhost:3000/'),
    'http://localhost:3000'
  );
  assert.equal(
    protocolUtils.normalizeServerBaseUrl(''),
    protocolUtils.DEFAULT_VOICE_SERVER_URL
  );
  assert.equal(
    protocolUtils.normalizeServerBaseUrl('ftp://invalid.example.com'),
    protocolUtils.DEFAULT_VOICE_SERVER_URL
  );
  assert.equal(
    protocolUtils.normalizeServerBaseUrl(null),
    protocolUtils.DEFAULT_VOICE_SERVER_URL
  );

  // Safe dist file resolution
  const distRoot = path.resolve('/tmp/lector-test/dist');
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '/'),
    path.join(distRoot, 'index.html')
  );
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '/assets/app.js'),
    path.join(distRoot, 'assets', 'app.js')
  );
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '/../../etc/passwd'),
    null
  );
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '../../etc/passwd'),
    null
  );
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '/%2e%2e/%2e%2e/etc/passwd'),
    null
  );
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '/index.html\0.js'),
    null
  );
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '/index.html%00.js'),
    null
  );
  assert.equal(
    protocolUtils.resolveDistFilePath(distRoot, '/../dist-evil/secret.js'),
    null
  );
  assert.equal(
    protocolUtils.resolveDistFilePath('/tmp/dist', '/../dist-evil/secret.js'),
    null
  );
});

test('Touchscreen Pinch-to-Zoom Helpers: distance, midpoint, proportional scaling, clamping, and degenerate inputs', async () => {
  const {
    computeTouchPinchDistance,
    computeTouchPinchMidpoint,
    computePinchZoomTarget,
  } = await import('../src/services/sliderUtils.ts');

  assert.equal(computeTouchPinchDistance(0, 0, 30, 40), 50);
  assert.equal(computeTouchPinchDistance(Number.NaN, 0, 10, 10), 0);

  assert.deepEqual(computeTouchPinchMidpoint(100, 200, 300, 400), {
    x: 200,
    y: 300,
  });

  // Spread zoom-in (2x distance doubles zoom) and pinch zoom-out (0.5x halves zoom)
  assert.equal(computePinchZoomTarget(100, 100, 150), 150);
  assert.equal(computePinchZoomTarget(100, 200, 100), 50);

  // Min/max clamping (50%–250%)
  assert.equal(computePinchZoomTarget(100, 100, 400), 250);
  assert.equal(computePinchZoomTarget(100, 200, 20), 50);

  // Degenerate / invalid distances fall back safely to clamped startZoom
  assert.equal(computePinchZoomTarget(120, 5, 100), 120);
  assert.equal(computePinchZoomTarget(120, 100, 0), 120);
  assert.equal(computePinchZoomTarget(300, 100, -10), 250);
  assert.equal(computePinchZoomTarget(10, 100, Number.NaN), 50);
});

test('Hover Pointer Helpers: allows mouse/pen/legacy pointers, rejects touch, and matches same word keys', async () => {
  const {
    isHoverCapablePointerType,
    shouldKeepHoverForSameWord,
  } = await import('../src/services/hoverWordPolicy.ts');

  assert.equal(isHoverCapablePointerType('mouse'), true);
  assert.equal(isHoverCapablePointerType('pen'), true);
  assert.equal(isHoverCapablePointerType(''), true);
  assert.equal(isHoverCapablePointerType(undefined), true);
  assert.equal(isHoverCapablePointerType(null), true);
  assert.equal(isHoverCapablePointerType('touch'), false);

  assert.equal(shouldKeepHoverForSameWord('p1:3', 'p1:3'), true);
  assert.equal(shouldKeepHoverForSameWord('p1:3', 'p1:4'), false);
  assert.equal(shouldKeepHoverForSameWord('p1:3', null), false);
  assert.equal(shouldKeepHoverForSameWord(null, 'p1:3'), false);
  assert.equal(shouldKeepHoverForSameWord(null, null), false);
});

test('Environment Detector: keeps portrait phone classification when virtual keyboard shrinks viewport height', () => {
  const portraitWithKeyboard = detectEnvironmentFromSignals({
    width: 390,
    height: 330,
    dpr: 3,
    coarsePointer: true,
    finePointer: false,
    canHover: false,
    maxTouchPoints: 5,
    orientationType: 'portrait-primary',
    isKeyboardOpen: true,
    keyboardInsetPx: 320,
    userAgent:
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36',
  });

  assert.equal(portraitWithKeyboard.device, 'phone');
  assert.equal(portraitWithKeyboard.orientation, 'portrait');
  assert.equal(portraitWithKeyboard.layout.isCompactLandscape, false);
  assert.equal(portraitWithKeyboard.layout.chromeMode, 'phone');
  assert.equal(portraitWithKeyboard.isKeyboardOpen, true);
  assert.equal(portraitWithKeyboard.keyboardInsetPx, 320);
});

test('Mobile Reader Utils: popover bounds clamping, page scrubbing, tap immersion, and sheet swipe thresholds', async () => {
  const {
    computePopoverBounds,
    computeScrubTargetPage,
    shouldToggleImmersiveOnTap,
    shouldDismissSheetSwipe,
  } = await import('../src/services/mobileReaderUtils.ts');

  // 1. Popover near top edge flips below and clamps horizontally inside safe margins
  const nearTop = computePopoverBounds({
    anchorRect: { top: 48, left: 4, bottom: 72, right: 64 },
    viewportWidth: 360,
    viewportHeight: 780,
    popWidth: 260,
    estimatedPopHeight: 170,
    safeTopPx: 24,
    safeBottomPx: 20,
    safeLeftPx: 8,
    safeRightPx: 8,
    headerClearancePx: 54,
    footerClearancePx: 64,
    isFocusDimmed: false,
  });
  assert.equal(nearTop.useAboveTransform, false);
  assert.ok(nearTop.left >= 20, 'Respects left safe area + 12px margin');
  assert.ok(nearTop.top >= 78, 'Respects safeTop + headerClearancePx');

  // 2. Popover respects reduced visualViewport height when soft keyboard is visible
  const withKeyboard = computePopoverBounds({
    anchorRect: { top: 310, left: 140, bottom: 334, right: 240 },
    viewportWidth: 390,
    viewportHeight: 844,
    visualViewportHeight: 440,
    popWidth: 260,
    estimatedPopHeight: 160,
    safeTopPx: 24,
    safeBottomPx: 0,
    safeLeftPx: 0,
    safeRightPx: 0,
    headerClearancePx: 54,
    footerClearancePx: 24,
    isFocusDimmed: false,
  });
  assert.equal(withKeyboard.useAboveTransform, true);
  assert.ok(withKeyboard.top <= 416);

  // 3. Scrub fraction clamps cleanly between 1 and pageCount
  assert.equal(computeScrubTargetPage(-0.2, 20), 1);
  assert.equal(computeScrubTargetPage(0, 20), 1);
  assert.equal(computeScrubTargetPage(0.5, 11), 6);
  assert.equal(computeScrubTargetPage(1.4, 20), 20);
  assert.equal(computeScrubTargetPage(Number.NaN, 12), 1);
  assert.equal(computeScrubTargetPage(0.5, 1), 1);

  // 4. Tap-to-toggle immersive chrome guards
  assert.equal(
    shouldToggleImmersiveOnTap({
      touchCount: 1,
      deltaX: 2,
      deltaY: -3,
      elapsedMs: 110,
      nowMs: 2000,
      lastPinchEndMs: 1000,
      lastSelectionMs: 1000,
      hasActiveSelection: false,
      isInteractiveTarget: false,
      hasOpenReaderOverlay: false,
    }),
    true
  );
  assert.equal(
    shouldToggleImmersiveOnTap({
      touchCount: 1,
      deltaX: 2,
      deltaY: 2,
      elapsedMs: 110,
      nowMs: 2000,
      lastPinchEndMs: 1900,
      lastSelectionMs: 1000,
      hasActiveSelection: false,
      isInteractiveTarget: false,
      hasOpenReaderOverlay: false,
    }),
    false
  );
  assert.equal(
    shouldToggleImmersiveOnTap({
      touchCount: 1,
      deltaX: 22,
      deltaY: 2,
      elapsedMs: 110,
      nowMs: 2000,
      lastPinchEndMs: 1000,
      lastSelectionMs: 1000,
      hasActiveSelection: false,
      isInteractiveTarget: false,
      hasOpenReaderOverlay: false,
    }),
    false
  );
  assert.equal(
    shouldToggleImmersiveOnTap({
      touchCount: 1,
      deltaX: 1,
      deltaY: 1,
      elapsedMs: 110,
      nowMs: 2000,
      lastPinchEndMs: 1000,
      lastSelectionMs: 1000,
      hasActiveSelection: true,
      isInteractiveTarget: false,
      hasOpenReaderOverlay: false,
    }),
    false
  );
  assert.equal(
    shouldToggleImmersiveOnTap({
      touchCount: 1,
      deltaX: 1,
      deltaY: 1,
      elapsedMs: 110,
      nowMs: 2000,
      lastPinchEndMs: 1000,
      lastSelectionMs: 1000,
      hasActiveSelection: false,
      isInteractiveTarget: true,
      hasOpenReaderOverlay: false,
    }),
    false
  );

  // 5. Sheet swipe-to-dismiss thresholds
  assert.equal(shouldDismissSheetSwipe(-20, 1.0), false);
  assert.equal(shouldDismissSheetSwipe(40, 0.1), false);
  assert.equal(shouldDismissSheetSwipe(72, 0.05), true);
  assert.equal(shouldDismissSheetSwipe(36, 0.55), true);
});

test('App Updater: version comparison, release highlight extraction, asset selection, throttling, and skip check', async () => {
  const {
    parseVersionTuple,
    compareVersions,
    isNewerVersion,
    extractReleaseHighlights,
    selectReleaseAssetsForPlatform,
    shouldAutoCheckForUpdates,
    isVersionSkipped,
    UPDATE_CHECK_INTERVAL_MS,
  } = await import('../src/services/appUpdater.ts');

  // 1. Version parsing & comparison (including mixed precision & prefixes)
  assert.deepEqual(parseVersionTuple('v1.13.0'), [1, 13]);
  assert.deepEqual(parseVersionTuple('Lector v1.14.2'), [1, 14, 2]);
  assert.equal(compareVersions('1.13', '1.13.0'), 0);
  assert.equal(compareVersions('v1.14', '1.13.0'), 1);
  assert.equal(compareVersions('1.12.9', '1.13.0'), -1);
  assert.equal(compareVersions('1.13.1', '1.13'), 1);
  assert.equal(isNewerVersion('v1.14', '1.13.0'), true);
  assert.equal(isNewerVersion('v1.13', '1.13.0'), false);
  assert.equal(isNewerVersion('v1.12', '1.13.0'), false);

  // 2. Release highlights strip markdown and omit Downloads by Platform
  const sampleBody = `## Lector v1.14 — What's new

### What's New
- **Faster PDF Search:** Improved \`search\` ranking for long papers.
- **Better Touch Zoom:** Smoother pinch gestures on tablets.
- **Bug Fix:** Resolved [crash](https://example.com) on reopen.
- Fourth item should be omitted when maxItems is 3.

### Downloads by Platform
- **Android:** \`Lector-v1.14-android.apk\`
- **Windows:** \`Lector-v1.14-win-setup.exe\`
`;
  const highlights = extractReleaseHighlights(sampleBody, 3);
  assert.equal(highlights.length, 3);
  assert.equal(
    highlights[0],
    'Faster PDF Search: Improved search ranking for long papers.'
  );
  assert.equal(
    highlights[1],
    'Better Touch Zoom: Smoother pinch gestures on tablets.'
  );
  assert.equal(
    highlights[2],
    'Bug Fix: Resolved crash on reopen.'
  );

  // 3. Asset selection per platform (ignoring insecure http URLs)
  const sampleAssets = [
    {
      name: 'Lector-v1.14-android.apk',
      browser_download_url: 'https://github.com/org/repo/releases/download/v1.14/Lector-v1.14-android.apk',
    },
    {
      name: 'Lector-v1.14-win-setup.exe',
      browser_download_url: 'https://github.com/org/repo/releases/download/v1.14/Lector-v1.14-win-setup.exe',
    },
    {
      name: 'Lector-v1.14-win-portable.exe',
      browser_download_url: 'https://github.com/org/repo/releases/download/v1.14/Lector-v1.14-win-portable.exe',
    },
    {
      name: 'Lector-v1.14-linux.AppImage',
      browser_download_url: 'https://github.com/org/repo/releases/download/v1.14/Lector-v1.14-linux.AppImage',
    },
    {
      name: 'Lector-v1.14-linux.deb',
      browser_download_url: 'https://github.com/org/repo/releases/download/v1.14/Lector-v1.14-linux.deb',
    },
  ];

  const androidAssets = selectReleaseAssetsForPlatform(sampleAssets, 'android');
  assert.equal(androidAssets.primary?.name, 'Lector-v1.14-android.apk');
  assert.equal(androidAssets.alternate, undefined);

  const winAssets = selectReleaseAssetsForPlatform(sampleAssets, 'windows');
  assert.equal(winAssets.primary?.name, 'Lector-v1.14-win-setup.exe');
  assert.equal(winAssets.alternate?.name, 'Lector-v1.14-win-portable.exe');

  const linuxAssets = selectReleaseAssetsForPlatform(sampleAssets, 'linux');
  assert.equal(linuxAssets.primary?.name, 'Lector-v1.14-linux.AppImage');
  assert.equal(linuxAssets.alternate?.name, 'Lector-v1.14-linux.deb');

  const webAssets = selectReleaseAssetsForPlatform(sampleAssets, 'web');
  assert.equal(webAssets.primary, undefined);
  assert.equal(webAssets.alternate, undefined);

  // Rejects non-HTTPS asset URLs
  assert.equal(
    selectReleaseAssetsForPlatform(
      [{ name: 'bad.apk', browser_download_url: 'http://example.com/bad.apk' }],
      'android'
    ).primary,
    undefined
  );

  // 4. Throttling & skip-version matching
  const now = 1_700_000_000_000;
  assert.equal(shouldAutoCheckForUpdates(null, now), true);
  assert.equal(
    shouldAutoCheckForUpdates(now - UPDATE_CHECK_INTERVAL_MS + 1000, now),
    false
  );
  assert.equal(
    shouldAutoCheckForUpdates(now - UPDATE_CHECK_INTERVAL_MS, now),
    true
  );
  assert.equal(shouldAutoCheckForUpdates(now + 10_000, now), true);

  assert.equal(isVersionSkipped('1.14', '1.14.0'), true);
  assert.equal(isVersionSkipped('1.15', '1.14.0'), false);
  assert.equal(isVersionSkipped('1.14', null), false);
});

test('Zoom Reflow Policy: defaults phones to adaptive wrap, preserves desktop/tablet PDF view, and prevents horizontal overflow across 50%-250% zoom', () => {
  // 1. Extractable text detection ignores page numbers & scanned placeholder text
  assert.equal(
    pageHasExtractableText([
      { text: '12', isPageNumber: true },
      { text: '   ' },
    ]),
    false
  );
  assert.equal(
    pageHasExtractableText([
      {
        text: 'This PDF page contains a scanned image or figure without an embedded text layer.',
      },
    ]),
    false
  );
  assert.equal(
    pageHasExtractableText([
      {
        text: 'Hemoglobin binds oxygen cooperatively across its four subunits.',
      },
    ]),
    true
  );

  // 2. Auto view-mode defaults: phone -> reflow, tablet/desktop -> original PDF, scanned -> original everywhere
  assert.equal(
    resolveEffectivePageViewMode({
      device: 'phone',
      preferredMode: 'auto',
      hasExactLayout: true,
      hasExtractableText: true,
    }),
    'reflow'
  );
  assert.equal(
    resolveEffectivePageViewMode({
      device: 'tablet',
      preferredMode: 'auto',
      hasExactLayout: true,
      hasExtractableText: true,
    }),
    'original'
  );
  assert.equal(
    resolveEffectivePageViewMode({
      device: 'desktop',
      preferredMode: 'auto',
      hasExactLayout: true,
      hasExtractableText: true,
    }),
    'original'
  );
  assert.equal(
    resolveEffectivePageViewMode({
      device: 'phone',
      preferredMode: 'reflow',
      hasExactLayout: true,
      hasExtractableText: false,
      isScannedOrDiagramPage: true,
    }),
    'original'
  );
  assert.equal(
    resolveEffectivePageViewMode({
      device: 'desktop',
      preferredMode: 'reflow',
      hasExactLayout: true,
      hasExtractableText: true,
    }),
    'reflow'
  );
  assert.equal(
    resolveEffectivePageViewMode({
      device: 'phone',
      preferredMode: 'original',
      hasExactLayout: true,
      hasExtractableText: true,
    }),
    'original'
  );
  assert.equal(
    resolveEffectivePageViewMode({
      device: 'desktop',
      preferredMode: 'original',
      hasExactLayout: false,
      hasExtractableText: true,
    }),
    'reflow'
  );

  // 3. Phone portrait (S25 Ultra 412px): edge-to-edge full width, tapering padding & lineHeight, zero overflow
  const zooms = [75, 100, 150, 200, 250];
  const s25At100 = computeAdaptiveReflowStyle({
    device: 'phone',
    isLandscape: false,
    availableWidthPx: 412,
    baseColumnWidthPx: 404,
    baseFontPx: 16,
    zoom: 100,
  });
  const s25At200 = computeAdaptiveReflowStyle({
    device: 'phone',
    isLandscape: false,
    availableWidthPx: 412,
    baseColumnWidthPx: 404,
    baseFontPx: 16,
    zoom: 200,
  });
  assert.equal(s25At100.isEdgeToEdge, true);
  assert.equal(s25At100.maxWidthPx, 412);
  assert.equal(s25At100.fontSizePx, 16);
  assert.equal(s25At200.fontSizePx, 32);
  assert.ok(s25At200.paddingInlinePx < s25At100.paddingInlinePx);
  assert.ok(s25At200.lineHeight < s25At100.lineHeight);
  for (const z of zooms) {
    const s = computeAdaptiveReflowStyle({
      device: 'phone',
      isLandscape: false,
      availableWidthPx: 412,
      baseColumnWidthPx: 404,
      baseFontPx: 16,
      zoom: z,
    });
    assert.ok(s.maxWidthPx <= 412);
    assert.equal(s.allowHorizontalOverflow, false);
  }

  // 4. Phone landscape (S25 Ultra 915px): centered measure, never overflows
  for (const z of zooms) {
    const s = computeAdaptiveReflowStyle({
      device: 'phone',
      isLandscape: true,
      availableWidthPx: 903,
      baseColumnWidthPx: 680,
      baseFontPx: 14.5,
      zoom: z,
    });
    assert.equal(s.isEdgeToEdge, false);
    assert.ok(s.maxWidthPx <= 720 && s.maxWidthPx <= 903);
    assert.equal(s.allowHorizontalOverflow, false);
  }

  // 5. Desktop (1440px) & Tablet (820px): gentle 0.35x column growth, strictly capped at availableWidthPx
  const desk100 = computeAdaptiveReflowStyle({
    device: 'desktop',
    isLandscape: true,
    availableWidthPx: 1392,
    baseColumnWidthPx: 700,
    baseFontPx: 16,
    zoom: 100,
  });
  const desk200 = computeAdaptiveReflowStyle({
    device: 'desktop',
    isLandscape: true,
    availableWidthPx: 1392,
    baseColumnWidthPx: 700,
    baseFontPx: 16,
    zoom: 200,
  });
  assert.equal(desk100.maxWidthPx, 700);
  assert.equal(desk200.maxWidthPx, Math.round(700 * 1.35));
  assert.ok(desk200.maxWidthPx < 1392);
  for (const z of zooms) {
    const tab = computeAdaptiveReflowStyle({
      device: 'tablet',
      isLandscape: false,
      availableWidthPx: 784,
      baseColumnWidthPx: 737,
      baseFontPx: 15.5,
      zoom: z,
    });
    assert.ok(tab.maxWidthPx <= 784);
    assert.equal(tab.allowHorizontalOverflow, false);
  }
});

test('Fluid Zoom Reflow Helpers: emits exact CSS vars and steps monotonically at identical speed across 60Hz/120Hz', () => {
  // 1. Edge-to-edge phone portrait emits 100% max-width CSS variable
  const s25Style = computeAdaptiveReflowStyle({
    device: 'phone',
    isLandscape: false,
    availableWidthPx: 412,
    baseColumnWidthPx: 404,
    baseFontPx: 16,
    zoom: 100,
  });
  const s25Vars = buildReflowCssVars(s25Style);
  assert.deepEqual(s25Vars, {
    '--lector-reflow-font': `${s25Style.fontSizePx}px`,
    '--lector-reflow-lh': `${s25Style.lineHeight}`,
    '--lector-reflow-pad-x': `${s25Style.paddingInlinePx}px`,
    '--lector-reflow-pad-y': `${s25Style.paddingBlockPx}px`,
    '--lector-reflow-max-w': '100%',
  });
  assert.equal(s25Vars['--lector-reflow-font'], '16px');
  assert.equal(s25Vars['--lector-reflow-max-w'], '100%');

  // 2. Desktop emits explicit pixel max-width CSS variable
  const deskVars = buildReflowCssVars(
    computeAdaptiveReflowStyle({
      device: 'desktop',
      isLandscape: true,
      availableWidthPx: 1392,
      baseColumnWidthPx: 700,
      baseFontPx: 16,
      zoom: 100,
    })
  );
  assert.equal(deskVars['--lector-reflow-max-w'], '700px');
  assert.equal(deskVars['--lector-reflow-font'], '16px');

  // 3. Frame-rate independence: two 8.333ms (120Hz) steps match one 16.667ms (60Hz) step
  const hz60 = stepFluidZoom(100, 200, 16.667);
  const hz120a = stepFluidZoom(100, 200, 8.3335);
  const hz120b = stepFluidZoom(hz120a.nextZoom, 200, 8.3335);
  assert.equal(hz60.settled, false);
  assert.ok(
    Math.abs(hz120b.nextZoom - hz60.nextZoom) < 0.1,
    `Expected 120Hz (${hz120b.nextZoom}) to match 60Hz (${hz60.nextZoom})`
  );

  // 4. Monotonic convergence without overshoot (zoom in & zoom out)
  let up = 100;
  let upSettled = false;
  for (let i = 0; i < 60; i++) {
    const res = stepFluidZoom(up, 200, 16.667);
    assert.ok(res.nextZoom >= up && res.nextZoom <= 200);
    up = res.nextZoom;
    if (res.settled) {
      upSettled = true;
      break;
    }
  }
  assert.equal(upSettled, true);
  assert.equal(up, 200);

  let down = 200;
  let downSettled = false;
  for (let i = 0; i < 60; i++) {
    const res = stepFluidZoom(down, 100, 16.667);
    assert.ok(res.nextZoom <= down && res.nextZoom >= 100);
    down = res.nextZoom;
    if (res.settled) {
      downSettled = true;
      break;
    }
  }
  assert.equal(downSettled, true);
  assert.equal(down, 100);

  // 5. Out-of-range targets are clamped and settled immediately when already at target
  assert.deepEqual(stepFluidZoom(250, 999, 16.667), {
    nextZoom: 250,
    settled: true,
  });
  assert.deepEqual(stepFluidZoom(50, 10, 16.667), {
    nextZoom: 50,
    settled: true,
  });
});

test('v1.22 Hover Root Cause: per-event hover acceptance, legacy mouse fallback, tablet hybrid detection, Electron header sanitization, and text-JSON lookup parsing', async () => {
  const now = 10_000;

  // Pointer events: mouse, pen, and empty pointerType accepted; touch rejected; hoverEnabled=false blocks all
  assert.equal(shouldAcceptHoverEvent({ kind: 'pointer', pointerType: 'mouse', nowMs: now }), true);
  assert.equal(shouldAcceptHoverEvent({ kind: 'pointer', pointerType: 'pen', nowMs: now }), true);
  assert.equal(shouldAcceptHoverEvent({ kind: 'pointer', pointerType: '', nowMs: now }), true);
  assert.equal(shouldAcceptHoverEvent({ kind: 'pointer', pointerType: 'touch', nowMs: now }), false);
  assert.equal(
    shouldAcceptHoverEvent({ kind: 'pointer', pointerType: 'mouse', hoverEnabled: false, nowMs: now }),
    false
  );
  assert.equal(
    shouldAcceptHoverEvent({ kind: 'pointer', pointerType: 'mouse', buttons: 1, nowMs: now }),
    false
  );

  // Legacy mouse fallback: accepted outside touch-compat window and after 40ms pointer dedupe
  assert.equal(
    shouldAcceptHoverEvent({
      kind: 'mouse',
      nowMs: now,
      lastTouchMs: now - TOUCH_MOUSE_COMPAT_SUPPRESSION_MS - 50,
      lastPointerHoverMs: now - 100,
    }),
    true
  );
  // Suppressed right after touch (synthetic compatibility mousemove)
  assert.equal(
    shouldAcceptHoverEvent({
      kind: 'mouse',
      nowMs: now,
      lastTouchMs: now - 120,
      lastPointerHoverMs: 0,
    }),
    false
  );
  // Deduped when a pointer hover event fired within 40ms
  assert.equal(
    shouldAcceptHoverEvent({
      kind: 'mouse',
      nowMs: now,
      lastTouchMs: 0,
      lastPointerHoverMs: now - 10,
    }),
    false
  );

  // Tablet with mouse attached (coarse primary pointer + anyFinePointer) classifies as hybrid, not touch-only
  const tabletWithMouse = detectEnvironmentFromSignals({
    width: 1480,
    height: 924,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36',
    maxTouchPoints: 5,
    coarsePointer: true,
    finePointer: false,
    anyFinePointer: true,
    anyCoarsePointer: true,
    canHover: false,
    isNativeCapacitor: true,
    capacitorPlatform: 'android',
    isDesktopApp: false,
    isStandalonePwa: false,
  });
  assert.equal(tabletWithMouse.device, 'tablet');
  assert.equal(tabletWithMouse.inputMode, 'hybrid');

  // Electron proxy helpers strip encoding/hop-by-hop headers and enforce allowlist
  const require = createRequire(import.meta.url);
  const { sanitizeProxyResponseHeaders, isAllowedDictionaryProxyUrl } = require(
    path.resolve(process.cwd(), 'desktop/protocolUtils.cjs')
  );
  const cleaned = sanitizeProxyResponseHeaders({
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Encoding': 'br',
    'Content-Length': '512',
    'Transfer-Encoding': 'chunked',
    Connection: 'keep-alive',
    'Keep-Alive': 'timeout=5',
    'Cache-Control': 'no-store',
  });
  assert.equal(cleaned.get('content-type'), 'application/json; charset=utf-8');
  assert.equal(cleaned.get('cache-control'), 'no-store');
  assert.equal(cleaned.get('content-encoding'), null);
  assert.equal(cleaned.get('content-length'), null);
  assert.equal(cleaned.get('transfer-encoding'), null);
  assert.equal(cleaned.get('connection'), null);
  assert.equal(cleaned.get('keep-alive'), null);

  assert.equal(
    isAllowedDictionaryProxyUrl('https://api.dictionaryapi.dev/api/v2/entries/en/test'),
    true
  );
  assert.equal(
    isAllowedDictionaryProxyUrl('https://en.wikipedia.org/api/rest_v1/page/summary/Test'),
    true
  );
  assert.equal(isAllowedDictionaryProxyUrl('http://127.0.0.1:8080/secret'), false);
  assert.equal(isAllowedDictionaryProxyUrl('https://evil.example.com/steal'), false);
  assert.equal(isAllowedDictionaryProxyUrl('not-a-url'), false);

  // resolveWordExplanation handles responses where .text() returns valid JSON (even if .json() fails)
  const mockFetch = (async (url: string | URL | Request) => {
    const u = String(url);
    if (u.includes('dictionaryapi.dev')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify([
            {
              word: 'zephyr',
              phonetic: '/ˈzɛf.ər/',
              meanings: [
                {
                  partOfSpeech: 'noun',
                  definitions: [{ definition: 'A soft, gentle breeze.' }],
                },
              ],
            },
          ]),
        json: async () => {
          throw new Error('json() should not be required');
        },
      } as unknown as Response;
    }
    return {
      ok: false,
      status: 404,
      text: async () => '{}',
      json: async () => ({}),
    } as unknown as Response;
  }) as typeof fetch;
  const resolved = await resolveWordExplanation(
    { word: 'zephyr', preferredLanguage: 'en' },
    { fetchImpl: mockFetch }
  );
  assert.ok(resolved);
  assert.equal(resolved.explanation.word, 'zephyr');
  assert.match(resolved.explanation.meaning, /gentle breeze/i);
});

test('v1.22 Extended Zoom: 400% max on tablet/desktop in Wrap mode, 250% unchanged on phone', () => {
  assert.equal(getMaxZoomForDevice('phone'), 250);
  assert.equal(getMaxZoomForDevice('tablet'), 400);
  assert.equal(getMaxZoomForDevice('desktop'), 400);

  assert.equal(getZoomSnapTargets(250).at(-1), 250);
  assert.equal(getZoomSnapTargets(400).at(-1), 400);
  assert.equal(getZoomStepPresets(400).at(-1), 400);

  assert.equal(stepZoomLevel(250, 1, 250), 250);
  assert.ok(stepZoomLevel(250, 1, 400) > 250);
  assert.equal(stepZoomLevel(400, 1, 400), 400);
  assert.equal(snapZoomLevel(398, 400), 400);
  assert.equal(computePinchZoomTarget(200, 100, 260, 400), 400);
  assert.equal(computePinchZoomTarget(200, 100, 260, 250), 250);
  assert.deepEqual(stepFluidZoom(400, 500, 16.667, 18, 400), {
    nextZoom: 400,
    settled: true,
  });

  // Tablet at 300% and 400% stays strictly within viewport width with larger readable font
  const tablet100 = computeAdaptiveReflowStyle({
    device: 'tablet',
    isLandscape: true,
    availableWidthPx: 1400,
    baseColumnWidthPx: 860,
    baseFontPx: 16,
    zoom: 100,
  });
  const tablet300 = computeAdaptiveReflowStyle({
    device: 'tablet',
    isLandscape: true,
    availableWidthPx: 1400,
    baseColumnWidthPx: 860,
    baseFontPx: 16,
    zoom: 300,
  });
  const tablet400 = computeAdaptiveReflowStyle({
    device: 'tablet',
    isLandscape: true,
    availableWidthPx: 1400,
    baseColumnWidthPx: 860,
    baseFontPx: 16,
    zoom: 400,
  });
  assert.ok(tablet300.maxWidthPx <= 1400);
  assert.ok(tablet400.maxWidthPx <= 1400);
  assert.ok(tablet300.fontSizePx > tablet100.fontSizePx);
  assert.ok(tablet400.fontSizePx > tablet300.fontSizePx);

  // User line spacing multiplier adjusts line-height cleanly
  const relaxedTablet = computeAdaptiveReflowStyle({
    device: 'tablet',
    isLandscape: true,
    availableWidthPx: 1400,
    baseColumnWidthPx: 860,
    baseFontPx: 16,
    zoom: 125,
    lineSpacingMultiplier: getLineSpacingMultiplier('relaxed'),
  });
  const compactTablet = computeAdaptiveReflowStyle({
    device: 'tablet',
    isLandscape: true,
    availableWidthPx: 1400,
    baseColumnWidthPx: 860,
    baseFontPx: 16,
    zoom: 125,
    lineSpacingMultiplier: getLineSpacingMultiplier('compact'),
  });
  assert.ok(relaxedTablet.lineHeight > compactTablet.lineHeight);
  assert.ok(buildReflowCssVars(tablet400)['--lector-reflow-font'].endsWith('px'));
});

test('v1.22 User Settings: sanitization bounds and line spacing multipliers', () => {
  assert.deepEqual(sanitizeUserSettings(null), DEFAULT_USER_SETTINGS);
  const clamped = sanitizeUserSettings({
    reflowFontSizePx: 99,
    reflowLineSpacing: 'invalid',
    defaultSpeed: 9.9,
    autoScrollWhileReading: false,
    hoverLookupEnabled: false,
    hoverDelayMs: 50,
    touchHoldDelayMs: 9999,
    showBootAnimation: false,
  });
  assert.equal(clamped.reflowFontSizePx, 24);
  assert.equal(clamped.reflowLineSpacing, 'normal');
  assert.equal(clamped.defaultSpeed, 2.0);
  assert.equal(clamped.autoScrollWhileReading, false);
  assert.equal(clamped.hoverLookupEnabled, false);
  assert.equal(clamped.hoverDelayMs, 300);
  assert.equal(clamped.touchHoldDelayMs, 2000);
  assert.equal(clamped.showBootAnimation, false);

  assert.ok(getLineSpacingMultiplier('compact') < getLineSpacingMultiplier('normal'));
  assert.ok(getLineSpacingMultiplier('normal') < getLineSpacingMultiplier('relaxed'));
});

test('v1.22 Study Words: workspace bundle v1/v2 backwards compat, word sanitization, CSV escaping, and Markdown export', () => {
  const sampleDoc = TEST_FIXTURE_DOCUMENTS[0];
  const sampleWord: SavedWordEntry = {
    id: 'word-doc-fixture-physio-affinitet',
    documentId: sampleDoc.id,
    word: 'affinitet',
    lemma: 'affinitet',
    language: 'sv',
    partOfSpeech: 'substantiv',
    meaning: 'Benägenhet, "kemisk" dragning',
    translationEquivalent: 'affinity',
    pageNumber: 1,
    paragraphId: 'p1-2',
    wordIdx: 8,
    sentenceContext: 'Hemoglobinets affinitet för syre.',
    lookedUpAt: '2026-12-27T12:00:00.000Z',
  };

  // v1/v2 bundle without words stays valid (words omitted as undefined)
  const legacyValidated = validateWorkspaceBundle({
    version: 2,
    exportedAt: '2026-12-27T12:00:00.000Z',
    documents: [sampleDoc],
    highlights: [],
  });
  assert.equal(legacyValidated.words, undefined);

  // v3 bundle preserves valid words and drops malformed entries
  const v3Validated = validateWorkspaceBundle({
    version: 3,
    exportedAt: '2026-12-27T12:00:00.000Z',
    documents: [sampleDoc],
    highlights: [],
    words: [sampleWord, { broken: true }],
  });
  assert.ok(v3Validated.words);
  assert.equal(v3Validated.words.length, 1);
  assert.equal(v3Validated.words[0].word, 'affinitet');

  // CSV escapes quotes and commas according to RFC 4180
  const csv = buildVocabularyCsv(sampleDoc, [sampleWord]);
  assert.ok(csv.includes('Word,Language,Part of Speech,Translation,Definition,Page,Context'));
  assert.ok(csv.includes('"Benägenhet, ""kemisk"" dragning"'));

  // Markdown export includes title, word, translation, and page reference
  const md = buildVocabularyMarkdown(sampleDoc, [sampleWord]);
  assert.match(md, /affinitet/);
  assert.match(md, /affinity/);
  assert.match(md, /p\. 1/);
});

test('v1.22 Boot Splash Controller: cold start duration, slow load wait, skip before/after ready, reduced motion, and disabled setting', () => {
  type FakeTimer = { id: ReturnType<typeof setTimeout>; fn: () => void; ms: number };
  const makeScheduler = () => {
    let nextId = 1;
    const timers: FakeTimer[] = [];
    return {
      timers,
      setTimer: (fn: () => void, ms: number) => {
        const id = nextId++ as unknown as ReturnType<typeof setTimeout>;
        timers.push({ id, fn, ms });
        return id;
      },
      clearTimer: (id: ReturnType<typeof setTimeout>) => {
        const idx = timers.findIndex((t) => t.id === id);
        if (idx >= 0) timers.splice(idx, 1);
      },
    };
  };

  // 1. Normal cold start: waits for BOTH animation timer and appReady
  const s1 = makeScheduler();
  const dismissed1: boolean[] = [];
  let waiting1 = 0;
  const c1 = createBootSplashController({
    setTimer: s1.setTimer,
    clearTimer: s1.clearTimer,
    onWaiting: () => {
      waiting1 += 1;
    },
    onDismiss: (fast) => dismissed1.push(fast),
  });
  assert.equal(s1.timers[0]?.ms, BOOT_ANIMATION_DURATION_MS);
  c1.notifyAppReady();
  assert.equal(dismissed1.length, 0);
  s1.timers[0].fn();
  assert.deepEqual(dismissed1, [false]);
  assert.equal(waiting1, 0);
  // Never replays or double-dismisses
  c1.notifyAppReady();
  c1.requestSkip();
  assert.deepEqual(dismissed1, [false]);

  // 2. Slow loading: animation finishes first -> waits gracefully until appReady
  const s2 = makeScheduler();
  const dismissed2: boolean[] = [];
  let waiting2 = 0;
  const c2 = createBootSplashController({
    setTimer: s2.setTimer,
    clearTimer: s2.clearTimer,
    onWaiting: () => {
      waiting2 += 1;
    },
    onDismiss: (fast) => dismissed2.push(fast),
  });
  s2.timers[0].fn();
  assert.equal(waiting2, 1);
  assert.equal(dismissed2.length, 0);
  c2.notifyAppReady();
  assert.deepEqual(dismissed2, [false]);

  // 3. Tap to skip before appReady queues skip and dismisses fast once ready (no wrong-doc flash)
  const s3 = makeScheduler();
  const dismissed3: boolean[] = [];
  const c3 = createBootSplashController({
    setTimer: s3.setTimer,
    clearTimer: s3.clearTimer,
    onDismiss: (fast) => dismissed3.push(fast),
  });
  c3.requestSkip();
  assert.equal(dismissed3.length, 0);
  c3.notifyAppReady();
  assert.deepEqual(dismissed3, [true]);

  // 4. Reduced motion & disabled setting dismiss fast immediately upon appReady
  const dismissed4: boolean[] = [];
  const c4 = createBootSplashController({
    reducedMotion: true,
    onDismiss: (fast) => dismissed4.push(fast),
  });
  c4.notifyAppReady();
  assert.deepEqual(dismissed4, [true]);

  const dismissed5: boolean[] = [];
  const c5 = createBootSplashController({
    animationEnabled: false,
    onDismiss: (fast) => dismissed5.push(fast),
  });
  c5.notifyAppReady();
  assert.deepEqual(dismissed5, [true]);
});

test('v1.23 Native Hover Bridge: coordinate conversion, real-vs-native de-dupe, touch suppression, WebView version parsing, and inputDiagnosticsEnabled setting', () => {
  // 1. Coordinate conversion: screen-raw minus WebView offset divided by density
  assert.deepEqual(
    convertNativeHoverCoordsToCss({
      rawX: 560,
      rawY: 460,
      viewOffsetX: 40,
      viewOffsetY: 60,
      density: 2.0,
    }),
    { x: 260, y: 200 }
  );
  // Galaxy Tab S9 Ultra style fractional density (2.625)
  const tabPoint = convertNativeHoverCoordsToCss({
    rawX: 1050,
    rawY: 787.5,
    viewOffsetX: 0,
    viewOffsetY: 0,
    density: 2.625,
  });
  assert.ok(tabPoint);
  assert.equal(tabPoint.x, 400);
  assert.equal(tabPoint.y, 300);

  // View-local coordinates with density 3.0
  assert.deepEqual(
    convertNativeHoverCoordsToCss({
      rawX: 900,
      rawY: 300,
      density: 3.0,
    }),
    { x: 300, y: 100 }
  );

  // Zero / negative / NaN density safely falls back to 1
  assert.deepEqual(
    convertNativeHoverCoordsToCss({ rawX: 120, rawY: 240, density: 0 }),
    { x: 120, y: 240 }
  );
  assert.deepEqual(
    convertNativeHoverCoordsToCss({ rawX: 120, rawY: 240, density: -2 }),
    { x: 120, y: 240 }
  );
  assert.deepEqual(
    convertNativeHoverCoordsToCss({ rawX: 120, rawY: 240, density: Number.NaN }),
    { x: 120, y: 240 }
  );

  // Non-finite coordinates return null
  assert.equal(
    convertNativeHoverCoordsToCss({ rawX: Number.NaN, rawY: 100, density: 2 }),
    null
  );
  assert.equal(
    convertNativeHoverCoordsToCss({ rawX: 100, rawY: Number.POSITIVE_INFINITY, density: 2 }),
    null
  );
  assert.equal(
    convertNativeHoverCoordsToCss({ rawX: 100, rawY: 100, viewOffsetX: Number.NaN, density: 2 }),
    null
  );

  // 2. Real-vs-native hover de-dupe & touch suppression
  const now = 50_000;
  assert.equal(
    shouldAcceptNativeHoverEvent({ action: 'enter', hoverEnabled: true, nowMs: now }),
    true
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({ action: 'move', hoverEnabled: true, nowMs: now }),
    true
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({ action: 'exit', hoverEnabled: true, nowMs: now }),
    true
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({ action: 'move', hoverEnabled: false, nowMs: now }),
    false
  );

  // Suppressed for 100ms after a real mouse pointermove event
  assert.equal(NATIVE_HOVER_REAL_POINTER_SUPPRESSION_MS, 100);
  assert.equal(
    shouldAcceptNativeHoverEvent({
      action: 'move',
      hoverEnabled: true,
      nowMs: now,
      lastRealMousePointerMs: now,
    }),
    false
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({
      action: 'move',
      hoverEnabled: true,
      nowMs: now,
      lastRealMousePointerMs: now - 50,
    }),
    false
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({
      action: 'move',
      hoverEnabled: true,
      nowMs: now,
      lastRealMousePointerMs: now - 99,
    }),
    false
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({
      action: 'move',
      hoverEnabled: true,
      nowMs: now,
      lastRealMousePointerMs: now - 100,
    }),
    true
  );

  // Suppressed for 650ms after any touch event
  assert.equal(
    shouldAcceptNativeHoverEvent({
      action: 'enter',
      hoverEnabled: true,
      nowMs: now,
      lastTouchMs: now - 100,
    }),
    false
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({
      action: 'move',
      hoverEnabled: true,
      nowMs: now,
      lastTouchMs: now - (TOUCH_MOUSE_COMPAT_SUPPRESSION_MS - 1),
    }),
    false
  );
  assert.equal(
    shouldAcceptNativeHoverEvent({
      action: 'move',
      hoverEnabled: true,
      nowMs: now,
      lastTouchMs: now - TOUCH_MOUSE_COMPAT_SUPPRESSION_MS,
    }),
    true
  );

  // 3. Native events forwarded as kind='pointer', pointerType='mouse', buttons=0 are never
  // blocked by legacy mouse rules or the 40ms pointer de-dupe in shouldAcceptHoverEvent.
  assert.equal(
    shouldAcceptHoverEvent({
      kind: 'pointer',
      pointerType: 'mouse',
      buttons: 0,
      hoverEnabled: true,
      nowMs: now,
      lastPointerHoverMs: now - 5,
      lastTouchMs: now - 100,
    }),
    true
  );

  // 4. WebView version parser
  assert.equal(
    parseWebViewVersion(
      'Mozilla/5.0 (Linux; Android 14; SM-X910 Build/UP1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.6778.200 Safari/537.36'
    ),
    'wv Chrome/131.0.6778.200'
  );
  assert.equal(
    parseWebViewVersion(
      'Mozilla/5.0 (Linux; Android 14; SM-X910) AppleWebKit/537.36 Chrome/131.0.6778.200 Safari/537.36'
    ),
    'Chrome/131.0.6778.200'
  );
  assert.equal(
    parseWebViewVersion('Mozilla/5.0 Electron/45.8.2 Safari/537.36'),
    'Electron/45.8.2'
  );
  assert.equal(parseWebViewVersion(''), 'unknown');

  // 5. inputDiagnosticsEnabled user setting defaults to false and sanitizes cleanly
  assert.equal(DEFAULT_USER_SETTINGS.inputDiagnosticsEnabled, false);
  assert.equal(
    sanitizeUserSettings({ inputDiagnosticsEnabled: true }).inputDiagnosticsEnabled,
    true
  );
  assert.equal(
    sanitizeUserSettings({ inputDiagnosticsEnabled: 'yes' }).inputDiagnosticsEnabled,
    false
  );
});

test('v1.24 Native Title Suppressor: converts title to aria-label or data-lector-title and observes dynamic additions and updates', () => {
  interface FakeElement {
    nodeType: number;
    attrs: Map<string, string>;
    children: FakeElement[];
    getAttribute(name: string): string | null;
    setAttribute(name: string, value: string): void;
    removeAttribute(name: string): void;
    querySelectorAll(selectors: string): FakeElement[];
  }

  const createFakeElement = (
    initialAttrs: Record<string, string> = {},
    children: FakeElement[] = []
  ): FakeElement => {
    const attrs = new Map<string, string>(Object.entries(initialAttrs));
    const el: FakeElement = {
      nodeType: 1,
      attrs,
      children,
      getAttribute(name: string) {
        return attrs.has(name) ? attrs.get(name)! : null;
      },
      setAttribute(name: string, value: string) {
        attrs.set(name, value);
      },
      removeAttribute(name: string) {
        attrs.delete(name);
      },
      querySelectorAll(selectors: string) {
        if (selectors !== '[title]') return [];
        const matches: FakeElement[] = [];
        const visit = (node: FakeElement) => {
          for (const child of node.children) {
            if (child.attrs.has('title')) {
              matches.push(child);
            }
            visit(child);
          }
        };
        visit(el);
        return matches;
      },
    };
    return el;
  };

  const observerState: {
    callback: ((mutations: TitleMutationRecordLike[]) => void) | null;
    target: unknown;
    options: {
      subtree: boolean;
      childList: boolean;
      attributes: boolean;
      attributeFilter: string[];
    } | null;
    disconnected: boolean;
  } = {
    callback: null,
    target: null,
    options: null,
    disconnected: false,
  };

  class FakeMutationObserver {
    constructor(cb: (mutations: TitleMutationRecordLike[]) => void) {
      observerState.callback = cb;
    }
    observe(
      target: unknown,
      options: {
        subtree: boolean;
        childList: boolean;
        attributes: boolean;
        attributeFilter: string[];
      }
    ) {
      observerState.target = target;
      observerState.options = options;
    }
    disconnect() {
      observerState.disconnected = true;
      observerState.callback = null;
    }
  }

  // Initial DOM elements
  const noAriaEl = createFakeElement({
    title: '  Playback speed (1x)  ',
  });
  const withAriaEl = createFakeElement({
    title: 'Comment: verify citation',
    'aria-label': 'View or edit underline comment',
  });
  const emptyTitleEl = createFakeElement({
    title: '   ',
  });
  const root = createFakeElement({}, [noAriaEl, withAriaEl, emptyTitleEl]);

  const uninstall = installNativeTitleSuppressor({
    root,
    MutationObserverCtor: FakeMutationObserver,
  });

  // 1. Element with a title and no aria-label promotes title -> aria-label
  assert.equal(noAriaEl.getAttribute('title'), null);
  assert.equal(noAriaEl.getAttribute('aria-label'), 'Playback speed (1x)');
  assert.equal(noAriaEl.getAttribute('data-lector-title'), null);

  // 2. Element with an existing aria-label preserves it and moves title -> data-lector-title
  assert.equal(withAriaEl.getAttribute('title'), null);
  assert.equal(withAriaEl.getAttribute('aria-label'), 'View or edit underline comment');
  assert.equal(withAriaEl.getAttribute('data-lector-title'), 'Comment: verify citation');

  // 5. Empty / whitespace-only title is removed without polluting aria-label or data-lector-title
  assert.equal(emptyTitleEl.getAttribute('title'), null);
  assert.equal(emptyTitleEl.getAttribute('aria-label'), null);
  assert.equal(emptyTitleEl.getAttribute('data-lector-title'), null);

  // Observer configured properly
  assert.equal(observerState.target, root);
  assert.deepEqual(observerState.options, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['title'],
  });
  const emitMutations = observerState.callback;
  assert.ok(emitMutations);

  // 3. Elements added later (both direct added node and nested descendant inside a container)
  const lateDirectEl = createFakeElement({ title: 'Click to jump and read from "Hello"' });
  const lateNestedWithAria = createFakeElement({
    title: 'Hover hint',
    'aria-label': 'Original accessible name',
  });
  const lateNestedWithoutAria = createFakeElement({
    title: 'Late nested control',
  });
  const lateContainer = createFakeElement({}, [lateNestedWithAria, lateNestedWithoutAria]);
  root.children.push(lateDirectEl, lateContainer);

  emitMutations([
    {
      type: 'childList',
      addedNodes: [lateDirectEl, lateContainer, { nodeType: 3 }],
    },
  ]);

  assert.equal(lateDirectEl.getAttribute('title'), null);
  assert.equal(lateDirectEl.getAttribute('aria-label'), 'Click to jump and read from "Hello"');
  assert.equal(lateDirectEl.getAttribute('data-lector-title'), null);

  assert.equal(lateNestedWithAria.getAttribute('title'), null);
  assert.equal(lateNestedWithAria.getAttribute('aria-label'), 'Original accessible name');
  assert.equal(lateNestedWithAria.getAttribute('data-lector-title'), 'Hover hint');

  assert.equal(lateNestedWithoutAria.getAttribute('title'), null);
  assert.equal(lateNestedWithoutAria.getAttribute('aria-label'), 'Late nested control');
  assert.equal(lateNestedWithoutAria.getAttribute('data-lector-title'), null);

  // 4. Dynamic title attribute updates on existing elements
  noAriaEl.setAttribute('title', 'Playback speed (1.5x)');
  withAriaEl.setAttribute('title', 'Comment: updated note');
  emitMutations([
    { type: 'attributes', target: noAriaEl },
    { type: 'attributes', target: withAriaEl },
  ]);

  assert.equal(noAriaEl.getAttribute('title'), null);
  assert.equal(noAriaEl.getAttribute('aria-label'), 'Playback speed (1.5x)');
  assert.equal(noAriaEl.getAttribute('data-lector-title'), null);

  assert.equal(withAriaEl.getAttribute('title'), null);
  assert.equal(withAriaEl.getAttribute('aria-label'), 'View or edit underline comment');
  assert.equal(withAriaEl.getAttribute('data-lector-title'), 'Comment: updated note');

  // Verify direct helpers return expected counts/booleans
  assert.equal(convertElementTitle(noAriaEl), false);
  const directHelperChild = createFakeElement({ title: 'Direct sweep' });
  const directHelperRoot = createFakeElement({ title: 'Root title' }, [directHelperChild]);
  assert.equal(stripTitlesInSubtree(directHelperRoot), 2);
  assert.equal(directHelperRoot.getAttribute('aria-label'), 'Root title');
  assert.equal(directHelperChild.getAttribute('aria-label'), 'Direct sweep');

  // 6. Cleanup disconnects observer
  uninstall();
  assert.equal(observerState.disconnected, true);
  assert.equal(observerState.callback, null);
});






