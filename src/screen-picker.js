'use strict';

// The app's own list of screens and windows to share, for computers without a
// system picker: Windows, Linux on X11, and macOS before 15. A small window over
// the call, served from taifa-ui:// with no Node and a policy without inline
// script. It shows names and pictures only; the source ids stay here, and the
// page answers with a position in the list.

const PICKER_SIZE = { width: 720, height: 520 };
const THUMBNAIL = { width: 400, height: 250 };

// Window titles come from other apps, so they are clipped. The call window
// itself is left out: sharing it shows a hall of mirrors.
function listSources(sources, ownIds = []) {
  return sources
    .filter((s) => s && typeof s.id === 'string' && !ownIds.includes(s.id))
    .map((s) => ({ id: s.id, name: String(s.name || '').trim().slice(0, 120) || 'Untitled window', kind: s.id.startsWith('screen:') ? 'screen' : 'window', image: s.thumbnail && !s.thumbnail.isEmpty() ? s.thumbnail.toDataURL() : '' }));
}

// deps: { BrowserWindow, ipcMain, uiUrl, preload, setNavPolicy, background() }
function createScreenPicker(deps) {
  let open = null; // { win, sources, finish }

  const mine = (e) => !!open && !open.win.isDestroyed() && e.sender === open.win.webContents;
  deps.ipcMain.handle('picker:list', (e) => (mine(e) ? open.sources.map(({ name, kind, image }) => ({ name, kind, image })) : []));
  deps.ipcMain.on('picker:cancel', (e) => { if (mine(e)) open.finish(null); });
  deps.ipcMain.on('picker:choose', (e, index) => {
    if (!mine(e)) return;
    const source = Number.isInteger(index) ? open.sources[index] : null;
    open.finish(source ? { id: source.id, name: source.name } : null);
  });

  // Resolves to { id, name }, or null when the person cancels, closes the
  // window, or already has one open.
  function pick(parent, sources) {
    if (open || !sources.length) return Promise.resolve(null);
    return new Promise((resolve) => {
      const win = new deps.BrowserWindow({
        ...PICKER_SIZE,
        parent,
        modal: false,
        show: false,
        resizable: true,
        minWidth: 480,
        minHeight: 360,
        minimizable: false,
        maximizable: false,
        fullscreenable: false,
        title: 'Share your screen',
        backgroundColor: deps.background(),
        webPreferences: { preload: deps.preload, contextIsolation: true, nodeIntegration: false, nodeIntegrationInSubFrames: false, sandbox: true, webviewTag: false, spellcheck: false },
      });
      const finish = (choice) => {
        if (!open || open.win !== win) return;
        open = null;
        resolve(choice);
        if (!win.isDestroyed()) win.destroy();
      };
      open = { win, sources, finish };
      // A local page with nowhere to go.
      deps.setNavPolicy(win.webContents, { allowMain: () => false, allowFrame: () => false, onLink: () => {} });
      if (typeof win.setMenuBarVisibility === 'function') win.setMenuBarVisibility(false);
      win.once('ready-to-show', () => { if (!win.isDestroyed()) { win.show(); win.focus(); } });
      win.on('closed', () => finish(null));
      win.webContents.on('did-fail-load', () => finish(null));
      win.webContents.on('render-process-gone', () => finish(null));
      win.loadURL(deps.uiUrl('meet/picker.html')).catch(() => finish(null));
    });
  }

  return { pick, cancel: () => { if (open) open.finish(null); }, getWindow: () => (open ? open.win : null) };
}

module.exports = { THUMBNAIL, createScreenPicker, listSources };
