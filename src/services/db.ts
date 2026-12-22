import { openDB, type IDBPDatabase } from 'idb';
import type {
  StudyDocument,
  HighlightAnnotation,
  Flashcard,
  GlossaryTerm,
  PageBookmark,
} from '../types/study';
import {
  INITIAL_DOCUMENTS,
  INITIAL_HIGHLIGHTS,
  INITIAL_FLASHCARDS,
  INITIAL_GLOSSARY,
} from '../data/demoDocuments.ts';

const DB_NAME = 'studielasare_ai_offline_db';
const DB_VERSION = 2;

export interface WorkspaceBundle {
  folderName: string;
  exportedAt: string;
  version: string;
  documents: StudyDocument[];
  highlights: HighlightAnnotation[];
  flashcards: Flashcard[];
  glossary: GlossaryTerm[];
  folders?: string[];
  bookmarks?: PageBookmark[];
}

let dbPromise: Promise<IDBPDatabase> | null = null;

function getDb(): Promise<IDBPDatabase> {
  if (!dbPromise) {
    dbPromise = openDB(DB_NAME, DB_VERSION, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('documents')) {
          db.createObjectStore('documents', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('highlights')) {
          db.createObjectStore('highlights', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('flashcards')) {
          db.createObjectStore('flashcards', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('glossary')) {
          db.createObjectStore('glossary', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('pdfFiles')) {
          db.createObjectStore('pdfFiles');
        }
      },
    }).catch((err) => {
      dbPromise = null;
      throw err;
    });
  }
  return dbPromise;
}

export async function initializeStudyDatabase(): Promise<{
  documents: StudyDocument[];
  highlights: HighlightAnnotation[];
  flashcards: Flashcard[];
  glossary: GlossaryTerm[];
}> {
  const db = await getDb();
  let documents: StudyDocument[] = await db.getAll('documents');

  const physioDoc = documents.find((d) => d.id === 'doc-physio-2026');
  const needsRefresh =
    documents.length === 0 ||
    (physioDoc !== undefined &&
      (physioDoc.pages?.[0]?.paragraphs?.length ?? 0) < 7);

  if (needsRefresh) {
    const tx = db.transaction(
      ['documents', 'highlights', 'flashcards', 'glossary'],
      'readwrite'
    );
    for (const doc of INITIAL_DOCUMENTS) {
      await tx.objectStore('documents').put(doc);
    }
    if (documents.length === 0) {
      for (const hl of INITIAL_HIGHLIGHTS) {
        await tx.objectStore('highlights').put(hl);
      }
      for (const gl of INITIAL_GLOSSARY) {
        await tx.objectStore('glossary').put(gl);
      }
    }
    await tx.done;

    documents = await db.getAll('documents');
  }

  let highlights: HighlightAnnotation[] = await db.getAll('highlights');
  if (highlights.some((h) => h.id.startsWith('hl-demo-'))) {
    const tx = db.transaction('highlights', 'readwrite');
    for (const h of highlights) {
      if (h.id.startsWith('hl-demo-')) {
        await tx.objectStore('highlights').delete(h.id);
      }
    }
    await tx.done;
    highlights = highlights.filter((h) => !h.id.startsWith('hl-demo-'));
  }
  // Strip any legacy synthetic "Sida X — ..." / "Page X — ..." titles on stored PDF pages
  let cleanedAnyTitles = false;
  documents = documents.map((doc) => {
    let docChanged = false;
    const cleanedPages = doc.pages.map((p) => {
      if (
        typeof p.title === 'string' &&
        /^(?:sida|page)\s+\d+(?:\b|\s*[—–:-])/i.test(p.title.trim())
      ) {
        docChanged = true;
        cleanedAnyTitles = true;
        return { ...p, title: '' };
      }
      return p;
    });
    return docChanged ? { ...doc, pages: cleanedPages } : doc;
  });

  if (cleanedAnyTitles) {
    const tx = db.transaction('documents', 'readwrite');
    for (const doc of documents) {
      await tx.store.put(doc);
    }
    await tx.done;
  }

  const flashcards = await db.getAll('flashcards');
  const glossary = await db.getAll('glossary');

  return { documents, highlights, flashcards, glossary };
}

export async function savePdfBinaryToDb(
  docId: string,
  buffer: ArrayBuffer
): Promise<boolean> {
  try {
    const db = await getDb();
    await db.put('pdfFiles', buffer.slice(0), docId);
    return true;
  } catch {
    // Ignore storage errors if IndexedDB quota is tight
    return false;
  }
}

export async function getPdfBinaryFromDb(
  docId: string
): Promise<ArrayBuffer | null> {
  try {
    const db = await getDb();
    const res = await db.get('pdfFiles', docId);
    return res instanceof ArrayBuffer ? res : null;
  } catch {
    return null;
  }
}

export async function saveDocumentToDb(doc: StudyDocument): Promise<void> {
  const db = await getDb();
  await db.put('documents', doc);
}

export async function saveDocumentsToDb(docs: StudyDocument[]): Promise<void> {
  if (docs.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('documents', 'readwrite');
  for (const doc of docs) {
    await tx.objectStore('documents').put(doc);
  }
  await tx.done;
}

export async function deleteDocumentFromDb(id: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['documents', 'highlights', 'flashcards', 'glossary', 'pdfFiles'],
    'readwrite'
  );
  await tx.objectStore('documents').delete(id);
  await tx.objectStore('pdfFiles').delete(id);

  const [allHighlights, allFlashcards, allGlossary] = await Promise.all([
    tx.objectStore('highlights').getAll(),
    tx.objectStore('flashcards').getAll(),
    tx.objectStore('glossary').getAll(),
  ]);

  for (const hl of allHighlights) {
    if (hl && hl.documentId === id) {
      await tx.objectStore('highlights').delete(hl.id);
    }
  }
  for (const fc of allFlashcards) {
    if (fc && fc.documentId === id) {
      await tx.objectStore('flashcards').delete(fc.id);
    }
  }
  for (const gl of allGlossary) {
    if (gl && gl.documentId === id) {
      await tx.objectStore('glossary').delete(gl.id);
    }
  }

  await tx.done;
}

export async function saveHighlightToDb(hl: HighlightAnnotation): Promise<void> {
  const db = await getDb();
  await db.put('highlights', hl);
}

export async function deleteHighlightFromDb(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('highlights', id);
}

export async function saveFlashcardToDb(fc: Flashcard): Promise<void> {
  const db = await getDb();
  await db.put('flashcards', fc);
}

export async function deleteFlashcardFromDb(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('flashcards', id);
}

export async function saveGlossaryTermToDb(term: GlossaryTerm): Promise<void> {
  const db = await getDb();
  await db.put('glossary', term);
}

export async function saveGlossaryTermsToDb(terms: GlossaryTerm[]): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('glossary', 'readwrite');
  await Promise.all([...terms.map((t) => tx.store.put(t)), tx.done]);
}

