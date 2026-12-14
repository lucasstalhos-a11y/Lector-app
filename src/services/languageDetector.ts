import type { StudyDocument, SupportedDocLang } from '../types/study.ts';

const SCANNED_PLACEHOLDER_PREFIX =
  'this pdf page contains a scanned image or figure without an embedded text layer';

const SV_STRONG = new Set([
  'och',
  'att',
  'det',
  'som',
  'är',
  'för',
  'av',
  'med',
  'till',
  'på',
  'den',
  'inte',
  'har',
  'om',
  'ett',
  'från',
  'vi',
  'kan',
  'när',
  'så',
  'eller',
  'enligt',
  'under',
  'efter',
  'vilket',
  'också',
  'mellan',
  'denna',
  'detta',
  'dessa',
  'genom',
  'utan',
  'inom',
  'samt',
  'sedan',
  'över',
  'vara',
  'blir',
  'finns',
  'skulle',
  'ska',
  'mycket',
  'andra',
  'sidan',
  'sida',
  'där',
  'här',
  'varje',
  'då',
  'hos',
  'mot',
  'vid',
]);

const EN_STRONG = new Set([
  'the',
  'and',
  'of',
  'to',
  'that',
  'is',
  'are',
  'was',
  'were',
  'be',
  'been',
  'being',
  'for',
  'with',
  'this',
  'from',
  'by',
  'which',
  'not',
  'have',
  'has',
  'had',
  'can',
  'could',
  'would',
  'should',
  'between',
  'these',
  'those',
  'through',
  'during',
  'however',
  'therefore',
  'because',
  'they',
  'their',
  'them',
  'such',
  'also',
  'while',
  'into',
  'about',
  'within',
  'without',
  'page',
  'study',
]);

const IT_STRONG = new Set([
  'il',
  'lo',
  'gli',
  'che',
  'di',
  'dei',
  'degli',
  'delle',
  'della',
  'dello',
  'nel',
  'nella',
  'nello',
  'nei',
  'nelle',
  'sul',
  'sulla',
  'sui',
  'sulle',
  'dal',
  'dalla',
  'dai',
  'dagli',
  'dalle',
  'alla',
  'alle',
  'agli',
  'ai',
  'dell',
  'nell',
  'all',
  'sull',
  'dall',
  'quell',
  'non',
  'sono',
  'è',
  'anche',
  'questo',
  'questa',
  'questi',
  'queste',
  'quello',
  'quella',
  'essere',
  'stato',
  'stata',
  'stati',
  'state',
  'più',
  'tra',
  'fra',
  'dove',
  'quando',
  'mentre',
  'perché',
  'però',
  'quindi',
  'inoltre',
  'oppure',
  'attraverso',
  'secondo',
  'può',
  'possono',
  'hanno',
  'molto',
  'tutti',
  'tutte',
  'ogni',
  'senza',
  'dopo',
  'prima',
  'sotto',
  'sopra',
  'verso',
  'come',
  'fare',
  'fatto',
  'cui',
  'ciò',
  'ed',
  'ad',
  'col',
  'e',
  'per',
  'da',
  'su',
  'pagina',
  'studio',
  'analisi',
]);

const ES_STRONG = new Set([
  'el',
  'los',
  'las',
  'unos',
  'unas',
  'y',
  'que',
  'por',
  'para',
  'pero',
  'según',
  'también',
  'más',
  'menos',
  'entre',
  'hacia',
  'desde',
  'hasta',
  'sobre',
  'bajo',
  'donde',
  'cuando',
  'mientras',
  'porque',
  'aunque',
  'además',
  'entonces',
  'embargo',
  'mediante',
  'durante',
  'este',
  'esta',
  'estos',
  'estas',
  'ese',
  'esa',
  'esos',
  'esas',
  'es',
  'son',
  'está',
  'están',
  'fue',
  'fueron',
  'ser',
  'estar',
  'tiene',
  'tienen',
  'puede',
  'pueden',
  'hacer',
  'hecho',
  'hay',
  'sido',
  'muy',
  'todos',
  'todas',
  'cada',
  'sin',
  'después',
  'antes',
  'como',
  'su',
  'sus',
  'del',
  'al',
  'página',
  'estudio',
  'análisis',
]);

