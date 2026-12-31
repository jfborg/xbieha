export type Pixels = { width: number; height: number; data: Uint8ClampedArray };
export type Point = { x: number; y: number };
export type Area = { x: number; y: number; width: number; height: number };
// A saved square of the photo, its selection, or both. Undo keeps only these.
export type Tile = Area & { key: number; data?: Uint8ClampedArray; mask?: Uint8Array };

export const TILE = 256, FULL_LIMIT = 50_000_000, SMALL_LIMIT = 4096 ** 2, HEAL_EDGE = 2048;

// Largest working size within a pixel budget, keeping the photo's proportions.
export function workingSize(width: number, height: number, limit: number) {
  const scale = Math.min(1, Math.sqrt(limit / (width * height)));
  return scale === 1 ? { width, height } : { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

const tileColumns = (width: number) => Math.ceil(width / TILE);
export function tileKeys(area: Area, width: number) {
  const keys: number[] = [], columns = tileColumns(width);
  for (let y = Math.floor(area.y / TILE); y * TILE < area.y + area.height; y++) for (let x = Math.floor(area.x / TILE); x * TILE < area.x + area.width; x++) keys.push(y * columns + x);
  return keys;
}
export function tileArea(key: number, width: number, height: number): Area {
  const columns = tileColumns(width), x = key % columns * TILE, y = Math.floor(key / columns) * TILE;
  return { x, y, width: Math.min(TILE, width - x), height: Math.min(TILE, height - y) };
}
export function readTile(key: number, image: Pixels, mask: Uint8Array, parts: { data?: boolean; mask?: boolean }): Tile {
  const area = tileArea(key, image.width, image.height), size = area.width * area.height;
  const tile: Tile = { key, ...area, ...(parts.data && { data: new Uint8ClampedArray(size * 4) }), ...(parts.mask && { mask: new Uint8Array(size) }) };
  for (let row = 0; row < area.height; row++) {
    const start = (area.y + row) * image.width + area.x;
    tile.data?.set(image.data.subarray(start * 4, (start + area.width) * 4), row * area.width * 4);
    tile.mask?.set(mask.subarray(start, start + area.width), row * area.width);
  }
  return tile;
}
export function writeTile(tile: Tile, image: Pixels, mask: Uint8Array) {
  for (let row = 0; row < tile.height; row++) {
    const start = (tile.y + row) * image.width + tile.x, from = row * tile.width;
    if (tile.data) image.data.set(tile.data.subarray(from * 4, (from + tile.width) * 4), start * 4);
    if (tile.mask) mask.set(tile.mask.subarray(from, from + tile.width), start);
  }
}
export const tileBytes = (tiles: Tile[]) => tiles.reduce((sum, tile) => sum + (tile.data?.length || 0) + (tile.mask?.length || 0), 0);

// Whole pixels a brush movement can touch, clipped to the image.
export function strokeBounds(from: Point, to: Point, radius: number, width: number, height: number): Area | null {
  const x = Math.max(0, Math.floor(Math.min(from.x, to.x) - radius)), y = Math.max(0, Math.floor(Math.min(from.y, to.y) - radius));
  const right = Math.min(width, Math.ceil(Math.max(from.x, to.x) + radius) + 1), bottom = Math.min(height, Math.ceil(Math.max(from.y, to.y) + radius) + 1);
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

// Translucent copper RGBA pixels showing the selected part of one area. Large
// photos use a smaller overlay: one pixel stands for a step × step square, lit
// if any part is selected, so no leftover selection is ever hidden.
export function maskOverlay(mask: Uint8Array, imageWidth: number, area: Area, step = 1) {
  const width = Math.ceil(area.width / step), out = new Uint8ClampedArray(width * Math.ceil(area.height / step) * 4);
  for (let y = 0; y < area.height; y++) for (let x = 0; x < area.width; x++) {
    if (!mask[(area.y + y) * imageWidth + area.x + x]) continue;
    const i = (Math.floor(y / step) * width + Math.floor(x / step)) * 4;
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

// Clone from the photo as it was before the stroke, so repeated stamps cannot feed
// back into themselves. When source and destination are the same photo, `held` has
// the pre-stroke tiles for every area this stroke can have changed.
export function cloneStroke(destination: Pixels, source: Pixels, from: Point, to: Point, offset: Point, radius: number, held?: Map<number, Tile>) {
  const columns = tileColumns(source.width); let heldKey = -1, tile: Tile | undefined;
  const { width, height, data } = destination, steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 4)));
  for (let step = 0; step <= steps; step++) {
    const cx = from.x + (to.x - from.x) * step / steps, cy = from.y + (to.y - from.y) * step / steps;
    for (let y = Math.max(0, Math.floor(cy - radius)); y <= Math.min(height - 1, Math.ceil(cy + radius)); y++) {
      for (let x = Math.max(0, Math.floor(cx - radius)); x <= Math.min(width - 1, Math.ceil(cx + radius)); x++) {
        const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2) / radius, sx = Math.round(x + offset.x), sy = Math.round(y + offset.y);
        if (d >= 1 || sx < 0 || sy < 0 || sx >= width || sy >= height) continue;
        if (held) { const key = Math.floor(sy / TILE) * columns + Math.floor(sx / TILE); if (key !== heldKey) { heldKey = key; tile = held.get(key); } }
        const pixels = tile?.data || source.data, i = (y * width + x) * 4, s = tile?.data ? ((sy - tile.y) * tile.width + sx - tile.x) * 4 : (sy * width + sx) * 4;
        if (pixels[s + 3] === 0) continue;
        const weight = Math.min(1, (1 - d) / .2);
        for (let c = 0; c < 4; c++) data[i + c] = data[i + c] * (1 - weight) + pixels[s + c] * weight;
      }
    }
  }
}

// Exemplar filling: search intact patches, match their known surroundings, then
// copy texture only into selected pixels. Runs in a worker, never punches holes.
type Filled = (target: Point, source: Point, cells: number[]) => void;
export function healPixels(image: Pixels, selection: Uint8Array, progress: (value: number) => void = () => {}, detail?: { margin: number; filled: Filled }) {
  const { width: w, height: h, data: original } = image, n = w * h;
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || n > HEAL_EDGE ** 2 || original.length !== n * 4 || selection.length !== n) throw new Error('This image is outside the supported repair size.');
  const mask = Uint8Array.from(selection, value => value ? 1 : 0), output = new Uint8ClampedArray(original);
  let remaining = mask.reduce((sum, value) => sum + value, 0);
  const total = remaining;
  if (!total) throw new Error('Brush over a mark first.');
  if (!detail && total > n * .15) throw new Error('Repair a smaller area at a time (under 15% of the photo).');
  const r = 4, stride = w + 1, integral = new Uint32Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += mask[y * w + x] || original[(y * w + x) * 4 + 3] < 250 ? 1 : 0;
      integral[(y + 1) * stride + x + 1] = integral[y * stride + x + 1] + row;
    }
  }
  const m = r + (detail?.margin || 0);
  const intact = (x: number, y: number) => {
    if (x < m || y < m || x >= w - m || y >= h - m) return false;
    const x0 = x - m, y0 = y - m, x1 = x + m + 1, y1 = y + m + 1;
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
    const sx = best % w, sy = Math.floor(best / w), cells: number[] = [];
    for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
      const x = tx + dx, y = ty + dy, i = y * w + x;
      if (x < 0 || y < 0 || x >= w || y >= h || !mask[i]) continue;
      const s = ((sy + dy) * w + sx + dx) * 4;
      output.set(original.subarray(s, s + 4), i * 4); mask[i] = 0; remaining--; if (detail) cells.push(i);
      if (x > 0) enqueue(i - 1); if (x < w - 1) enqueue(i + 1); enqueue(i - w); enqueue(i + w);
    }
    detail?.filled({ x: tx, y: ty }, { x: sx, y: sy }, cells);
    if (++iterations % 12 === 0) progress(1 - remaining / total);
  }
  if (remaining) throw new Error('This selection could not be filled completely. Try smaller strokes.');
  progress(1);
  return output;
}

