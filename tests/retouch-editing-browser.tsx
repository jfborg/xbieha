// Development-only checks of saving, leaving, pointer and undo behaviour.
import { createRoot } from 'react-dom/client';
import RetouchStudio from '../src/RetouchStudio';
import type { Project } from '../src/model';
import '../src/styles.css';

const fixture = document.querySelector<HTMLDivElement>('#fixture')!, output = document.querySelector<HTMLPreElement>('#result')!, run = document.querySelector<HTMLButtonElement>('#run')!;
const pause = (ms = 60) => new Promise(resolve => setTimeout(resolve, ms));
function assert(condition: unknown, message: string): asserts condition { if (!condition) throw new Error(message); }
async function until(check: () => unknown, message: string) { const end = performance.now() + 10000; while (!check()) { assert(performance.now() < end, message); await pause(20); } }
const find = (label: string) => [...fixture.querySelectorAll('button')].find(b => (b.getAttribute('aria-label') || b.textContent?.trim()) === label);
async function click(label: string) { const target = find(label); assert(target && !target.disabled, `Unavailable button: ${label}`); target.click(); await pause(); }
const layer = (index: number) => fixture.querySelectorAll<HTMLCanvasElement>('.retouch-photo canvas')[index];
const read = (index: number) => { const c = layer(index); return c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; };
const same = (a: Uint8ClampedArray, b: Uint8ClampedArray) => a.length === b.length && a.every((v, i) => v === b[i]);
const selected = () => !fixture.querySelector('.retouch-selection')!.textContent!.includes('No area selected');
const leavingWarns = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));
function pointer(type: string, x: number, y: number, extra: PointerEventInit = {}) {
  const b = layer(1).getBoundingClientRect();
  layer(1).dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'mouse', button: 0, clientX: b.left + x * b.width, clientY: b.top + y * b.height, ...extra }));
}
async function stroke(x: number, y: number) { pointer('pointerdown', x, y); pointer('pointermove', x + .05, y); pointer('pointerup', x + .05, y); await pause(); }
async function open() {
  const c = document.createElement('canvas'); c.width = 600; c.height = 400;
  const ctx = c.getContext('2d')!; for (let x = 0; x < 600; x += 10) { ctx.fillStyle = `rgb(${x % 250},120,${200 - x % 190})`; ctx.fillRect(x, 0, 10, 400); }
  const blob = await new Promise<Blob>(resolve => c.toBlob(b => resolve(b!), 'image/png')), files = new DataTransfer();
  files.items.add(new File([blob], 'fictional.png', { type: 'image/png' }));
  const input = fixture.querySelector<HTMLInputElement>('input[type="file"]')!; input.files = files.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  await until(() => layer(0)?.width === 600 && !find('Change photo')?.disabled, 'Photo did not open'); await pause();
}
const setZoom = async (value: string) => { const zoom = fixture.querySelector<HTMLSelectElement>('[aria-label="Photo zoom"]')!; zoom.value = value; zoom.dispatchEvent(new Event('change', { bubbles: true })); await pause(); };