function sanitizeBundleFolders(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const folders: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    folders.push(trimmed);
  }
  return folders;
}

function sanitizeBundleBookmarks(raw: unknown): PageBookmark[] {
  if (!Array.isArray(raw)) return [];
  const valid: PageBookmark[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = typeof obj.id === 'string' ? obj.id.trim() : '';
    const documentId =
      typeof obj.documentId === 'string' ? obj.documentId.trim() : '';
    const rawPage = obj.pageNumber;
    if (
      !id ||
      !documentId ||
      typeof rawPage !== 'number' ||
      !Number.isFinite(rawPage) ||
      rawPage < 1
    ) {
      continue;
    }
    const label = typeof obj.label === 'string' ? obj.label.trim() : '';
    const snippet = typeof obj.snippet === 'string' ? obj.snippet.trim() : '';
    const createdAt =
      typeof obj.createdAt === 'string' && obj.createdAt.trim()
        ? obj.createdAt.trim()
        : new Date().toISOString();

    const clean: PageBookmark = {
      id,
      documentId,
      pageNumber: Math.floor(rawPage),
      createdAt,
    };
    if (label) clean.label = label;
    if (snippet) clean.snippet = snippet;
    valid.push(clean);
  }
  return valid;
}

export async function exportWorkspaceBundle(extras?: {
  folders?: string[];
  bookmarks?: PageBookmark[];
}): Promise<WorkspaceBundle> {
  const db = await getDb();
  const [documents, highlights, flashcards, glossary] = await Promise.all([
    db.getAll('documents'),
    db.getAll('highlights'),
    db.getAll('flashcards'),
    db.getAll('glossary'),
  ]);

  const bundle: WorkspaceBundle = {
    folderName: 'StudieLäsare AI Workspace',
    exportedAt: new Date().toISOString(),
    version: '1.0.0',
    documents,
    highlights,
    flashcards,
    glossary,
  };

  if (extras && Array.isArray(extras.folders)) {
    bundle.folders = sanitizeBundleFolders(extras.folders);
  }
  if (extras && Array.isArray(extras.bookmarks)) {
    bundle.bookmarks = sanitizeBundleBookmarks(extras.bookmarks);
  }

  return bundle;
}