// Photos above the healing size are matched on a smaller copy, which keeps speed
// and texture scale the same for every photo. Each match is then lined up and
// filled with full-size pixels, in place. Only selected pixels change.
export function repair(image: Pixels, selection: Uint8Array, progress: (value: number) => void = () => {}): Uint8ClampedArray {
  const { width: w, height: h, data } = image, longest = Math.max(w, h);
  if (longest <= HEAL_EDGE) return healPixels(image, selection, progress);
  if (!Number.isInteger(w) || !Number.isInteger(h) || w < 16 || h < 16 || w * h > FULL_LIMIT || data.length !== w * h * 4 || selection.length !== w * h) throw new Error('This image is outside the supported repair size.');
  let total = 0; for (let i = 0; i < selection.length; i++) if (selection[i]) total++;
  if (!total) throw new Error('Brush over a mark first.');
  if (total > w * h * .15) throw new Error('Repair a smaller area at a time (under 15% of the photo).');
  const k = longest / HEAL_EDGE, cw = Math.max(16, Math.round(w / k)), ch = Math.max(16, Math.round(h / k));
  const edges = (size: number, cells: number) => Int32Array.from({ length: cells + 1 }, (_, i) => Math.round(i * size / cells));
  const left = edges(w, cw), top = edges(h, ch), small = new Uint8ClampedArray(cw * ch * 4), smallMask = new Uint8Array(cw * ch);
  for (let cy = 0; cy < ch; cy++) for (let cx = 0; cx < cw; cx++) {
    let red = 0, green = 0, blue = 0, alpha = 255, count = 0, selected = 0;
    for (let y = top[cy]; y < top[cy + 1]; y++) for (let x = left[cx]; x < left[cx + 1]; x++) {
      const p = y * w + x, i = p * 4;
      if (selection[p]) selected = 1;
      red += data[i]; green += data[i + 1]; blue += data[i + 2]; if (data[i + 3] < alpha) alpha = data[i + 3]; count++;
    }
    const c = cy * cw + cx, i = c * 4;
    small[i] = red / count; small[i + 1] = green / count; small[i + 2] = blue / count; small[i + 3] = alpha; smallMask[c] = selected;
  }
  const open = Uint8Array.from(selection), reach = Math.max(1, Math.ceil(k / 2)), sample = Math.max(1, Math.round(k * 9 / 14)), r = 4;
  healPixels({ width: cw, height: ch, data: small }, smallMask, progress, { margin: 2, filled(target, source, cells) {
    const ox = left[source.x] - left[target.x], oy = top[source.y] - top[target.y], known: number[] = [];
    const x0 = left[Math.max(0, target.x - r)], x1 = left[Math.min(cw, target.x + r + 1)], y0 = top[Math.max(0, target.y - r)], y1 = top[Math.min(ch, target.y + r + 1)];
    for (let y = y0; y < y1; y += sample) for (let x = x0; x < x1; x += sample) if (!open[y * w + x] && data[(y * w + x) * 4 + 3] >= 250) known.push(y * w + x);
    // The small copy is only accurate to a few full-size pixels. Line the match up.
    let bx = 0, by = 0, bestError = Infinity;
    if (known.length) for (let dy = -reach; dy <= reach; dy++) for (let dx = -reach; dx <= reach; dx++) {
      let error = (dx * dx + dy * dy) * .01; const shift = (oy + dy) * w + ox + dx;
      for (const p of known) { const i = p * 4, s = (p + shift) * 4; for (let c = 0; c < 3; c++) error += (data[i + c] - data[s + c]) ** 2; if (error >= bestError) break; }
      if (error < bestError) { bestError = error; bx = dx; by = dy; }
    }
    const shift = (oy + by) * w + ox + bx;
    for (const cell of cells) {
      const cx = cell % cw, cy = Math.floor(cell / cw);
      for (let y = top[cy]; y < top[cy + 1]; y++) for (let x = left[cx]; x < left[cx + 1]; x++) {
        const p = y * w + x; if (!open[p]) continue;
        const i = p * 4, s = (p + shift) * 4;
        data[i] = data[s]; data[i + 1] = data[s + 1]; data[i + 2] = data[s + 2]; data[i + 3] = data[s + 3]; open[p] = 0;
      }
    }
  } });
  return data;
}
