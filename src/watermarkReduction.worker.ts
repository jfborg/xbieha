import { reduceWatermark } from './watermarkReduction.ts';
import type { ReductionMode } from './watermarkReduction.ts';
import type { Pixels } from './retouchPixels.ts';

self.onmessage = (event: MessageEvent<Pixels & { mode: ReductionMode; seed: number }>) => {
  try {
    const result = reduceWatermark(event.data, event.data.mode, event.data.seed, progress => self.postMessage({ progress }));
    self.postMessage(result, { transfer: [result.data.buffer] });
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : 'Experimental processing failed. Your photo is unchanged.' }); }
};
