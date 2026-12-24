'use strict';
// Who may use the camera, the microphone and the screen, and where the call
// window may go. The refusals matter most: a message is written by a stranger.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ALLOWED_PERMISSIONS, DEFAULT_MEET_ORIGIN, MEET_SIGN_IN_ORIGIN, isAllowedNav, resolveMeetOrigin } = require('../src/config');
const { permissionCheck, permissionRequest } = require('../src/notify-state');
const { allowFrame, allowMain, mayCheck, mayRequest, meetLink } = require('../src/meet-policy');

const MEET = 'https://meet.taifa.go.ke';
const ROOM = `${MEET}/abc-def-ghi`;
const MEDIA = ['media', 'display-capture'];
const contents = (url) => ({ getURL: () => url, isDestroyed: () => false });
const call = contents(ROOM);
const request = (o = {}) => mayRequest({ wc: call, callContents: call, meetOrigin: MEET, permission: 'media', details: { requestingUrl: ROOM, securityOrigin: `${MEET}/` }, ...o });
const check = (o = {}) => mayCheck({ wc: call, callContents: call, meetOrigin: MEET, permission: 'media', requestingOrigin: `${MEET}/`, details: { requestingUrl: ROOM, embeddingOrigin: `${MEET}/` }, ...o });

test('Meet in the call window may use the camera, the microphone and the screen', () => {
  for (const permission of MEDIA) {
    assert.equal(request({ permission }), true, permission);
    assert.equal(check({ permission }), true, permission);
  }
});

test('the shared list never holds media, and a mail page or message is refused', () => {
  const mail = 'https://mail.govconnect.ke/';
  for (const permission of MEDIA) {
    assert.equal(ALLOWED_PERMISSIONS.has(permission), false, permission);
    const common = { permission, allowlist: ALLOWED_PERMISSIONS, isAllowedOrigin: isAllowedNav, snapshot: { status: 'ok' } };
    assert.equal(permissionRequest({ ...common, url: mail }).grant, false);
    assert.equal(permissionCheck({ ...common, origin: mail }), false);
    // Meet's own address gains nothing in a mail window either.
    assert.equal(permissionRequest({ ...common, url: ROOM }).grant, false);
    assert.equal(permissionCheck({ ...common, origin: MEET }), false);
  }
});

test('Meet in any other window is refused', () => {
  const other = contents(ROOM);
  for (const permission of MEDIA) {
    assert.equal(request({ wc: other, permission }), false);
    assert.equal(check({ wc: other, permission }), false);
    assert.equal(request({ callContents: null, permission }), false, 'no call window');
    assert.equal(check({ callContents: null, permission }), false, 'no call window');
  }
});

test('a frame from another site inside Meet is refused', () => {
  for (const url of ['https://chat.taifa.go.ke/', 'https://mail.govconnect.ke/', 'https://evil.example/', 'about:srcdoc', 'data:text/html,x', 'null']) {
    assert.equal(request({ details: { requestingUrl: url, securityOrigin: url } }), false, url);
    assert.equal(request({ details: { requestingUrl: ROOM, securityOrigin: url } }), false, `${url} as security origin`);
    assert.equal(request({ details: { requestingUrl: url, securityOrigin: MEET } }), false, `${url} as requesting url`);
    assert.equal(check({ requestingOrigin: url, details: {} }), false, url);
    assert.equal(check({ details: { requestingUrl: ROOM, embeddingOrigin: url } }), false, `embedded in ${url}`);
  }
  assert.equal(check({ wc: null }), false, 'Electron gives no contents for a cross-origin frame');
});

test('the sign-in page in the call window is refused, also with a Meet frame in it', () => {
  const signIn = contents(`${MEET_SIGN_IN_ORIGIN}/login`);
  assert.equal(request({ wc: signIn, callContents: signIn, details: { requestingUrl: `${MEET_SIGN_IN_ORIGIN}/login` } }), false);
  assert.equal(request({ wc: signIn, callContents: signIn }), false);
  assert.equal(check({ wc: signIn, callContents: signIn }), false);
});

