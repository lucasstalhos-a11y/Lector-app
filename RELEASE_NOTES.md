## Lector v1.20 — What's new

### Fluid Zoom-Level Text Wrapping & Seamless Motion Polish
- **Fluid 60/120fps Zoom Text Wrapping:** Replaced abrupt zoom snaps with a frame-rate-independent CSS-variable zoom-wrapping engine (`--lector-reflow-*`) that smoothly interpolates font size, line height, side padding, and column width at the same physical speed on 60Hz monitors and 120Hz phones (like Galaxy S25 Ultra), while keeping your reading anchor locked with zero frame-0 flash or horizontal overflow.
- **True Enter & Exit Overlay Animations:** Added smooth GPU-composited exit transitions (`.lector-sheet-exit`, `.lector-popover-exit`, `.lector-sidebar-exit`, `.lector-backdrop-exit`) across Display & Tools (`Aa`), Library, Study Drawer, Word Definition, Audio Settings, Search, Export, and Shortcuts dialogs — with clean DOM unmounting, rapid reopen cancellation, and `prefers-reduced-motion` support.
- **Springy Sliding Pill Indicators:** Added GPU-accelerated sliding selection pills (`.lector-segment-thumb`) on the desktop and mobile Theme selectors, mobile Page Layout (`Wrap Text` / `Original PDF`) toggle, and Study Drawer (`Notes` / `Outline` / `Bookmarks`) tabs, plus a soft cross-settle when toggling `Wrap ↔ Original PDF`.

### Downloads by Platform
- **Android (Tablets & Phones):** `Lector-v1.20-android.apk` — update directly over v1.19 (PDFs, underlines, notes, folders & bookmarks are kept).
- **Windows:** `Lector-v1.20-win-setup.exe` (installer) & `Lector-v1.20-win-portable.exe` (portable, no install needed).
- **Linux:** `Lector-v1.20-linux.AppImage` & `Lector-v1.20-linux.deb`.
