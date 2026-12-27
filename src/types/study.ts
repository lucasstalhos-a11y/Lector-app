export type ReaderTheme = 'light' | 'sepia' | 'dark';
export type SupportedDocLang = 'en-US' | 'sv-SE' | 'it-IT' | 'es-ES';
export type SupportedWordLang = 'en' | 'sv' | 'it' | 'es';

export interface PdfWordRect {
  /** Left position normalized 0..100 relative to the PDF page width */
  xPct: number;
  /** Top position normalized 0..100 relative to the PDF page height */
  yPct: number;
  /** Width normalized 0..100 relative to the PDF page width */
  wPct: number;
  /** Height normalized 0..100 relative to the PDF page height */
  hPct: number;
  /** Optional continuation rect if a hyphenated word spans two lines */
  cont?: {
    xPct: number;
    yPct: number;
    wPct: number;
    hPct: number;
  };
}

export interface PdfBlockLayout {
  xPct: number;
  yPct: number;
  wPct: number;
  hPct: number;
  fontSizePt: number;
  lineHeightRatio: number;
  align: 'left' | 'center' | 'right' | 'justify';
  fontCategory?: 'serif' | 'sans' | 'mono';
  isBold?: boolean;
  isItalic?: boolean;
  /** 1-to-1 bounding boxes matching whitespace-separated tokens in paragraph.text */
  wordBoxes?: PdfWordRect[];
}

export interface StudyParagraph {
  id: string;
  text: string;
  isHeading?: boolean;
  isPageNumber?: boolean;
  layout?: PdfBlockLayout;
}

export interface StudyPage {
  pageNumber: number;
  title: string;
  paragraphs: StudyParagraph[];
  ocrText?: string;
  isOcrScanned?: boolean;
  hasScannedDiagram?: boolean;
  diagramCaption?: string;
  pageImageDataUrl?: string;
  pageWidth?: number;
  pageHeight?: number;
  hasExactLayout?: boolean;
}

export interface StudyDocument {
  id: string;
  title: string;
  fileName: string;
  author: string;
  courseCode: string;
  addedAt: string; // ISO date string
  lastOpenedAt: string; // ISO date string
  pageCount: number;
  pages: StudyPage[];
  syncStatus: 'synced' | 'cached_offline' | 'pending_sync';
  workspaceFolder: string;
  folderName?: string;
  thumbnailDataUrl?: string;
  detectedLang?: SupportedDocLang;
  layoutEngineVersion?: number;
}

export interface HighlightAnnotation {
  id: string;
  documentId: string;
  pageNumber: number;
  paragraphId: string;
  selectedText: string;
  charStart?: number;
  charEnd?: number;
  note?: string;
  color: 'yellow' | 'amber' | 'emerald';
  createdAt: string;
}

export interface Flashcard {
  id: string;
  documentId: string;
  pageNumber: number;
  question: string;
  answer: string;
  category: string;
  mastery: 'new' | 'hard' | 'good' | 'mastered';
  createdAt: string;
}

export interface GlossaryTerm {
  id: string;
  documentId: string;
  pageNumber: number;
  term: string;
  englishEquivalent: string;
  definition: string;
  contextSentence: string;
  createdAt: string;
}

export interface PageBookmark {
  id: string;
  documentId: string;
  pageNumber: number;
  label?: string;
  snippet?: string;
  createdAt: string;
}

export interface SavedWordEntry {
  id: string;
  documentId: string;
  word: string;
  lemma?: string;
  language: SupportedWordLang;
  partOfSpeech?: string;
  meaning: string;
  translationEquivalent?: string;
  pageNumber: number;
  paragraphId: string;
  wordIdx: number;
  sentenceContext?: string;
  lookedUpAt: string;
}

export interface PdfOutlineItem {
  id: string;
  title: string;
  pageNumber: number;
  level: number;
  paragraphId?: string;
  source: 'pdf-outline' | 'headings';
}

export type SearchMatchType = 'text' | 'ocr' | 'metadata' | 'annotation';

export interface SearchFilterOptions {
  query: string;
  fuzzyMode: boolean;
  maxDistance: number; // 1 to 3
  scope: 'current' | 'all';
  currentDocumentId: string;
  fileNameFilter: string;
  dateRange: 'all' | 'today' | 'week' | 'month';
  includeText: boolean;
  includeOcr: boolean;
  includeMetadata: boolean;
  includeAnnotations: boolean;
}

export interface SearchResult {
  id: string;
  documentId: string;
  documentTitle: string;
  fileName: string;
  addedAt: string;
  pageNumber: number;
  paragraphId?: string;
  wordIndex?: number;
  wordIndices?: number[];
  charStart?: number;
  charEnd?: number;
  matchType: SearchMatchType;
  snippet: string;
  matchedTerm: string;
  score: number;
}

export interface ActiveSearchTarget {
  pageNumber: number;
  paragraphId?: string;
  wordIndex?: number;
  wordIndices?: number[];
  charStart?: number;
  charEnd?: number;
  matchedTerm: string;
  query: string;
  seq: number;
}

export interface GroundingSource {
  title?: string;
  uri?: string;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  pageRef?: number;
  modelUsed?: string;
  groundingSources?: GroundingSource[];
}

export type TutorMessage = ChatMessage;
