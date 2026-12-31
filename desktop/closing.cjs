const { randomUUID } = require('node:crypto');

// Plain words for the owner instead of system codes and file paths.
function reason(error) {
  const text = String(error).replace(/^Error invoking remote method '[^']*': /, '').replace(/^(\w*Error: )+/, '');
  if (/\b(ENOSPC|EDQUOT)\b/.test(text)) return 'Your Mac is out of storage space. Free some space, then try again.';
  if (/\b(EACCES|EPERM|EROFS)\b/.test(text)) return 'Xbieha is not allowed to write to its project folder.';
  return /^E[A-Z]+: /.test(text) ? 'Xbieha could not write to its project folder.' : text;
}

// Asks the editor to save before the window closes. If that fails, stalls or
// the editor has crashed, the owner can still choose to leave.
function guardClose(window, dialog, library, { wait = 60000, grace = 5000 } = {}) {
  let closing = false, asking = false, request = null, timer;
  const settle = () => { clearTimeout(timer); request = null; };
  async function leave() {
    closing = true; settle();
    // Let a write already in progress finish, but never wait for it indefinitely.
    let limit;
    await Promise.race([library.pending, new Promise(resolve => { limit = setTimeout(resolve, grace); })]);
    clearTimeout(limit);
    if (!window.isDestroyed()) window.destroy();
  }
  async function ask(options) {
    asking = true;
    try { return (await dialog.showMessageBox(window, { defaultId: 0, cancelId: 0, ...options })).response === 1; }
    finally { asking = false; }
  }
  window.on('close', event => {
    if (closing) return;
    event.preventDefault();
    if (request || asking) return;
    if (window.webContents.isCrashed()) { void leave(); return; }
    request = randomUUID();
    window.webContents.send('studio:prepare-close', request);
    timer = setTimeout(async () => {
      settle();
      if (await ask({ type: 'warning', message: 'Your work is still being saved.', detail: 'Xbieha has stayed open to protect your work. Keep working and close it again later, or quit now and lose any changes that have not been saved.', buttons: ['Keep working', 'Quit without saving'] })) await leave();
    }, wait);
  });
  window.webContents.on('render-process-gone', async (_event, details) => {
    if (closing || details.reason === 'clean-exit') return;
    settle();
    if (await ask({ type: 'error', message: 'The studio stopped unexpectedly.', detail: 'Projects already saved on your Mac are safe. Changes made since the last save may be lost.', buttons: ['Reopen the studio', 'Quit'] })) await leave();
    else if (!window.isDestroyed()) window.webContents.reload();
  });
  return {
    async ready(id, error) {
      if (!request || id !== request) return;
      settle();
      if (error) {
        if (await ask({ type: 'error', message: 'Your latest changes could not be saved.', detail: `${reason(error)}\n\nIf you quit now, those changes will be lost. Earlier saved versions stay on your Mac.`, buttons: ['Keep working', 'Quit without saving'] })) await leave();
        return;
      }
      await library.pending; closing = true; if (!window.isDestroyed()) window.close();
    },
  };
}

module.exports = { guardClose, reason };
