# Experimental invisible-watermark reduction — 26 November 2026

## Scope and evidence limits

This follows the initial Retouch release at `a7d6dbc`. It adds actual local pixel processing to the web and Mac tool, rather than relabelling metadata removal. No image upload, detector API, runtime dependency, AI model, provider account or billing change is introduced. Existing Retouch icon/manifest configuration is retained; the new worker is lazy. Document-photo rules, export locks, cache/security headers and dependency locks are unchanged.

The user explicitly accepted that every detector cannot be defeated. That does not establish that the implementation defeats any particular current vendor. **SynthID, current ChatGPT/Gemini watermarks, semantic watermarks and general AI classifiers remain unverified.** No removal percentage or detector score is shown. Images without the tested legacy carrier can still be changed unnecessarily. Broader processing can damage detail without improving watermark disruption.

Research checked:

- [CompVis Stable Diffusion's reference sampling script](https://github.com/CompVis/stable-diffusion/blob/main/scripts/txt2img.py) calls the `invisible-watermark` library's `dwtDct` method. This is a concrete legacy target, not evidence about modern generators.
- [ShieldMnt's reference carrier implementation](https://github.com/ShieldMnt/invisible-watermark/blob/main/imwatermark/maxDct.py) supplies an independent encoder/decoder for a controlled local benchmark. Its MIT licence is retained with the unmodified development-only source in `tests/reference/invisible-watermark/`. SHA-256: `b7f024cd525b793116f6b7ae461ddcb12be0c6004e2ada8a32c7f8fdae398cc3`.
- [Google's SynthID documentation](https://deepmind.google/models/synthid/) describes resistance to common editing/compression. The broad modes here must not be represented as validated SynthID removal.
- [NeurIPS 2024 regeneration research](https://proceedings.neurips.cc/paper_files/paper/2024/hash/10272bfd0371ef960ec557ed6c866058-Abstract-Conference.html) evaluates heavier generative methods. This lightweight implementation does **not** reproduce that model-based pipeline or inherit its results.

## Implemented methods

- **Targeted (default):** randomises the quantisation phase of the legacy default-scale chroma carrier, using Haar low-frequency blocks. Does not decode or replace a payload with a known provenance label. Random seed is generated locally; deterministic seeds exist only for reproducible tests.
- **Balanced:** Targeted plus a 3×3 edge-aware denoiser and 88% down/up bilinear resampling.
- **Stronger:** Targeted plus stronger denoising, 70% resampling and a smooth subpixel warp. This deliberately changes detail and geometry; it is not guaranteed to outperform Targeted.
- All keep the working dimensions and opaque alpha. Transparent images are rejected explicitly. Original input buffers/files are not overwritten. Existing 2,048px working-copy limit still applies.
- Worker cancellation terminates processing without partial application. Preview does not edit the working photo; accepting adds one undo snapshot, discarding changes nothing. Editing/export/Keep are blocked while a preview needs a decision. Preview is brought into view and focused; before-processing comparison is accessible next to accept/discard.
- Pixel-change measurements describe RGB differences only, never watermark confidence or perceptual acceptability.

## Independent legacy benchmark

`tests/reference/benchmark-watermarks.py` uses the unmodified upstream encoder/decoder, OpenCV 4.12.0.88 and PyWavelets 1.8.0 in a temporary Python environment. These are not app dependencies. It embeds fictional payload `TEST` into three bundled practice photos at 256×256. The fixtures, hashes and raw results are committed under `tests/fixtures/watermarks/`. No user photo or external detector was used. Reduction seed: 1927.

| Fixture | Matching payload bits before /32 | Targeted after /32 | Balanced after /32 | Stronger after /32 | Targeted PSNR vs input |
| --- | ---: | ---: | ---: | ---: | ---: |
| Lake | 32 | 16 | 20 | 19 | 42.88 dB |
| Coast | 26 | 17 | 19 | 19 | 43.42 dB |
| Village | 21 | 13 | 19 | 19 | 42.91 dB |

Only Lake is a fully recovered positive control. Coast/Village had imperfect baseline decoding and are not counted as independent successful removal cases. Initial smooth/texture probes also decoded poorly before processing and were unsuitable positive controls. The Lake payload is disrupted; this is evidence for this fixture/legacy decoder, **not** a general watermark-free result. PSNR measures mathematical pixel similarity; it does not establish visual quality or undetectability.

To reproduce: run the reference Python script to regenerate fixtures, apply `reduceWatermark` to the raw RGBA with seed 1927, then pass the output directory to the same Python script. Normal Node tests do not require Python: they verify fixture hashes, the fully decoded positive control, disruption across four seeds, quality bounds, input immutability, dimensions/alpha, progress, odd sizes, seed validation and transparency rejection.

## Verification

- Baseline frozen install, 75 tests, TypeScript and build passed using Node 24 / pnpm 11.25.0.
- Expanded suite: 81 tests pass (six new); final TypeScript/build checks repeated before release.
- Actual browser worker fixture: all three modes returned changed opaque images; cancellation returned no partial output. Existing visible healing, untouched outside pixels, PNG/JPEG decoding and metadata checks still pass.
- Browser UI: Targeted preview, before/after, discard, accept, Undo/Redo, Stronger preview and processed 1200×800 PNG export observed; export blocked while preview pending. No console warnings/errors. Phone 390×844 comparison/accept/discard layout inspected.
- Mac package, native save and production build verification are performed during release and reported in the completion message.
- Remaining unverified: current proprietary watermarks/detectors, physical iPhone Safari, Intel Mac and low-memory/full-disk conditions. No claim of removal on those targets is made.
