## Lector v1.12 — What's new

### What's New & Improved in v1.12
- **Streamlined Mobile Top Bar & Tools Sheet:** Simplified the phone header to 5 spacious touch controls (`>=44px`): **Library**, **Page Jumper**, **Study Drawer**, **Search**, and **Aa Tools** (with an active-state dot and offline badge). Moved **Bookmark**, **Underline**, and **Focus Mode** into a quick 3-button row inside the **Display & Tools** sheet alongside theme, larger zoom buttons, Upload PDF, and Export Notes. Enlarged tablet header touch targets as well.
- **Thumb-Friendly Bottom Sheets:** Converted **Display & Tools**, **Library**, **Word Definition**, and **Study Drawer** into smooth bottom sheets on portrait phones with backdrop scrims, drag handles, swipe-to-dismiss gestures, and `overscroll-contain` scrolling.
- **Touch Text Selection & Safe-Area Popovers:** Added long-press and selection-handle drag support in the reader with debounced `selectionchange`, outside-tap and scroll-away dismissal, and safe-area / `visualViewport` clamping so underline and comment popovers never clip behind system bars or the keyboard.
- **Tap-to-Toggle Immersive Mode & Draggable Page Scrubber:** Single-tap blank margins to toggle focus chrome, and drag the bottom reading progress bar to scrub pages with a live `Page X / N` floating indicator.
- **Keyboard Stability, Safe Areas & Library UX:** Prevented soft-keyboard height shrinks from flipping portrait phones to compact landscape by tracking `--lector-ime` (Android) and `visualViewport` (web/iOS); hid the bottom audio dock and install prompt when the keyboard or overlays are active; enlarged touch controls and prevented iOS `<16px` input auto-zoom across search, modals, and forms; fixed narrow-screen search bar wrapping and toast/upload banner stacking; and added `onBlur` rename handling plus inline folder-delete confirmation in the Library.

### Downloads by Platform
- **Android (Tablets & Phones):** `Lector-v1.12-android.apk` — open on your device to update directly over v1.11 (PDFs, underlines, notes, folders & bookmarks are kept).
- **Apple iPhone & iPad (iOS):** `Lector-v1.12-ios-unsigned.ipa` — unsigned `.ipa` ready to sideload via **AltStore**, **SideStore**, **Sideloadly**, or **TrollStore**.
- **macOS:** `Lector-v1.12-mac-arm64.dmg` (Apple Silicon M1–M4) & `Lector-v1.12-mac-x64.dmg` (Intel). Note: because the desktop build is unsigned, right-click → **Open** on first launch (or allow it in **System Settings → Privacy & Security**).
- **Windows:** `Lector-v1.12-win-setup.exe` (installer) & `Lector-v1.12-win-portable.exe` (portable, no install needed).
- **Linux:** `Lector-v1.12-linux.AppImage` & `Lector-v1.12-linux.deb`.
