'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const path = require('path');
const { createScreenPicker, listSources } = require('../src/screen-picker');

const image = { isEmpty: () => false, toDataURL: () => 'data:image/png;base64,AA' };
const SOURCES = [{ id: 'screen:1:0', name: 'Screen 1', kind: 'screen', image: 'data:,' }, { id: 'window:9:0', name: 'Notes', kind: 'window', image: '' }];

function setup() {
  const ipc = { on: new Map(), handle: new Map() };
  const made = [];
  class Win extends EventEmitter {
    constructor(options) {
      super();
      Object.assign(this, { options, dead: false, webContents: new EventEmitter() });
      made.push(this);
    }
    isDestroyed() { return this.dead; }
    destroy() { this.dead = true; this.emit('closed'); }
    show() {}
    focus() {}
    async loadURL(url) { this.url = url; }
  }
  const policies = [];
  const picker = createScreenPicker({
    BrowserWindow: Win,
    ipcMain: { on: (c, f) => ipc.on.set(c, f), handle: (c, f) => ipc.handle.set(c, f) },
    uiUrl: (p) => `taifa-ui://app/${p}`,
    preload: '/preload.js',
    background: () => '#fff',
    setNavPolicy: (_wc, p) => policies.push(p),
  });
  return { ipc, made, policies, picker };
}

test('the list keeps ids out of names, clips titles and drops the call window', () => {
  const list = listSources([
    { id: 'screen:1:0', name: 'Entire screen', thumbnail: image },
    { id: 'window:5:0', name: 'x'.repeat(300), thumbnail: { isEmpty: () => true } },
    { id: 'window:7:0', name: 'Taifa Meet', thumbnail: image },
    { id: 'window:8:0', name: '  ' },
  ], ['window:7:0']);
  assert.deepEqual(list.map((s) => [s.id, s.kind, s.name.length, !!s.image]), [['screen:1:0', 'screen', 13, true], ['window:5:0', 'window', 120, false], ['window:8:0', 'window', 15, false]]);
});

test('no Node, sandboxed, and the page can navigate nowhere', async () => {
  const { picker, made, policies } = setup();
  const answer = picker.pick(null, SOURCES);
  const p = made[0].options.webPreferences;
  assert.deepEqual([p.nodeIntegration, p.nodeIntegrationInSubFrames, p.contextIsolation, p.sandbox, p.webviewTag], [false, false, true, true, false]);
  assert.equal(policies[0].allowMain('https://meet.taifa.go.ke/'), false);
  assert.equal(policies[0].allowFrame('about:blank'), false);
  picker.cancel();
  assert.equal(await answer, null);
});

test('choosing answers with main\'s own id, and only the picker\'s page may choose', async () => {
  const { picker, made, ipc } = setup();
  const answer = picker.pick(null, SOURCES);
  const e = { sender: made[0].webContents };
  assert.deepEqual(ipc.handle.get('picker:list')({ sender: {} }), []);
  assert.equal(ipc.handle.get('picker:list')(e)[0].id, undefined, 'the page never sees an id');
  ipc.on.get('picker:choose')({ sender: {} }, 0);
  assert.equal(made[0].dead, false);
  ipc.on.get('picker:choose')(e, 1);
  assert.deepEqual(await answer, { id: 'window:9:0', name: 'Notes' });
  assert.equal(made[0].dead, true);
});

test('cancel, closing the window, a bad index and a second picker all answer null', async () => {
  for (const act of [
    ({ ipc, made }) => ipc.on.get('picker:cancel')({ sender: made[0].webContents }),
    ({ made }) => made[0].destroy(),
    ({ ipc, made }) => ipc.on.get('picker:choose')({ sender: made[0].webContents }, 99),
    ({ ipc, made }) => ipc.on.get('picker:choose')({ sender: made[0].webContents }, NaN),
    ({ made }) => made[0].webContents.emit('render-process-gone'),
  ]) {
    const t = setup();
    const answer = t.picker.pick(null, SOURCES);
    assert.equal(await t.picker.pick(null, SOURCES), null, 'one at a time');
    act(t);
    assert.equal(await answer, null);
  }
  assert.equal(await setup().picker.pick(null, []), null);
});

test('the page has a strict policy and sets names as text only', () => {
  const dir = path.join(__dirname, '..', 'src', 'meet');
  const html = fs.readFileSync(path.join(dir, 'picker.html'), 'utf8');
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe|https?:|\*/);
  assert.doesNotMatch(html, /<script>|<style| on\w+=| style=/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'picker.js'), 'utf8'), /innerHTML|insertAdjacentHTML|document\.write/);
});