test('only the exact origin counts', () => {
  for (const url of ['http://meet.taifa.go.ke/', 'https://meet.taifa.go.ke:8443/', 'https://meet.taifa.go.ke.evil.example/', 'https://x.meet.taifa.go.ke/', 'https://meet.taifa.go.ke@evil.example/']) {
    assert.equal(request({ details: { requestingUrl: url, securityOrigin: url } }), false, url);
    assert.equal(request({ wc: contents(url), callContents: contents(url) }), false, url);
    assert.equal(allowMain(url, { meetOrigin: MEET, signInOrigin: MEET_SIGN_IN_ORIGIN }), false, url);
    assert.equal(meetLink(url, MEET), null, url);
  }
});

test('nothing to go on is a refusal, and so is every other permission', () => {
  assert.equal(request({ details: {} }), false);
  assert.equal(request({ details: undefined }), false);
  assert.equal(check({ requestingOrigin: '', details: {} }), false);
  assert.equal(request({ wc: { ...call, isDestroyed: () => true } }), false);
  for (const permission of ['geolocation', 'notifications', 'clipboard-read', 'hid', 'usb', 'serial', 'midi', 'openExternal', 'fileSystem', 'local-network', 'unknown']) {
    assert.equal(request({ permission }), false, permission);
    assert.equal(check({ permission }), false, permission);
  }
});

test('Meet links: calls, history and recordings, and nothing else', () => {
  assert.equal(meetLink(`${MEET}/ABC-def-123`, MEET), `${MEET}/abc-def-123`);
  assert.equal(meetLink(`${MEET}/abc-def-ghi/?relay=1&token=x#y`, MEET), ROOM, 'a room link loses its parameters');
  assert.equal(meetLink('https://user:pass@meet.taifa.go.ke/abc-def-ghi', MEET), ROOM, 'and any user name');
  assert.equal(meetLink(`${MEET}/history`, MEET), `${MEET}/history`);
  assert.equal(meetLink(`${MEET}/history/abc-def-ghi?line=4`, MEET), `${MEET}/history/abc-def-ghi?line=4`);
  assert.equal(meetLink(`${MEET}/recordings/drive/a1`, MEET), `${MEET}/recordings/drive/a1`);
  for (const url of [`${MEET}/`, `${MEET}/settings`, `${MEET}/abc-def`, `${MEET}/api/session/login`, `${MEET}/historyx`, 'https://mail.govconnect.ke/abc-def-ghi', 'javascript:alert(1)', '', null, undefined]) {
    assert.equal(meetLink(url, MEET), null, String(url));
  }
});

test('the call window goes to Meet and the sign-in page only', () => {
  const o = { meetOrigin: MEET, signInOrigin: MEET_SIGN_IN_ORIGIN };
  assert.equal(allowMain(`${MEET}/recordings`, o), true);
  assert.equal(allowMain(`${MEET_SIGN_IN_ORIGIN}/login`, o), true);
  for (const url of ['https://mail.govconnect.ke/', 'https://chat.taifa.go.ke/', 'https://evil.example/', 'file:///etc/passwd', 'about:blank', 'not a url']) {
    assert.equal(allowMain(url, o), false, url);
  }
  assert.equal(allowFrame('https://chat.taifa.go.ke/panel', o), true);
  assert.equal(allowFrame('https://evil.example/', o), false);
  assert.equal(allowFrame('data:text/html,x', o), false);
});

test('a packaged app ignores TAIFA_MEET_ORIGIN', () => {
  const r = resolveMeetOrigin('http://127.0.0.1:9000', { packaged: true });
  assert.equal(r.origin, DEFAULT_MEET_ORIGIN);
  assert.match(r.warning, /TAIFA_MEET_ORIGIN is ignored/);
  assert.equal(resolveMeetOrigin('http://127.0.0.1:9000').origin, 'http://127.0.0.1:9000');
  assert.throws(() => resolveMeetOrigin('http://evil.example'), /TAIFA_MEET_ORIGIN must use https/);
});

test('macOS build: the entitlements and the reasons shown to the person', () => {
  const root = path.join(__dirname, '..');
  const plist = fs.readFileSync(path.join(root, 'build', 'entitlements.mac.plist'), 'utf8');
  for (const key of ['com.apple.security.device.camera', 'com.apple.security.device.audio-input']) {
    assert.match(plist, new RegExp(`<key>${key.replace(/\./g, '\\.')}</key>\\s*<true/>`));
  }
  const { extendInfo } = require('../package.json').build.mac;
  assert.match(extendInfo.NSCameraUsageDescription, /camera/);
  assert.match(extendInfo.NSMicrophoneUsageDescription, /microphone/);
});
