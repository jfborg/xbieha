import type { VideoSaveHost } from './videoSave.ts';
import { shareImageFile } from './photoShare.ts';
import type { ShareHost } from './photoShare.ts';

export async function saveRetouchedFile(file: File, host: VideoSaveHost, shareHost: ShareHost) {
  if (!host.showSaveFilePicker) return { status: await shareImageFile(file, shareHost) };
  let handle;
  try {
    handle = await host.showSaveFilePicker({ suggestedName: file.name, types: [{ description: 'Image', accept: { [file.type]: [file.type === 'image/png' ? '.png' : '.jpg'] } }] });
  } catch (error) { if (error instanceof Error && error.name === 'AbortError') return { status: 'cancelled' }; throw error; }
  const writer = await handle.createWritable();
  try { await writer.write(file); await writer.close(); }
  catch (error) { await writer.abort().catch(() => {}); throw error; }
  return { status: 'saved', name: handle.name };
}
