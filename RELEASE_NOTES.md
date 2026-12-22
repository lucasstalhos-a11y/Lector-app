## Lector v1.11 — What's new

### What's New & Fixed in v1.11
- **Touchscreen Pinch-to-Zoom:** Added smooth two-finger pinch-to-zoom in the PDF reader with 1:1 GPU-composited scaling centered on your pinch midpoint, live zoom percentage HUD, anchor-pinned scroll restoration on release, iOS browser gesture conflict prevention, and a brief post-pinch tap guard so lifting your fingers does not accidentally open a word definition.
- **Hover-Over-Word Encyclopedia Fix:** Restored reliable hover-to-open encyclopedia lookups by switching reader word hover handling to unified pointer events supporting both mouse and stylus/pen (while ignoring finger touch), ignoring only primary-button drag selections, keeping the 1.7-second dwell timer active without resetting or dismissing while moving within the same word, re-arming dwell cleanly after scrolling, zooming, or closing the sidebar, and clearing hover state on sidebar close.

### Downloads by Platform
- **Android (Tablets & Phones):** `Lector-v1.11-android.apk` — open on your device to update directly over v1.10 (PDFs, underlines, notes, folders & bookmarks are kept).
- **Apple iPhone & iPad (iOS):** `Lector-v1.11-ios-unsigned.ipa` — unsigned `.ipa` ready to sideload via **AltStore**, **SideStore**, **Sideloadly**, or **TrollStore**.
- **macOS:** `Lector-v1.11-mac-arm64.dmg` (Apple Silicon M1–M4) & `Lector-v1.11-mac-x64.dmg` (Intel). Note: because the desktop build is unsigned, right-click → **Open** on first launch (or allow it in **System Settings → Privacy & Security**).
- **Windows:** `Lector-v1.11-win-setup.exe` (installer) & `Lector-v1.11-win-portable.exe` (portable, no install needed).
- **Linux:** `Lector-v1.11-linux.AppImage` & `Lector-v1.11-linux.deb`.