function isSafeDataImageUrl(url: unknown): url is string {
  return (
    typeof url === 'string' &&
    /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(url)
  );
}

export function validateWorkspaceBundle(raw: unknown): WorkspaceBundle {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid workspace bundle: expected a JSON object.');
  }
  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.documents)) {
    throw new Error('Invalid workspace bundle: missing "documents" array.');
  }

  const validDocuments: StudyDocument[] = [];
  for (const d of obj.documents) {
    if (!d || typeof d !== 'object') continue;
    const doc = d as Record<string, unknown>;
    if (
      typeof doc.id !== 'string' ||
      !doc.id.trim() ||
      typeof doc.title !== 'string' ||
      !Array.isArray(doc.pages) ||
      doc.pages.length === 0
    ) {
      continue;
    }
    const validPages = doc.pages
      .filter((p): p is Record<string, unknown> => Boolean(p && typeof p === 'object'))
      .map((p, idx) => ({
        pageNumber:
          typeof p.pageNumber === 'number' && p.pageNumber > 0
            ? p.pageNumber
            : idx + 1,
        title: typeof p.title === 'string' ? p.title : `Page ${idx + 1}`,
        paragraphs: Array.isArray(p.paragraphs)
          ? p.paragraphs
              .filter(
                (para): para is Record<string, unknown> =>
                  Boolean(
                    para &&
                      typeof para === 'object' &&
                      typeof (para as Record<string, unknown>).text === 'string'
                  )
              )
              .map((para, pIdx) => ({
                id:
                  typeof para.id === 'string' && para.id
                    ? para.id
                    : `${doc.id}-p${idx + 1}-${pIdx + 1}`,
                text: String(para.text),
                isHeading: Boolean(para.isHeading),
                ...(para.isPageNumber ? { isPageNumber: true } : {}),
                ...(para.layout && typeof para.layout === 'object'
                  ? { layout: para.layout as StudyDocument['pages'][0]['paragraphs'][0]['layout'] }
                  : {}),
              }))
          : [],
        ...(typeof p.pageWidth === 'number' && p.pageWidth > 0
          ? { pageWidth: p.pageWidth }
          : {}),
        ...(typeof p.pageHeight === 'number' && p.pageHeight > 0
          ? { pageHeight: p.pageHeight }
          : {}),
        ...(p.hasExactLayout ? { hasExactLayout: true } : {}),
        ocrText: typeof p.ocrText === 'string' ? p.ocrText : undefined,
        isOcrScanned: Boolean(p.isOcrScanned),
        hasScannedDiagram: Boolean(p.hasScannedDiagram),
        diagramCaption:
          typeof p.diagramCaption === 'string' ? p.diagramCaption : undefined,
        pageImageDataUrl: isSafeDataImageUrl(p.pageImageDataUrl)
          ? p.pageImageDataUrl
          : undefined,
      }))
      .filter((p) => p.paragraphs.length > 0);

    if (validPages.length === 0) continue;

    validDocuments.push({
      id: doc.id,
      title: doc.title,
      fileName: typeof doc.fileName === 'string' ? doc.fileName : `${doc.title}.pdf`,
      author: typeof doc.author === 'string' ? doc.author : 'Study Document',
      courseCode: typeof doc.courseCode === 'string' ? doc.courseCode : 'PDF',
      addedAt:
        typeof doc.addedAt === 'string' ? doc.addedAt : new Date().toISOString(),
      lastOpenedAt:
        typeof doc.lastOpenedAt === 'string'
          ? doc.lastOpenedAt
          : new Date().toISOString(),
      pageCount: validPages.length,
      pages: validPages,
      syncStatus: 'synced',
      workspaceFolder: 'StudieLäsare AI Workspace',
      folderName: typeof doc.folderName === 'string' ? doc.folderName : undefined,
      thumbnailDataUrl: isSafeDataImageUrl(doc.thumbnailDataUrl)
        ? doc.thumbnailDataUrl
        : undefined,
      detectedLang:
        doc.detectedLang === 'sv-SE' ||
        doc.detectedLang === 'en-US' ||
        doc.detectedLang === 'it-IT' ||
        doc.detectedLang === 'es-ES'
          ? doc.detectedLang
          : undefined,
      ...(typeof doc.layoutEngineVersion === 'number'
        ? { layoutEngineVersion: doc.layoutEngineVersion }
        : {}),
    });
  }

  if (validDocuments.length === 0) {
    throw new Error('Workspace bundle contains no valid study documents.');
  }

  const validHighlights: HighlightAnnotation[] = Array.isArray(obj.highlights)
    ? obj.highlights
        .filter(
          (h): h is HighlightAnnotation =>
            Boolean(
              h &&
                typeof h === 'object' &&
                typeof (h as HighlightAnnotation).id === 'string' &&
                typeof (h as HighlightAnnotation).documentId === 'string' &&
                typeof (h as HighlightAnnotation).selectedText === 'string'
            )
        )
    : [];

  const validFlashcards: Flashcard[] = Array.isArray(obj.flashcards)
    ? obj.flashcards.filter(
        (fc): fc is Flashcard =>
          Boolean(
            fc &&
              typeof fc === 'object' &&
              typeof (fc as Flashcard).id === 'string' &&
              typeof (fc as Flashcard).documentId === 'string'
          )
      )
    : [];

  const validGlossary: GlossaryTerm[] = Array.isArray(obj.glossary)
    ? obj.glossary.filter(
        (gl): gl is GlossaryTerm =>
          Boolean(
            gl &&
              typeof gl === 'object' &&
              typeof (gl as GlossaryTerm).id === 'string' &&
              typeof (gl as GlossaryTerm).documentId === 'string' &&
              typeof (gl as GlossaryTerm).term === 'string'
          )
      )
    : [];

  const result: WorkspaceBundle = {
    folderName:
      typeof obj.folderName === 'string'
        ? obj.folderName
        : 'StudieLäsare AI Workspace',
    exportedAt:
      typeof obj.exportedAt === 'string'
        ? obj.exportedAt
        : new Date().toISOString(),
    version: typeof obj.version === 'string' ? obj.version : '1.0.0',
    documents: validDocuments,
    highlights: validHighlights,
    flashcards: validFlashcards,
    glossary: validGlossary,
  };

  if (Array.isArray(obj.folders)) {
    result.folders = sanitizeBundleFolders(obj.folders);
  }
  if (Array.isArray(obj.bookmarks)) {
    result.bookmarks = sanitizeBundleBookmarks(obj.bookmarks);
  }

  return result;
}

