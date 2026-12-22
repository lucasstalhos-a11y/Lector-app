## Lector v1.10 — What's new

### Downloads by Platform
- **Android (Tablets & Phones):** `Lector-v1.10-android.apk` — open on your device to update directly over v1.0.9 (PDFs, underlines, notes, folders & bookmarks are kept).
- **Apple iPhone & iPad (iOS):** `Lector-v1.10-ios-unsigned.ipa` — unsigned `.ipa` ready to sideload via **AltStore**, **SideStore**, **Sideloadly**, or **TrollStore**.
- **macOS:** `Lector-v1.10-mac-arm64.dmg` (Apple Silicon M1–M4) & `Lector-v1.10-mac-x64.dmg` (Intel). Note: because the desktop build is unsigned, right-click → **Open** on first launch (or allow it in **System Settings → Privacy & Security**).
- **Windows:** `Lector-v1.10-win-setup.exe` (installer) & `Lector-v1.10-win-portable.exe` (portable, no install needed).
- **Linux:** `Lector-v1.10-linux.AppImage` & `Lector-v1.10-linux.deb`.

### Cross-Platform Glitch & Reliability Adjustments in v1.10
- **iOS Studio Read-Aloud Audio Fix:** Fixed the iOS WebKit Web Audio silence bug by bypassing `MediaElementAudioSourceNode` on iPhone and iPad, enabling inline audio playback (`playsinline` / `webkit-playsinline`), and configuring iOS background audio mode so studio read-aloud plays reliably.
- **iOS & Android Platform Polish:** Fixed iOS Status Bar theming and immersive fullscreen (no longer blocked by Android-only `setOverlaysWebView` and `setBackgroundColor` calls), scoped the Android back-button handler strictly to Android, and added iOS-specific voice installation guidance (`Settings → Accessibility → Spoken Content → Voices`).
- **Clean App Updates (No Stale Service Workers):** Scoped Service Worker registration strictly to web browsers and unregisters stale registrations inside native/desktop shells, preventing cached bundles from sticking around after updates on Android, iOS, and Desktop.
- **Dedicated Desktop App Shell (macOS, Windows & Linux):** Runs on a stable `lector://app` origin so your local library and IndexedDB persist across updates with zero port conflicts. Includes a built-in zero-CORS voice server proxy with automatic cold-start warmup, macOS/Windows/Linux Edit shortcuts (`Cmd/Ctrl+C/V/A`), native OS file downloads even in narrow windows, external links opening in your default browser, persisted window size and position, a single-instance lock, and no browser "Install App" banner inside the desktop app.
