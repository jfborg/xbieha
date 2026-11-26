# Safari Retouch export correction — 26 November 2026

## Reproduced cause

The user reported “The export unexpectedly contains embedded metadata. Try the other format.” On the previous release (`b3e1b6c`), the existing real-worker/browser-encoding fixture reproduced exactly this failure in native macOS Safari. Its canvas PNG encoder added EXIF; its JPEG encoder added EXIF and APP13 application metadata. Retouch verified the newly encoded file but did not remove encoder-added metadata, so valid images were rejected. The previous Chromium/Mac Electron checks had not exposed Safari's encoder behavior.

## Correction

Retouch now calls `cleanImageExport` on the freshly rendered PNG/JPEG before creating the downloadable/shareable File. It removes whole metadata chunks/segments and trailing non-image data, then validates the cleaned file. Compressed pixels, PNG transparency, JPEG JFIF/Adobe colour conventions and ICC/display colour chunks remain intact. JPEG parsing follows progressive scans while respecting stuffed bytes and restart markers. Incomplete or unsupported exports still fail safely. Source files are untouched; no metadata guard is simply disabled.

The helper is intentionally limited to freshly rendered output: the image decoder has already applied source orientation. It must not be used to strip EXIF directly from arbitrary originals. PNG chunk handling follows the [W3C PNG specification](https://www.w3.org/TR/png/), preserving display-related chunks while removing descriptive metadata.

No dependencies, network calls, headers, cache settings, processing algorithms, document-photo rules/locks or app icons changed. Retouch remains lazy loaded.

## Verification

- Baseline: frozen install, 81 tests, TypeScript and production build passed on Node 24 / pnpm 11.25.0.
- Added six Node regression tests: PNG/JPEG metadata cleanup, pixel/colour container preservation, progressive-scan metadata, byte-identical clean files, input immutability, trailing data/non-zero offsets, malformed and unsupported input rejection. Expanded suite: 87 passing tests.
- Native macOS Safari: reproduced the original failure before the change. After the change, the real encoding fixture produced PNG and JPEG with zero recognised descriptive metadata containers and pixel-for-pixel identical decoded pixels before/after cleanup. Visible repair, all three reduction workers and cancellation checks passed.
- Chromium in-app browser: all ten actual-component export scenarios passed, including the three processing modes and three export routes, PNG/JPEG decoding, no brush strokes, stale-file prevention, comparison, Undo/Redo, focus and the unhealed-selection lock; no console errors/warnings.
- The same ten actual-component scenarios also passed in native macOS Safari. Final frozen install, 87 tests, TypeScript (including both browser fixtures) and production build passed.
- Physical iPhone Safari remains unverified. No claim is made about invisible-watermark or AI-detector effectiveness from these export tests.
