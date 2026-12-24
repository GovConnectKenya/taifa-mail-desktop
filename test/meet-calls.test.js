'use strict';
// The call window against stand-ins for Electron: one window, asks before a call
// is left, answers permission requests, and shares a screen or refuses cleanly.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { MEET_PARTITION, createMeetCalls } = require('../src/meet-calls');

const MEET = 'https://meet.taifa.go.ke';
const ACCOUNTS = 'https://accounts.taifa.go.ke';
const A = `${MEET}/aaa-aaa-aaa`;
const B = `${MEET}/bbb-bbb-bbb`;
const tick = () => new Promise((r) => setTimeout(r, 5));

function setup(over = {}) {
  const t = { windows: [], asked: [], answer: 0, page: '', audible: false, external: [], settings: [], picked: null, picks: 0, partitions: [], ses: {}, screen: 'granted', media: { camera: 'granted', microphone: 'granted' } };
  class Contents extends EventEmitter {
    constructor() { super(); this.url = ''; this.mainFrame = {}; this.mainFrame.top = this.mainFrame; }
    getURL() { return this.url; }
    isDestroyed() { return false; }
    isCrashed() { return false; }
    isCurrentlyAudible() { return t.audible; }
    async executeJavaScriptInIsolatedWorld() { return t.page; }
  }
  class Win extends EventEmitter {
    constructor(options) { super(); this.options = options; this.webContents = new Contents(); this.dead = false; this.focused = 0; this.loads = []; t.windows.push(this); }
    isDestroyed() { return this.dead; }
    isMinimized() { return false; }
    isVisible() { return !this.dead; }
    show() {}
    focus() { this.focused += 1; }
    setMenuBarVisibility() {}
    getMediaSourceId() { return 'window:own:0'; }
    async loadURL(u) { this.loads.push(u); this.webContents.url = u; }
    close() {
      let stop = false;
      this.emit('close', { preventDefault: () => { stop = true; } });
      if (!stop) this.destroy();
    }
    destroy() { if (this.dead) return; this.dead = true; this.emit('closed'); }
  }
  const ses = {
    setPermissionRequestHandler: (f) => { t.ses.request = f; },
    setPermissionCheckHandler: (f) => { t.ses.check = f; },
    setDevicePermissionHandler: (f) => { t.ses.device = f; },
    setDisplayMediaRequestHandler: (f, o) => { t.ses.display = f; t.ses.displayOptions = o; },
    setSpellCheckerEnabled: () => {},
  };
  t.calls = createMeetCalls({
    BrowserWindow: Win,
    session: { fromPartition: (p) => { t.partitions.push(p); return ses; } },
    dialog: { showMessageBox: async (_w, o) => { t.asked.push(o); return { response: typeof t.answer === 'function' ? await t.answer(o) : t.answer }; } },
    desktopCapturer: { getSources: async () => [{ id: 'screen:1:0', name: 'Screen' }, { id: 'window:own:0', name: 'Taifa Meet' }] },
    systemPreferences: { getMediaAccessStatus: (k) => (k === 'screen' ? t.screen : t.media[k]), askForMediaAccess: async () => true },
    platform: 'darwin',
    wayland: false,
    useSystemPicker: true,
    meetOrigin: MEET,
    signInOrigin: ACCOUNTS,
    setNavPolicy: (_wc, p) => { t.policy = p; },
    openExternally: (u) => t.external.push(u),
    openSettings: (u) => t.settings.push(u),
    picker: { pick: async (_w, list) => { t.picks += 1; t.list = list; return t.picked; }, cancel: () => {} },
    background: () => '#fff',
    spellcheck: () => true,
    ...over,
  });
  t.ask = (permission, details, wc) => new Promise((r) => t.ses.request(wc || t.windows[0].webContents, permission, r, details));
  t.share = (o = {}) => new Promise((r) => t.ses.display({ frame: t.windows[0].webContents.mainFrame, securityOrigin: `${MEET}/`, videoRequested: true, ...o }, r));
  return t;
}
const VIDEO = { requestingUrl: A, securityOrigin: `${MEET}/`, mediaTypes: ['video', 'audio'] };

