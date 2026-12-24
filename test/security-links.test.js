'use strict';
// security.js with a stand-in for Electron: where links go, and what a window
// with its own rules (the call window, the picker) is held to.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const opened = [];
const id = require.resolve('electron');
require.cache[id] = { id, filename: id, loaded: true, exports: { shell: { openExternal: async (u) => { opened.push(u); } } } };
const { harden, installSessionHandlers, setCallOpener, setNavPolicy } = require('../src/security');

function contents() {
  const wc = new EventEmitter();
  wc.setWindowOpenHandler = (f) => { wc.openWindow = f; };
  harden(wc);
  wc.go = (event, url, isMainFrame = true) => {
    let stopped = false;
    wc.emit(event, { url, isMainFrame, preventDefault: () => { stopped = true; } }, url);
    return !stopped;
  };
  return wc;
}
const ROOM = 'https://meet.taifa.go.ke/abc-def-ghi';

test('a Meet link in a mail window goes to the call window, others to the browser', () => {
  const calls = [];
  setCallOpener((u) => u === ROOM && calls.push(u) > 0);
  const wc = contents();
  assert.deepEqual(wc.openWindow({ url: ROOM, disposition: 'foreground-tab' }), { action: 'deny' });
  assert.equal(wc.go('will-navigate', ROOM), false, 'never inside the mail window');
  assert.deepEqual(calls, [ROOM, ROOM]);
  assert.deepEqual(opened, []);
  wc.openWindow({ url: 'https://example.org/', disposition: 'foreground-tab' });
  wc.openWindow({ url: 'file:///etc/passwd', disposition: 'foreground-tab' });
  assert.deepEqual(opened, ['https://example.org/']);
  setCallOpener(null);
});

test('a window with its own rules never falls back to the mail rules', () => {
  const links = [];
  const wc = contents();
  setNavPolicy(wc, { allowMain: (u) => u.startsWith('https://meet.'), allowFrame: (u) => u.startsWith('https://chat.'), onLink: (u) => links.push(u) });
  assert.equal(wc.go('will-navigate', ROOM), true);
  assert.equal(wc.go('will-navigate', 'https://mail.govconnect.ke/'), false, 'not even the webmail');
  assert.equal(wc.go('will-redirect', 'https://evil.example/'), false);
  assert.deepEqual(wc.openWindow({ url: 'https://a.example/', disposition: 'new-window' }), { action: 'deny' });
  assert.deepEqual(links, ['https://mail.govconnect.ke/', 'https://evil.example/', 'https://a.example/']);
  assert.equal(wc.go('will-frame-navigate', 'https://chat.taifa.go.ke/', false), true);
  assert.equal(wc.go('will-frame-navigate', 'https://evil.example/', false), false);
  assert.equal(wc.go('will-redirect', 'https://evil.example/', false), false);
  assert.equal(links.length, 3, 'a refused frame opens nothing');
});

test('the mail session refuses media, in the page and in a message frame', async () => {
  const ses = { setPermissionRequestHandler: (f) => { ses.request = f; }, setPermissionCheckHandler: (f) => { ses.check = f; }, setDevicePermissionHandler: (f) => { ses.device = f; } };
  installSessionHandlers(ses, { snapshot: () => ({ status: 'ok' }), onBlockedRequest: () => {} });
  const wc = { getURL: () => 'https://mail.govconnect.ke/' };
  const ask = (permission, requestingUrl) => new Promise((r) => ses.request(wc, permission, r, { requestingUrl }));
  for (const permission of ['media', 'display-capture', 'speaker-selection', 'screen-wake-lock']) {
    for (const url of ['https://mail.govconnect.ke/', 'about:srcdoc', ROOM]) {
      assert.equal(await ask(permission, url), false, `${permission} ${url}`);
      assert.equal(ses.check(wc, permission, url), false, `${permission} ${url}`);
    }
  }
  assert.equal(await ask('fullscreen', 'https://mail.govconnect.ke/'), true, 'what worked still works');
  assert.equal(ses.device(), false);
});
