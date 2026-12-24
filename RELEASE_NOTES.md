## Lector v1.17 — What's new

### What's Fixed in v1.17
- **Touch Press-and-Hold Word Lookup Fix (2s):** Prevented Android/iOS OS long-press (`touchcancel`, `contextmenu`, single-word `selectionchange`) from cancelling the 2-second press-and-hold timer or popping up the underline bar instead. Added `-webkit-touch-callout: none` on word spans and reliable window release/scroll listeners so holding a finger on a word for 2 seconds opens its definition every time, while lifting, scrolling, or dragging across multiple words cancels cleanly.
- **Mouse Hover Word Lookup Fix (2s):** Fixed a stuck `hoverWordKeyRef` bug when a dwell was blocked by an old text selection anywhere on the page, removed redundant native browser `title` tooltips that popped up mid-hover, and added `wordEl.textContent` fallback when token lookup is empty.

### Downloads by Platform
- **Android (Tablets & Phones):** `Lector-v1.17-android.apk` — update directly over v1.16 (PDFs, underlines, notes, folders & bookmarks are kept).
- **Windows:** `Lector-v1.17-win-setup.exe` (installer) & `Lector-v1.17-win-portable.exe` (portable, no install needed).
- **Linux:** `Lector-v1.17-linux.AppImage` & `Lector-v1.17-linux.deb`.