export async function importWorkspaceBundle(bundle: unknown): Promise<{
  documents: StudyDocument[];
  highlights: HighlightAnnotation[];
  flashcards: Flashcard[];
  glossary: GlossaryTerm[];
  folders: string[];
  bookmarks: PageBookmark[];
}> {
  const validated = validateWorkspaceBundle(bundle);
  const db = await getDb();
  const tx = db.transaction(
    ['documents', 'highlights', 'flashcards', 'glossary'],
    'readwrite'
  );

  for (const doc of validated.documents) {
    await tx.objectStore('documents').put(doc);
  }
  for (const hl of validated.highlights) {
    await tx.objectStore('highlights').put(hl);
  }
  for (const fc of validated.flashcards) {
    await tx.objectStore('flashcards').put(fc);
  }
  for (const gl of validated.glossary) {
    await tx.objectStore('glossary').put(gl);
  }
  await tx.done;

  const [documents, highlights, flashcards, glossary] = await Promise.all([
    db.getAll('documents'),
    db.getAll('highlights'),
    db.getAll('flashcards'),
    db.getAll('glossary'),
  ]);

  return {
    documents,
    highlights,
    flashcards,
    glossary,
    folders: validated.folders ?? [],
    bookmarks: validated.bookmarks ?? [],
  };
}

export async function clearStudyDatabase(): Promise<void> {
  const db = await getDb();
  const tx = db.transaction(
    ['documents', 'highlights', 'flashcards', 'glossary', 'pdfFiles'],
    'readwrite'
  );
  await Promise.all([
    tx.objectStore('documents').clear(),
    tx.objectStore('highlights').clear(),
    tx.objectStore('flashcards').clear(),
    tx.objectStore('glossary').clear(),
    tx.objectStore('pdfFiles').clear(),
  ]);
  await tx.done;
}
