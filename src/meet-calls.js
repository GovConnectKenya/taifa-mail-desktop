'use strict';

// The call window: one window that shows Taifa Meet's own web call, so mail
// stays usable during a meeting. It has its own session (its own cookies, and
// permission rules that no mail page shares), no preload and no bridge. The
// rules are in meet-policy.js; docs/MEET_CALLS.md explains the design.

const { allowFrame, allowMain, hasOrigin, isRoom, mayCheck, mayRequest, meetLink } = require('./meet-policy');
const { blockedDevices, blockedMessage } = require('./media-access');
const { THUMBNAIL, listSources } = require('./screen-picker');

const MEET_PARTITION = 'persist:taifameet';

// What the page is showing. Meet marks its call with this test id and moves the
// focus by it, so it is there in production too. Read from an isolated world, so
// the page cannot answer for itself. The second signal, sound from a room page,
// keeps the question working if that mark is ever renamed.
const CALL_PROBE_JS = `document.querySelector('[data-testid="call"], [data-testid="connecting"]') ? 'call' : document.querySelector('[data-testid="waiting"]') ? 'waiting' : ''`;
const PROBE_WORLD = 1070;
const PROBE_TIMEOUT_MS = 1000;
const CLOSE_TIMEOUT_MS = 3000;

// deps: { BrowserWindow, session, dialog, desktopCapturer, systemPreferences,
//   platform, wayland, useSystemPicker, meetOrigin, signInOrigin, setNavPolicy,
//   openExternally, openSettings, picker, background(), icon, spellcheck() }
function createMeetCalls(deps) {
  const { meetOrigin, signInOrigin, platform } = deps;
  let win = null;
  let target = ''; // the link this window was last sent to
  let mayClose = false;
  let asking = null; // the one question on screen, as a promise
  let sharing = false; // a screen request is being answered
  let ready = false; // the session's handlers are installed
  let warned = new Set(); // privacy messages already shown in this window

  const alive = () => !!win && !win.isDestroyed();
  const contents = () => (alive() ? win.webContents : null);

  // ---------- session ----------
  function callSession() {
    const ses = deps.session.fromPartition(MEET_PARTITION);
    if (ready) return ses;
    ready = true;
    ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
      const ask = () => mayRequest({ wc, callContents: contents(), meetOrigin, permission, details });
      let ok = ask();
      if (ok && permission === 'media') ok = await devicesOpen(details.mediaTypes || []).catch(() => false);
      // Asking the person takes time: the page may have moved on.
      callback(ok && ask());
    });
    ses.setPermissionCheckHandler((wc, permission, requestingOrigin, details) =>
      mayCheck({ wc, callContents: contents(), meetOrigin, permission, requestingOrigin, details }));
    ses.setDevicePermissionHandler(() => false);
    // On macOS 15 and later the system's picker answers and this handler is not
    // called. The permission above is asked first either way.
    ses.setDisplayMediaRequestHandler((request, callback) => {
      chooseScreen(request)
        .catch(() => null)
        .then((video) => {
          // null rejects getDisplayMedia() in the page. The call throws when the
          // asking frame has gone; there is nobody left to answer then.
          try { callback(video ? { video } : null); } catch (_) { /* the page left */ }
        });
    }, { useSystemPicker: deps.useSystemPicker });
    ses.setSpellCheckerEnabled(deps.spellcheck());
    return ses;
  }

  // ---------- camera and microphone ----------
  async function devicesOpen(mediaTypes) {
    if (!mediaTypes.length) return false;
    const { blocked, refused } = await blockedDevices(mediaTypes, deps);
    if (blocked.length) warnBlocked(blocked);
    return !blocked.length && !refused.length;
  }

  // Once per window for each set of devices: Meet asks again on every change of
  // device. Not awaited, so the page has its answer while this is on screen.
  function warnBlocked(kinds) {
    const key = kinds.join();
    if (!alive() || warned.has(key)) return;
    warned.add(key);
    const text = blockedMessage(kinds, platform);
    deps.dialog
      .showMessageBox(win, { type: 'warning', message: text.message, detail: text.detail, buttons: [...text.actions.map((a) => a.label), 'Not now'], defaultId: 0, cancelId: text.actions.length })
      .then(({ response }) => {
        const action = text.actions[response];
        if (action) deps.openSettings(action.url);
      })
      .catch(() => {});
  }

  // ---------- screen ----------
  async function chooseScreen(request) {
    const frame = request.frame;
    if (sharing || !alive() || !hasOrigin(request.securityOrigin, meetOrigin)) return null;
    if (!frame || frame.top !== win.webContents.mainFrame || !request.videoRequested) return null;
    sharing = true;
    try {
      const allowed = platform !== 'darwin' || deps.systemPreferences.getMediaAccessStatus('screen') === 'granted';
      // Without the permission this call still matters: it is what makes macOS
      // ask, and what puts Taifa Mail in the list the message points to.
      const found = await deps.desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: THUMBNAIL }).catch(() => []);
      if (!allowed) {
        warned.delete('screen'); // they pressed Share, so say it every time
        warnBlocked(['screen']);
        return null;
      }
      if (!alive()) return null;
      // On Wayland the desktop's own picker has already asked, inside getSources.
      if (deps.wayland) return found.length ? { id: found[0].id, name: found[0].name } : null;
      return await deps.picker.pick(win, listSources(found, [win.getMediaSourceId()]));
    } finally {
      sharing = false;
    }
  }

  // ---------- is a call running ----------
  async function state() {
    const wc = contents();
    if (!wc || wc.isCrashed() || !hasOrigin(wc.getURL(), meetOrigin)) return '';
    const heard = wc.isCurrentlyAudible() && isRoom(wc.getURL(), meetOrigin);
    let timer;
    const shown = await Promise.race([
      wc.executeJavaScriptInIsolatedWorld(PROBE_WORLD, [{ code: CALL_PROBE_JS }]).catch(() => ''),
      new Promise((resolve) => { timer = setTimeout(() => resolve(''), PROBE_TIMEOUT_MS); }),
    ]);
    clearTimeout(timer);
    if (shown === 'call' || shown === 'waiting') return shown === 'waiting' && heard ? 'call' : shown;
    return heard ? 'call' : '';
  }

  // True when there is no call, or the person agrees to leave it.
  function mayLeave(question) {
    if (asking) {
      focus();
      return asking.then(() => false);
    }
    asking = (async () => {
      if ((await state()) !== 'call' || !alive()) return true;
      focus();
      const { response } = await deps.dialog.showMessageBox(win, { type: 'question', message: question.message, detail: question.detail, buttons: ['Stay in the call', question.leave], defaultId: 0, cancelId: 0 });
      return response === 1;
    })()
      .catch(() => false)
      .finally(() => { asking = null; });
    return asking;
  }

  // ---------- window ----------
  function focus() {
    if (!alive()) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }

  // Closes for real, letting the page leave the call on its way out. A page that
  // does not answer is dropped.
  function close() {
    if (!alive()) return Promise.resolve();
    const w = win;
    return new Promise((resolve) => {
      const timer = setTimeout(() => { if (!w.isDestroyed()) w.destroy(); }, CLOSE_TIMEOUT_MS);
      w.once('closed', () => { clearTimeout(timer); resolve(); });
      mayClose = true;
      w.close();
    });
  }

  function load(url) {
    target = url;
    deps.picker.cancel();
    win.loadURL(url).catch(() => { /* did-fail-load says it */ });
  }

  function create(url) {
    warned = new Set();
    mayClose = false;
    win = new deps.BrowserWindow({
      width: 1200,
      height: 800,
      minWidth: 480,
      minHeight: 480,
      show: false,
      title: 'Taifa Meet',
      backgroundColor: deps.background(),
      icon: deps.icon,
      webPreferences: {
        session: callSession(),
        contextIsolation: true,
        nodeIntegration: false,
        nodeIntegrationInSubFrames: false,
        sandbox: true,
        webSecurity: true,
        allowRunningInsecureContent: false,
        webviewTag: false,
        // A call goes on while the person reads mail in front of it.
        backgroundThrottling: false,
      },
    });
    const w = win;
    const wc = w.webContents;
    deps.setNavPolicy(wc, {
      allowMain: (u) => allowMain(u, { meetOrigin, signInOrigin }),
      allowFrame: (u) => allowFrame(u, { meetOrigin, signInOrigin }),
      onLink: (u) => { if (!open(u)) deps.openExternally(u); },
    });
    if (platform !== 'darwin') w.setMenuBarVisibility(false);
    w.once('ready-to-show', () => { if (!w.isDestroyed()) focus(); });
    w.on('close', (e) => {
      if (mayClose) return;
      e.preventDefault();
      mayLeave({ message: 'Leave the call?', detail: 'Closing this window ends the call for you. The others stay in it.', leave: 'Leave the call' })
        .then((ok) => { if (ok && win === w) return close(); });
    });
    w.on('closed', () => {
      if (win === w) win = null;
      deps.picker.cancel();
    });
    // The question was already asked; the page does not get a second say.
    wc.on('will-prevent-unload', (e) => e.preventDefault());
    wc.on('did-start-navigation', (e) => { if (e.isMainFrame && !e.isSameDocument) deps.picker.cancel(); });
    wc.on('did-fail-load', (_e, code, _desc, _url, isMainFrame) => {
      if (isMainFrame && code !== -3) loadFailed(w); // -3: a load that another one replaced
    });
    wc.on('render-process-gone', () => loadFailed(w));
    load(url);
  }

  function loadFailed(w) {
    if (w.isDestroyed() || mayClose || w !== win) return;
    focus();
    deps.dialog
      .showMessageBox(w, { type: 'warning', message: 'Taifa Meet did not open', detail: 'Check your connection, then try again.', buttons: ['Try again', 'Open in browser', 'Close'], defaultId: 0, cancelId: 2 })
      .then(({ response }) => {
        if (win !== w || w.isDestroyed()) return;
        if (response === 0) load(target);
        else {
          if (response === 1) deps.openExternally(target);
          return close();
        }
      })
      .catch(() => {});
  }

  // Takes a link. False when it is not one of Meet's: the caller then treats it
  // like any other link.
  function open(raw) {
    const url = meetLink(raw, meetOrigin);
    if (!url) return false;
    if (!alive()) create(url);
    else void reopen(url);
    return true;
  }

  // A second Join: one window, brought forward.
  async function reopen(url) {
    focus();
    if (asking) return;
    // The same meeting, already in it, in its waiting room or signing in for it.
    if (url === target && ((await state()) || !hasOrigin(contents()?.getURL(), meetOrigin))) return;
    const ok = await mayLeave({ message: 'Leave this call?', detail: 'You are in a call. Opening the other link ends it for you. The others stay in it.', leave: 'Leave and open' });
    if (!ok) return;
    if (alive()) load(url);
    else create(url);
  }

  // Before the app quits or restarts: true when it may go on. The call window is
  // closed by then, so nothing holds the quit up.
  async function leaveForQuit() {
    if (!alive()) return true;
    if (!(await mayLeave({ message: 'Quit Taifa Mail and leave the call?', detail: 'Quitting ends the call for you. The others stay in it.', leave: 'Quit' }))) return false;
    await close();
    return true;
  }

  return { open, leaveForQuit, state, isOpen: alive, isVisible: () => alive() && win.isVisible(), getWindow: () => (alive() ? win : null) };
}

module.exports = { CALL_PROBE_JS, MEET_PARTITION, createMeetCalls };
