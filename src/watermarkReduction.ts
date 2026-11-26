import type { Pixels } from './retouchPixels.ts';

export type ReductionMode = 'targeted' | 'balanced' | 'strong';
export type ReductionStats = { changedPercent: number; meanChange: number; psnr: number | null };
export const reductionModes = [
  { id: 'targeted', label: 'Targeted', detail: 'Legacy DWT-DCT · small colour changes' },
  { id: 'balanced', label: 'Balanced', detail: 'Adds denoising & resampling · softer detail' },
  { id: 'strong', label: 'Stronger', detail: 'Adds a slight warp · more visible changes' },
] as const;

function validate(image: Pixels, mode: ReductionMode, seed: number) {
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 16 || image.height < 16 || image.width > 2048 || image.height > 2048 || !(image.data instanceof Uint8ClampedArray) || image.data.length !== image.width * image.height * 4) throw new Error('Choose a photo between 16 pixels and a 2,048 px long edge.');
  if (!reductionModes.some(item => item.id === mode) || !Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) throw new Error('Invalid experimental processing settings.');
  for (let i = 3; i < image.data.length; i += 4) if (image.data[i] !== 255) throw new Error('This experiment needs an opaque photo. Export a JPEG copy first to flatten transparency. Your photo is unchanged.');
}

// Randomise the quantisation phase of the legacy invisible-watermark dwtDct
// chroma carrier (Haar LL, 4×4 blocks, default scale 36). This is not a SynthID
// model or detector. No payload is decoded, claimed absent or replaced by a known label.
function disturbLegacyCarrier(image: Pixels, random: () => number, progress: (value: number) => void) {
  const { width, height, data } = image, out = new Uint8ClampedArray(data), u = new Float32Array(width * height);
  for (let i = 0; i < u.length; i++) { const p = i * 4, y = .299 * data[p] + .587 * data[p + 1] + .114 * data[p + 2]; u[i] = Math.max(0, Math.min(255, Math.round((data[p + 2] - y) * .492 + 128))); }
  for (let by = 0; by + 7 < height; by += 8) {
    for (let bx = 0; bx + 7 < width; bx += 8) {
      let largest = -1, index = 0;
      for (let k = 1; k < 16; k++) {
        const p = (by + Math.floor(k / 4) * 2) * width + bx + (k % 4) * 2;
        const ll = (u[p] + u[p + 1] + u[p + width] + u[p + width + 1]) / 2;
        if (ll > largest) { largest = ll; index = p; }
      }
      const phase = random() < .5 ? .25 : .75;
      const delta = ((Math.floor(largest / 36) + phase) * 36 - largest) / 2;
      for (const i of [index, index + 1, index + width, index + width + 1]) {
        out[i * 4 + 1] = data[i * 4 + 1] - .395 * delta;
        out[i * 4 + 2] = data[i * 4 + 2] + 2.032 * delta;
      }
    }
    if (by % 64 === 0) progress(.2 * by / height);
  }
  progress(.2); return out;
}

function denoise(data: Uint8ClampedArray, width: number, height: number, strong: boolean, progress: (value: number) => void) {
  const out = new Uint8ClampedArray(data), range = strong ? 32 : 18, weights = new Float32Array(256);
  for (let i = 0; i < 256; i++) weights[i] = Math.exp(-i * i / (2 * range * range));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        let sum = 0, total = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const q = (Math.max(0, Math.min(height - 1, y + dy)) * width + Math.max(0, Math.min(width - 1, x + dx))) * 4 + c;
          const weight = weights[Math.abs(data[q] - data[p + c])] * (dx === 0 && dy === 0 ? 2 : 1);
          sum += data[q] * weight; total += weight;
        }
        out[p + c] = sum / total;
      }
    }
    if (y % 32 === 0) progress(.2 + .4 * y / height);
  }
  return out;
}

function resample(data: Uint8ClampedArray, width: number, height: number, targetWidth: number, targetHeight: number, warp: number, phase: number) {
  const out = new Uint8ClampedArray(targetWidth * targetHeight * 4);
  for (let y = 0; y < targetHeight; y++) for (let x = 0; x < targetWidth; x++) {
    const sx = Math.max(0, Math.min(width - 1, (x + .5) * width / targetWidth - .5 + warp * Math.sin(y / 41 + phase)));
    const sy = Math.max(0, Math.min(height - 1, (y + .5) * height / targetHeight - .5 + warp * Math.sin(x / 47 + phase * 1.7)));
    const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(x0 + 1, width - 1), y1 = Math.min(y0 + 1, height - 1), fx = sx - x0, fy = sy - y0, p = (y * targetWidth + x) * 4;
    for (let c = 0; c < 3; c++) out[p + c] = (data[(y0 * width + x0) * 4 + c] * (1 - fx) + data[(y0 * width + x1) * 4 + c] * fx) * (1 - fy) + (data[(y1 * width + x0) * 4 + c] * (1 - fx) + data[(y1 * width + x1) * 4 + c] * fx) * fy;
    out[p + 3] = 255;
  }
  return out;
}

export function measurePixelChange(before: Uint8ClampedArray, after: Uint8ClampedArray): ReductionStats {
  if (!before.length || before.length % 4 || before.length !== after.length) throw new Error('Images must have matching pixels.');
  let squared = 0, absolute = 0, changed = 0;
  for (let p = 0; p < before.length; p += 4) {
    let different = false;
    for (let c = 0; c < 3; c++) { const delta = after[p + c] - before[p + c]; absolute += Math.abs(delta); squared += delta * delta; different ||= delta !== 0; }
    if (different) changed++;
  }
  const samples = before.length / 4 * 3;
  return { changedPercent: changed / (before.length / 4) * 100, meanChange: absolute / samples, psnr: squared === 0 ? null : 10 * Math.log10(255 ** 2 / (squared / samples)) };
}

export function reduceWatermark(image: Pixels, mode: ReductionMode, seed: number, progress: (value: number) => void = () => {}) {
  validate(image, mode, seed);
  let state = seed >>> 0;
  const random = () => { state = (Math.imul(1664525, state) + 1013904223) >>> 0; return state / 4294967296; };
  progress(0);
  let data = disturbLegacyCarrier(image, random, progress);
  if (mode !== 'targeted') {
    data = denoise(data, image.width, image.height, mode === 'strong', progress);
    const scale = mode === 'strong' ? .7 : .88, width = Math.max(16, Math.round(image.width * scale)), height = Math.max(16, Math.round(image.height * scale));
    data = resample(data, image.width, image.height, width, height, 0, 0); progress(.75);
    data = resample(data, width, height, image.width, image.height, mode === 'strong' ? .7 : 0, random() * Math.PI * 2); progress(.95);
  }
  const stats = measurePixelChange(image.data, data); progress(1);
  return { data, stats };
}