test('a Meet link opens in its own window and session, without a bridge', () => {
  const t = setup();
  assert.equal(t.calls.open('https://example.org/aaa-aaa-aaa'), false);
  assert.equal(t.windows.length, 0);
  assert.equal(t.calls.open(`${A}?x=1`), true);
  assert.deepEqual(t.windows[0].loads, [A]);
  assert.deepEqual(t.partitions, [MEET_PARTITION]);
  assert.notEqual(MEET_PARTITION, 'persist:taifamail');
  const p = t.windows[0].options.webPreferences;
  assert.deepEqual([p.preload, p.nodeIntegration, p.contextIsolation, p.sandbox, p.webviewTag], [undefined, false, true, true, false]);
});

test('a second Join uses the same window and asks before leaving a running call', async () => {
  const t = setup();
  t.calls.open(A);
  t.page = 'call';
  t.calls.open(B); // stay
  await tick();
  assert.equal(t.windows.length, 1);
  assert.equal(t.asked.length, 1);
  assert.equal(t.asked[0].cancelId, 0, 'Escape stays');
  assert.deepEqual(t.windows[0].loads, [A]);
  assert.ok(t.windows[0].focused > 0);
  t.answer = 1;
  t.calls.open(B);
  await tick();
  assert.deepEqual(t.windows[0].loads, [A, B]);
});

test('the same meeting is brought forward without a question', async () => {
  for (const page of ['call', 'waiting']) {
    const t = setup();
    t.calls.open(A);
    t.page = page;
    t.calls.open(A);
    await tick();
    assert.equal(t.asked.length, 0);
    assert.deepEqual(t.windows[0].loads, [A]);
  }
  const t = setup();
  t.calls.open(A);
  t.windows[0].webContents.url = `${ACCOUNTS}/login`;
  t.calls.open(A);
  await tick();
  assert.deepEqual(t.windows[0].loads, [A], 'a sign-in under way is not thrown away');
});

test('closing asks during a call, once, and closes at once without one', async () => {
  const t = setup();
  t.calls.open(A);
  t.page = 'call';
  let answer;
  t.answer = () => new Promise((r) => { answer = r; });
  t.windows[0].close();
  await tick();
  t.windows[0].close();
  await tick();
  assert.equal(t.asked.length, 1, 'one question at a time');
  answer(0);
  await tick();
  assert.equal(t.windows[0].dead, false);
  t.answer = 1;
  t.windows[0].close();
  await tick();
  assert.equal(t.windows[0].dead, true);

  const idle = setup();
  idle.calls.open(A);
  idle.windows[0].close();
  await tick();
  assert.equal(idle.asked.length, 0);
  assert.equal(idle.windows[0].dead, true);
});

test('quitting asks during a call; staying keeps the window', async () => {
  const t = setup();
  assert.equal(await t.calls.leaveForQuit(), true, 'no window');
  t.calls.open(A);
  t.page = 'call';
  assert.equal(await t.calls.leaveForQuit(), false);
  assert.equal(t.windows[0].dead, false);
  t.answer = 1;
  assert.equal(await t.calls.leaveForQuit(), true);
  assert.equal(t.windows[0].dead, true);
});

test('sound from a room counts as a call even if Meet\'s mark is gone', async () => {
  const t = setup();
  t.calls.open(A);
  assert.equal(await t.calls.state(), '');
  t.audible = true;
  assert.equal(await t.calls.state(), 'call');
  t.windows[0].webContents.url = `${MEET}/recordings/1`;
  assert.equal(await t.calls.state(), '', 'playing a recording is not a call');
  t.page = 'call';
  t.windows[0].webContents.url = `${ACCOUNTS}/login`;
  assert.equal(await t.calls.state(), '', 'only Meet is believed');
});

