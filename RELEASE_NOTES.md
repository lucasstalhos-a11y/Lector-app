## Lector v1.19 — What's new

### 60fps GPU-Composited Animations & Tactile Press Polish
- **Locked 60fps Motion:** Replaced layout-triggering and `transition-all` animations across the reader, sheets, modals, and toolbars with GPU-composited `transform` and `opacity` transitions, plus `prefers-reduced-motion` support disabling enter animations and press scales.
- **Zero-Reflow Progress Bars:** Switched reading progress, upload progress, and in-app update download bars from `width` updates to compositor-only `scaleX(...)` transforms with `origin-left` and `transition-transform`.
- **Crisp Tactile Feedback:** Added subtle, responsive `.lector-press` / `.lector-press-subtle` active press states for immediate physical feedback without hurting frame pacing.
- **Lighter Mobile Glass & Zero-Blur Scrims:** Removed costly `backdrop-blur` from full-screen modal/sheet scrims and tuned mobile glass bars (`blur(10px) saturate(1.4)` on phones, `blur(12px) saturate(1.5)` on desktop) for smoother 60fps scrolling and transitions.
- **Production `backdrop-filter` Fix:** Reordered `-webkit-backdrop-filter` before `backdrop-filter` on `.liquid-glass-bar` rules so Vite / LightningCSS preserves frosted-glass blur in production builds.

### Downloads by Platform
- **Android (Tablets & Phones):** `Lector-v1.19-android.apk` — update directly over v1.18 (PDFs, underlines, notes, folders & bookmarks are kept).
- **Windows:** `Lector-v1.19-win-setup.exe` (installer) & `Lector-v1.19-win-portable.exe` (portable, no install needed).
- **Linux:** `Lector-v1.19-linux.AppImage` & `Lector-v1.19-linux.deb`.