run.addEventListener('click', async () => {
  run.disabled = true; const messages: string[] = [], kept: Project[] = [];
  // Synthetic pointers cannot be captured by the browser.
  const capture = Element.prototype.setPointerCapture; Element.prototype.setPointerCapture = () => {};
  const root = createRoot(fixture), pass = (message: string) => { messages.push(`PASS: ${message}`); output.textContent = messages.join('\n'); };
  try {
    root.render(<RetouchStudio active onBack={() => {}} onKeep={project => kept.push(project)} notify={() => {}}/>);
    await until(() => fixture.querySelector('input[type="file"]'), 'Studio did not mount'); await open();
    assert(!leavingWarns(), 'An untouched photo must not warn');
    pointer('pointerdown', .3, .3, { button: 2 }); pointer('pointerup', .3, .3, { button: 2 }); pointer('pointerdown', .3, .3, { ctrlKey: true }); pointer('pointerup', .3, .3, { ctrlKey: true }); await pause();
    assert(!selected(), 'Right-click or Control-click painted'); pass('right-click and Control-click do not paint.');

    await setZoom('300'); const area = fixture.querySelector<HTMLElement>('.retouch-viewport')!, touch = (id: number) => ({ pointerId: id, pointerType: 'touch' });
    pointer('pointerdown', .1, .2, touch(1)); pointer('pointermove', .11, .2, touch(1)); pointer('pointerdown', .2, .2, touch(2));
    const before = area.scrollLeft; for (let i = 1; i <= 5; i++) { const b = layer(1).getBoundingClientRect(); for (const id of [1, 2]) layer(1).dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerId: id, pointerType: 'touch', clientX: b.left + area.scrollLeft + 300 + id * 60 - i * 20, clientY: b.top + 80 })); }
    pointer('pointerup', .1, .2, touch(2)); pointer('pointermove', .12, .25, touch(1)); pointer('pointerup', .1, .2, touch(1)); await pause();
    assert(area.scrollLeft !== before, 'Two fingers did not move the photo'); assert(!selected() && find('Undo repair or selection')!.disabled, 'Two fingers left a mark'); assert(read(1).every(v => v === 0), 'Abandoned mark is still drawn');
    pointer('pointerdown', .1, .1, touch(3)); pointer('pointerup', .1, .1, touch(3)); await pause(); assert(selected(), 'One finger must still paint after panning');
    await click('Clear selection'); await setZoom('100'); pass('two fingers move a zoomed photo without painting; one finger still paints.');

    await open(); await stroke(.4, .4); assert(selected(), 'Mouse did not paint');
    const partial = read(1); await click('Compare original'); await click('Showing original'); assert(same(partial, read(1)), 'Partial redraw differs from a full redraw');
    assert(leavingWarns(), 'A pending selection must warn');
    find('Heal')!.focus(); find('Heal')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true })); await pause();
    assert(!selected(), 'Undo shortcut failed away from the photo');
    find('Heal')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', metaKey: true, shiftKey: true, bubbles: true })); await pause();
    assert(selected(), 'Redo shortcut failed away from the photo'); pass('partial redraw matches; undo and redo shortcuts work anywhere in Retouch.');

    const original = read(0); await click('Clone'); pointer('pointerdown', .7, .7); pointer('pointerup', .7, .7); await pause();
    await click('Clear selection'); await stroke(.2, .2); const cloned = read(0); assert(!same(original, cloned), 'Clone did not change the photo');
    await click('Compare original'); await click('Showing original'); assert(same(cloned, read(0)), 'Partial clone redraw differs from a full redraw');
    assert(leavingWarns(), 'Unsaved retouching must warn'); await click('Change photo');
    assert(fixture.querySelector('[aria-label="Change photo without saving"]'), 'Changing photo did not ask first'); await click('Keep working'); assert(same(cloned, read(0)), 'Keep working changed the photo');
    pass('unsaved work warns before leaving or changing photo.');

    await click('Keep in My projects'); await until(() => kept.length === 1, 'First copy was not kept'); await pause(); assert(!leavingWarns(), 'Kept work must not warn');
    await stroke(.3, .6); assert(leavingWarns(), 'New work after keeping must warn');
    await click('Undo repair or selection'); assert(!leavingWarns(), 'Undo to the kept version must not warn'); await click('Redo repair or selection'); assert(leavingWarns(), 'Redo to unsaved work must warn');
    await click('Keep in My projects'); await until(() => kept.length === 2, 'Second copy was not kept');
    assert(kept[0].id !== kept[1].id && kept[0].name !== kept[1].name, 'Second copy would overwrite the first'); pass(`repeat saves stay separate: “${kept[0].name}” and “${kept[1].name}”.`);
    output.textContent = messages.join('\n') + '\nALL 5 EDITING REGRESSION SCENARIOS PASSED';
  } catch (error) { output.textContent = messages.join('\n') + `\nFAIL: ${error instanceof Error ? error.message : String(error)}`; }
  finally { root.unmount(); Element.prototype.setPointerCapture = capture; run.disabled = false; }
});
