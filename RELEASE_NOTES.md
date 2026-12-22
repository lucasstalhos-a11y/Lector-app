## Lector v1.0.9 — What's new

### Study & Library Features
- **Unified Study Drawer:** Open a single slide-over panel from the top bar (or Display & Tools on phones) with three tabs:
  - **Notes:** Browse, filter, jump to, edit, delete, copy, and export your highlights and margin notes as Markdown.
  - **Outline / TOC:** Navigate PDF bookmarks/outline (with automatic heading fallback) and see your active section highlighted as you read.
  - **Bookmarks:** 1-tap bookmarking right next to the page jumper, with editable labels, page snippets, and quick jumps.
- **Workspace JSON Backup & Restore:** Back up and restore your library metadata, extracted text, layout, folders, bookmarks, and annotations from the Library modal. Importing merges cleanly without erasing untouched PDFs. *(Raw PDF binary files are not included in JSON backups.)*
- **Library Upgrades:** Search/filter PDFs and folders, sort by Recent / Title / Pages, rename PDFs inline, and import multiple `.pdf`, `.txt`, or `.md` files at once (via file picker or drag-and-drop) with a persistent progress banner.
- **Search Upgrades:** Open search with `Ctrl/Cmd+F` or `Ctrl/Cmd+K`, clear queries with one tap, enjoy smoother debounced input, find matches inside margin notes and OCR text, and search across **All PDFs** with a scrollable results dropdown.

### Reliability & Tablet Improvements
- **Android-Safe Share / Copy Fallback:** Exporting Markdown notes or JSON backups uses native sharing on mobile/tablet and falls back to a clean Copy / Try Download sheet when direct downloads or sharing aren't available.
- **Smarter Android Back Button:** Pressing Back closes open overlays, dialogs, the Study Drawer, word definition panel, underline popover, and focus mode in priority order before minimizing the app.
- **Edge-to-Edge Safe Areas:** Improved safe-area inset handling across floating bars, dialogs, Study Drawer, export sheet, and install banner on Android displays.
- **Data Safety & Crash Recovery:** Folder deletions now persist across reloads; crash recovery separates a safe UI cache clear from a confirmed full library erase; background layout upgrades never resurrect deleted PDFs; and storage-full warnings alert you if a PDF's binary pages cannot be cached offline.
- **Interaction & Key Scoping Fixes:** Resolved underline selection-vs-click races, awaited highlight deletes during merges, clamped saved page numbers to document bounds, and scoped `Escape` inside inline inputs so the whole Library modal doesn't close unexpectedly.
- **Screen Wake Lock Polish:** Re-acquires the wake lock automatically when returning to the app during read-aloud playback.
- **Theme Flash & Sepia Contrast Fixes:** Eliminated dark/sepia startup flash before first paint and refined sepia surface contrast across Word Definitions, Library, Study Drawer, Search, Shortcuts, and the Underline popover.
- **Performance & Memory Polish:** Added `pdfPage.cleanup()` and canvas unmount cleanup, prevented unnecessary full-PDF re-renders when toggling underline mode, and removed unused prop memo-busting on the reader pane.

Download the APK below and open it on your tablet to update. Your PDFs and underlines are kept.
