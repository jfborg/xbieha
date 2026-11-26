import { healPixels } from './retouchPixels.ts';
self.onmessage = (event: MessageEvent<{ width: number; height: number; data: Uint8ClampedArray; mask: Uint8Array }>) => {
  try {
    const data = healPixels(event.data, event.data.mask, progress => self.postMessage({ progress }));
    self.postMessage({ data }, { transfer: [data.buffer] });
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : 'This repair could not be completed.' }); }
};
