export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type Point = { x: number; y: number };
export type Area = { x: number; y: number; width: number; height: number };

// Whole pixels a brush movement can touch, clipped to the image.
export function strokeBounds(from: Point, to: Point, radius: number, width: number, height: number): Area | null {
  const x = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius)), y = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius));
  const right = Math.min(width, Math.ceil(Math.max(from.x, to.x) + radius) + 1), bottom = Math.min(height, Math.ceil(Math.max(from.y, to.y) + radius) + 1);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

// Translucent copper RGBA pixels showing the selected part of one area.
export function maskOverlay(mask: Uint8Array, imageWidth: number, area: Area) {
  const out = new Uint8ClampedArray(area.width * area.height * 4);
  for (let y = 0; y < area.height; y++) for (let x = 0; x < area.width; x++) {
    if (!mask[(area.y + y) * imageWidth + area.x + x]) continue;
    const i = (y * area.width + x) * 4;
    out[i] = 226; out[i + 1] = 173; out[i + 2] = 133; out[i + 3] = 155;
  }
  return out;
}

export function paintMask(mask: Uint8Array, width: number, height: number, from: Point, to: Point, radius: number, erase = false) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y), steps = Math.max(1, Math.ceil(distance / Math.max(1, radius / 3)));
  for (let step = 0; step <= steps; step++) {
    const cx = from.x + (to.x - from.x) * step / steps, cy = from.y + (to.y - from.y) * step / steps;
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, Math.ceil(cy + radius)); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, Math.ceil(cx + radius)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 <= radius ** 2) mask[y * width + x] = erase ? 0 : 1;
      }
    }
  }
}

// Clone from an immutable pre-stroke image: repeated stamps cannot feed back into themselves.
export function cloneStroke(destination: Pixels, source: Pixels, from: Point, to: Point, offset: Point, radius: number) {
  const { width, height, data } = destination, steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 4)));
  for (let step = 0; step <= steps; step++) {
    const cx = from.x + (to.x - from.x) * step / steps, cy = from.y + (to.y - from.y) * step / steps;
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, Math.ceil(cy + radius)); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, Math.ceil(cx + radius)); x++) {
        const d = Math.hypot(x - cx, y - cy) / radius, sx = Math.round(x + offset.x), sy = Math.round(y + offset.y);
        if (d >= 1 || sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        const i = (y * width + x) * 4, s = (sy * width + sx) * 4;
        if (source.data[s + 3] === 0) continue;
        const weight = Math.min(1, (1 - d) / .2);
        for (let c = 0; c < 4; c++) data[i + c] = data[i + c] * (1 - weight) + source.data[s + c] * weight;
      }
    }
  }
}

// Exemplar filling: search intact patches, match their known surroundings, then
// copy texture only into selected pixels. Runs in a worker, never punches holes.
export function healPixels(image: Pixels, selection: Uint8Array, progress: (value: number) => void = () => {}) {
  const { width: w, height: h, data: original } = image, n = w * h;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || n > 2048 ** 2 || original.length !== n * 4 || selection.length !== n) throw new Error('This image is outside the supported repair size.');
  const mask = Uint8Array.from(selection, value => value ? 1 : 0), output = new Uint8ClampedArray(original);
  let remaining = mask.reduce((sum, value) => sum + value, 0);
  const total = remaining;
  if (!total) throw new Error('Brush over a mark first.');
  if (total > n * .15) throw new Error('Repair a smaller area at a time (under 15% of the photo).');
  const r = 4, stride = w + 1, integral = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x] || original[(y * w + x) * 4 + 3] < 250 ? 1 : 0;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
    }
  }
  const intact = (x: number, y: number) => {
    if (x < r || y < r || x >= w - r || y >= h - r) return false;
    const x0 = x - r, y0 = y - r, x1 = x + r + 1, y1 = y + r + 1;
    return integral[y1 * stride + x1] - integral[y0 * stride + x1] - integral[y1 * stride + x0] + integral[y0 * stride + x0] === 0;
  };
  const donors: number[] = [];
  const donorStep = Math.max(2, Math.floor(Math.sqrt(n / 4096)));
  for (let y = r; y < h - r; y += donorStep) for (let x = r; x < w - r; x += donorStep) if (intact(x, y)) donors.push(y * w + x);
  if (!donors.length) throw new Error('There is not enough intact, opaque background to fill this area. Try a smaller selection or Clone.');
  const queue: number[] = [], queued = new Uint8Array(n);
  const enqueue = (i: number) => { if (i >= 0 && i < n && mask[i] && !queued[i]) { queue.push(i); queued[i] = 1; } };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (mask[i] && ((x > 0 && !mask[i - 1]) || (x < w - 1 && !mask[i + 1]) || (y > 0 && !mask[i - w]) || (y < h - 1 && !mask[i + w]))) enqueue(i);
  }
  let seed = 123456789, head = 0, iterations = 0;
  const random = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  while (head < queue.length) {
    const target = queue[head++];
    if (!mask[target]) continue;
    const tx = target % w, ty = Math.floor(target / w), known: { dx: number; dy: number; i: number }[] = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = tx + dx, y = ty + dy;
      if (x >= 0 && y >= 0 && x < w && y < h && !mask[y * w + x] && output[(y * w + x) * 4 + 3] >= 250) known.push({ dx, dy, i: (y * w + x) * 4 });
    }
    // Include distant donors, but favour nearby matches when errors are equal.
    let best = donors[0], bestScore = Infinity;
    const score = (sx: number, sy: number) => {
      if (!intact(sx, sy)) return;
      let error = ((sx - tx) ** 2 + (sy - ty) ** 2) * .00001;
      for (let k = 0; k < known.length; k += 2) {
        const p = known[k], i = ((sy + p.dy) * w + sx + p.dx) * 4;
        for (let c = 0; c < 3; c++) error += (output[p.i + c] - original[i + c]) ** 2;
        if (error >= bestScore) return;
      }
      if (error < bestScore) { bestScore = error; best = sy * w + sx; }
    };
    for (let y = Math.max(r, ty - 64); y < Math.min(h - r, ty + 65); y += 4) for (let x = Math.max(r, tx - 64); x < Math.min(w - r, tx + 65); x += 4) score(x, y);
    for (let k = 0; k < 128; k++) { const d = donors[Math.floor(random() * donors.length)]; score(d % w, Math.floor(d / w)); }
    const bx = best % w, by = Math.floor(best / w);
    for (let y = by - 3; y <= by + 3; y++) for (let x = bx - 3; x <= bx + 3; x++) score(x, y);
    const sx = best % w, sy = Math.floor(best / w);
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = tx + dx, y = ty + dy, i = y * w + x;
      if (x < 0 || y < 0 || x >= w || y >= h || !mask[i]) continue;
      const s = ((sy + dy) * w + sx + dx) * 4;
      output.set(original.subarray(s, s + 4), i * 4); mask[i] = 0; remaining--;
      if (x > 0) enqueue(i - 1); if (x < w - 1) enqueue(i + 1); enqueue(i - w); enqueue(i + w);
    }
    if (++iterations % 12 === 0) progress(1 - remaining / total);
  }
  if (remaining) throw new Error('This selection could not be filled completely. Try smaller strokes.');
  progress(1);
  return output;
}
