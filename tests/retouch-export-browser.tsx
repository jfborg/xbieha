// Development-only integration checks against the actual React UI and workers.
import { createRoot } from 'react-dom/client';
import RetouchStudio from '../src/RetouchStudio';
import '../src/styles.css';

const fixture = document.querySelector<HTMLDivElement>('#fixture')!;
const output = document.querySelector<HTMLPreElement>('#result')!;
const run = document.querySelector<HTMLButtonElement>('#run')!;
const pause = () => new Promise(resolve => setTimeout(resolve, 20));
function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
async function until(check: () => unknown, message: string) {
  const deadline = performance.now() + 10000;
  while (!check()) {
    assert(performance.now() < deadline, message);
    const error = fixture.querySelector('[role="alert"]');
    assert(!error, error?.textContent || 'Unexpected error');
    await pause();
  }
}
function button(label: string) {
  const found = [...fixture.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent?.trim()) === label);
  assert(found, `Missing button: ${label}`);
  return found;
}
async function click(label: string) {
  const target = button(label);
  assert(!target.disabled, `Disabled button: ${label}`);
  target.click();
  await pause();
}
function imagePixels(image: HTMLCanvasElement | HTMLImageElement) {
  const canvas = document.createElement('canvas');
  canvas.width = image instanceof HTMLImageElement ? image.naturalWidth : image.width;
  canvas.height = image instanceof HTMLImageElement ? image.naturalHeight : image.height;
  canvas.getContext('2d')!.drawImage(image, 0, 0);
  return canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data;
}
const current = () => imagePixels(fixture.querySelector<HTMLCanvasElement>('.retouch-photo canvas')!);
const equal = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.length === b.length && a.every((v, i) => v === b[i]);
async function prepare() {
  await click('Prepare image');
  await until(() => fixture.querySelector<HTMLImageElement>('.retouch-export img')?.complete, 'Export image was not prepared');
  const image = fixture.querySelector<HTMLImageElement>('.retouch-export img')!;
  assert(image.naturalWidth === 192 && image.naturalHeight === 128, 'Wrong export dimensions');
  assert(!button('Save image…').disabled && !button('Download image file').disabled, 'Save actions should be available');
  return imagePixels(image);
}
async function freshPhoto() {
  const canvas = document.createElement('canvas'); canvas.width = 192; canvas.height = 128;
  const ctx = canvas.getContext('2d')!, data = ctx.createImageData(192, 128);
  for (let i = 0; i < 192 * 128; i++) data.data.set([40 + (i % 160), 50 + (Math.floor(i / 192) % 128), 130 + (i % 23), 255], i * 4);
  ctx.putImageData(data, 0, 0);
  const blob = await new Promise<Blob>(resolve => canvas.toBlob(b => resolve(b!), 'image/png'));
  const files = new DataTransfer(); files.items.add(new File([blob], 'fictional-export.png', { type: 'image/png' }));
  const input = fixture.querySelector<HTMLInputElement>('input[type="file"]')!;
  input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => fixture.querySelector<HTMLCanvasElement>('.retouch-photo canvas')?.width === 192, 'Photo did not finish drawing');
  assert(button('Undo repair or selection').disabled, 'Fresh photo must have no brush/edit history');
  return current();
}
const undo = 'Undo repair or selection', redo = 'Redo repair or selection';
function press(x: number, y: number, x2 = x) {
  const layer = fixture.querySelector<HTMLCanvasElement>('canvas[role="img"]')!, b = layer.getBoundingClientRect();
  const send = (type: string, px: number) => layer.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: b.left + px * b.width, clientY: b.top + y * b.height }));
  send('pointerdown', x); send('pointermove', x2); send('pointerup', x2);
}
run.addEventListener('click', async () => {
  run.disabled = true;
  const messages: string[] = [];
  let root: ReturnType<typeof createRoot> | undefined;
  // Synthetic pointers cannot be captured by the browser.
  const capture = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = () => {};
  try {
    for (const edit of ['unedited', 'cloned', 'healed']) {
      root = createRoot(fixture);
      root.render(<RetouchStudio active onBack={() => {}} onKeep={() => { throw new Error('Unexpected library write'); }} notify={() => {}}/>);
      await until(() => fixture.querySelector('input[type="file"]'), 'Studio did not mount');
      const original = await freshPhoto();
      // Seed a prepared original to catch accidentally reusing an old export.
      await click('Export clean image');
      assert(equal(await prepare(), original), 'Unedited export does not match input');
      await click('Close export');
      if (edit === 'cloned') { await click('Clone'); press(.8, .8); await pause(); press(.2, .2, .3); await pause(); }
      if (edit === 'healed') { press(.4, .5, .5); await pause(); await click('Heal painted area'); await until(() => fixture.querySelector('.retouch-selection')?.textContent?.includes('No area selected'), 'Repair did not finish'); await pause(); }
      const edited = current();
      if (edit !== 'unedited') {
        assert(!equal(edited, original), 'Fixture was not edited');
        // Export must use the edited image even when comparing the original.
        await click('Compare original'); assert(equal(current(), original), 'Comparison did not show original pixels');
      }
      await click('Export clean image');
      if (edit !== 'unedited') assert(!fixture.querySelector('.retouch-export img'), 'Stale original export was reused');
      else await click('Change format');
      assert(equal(await prepare(), edited), 'PNG export is not exactly the edited version');
      await click('Change format');
      const format = fixture.querySelector<HTMLSelectElement>('#retouch-format')!;
      format.value = 'jpeg'; format.dispatchEvent(new Event('change', { bubbles: true })); await pause();
      const jpeg = await prepare();
      assert(jpeg.reduce((sum, v, i) => sum + Math.abs(v - edited[i]), 0) / jpeg.length < 12, 'JPEG export differs excessively from edited pixels');
      await click('Close export');
      assert(document.activeElement === button('Export clean image'), 'Closing export must return focus to an available export control');
      if (edit !== 'unedited') {
        await click(undo); if (edit === 'healed') await click(undo);
        assert(equal(current(), original) && button(undo).disabled, 'Undo must restore the exact original photo');
        await click(redo); if (edit === 'healed') await click(redo);
        assert(equal(current(), edited), 'Redo must restore the edited version');
      }
      messages.push(`PASS: ${edit}: PNG/JPEG export, no stale file, comparison safe, focus and Undo/Redo.`);
      output.textContent = messages.join('\n');
      root.unmount(); root = undefined;
    }
    root = createRoot(fixture);
    root.render(<RetouchStudio active onBack={() => {}} onKeep={() => {}} notify={() => {}}/>);
    await until(() => fixture.querySelector('input[type="file"]'), 'Studio did not mount');
    await freshPhoto();
    fixture.querySelector('canvas[role="img"]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await pause();
    assert(button('Export clean image').disabled, 'Unhealed brush selection must still block export');
    await click('Clear selection');
    assert(!button('Export clean image').disabled, 'Clearing the selection must unlock export');
    messages.push('PASS: unhealed selections still block export.');
    output.textContent = messages.join('\n') + '\nALL 4 EXPORT REGRESSION SCENARIOS PASSED';
  } catch (error) {
    output.textContent = messages.join('\n') + `\nFAIL: ${error instanceof Error ? error.message : String(error)}`;
  } finally { root?.unmount(); Element.prototype.setPointerCapture = capture; run.disabled = false; }
});
