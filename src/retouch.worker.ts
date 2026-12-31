import { readTile, repair, tileKeys } from './retouchPixels.ts';
self.onmessage = (event: MessageEvent<{ width: number; height: number; data: Uint8ClampedArray; mask: Uint8Array }>) => {
  try {
    const { width, height, mask } = event.data, image = { width, height, data: event.data.data };
    // Send back only the squares that hold repaired pixels, not the whole photo.
    const touched = tileKeys({ x: 0, y: 0, width, height }, width).filter(key => readTile(key, image, mask, { mask: true }).mask!.includes(1));
    image.data = repair(image, mask, progress => self.postMessage({ progress }));
    const tiles = touched.map(key => readTile(key, image, mask, { data: true }));
    self.postMessage({ tiles }, { transfer: tiles.map(tile => tile.data!.buffer) });
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : 'This repair could not be completed.' }); }
};