export function extractLanguageSampleText(docOrText: StudyDocument | string): string {
  if (typeof docOrText === 'string') {
    return docOrText.slice(0, 12000);
  }

  const chunks: string[] = [];
  let charCount = 0;

  for (const page of docOrText.pages.slice(0, 10)) {
    for (const para of page.paragraphs) {
      const txt = String(para.text || '').trim();
      if (!txt) continue;
      if (txt.toLowerCase().startsWith(SCANNED_PLACEHOLDER_PREFIX)) continue;
      chunks.push(txt);
      charCount += txt.length + 1;
      if (charCount >= 12000) break;
    }
    if (charCount < 12000 && page.ocrText && page.ocrText.trim()) {
      const ocr = page.ocrText.trim();
      chunks.push(ocr);
      charCount += ocr.length + 1;
    }
    if (charCount >= 12000) break;
  }

  // Only include document title if body pages yielded almost no prose
  if (charCount < 120 && docOrText.title) {
    chunks.push(docOrText.title);
  }

  return chunks.join(' ').slice(0, 12000);
}

/**
 * Automatically detects whether a PDF document or text sample is in English ('en-US'),
 * Swedish ('sv-SE'), Italian ('it-IT'), or Spanish ('es-ES').
 */
export function detectDocumentLanguage(
  docOrText: StudyDocument | string
): SupportedDocLang {
  const sampleText = extractLanguageSampleText(docOrText);
  const lower = sampleText.toLowerCase();
  if (!lower.trim()) return 'en-US';

  // Count language-distinctive characters
  const swedishCharCount = (lower.match(/[åäö]/g) || []).length;
  const italianGraveCount = (lower.match(/[àèìòù]/g) || []).length;
  const spanishUniqueCount = (lower.match(/[ñ¿¡]/g) || []).length;
  const spanishAcuteCount = (lower.match(/[áíóúü]/g) || []).length;

  // Tokenize words across Swedish, English, Italian, and Spanish orthographies
  const words = lower.split(/[^a-zåäöàèéìíîòóùúñáü]+/).filter(Boolean);
  if (words.length === 0) return 'en-US';

  let svScore = swedishCharCount * 2.0;
  let enScore = 0;
  let itScore = italianGraveCount * 2.0;
  let esScore = spanishUniqueCount * 2.5 + spanishAcuteCount * 1.6;

  for (const w of words) {
    if (SV_STRONG.has(w)) svScore += 2.0;
    if (EN_STRONG.has(w)) enScore += 2.0;
    if (IT_STRONG.has(w)) itScore += 2.0;
    if (ES_STRONG.has(w)) esScore += 2.0;

    // Dual-language frequent function words (balanced so they don't dominate alone)
    if (w === 'de') {
      esScore += 1.2;
      svScore += 0.5;
    } else if (w === 'en') {
      esScore += 0.8;
      svScore += 0.8;
    } else if (w === 'in') {
      enScore += 0.7;
      itScore += 0.7;
    } else if (w === 'i') {
      itScore += 0.7;
      svScore += 0.7;
    } else if (
      w === 'la' ||
      w === 'un' ||
      w === 'una' ||
      w === 'con' ||
      w === 'o' ||
      w === 'le'
    ) {
      itScore += 0.6;
      esScore += 0.6;
    }

    // Morphological endings on longer tokens (>= 5 chars)
    if (w.length >= 5) {
      if (
        /(ering|eringen|eringar|ning|ningen|ningar|ling|lingen|arna|erna|orna|heten|elsen|andet|endet|erades|erats)$/i.test(
          w
        )
      ) {
        svScore += 1.5;
      } else if (
        /(zione|zioni|aggio|aggi|ezza|ezze|ità|iamo|avano|evano|ivamo|ebbe|essero)$/i.test(
          w
        )
      ) {
        itScore += 1.8;
      } else if (
        /(ción|ciones|sión|siones|miento|mientos|dad|dades|tad|tades|iendo)$/i.test(
          w
        )
      ) {
        esScore += 1.8;
      } else if (/(mente|ando)$/i.test(w)) {
        itScore += 0.6;
        esScore += 0.6;
      } else if (
        !/[åäöàèéìíîòóùúñáü]/.test(w) &&
        /(tion|tions|ment|ments|ness|ship|ight|ough|ing|ed|ally)$/i.test(w)
      ) {
        enScore += 1.0;
      }
    }
  }

  const ranked: { lang: SupportedDocLang; score: number }[] = [
    { lang: 'en-US', score: enScore },
    { lang: 'sv-SE', score: svScore },
    { lang: 'it-IT', score: itScore },
    { lang: 'es-ES', score: esScore },
  ];

  ranked.sort((a, b) => b.score - a.score);
  return ranked[0].score > 0 ? ranked[0].lang : 'en-US';
}
