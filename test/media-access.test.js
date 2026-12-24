'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { blockedDevices, blockedMessage } = require('../src/media-access');

function mac(status, answer = true) {
  const asked = [];
  return { asked, getMediaAccessStatus: (k) => status[k], askForMediaAccess: async (k) => { asked.push(k); return answer; } };
}

test('macOS asks once for what was never decided, and only for what the page wants', async () => {
  const s = mac({ camera: 'not-determined', microphone: 'not-determined' });
  assert.deepEqual(await blockedDevices(['audio'], { platform: 'darwin', systemPreferences: s }), { blocked: [], refused: [] });
  assert.deepEqual(s.asked, ['microphone']);
});

test('a switch that is off is reported and not asked about; a fresh refusal is told apart', async () => {
  const off = mac({ camera: 'denied', microphone: 'granted' });
  assert.deepEqual(await blockedDevices(['video', 'audio'], { platform: 'darwin', systemPreferences: off }), { blocked: ['camera'], refused: [] });
  assert.deepEqual(off.asked, []);
  const fresh = mac({ camera: 'not-determined' }, false);
  assert.deepEqual(await blockedDevices(['video'], { platform: 'darwin', systemPreferences: fresh }), { blocked: [], refused: ['camera'] });
});

test('Windows reads its switch and never asks; Linux has none', async () => {
  const s = mac({ camera: 'granted', microphone: 'denied' });
  assert.deepEqual(await blockedDevices(['video', 'audio'], { platform: 'win32', systemPreferences: s }), { blocked: ['microphone'], refused: [] });
  assert.deepEqual(s.asked, []);
  assert.deepEqual(await blockedDevices(['video'], { platform: 'linux', systemPreferences: undefined }), { blocked: [], refused: [] });
});

test('each message names the switch, opens its page and says the call goes on', () => {
  const camera = blockedMessage(['camera'], 'darwin');
  assert.match(camera.message, /Mac is blocking the camera/);
  assert.match(camera.detail, /join with sound only/);
  assert.match(camera.actions[0].url, /Privacy_Camera$/);
  const both = blockedMessage(['camera', 'microphone'], 'darwin');
  assert.deepEqual(both.actions.map((a) => a.url.split('?')[1]), ['Privacy_Camera', 'Privacy_Microphone']);
  const screen = blockedMessage(['screen'], 'darwin');
  assert.match(screen.detail, /only after a restart of the app/);
  assert.match(screen.actions[0].url, /Privacy_ScreenCapture$/);
  assert.equal(blockedMessage(['microphone'], 'win32').actions[0].url, 'ms-settings:privacy-microphone');
  assert.equal(blockedMessage(['camera'], 'win32').actions[0].url, 'ms-settings:privacy-webcam');
});
