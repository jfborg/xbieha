// Development-only checks that camera-size photos keep every pixel.
import { createRoot } from 'react-dom/client';
import RetouchStudio from '../src/RetouchStudio';
import { imageFromSource } from '../src/model';
import type { Project } from '../src/model';
import '../src/styles.css';

const fixture = document.querySelector<HTMLDivElement>('#fixture')!, output = document.querySelector<HTMLPreElement>('#result')!, run = document.querySelector<HTMLButtonElement>('#run')!;
const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
async function until(check: () => unknown, message: string) { const end = performance.now() + 90000; while (!check()) { const problem = fixture.querySelector('.retouch-error')?.textContent; assert(!problem, problem || ''); assert(performance.now() < end, message); await pause(20); } }
const find = (label: string) => [...fixture.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent?.trim()) === label);
async function click(label: string) { await until(() => find(label) && !find(label)!.disabled, `Unavailable button: ${label}`); find(label)!.click(); await pause(); }
const layer = (index: number) => fixture.querySelectorAll<HTMLCanvasElement>('.retouch-photo canvas')[index];
// Hash every pixel in bands, so checking does not need another whole copy.
function hash(source: HTMLCanvasElement | HTMLImageElement, width: number, height: number) {
  const band = document.createElement('canvas'); band.width = width; band.height = 512; const ctx = band.getContext('2d', { willReadFrequently: true })!; let value = 17;
  for (let y = 0; y < height; y += 512) { ctx.clearRect(0, 0, width, 512); ctx.drawImage(source, 0, -y); const words = new Uint32Array(ctx.getImageData(0, 0, width, 512).data.buffer); for (let i = 0; i < words.length; i++) value = Math.imul(value ^ words[i], 16777619); }
  band.width = band.height = 1; return value >>> 0;
}
function stroke(x: number, y: number, x2 = x) {
  const b = layer(1).getBoundingClientRect(), times: number[] = [];
  const send = (type: string, at: number) => { const start = performance.now(); layer(1).dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: b.left + at * b.width, clientY: b.top + y * b.height })); times.push(performance.now() - start); };
  send('pointerdown', x); for (let i = 1; i <= 10; i++) send('pointermove', x + (x2 - x) * i / 10); send('pointerup', x2);
  return Math.max(...times.slice(1, -1));
}
async function photo(width: number, height: number) {
  const c = document.createElement('canvas'); c.width = width; c.height = height; const ctx = c.getContext('2d')!;
  ctx.drawImage(await imageFromSource('/samples/coast.jpg'), 0, 0, width, height);
  for (let i = 0; i < 4000; i++) { ctx.fillStyle = `hsl(${i * 37 % 360} 40% ${30 + i % 40}%)`; ctx.fillRect(i * 7919 % width, i * 6101 % height, 2, 1); }
  ctx.fillStyle = '#fff'; ctx.font = `bold ${width / 26}px sans-serif`; ctx.fillText('SAMPLE', width * .4, height * .5);
  const blob = await new Promise<Blob>(resolve => c.toBlob(b => resolve(b!), 'image/jpeg', .9)); c.width = c.height = 1;
  return new File([blob], `fictional-${width}.jpg`, { type: 'image/jpeg' });
}
const timed = async (work: () => Promise<unknown>) => { const start = performance.now(); await work(); return `${((performance.now() - start) / 1000).toFixed(1)}s`; };

run.addEventListener('click', async () => {
  run.disabled = true; const messages: string[] = []; let root: ReturnType<typeof createRoot> | undefined;
  const capture = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = () => {};
  try {
    for (const [width, height] of [[4032, 3024], [6000, 4000], [8160, 6120]]) {
      const kept: Project[] = []; root = createRoot(fixture);
      root.render(<RetouchStudio active onBack={() => {}} onKeep={project => kept.push(project)} notify={() => {}}/>);
      await until(() => fixture.querySelector('input[type="file"]'), 'Studio did not mount');
      const file = await photo(width, height), files = new DataTransfer(); files.items.add(file);
      const opening = await timed(async () => { const input = fixture.querySelector<HTMLInputElement>('input[type="file"]')!; input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true })); await until(() => layer(0)?.width === width && !find('Change photo')?.disabled, 'Photo did not open at full size'); });
      assert(layer(0).height === height && !fixture.textContent!.includes('resized working copy'), 'Photo was resized');
      const original = hash(layer(0), width, height), brush = stroke(.4, .485, .53); await pause();
      const healing = await timed(async () => { await click('Heal painted area'); await until(() => fixture.querySelector('.retouch-selection')?.textContent?.includes('No area selected'), 'Repair did not finish'); });
      const healed = hash(layer(0), width, height); assert(healed !== original, 'Heal changed nothing');
      await click('Clone'); stroke(.8, .8); await pause(); const cloning = stroke(.2, .2, .35); await pause();
      const edited = hash(layer(0), width, height); assert(edited !== healed, 'Clone changed nothing');
      await click('Compare original'); assert(hash(layer(0), width, height) === original, 'Compare does not show the exact original');
      await click('Showing original'); assert(hash(layer(0), width, height) === edited, 'Leaving Compare lost an edit');
      const undo = 'Undo repair or selection', redo = 'Redo repair or selection';
      for (let i = 0; i < 3; i++) await click(undo); assert(hash(layer(0), width, height) === original && find(undo)!.disabled, 'Undo did not restore the exact original');
      for (let i = 0; i < 3; i++) await click(redo); assert(hash(layer(0), width, height) === edited, 'Redo did not restore the edits');
      await click('Export clean image'); const png = await timed(async () => { await click('Prepare image'); await until(() => fixture.querySelector('.retouch-export img'), 'Export did not finish'); });
      const image = fixture.querySelector<HTMLImageElement>('.retouch-export img')!; await image.decode();
      assert(image.naturalWidth === width && image.naturalHeight === height, 'Export is not full size'); assert(hash(image, width, height) === edited, 'PNG export differs from the edited photo');
      const size = fixture.querySelector('.retouch-export p')!.textContent!.match(/[\d.]+ MB/)![0]; await click('Close export');
      const keeping = await timed(async () => { await click('Keep in My projects'); await until(() => kept.length, 'Copy was not kept'); });
      const copy = kept[0].photos[0]; assert(copy.width === width && copy.height === height && copy.src.startsWith('data:image/jpeg'), 'Kept copy is not a full-size JPEG');
      messages.push(`PASS: ${width}×${height} (${Math.round(width * height / 1e6)} MP): open ${opening}, slowest brush move ${brush.toFixed(0)} ms, heal ${healing}, slowest clone move ${cloning.toFixed(0)} ms, PNG ${png} (${size}), keep ${keeping} (${(copy.src.length / 1048576).toFixed(1)} MB). Compare, Undo, Redo and export exact.`);
      output.textContent = messages.join('\n'); root.unmount(); root = undefined; await pause(300);
    }
    output.textContent += '\nALL 3 LARGE-PHOTO SCENARIOS PASSED';
  } catch (error) { output.textContent = messages.join('\n') + `\nFAIL: ${error instanceof Error ? error.message : String(error)}`; }
  finally { root?.unmount(); Element.prototype.setPointerCapture = capture; run.disabled = false; }
});
