import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { createRequire } from 'node:module';
const { guardClose, reason } = createRequire(import.meta.url)('../desktop/closing.cjs');
const tick = (ms = 5) => new Promise(resolve => setTimeout(resolve, ms));
function studio({ answer = 0, pending = Promise.resolve(), ...options } = {}) {
  const state = { sent: [], asked: [], destroyed: false, closed: false, reloaded: 0, crashed: false };
  const window = new EventEmitter(); window.webContents = new EventEmitter();
  Object.assign(window.webContents, { send: (_channel, id) => state.sent.push(id), isCrashed: () => state.crashed, reload: () => state.reloaded++ });
  window.isDestroyed = () => state.destroyed; window.destroy = () => { state.destroyed = true; };
  window.close = () => { let prevented = false; window.emit('close', { preventDefault: () => { prevented = true; } }); if (!prevented) state.closed = true; };
  const dialog = { showMessageBox: async (_window, box) => { state.asked.push(box); return { response: answer }; } };
  return { state, window, guard: guardClose(window, dialog, { pending }, options) };
}
test('a successful save closes the window without asking', async () => {
  const { state, window, guard } = studio(); window.close(); window.close();
  assert.equal(state.sent.length, 1); assert.equal(state.closed, false);
  await guard.ready('someone-else', null); assert.equal(state.closed, false);
  await guard.ready(state.sent[0], null); assert.equal(state.closed, true); assert.equal(state.asked.length, 0);
});
test('a failed save keeps the window by default and allows another attempt', async () => {
  const { state, window, guard } = studio(); window.close(); await guard.ready(state.sent[0], 'Disk full');
  assert.match(state.asked[0].detail, /Disk full/); assert.equal(state.asked[0].defaultId, 0); assert.equal(state.asked[0].cancelId, 0);
  assert.equal(state.destroyed || state.closed, false); window.close(); assert.equal(state.sent.length, 2); await guard.ready(state.sent[1], null); assert.equal(state.closed, true);
});
test('a failed save can be abandoned, after any write in progress', async () => {
  let finish; const pending = new Promise(resolve => { finish = resolve; });
  const { state, window, guard } = studio({ answer: 1, pending }); window.close(); const done = guard.ready(state.sent[0], 'Disk full');
  await tick(); assert.equal(state.destroyed, false); finish(); await done; assert.equal(state.destroyed, true);
});
test('save failures are explained without system codes or file paths', () => {
  const remote = "Error invoking remote method 'library:save': Error: ";
  assert.match(reason(`${remote}EACCES: permission denied, open '/Users/me/x.tmp'`), /^Xbieha is not allowed to write/);
  assert.match(reason(`${remote}ENOSPC: no space left on device, write`), /out of storage space/);
  assert.equal(reason(`${remote}EIO: i/o error, open '/Users/me/x.tmp'`), 'Xbieha could not write to its project folder.');
  assert.equal(reason(`${remote}The movie file is missing.`), 'The movie file is missing.');
});
test('a stalled save offers a way out and never waits for a stuck disk', async () => {
  const { state, window } = studio({ answer: 1, wait: 5, grace: 5, pending: new Promise(() => {}) }); window.close(); await tick(60);
  assert.equal(state.asked.length, 1); assert.equal(state.destroyed, true);
});
test('a crashed studio can be reopened or closed', async () => {
  const reopened = studio(); reopened.state.crashed = true; reopened.window.webContents.emit('render-process-gone', {}, { reason: 'crashed' }); await tick();
  assert.equal(reopened.state.reloaded, 1); assert.equal(reopened.state.destroyed, false);
  reopened.window.close(); await tick(); assert.equal(reopened.state.destroyed, true);
  const quit = studio({ answer: 1 }); quit.window.webContents.emit('render-process-gone', {}, { reason: 'oom' }); await tick(); assert.equal(quit.state.destroyed, true);
});