test('media: granted to Meet in the call window, refused to anyone else', async () => {
  const t = setup();
  t.calls.open(A);
  assert.equal(await t.ask('media', VIDEO), true);
  assert.equal(await t.ask('display-capture', VIDEO), true);
  assert.equal(await t.ask('media', { ...VIDEO, mediaTypes: [] }), false);
  assert.equal(await t.ask('media', VIDEO, { getURL: () => A, isDestroyed: () => false }), false, 'another window');
  assert.equal(await t.ask('media', { ...VIDEO, requestingUrl: 'https://chat.taifa.go.ke/', securityOrigin: 'https://chat.taifa.go.ke/' }), false, 'a frame');
  assert.equal(t.ses.check(null, 'media', MEET, {}), false);
  assert.equal(t.ses.check(t.windows[0].webContents, 'media', `${MEET}/`, { requestingUrl: A }), true);
  assert.equal(t.ses.device(), false);
});

test('a page that moved on while macOS asked gets nothing', async () => {
  const t = setup({ systemPreferences: { getMediaAccessStatus: () => 'not-determined', askForMediaAccess: async () => { t.windows[0].webContents.url = `${ACCOUNTS}/login`; return true; } } });
  t.calls.open(A);
  assert.equal(await t.ask('media', VIDEO), false);
});

test('a blocked camera: refused, explained once, and the microphone alone still works', async () => {
  const t = setup();
  t.media.camera = 'denied';
  t.calls.open(A);
  assert.equal(await t.ask('media', VIDEO), false);
  assert.equal(await t.ask('media', VIDEO), false);
  await tick();
  assert.equal(t.asked.length, 1);
  assert.match(t.settings[0], /Privacy_Camera/);
  assert.equal(await t.ask('media', { ...VIDEO, mediaTypes: ['audio'] }), true);
});

test('sharing: the choice is passed on, a cancelled one rejects, the call window is not offered', async () => {
  const t = setup();
  t.calls.open(A);
  assert.equal(t.ses.displayOptions.useSystemPicker, true);
  assert.equal(await t.share(), null, 'cancelled');
  assert.deepEqual(t.list.map((s) => s.id), ['screen:1:0']);
  t.picked = { id: 'screen:1:0', name: 'Screen' };
  assert.deepEqual(await t.share(), { video: t.picked });
});

test('sharing: refused to another origin, another frame and a gone frame, with no picker', async () => {
  const t = setup();
  t.calls.open(A);
  assert.equal(await t.share({ securityOrigin: 'https://evil.example' }), null);
  assert.equal(await t.share({ frame: { top: {} } }), null);
  assert.equal(await t.share({ frame: null }), null);
  assert.equal(t.picks, 0);
});

test('sharing: blocked by macOS says how to allow it; Wayland is not asked twice', async () => {
  const t = setup();
  t.screen = 'denied';
  t.calls.open(A);
  assert.equal(await t.share(), null);
  await tick();
  assert.match(t.asked[0].detail, /restart of the app/);
  assert.match(t.settings[0], /Privacy_ScreenCapture/);
  const w = setup({ platform: 'linux', wayland: true });
  w.calls.open(A);
  assert.deepEqual(await w.share(), { video: { id: 'screen:1:0', name: 'Screen' } });
  assert.equal(w.picks, 0);
});

test('links in the call window: Meet stays, the rest goes to the browser', async () => {
  const t = setup();
  t.calls.open(A);
  t.policy.onLink('https://example.org/');
  assert.deepEqual(t.external, ['https://example.org/']);
  t.policy.onLink(`${MEET}/recordings`);
  await tick();
  assert.deepEqual(t.windows[0].loads, [A, `${MEET}/recordings`]);
  assert.equal(t.external.length, 1);
});

test('a failed load offers the browser', async () => {
  const t = setup();
  t.answer = 1;
  t.calls.open(A);
  t.windows[0].webContents.emit('did-fail-load', {}, -3, '', A, true);
  t.windows[0].webContents.emit('did-fail-load', {}, -106, '', A, true);
  await tick();
  assert.equal(t.asked.length, 1);
  assert.deepEqual(t.external, [A]);
  assert.equal(t.windows[0].dead, true);
});
