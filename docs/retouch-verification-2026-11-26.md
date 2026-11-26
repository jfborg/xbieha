# Retouch verification — 26 November 2026

## Scope

Add Xbieha Retouch to the web and Mac studio with visible mark repair and fresh image exports. The existing desktop checkout starts at `58d5c5a`; web main is `1d60c5c`. The already-implemented Mac bridge is conditional and retains the web's existing browser storage. No provider, network service, dependency, cache policy, cross-origin header or document-photo rule is changed.

## Capability limitation

The requested universal invisible-watermark removal and AI-undetectability cannot be substantiated. This release implements visible healing/clone and omission of embedded source metadata, with explicit “not tested or verified removed” status for pixel watermarks and no detector-score claims. It does not add a pretend SynthID removal switch. Reference: Google's SynthID explanation (https://deepmind.google/blog/identifying-ai-generated-images-with-synthid/) and C2PA's durable-credentials FAQ (https://c2pa.org/faqs/).

## Automatic checks

- Baseline: frozen install, 64 tests, explicit TypeScript check and production build passed on Node 24.22.3 / pnpm 11.25.0.
- Current suite: 75 tests, all passing (11 new); TypeScript and production build pass.
- Tests verify complete opaque repair, exact unselected pixels and immutable inputs; corner selection; repeating texture preservation; bad/large/empty masks; transparent donor exclusion; clone clipping/feathering; structural JPEG/PNG/WebP metadata inspection; unsupported formats; native save cancellation and failed-write abort.
- Actual browser fixture: worker filled 2,566 pixels without holes or changes outside the selection; PNG (1,812 bytes) and JPEG (1,050 bytes) both decoded at 256×192 with no recognised metadata containers; terminating the worker delivered no partial result.
- Repair/vision/video/PDF remain lazy; no package or lockfile changes. The protected compliance/passport/visionRules files and document export locks remain unchanged.

## Browser checks

- In-app browser: painted an 80px brush across fictional SAMPLE lettering on the bundled coastline photo. Heal removed the lettering, reconstructed paving texture and left no transparent gap. Undo restored the selection and original lettering; redo restored the repair; original comparison displayed the untouched photo.
- Prepared real 1200×800 PNG and JPEG previews without errors. The in-app browser's media-download automation stalled; download-to-disk completion in that browser is not claimed. Real encoding/decoding is verified in the browser fixture and the save adapter has unit tests.
- Kept the repaired photo in My projects, reloaded, opened the saved card and visually confirmed the repaired image survived.
- Phone-sized 390×844 canvas and control layout inspected. Navigation received a two-row adjustment for eight destinations.
- Console: no warnings/errors during repair and export preparation.

## Installed Mac checks

- Built and installed the locally signed Apple silicon package. Verified its signature before replacing the previous app; retained the previous app in `/tmp/Xbieha-before-retouch-20261126.app`. Existing library storage was not moved or replaced.
- Opened Retouch, painted over the fictional practice lettering with a 79px brush (1.8% selection), and completed healing in the actual packaged worker.
- Prepared PNG, clicked Save image…, selected `/private/tmp` in the native macOS save window, and saved `xbieha-retouch-mac-proof.png`. Independent PNG decoding found 1200×800 pixels, 2,018,008 bytes, only IHDR/IDAT/IEND chunks, and alpha 255 for every pixel: no transparent gap.
- Kept the repaired copy in My projects, quit the app, relaunched, reopened the saved project and visually confirmed the repaired paving and “Saved on your Mac” status.
- Verified the custom Retouch icon assets and manifest configuration. Main Mac app branding remains Xbieha.

## Remaining checks

- Physical iPhone Safari photo-library saving and gestures, Intel Macs, huge/complex overlays, low-memory and full-disk behaviour are not verified.
- Quality is image-dependent: a filled area may need smaller strokes or manual Clone refinement. There is no guarantee of recovering the exact hidden background.
- No invisible-watermark/detector testing or evasion success is claimed.
