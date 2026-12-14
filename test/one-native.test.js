'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildMenuTemplate, flatItems } = require('../src/menu');
const { OneDesktopFlow, parseOneCallback } = require('../src/one-native');

const state = 'A'.repeat(43);
const handoff = 'B'.repeat(43);
const callback = `ke.govconnect.taifamail.one://auth/callback?state=${state}&handoff=${handoff}`;
const institution = { id: 'institution-b', name: 'Institution B' };

function install({ url, result, switching = false } = {}) {
  const events = [];
  const mail = {
    async requireSignedOut() { events.push('signed-out'); },
    async start(id, challenge, switchFlag) {
      assert.equal(id, institution.id);
      assert.equal(switchFlag, switching);
      assert.match(challenge, /^[A-Za-z0-9_-]{43}$/);
      events.push('begin');
      return {
        state,
        url: url || 'https://accounts.taifa.go.ke/switch-organization?org_id=institution-b',
        expires_in: 60,
      };
    },
    async logout() { events.push('logout'); },
    async clearMailboxData() { events.push('clear-cache'); },
    async finish(tx, received) {
      assert.equal(tx.organizationId, institution.id);
      assert.equal(received, handoff);
      assert.match(tx.verifier, /^[A-Za-z0-9_-]{43}$/);
      events.push('exchange');
      return result || { organization_id: institution.id, mailbox_id: 'mailbox-b' };
    },
  };
  const flow = new OneDesktopFlow({
    mail,
    openBrowser: async () => events.push('browser'),
    prepare: async () => events.push('retire-windows'),
    complete: () => events.push('reload'),
    onError: () => events.push('error'),
    onState: () => {},
  });
  return { flow, events };
}

test('rejects altered callback origin, state, handoff and extra selectors', () => {
  assert.deepEqual(parseOneCallback(callback), { state, handoff });
  for (const raw of [
    callback + '&org=elsewhere',
    callback + '&state=' + state,
    callback + '#',
    callback.replace('://auth/', '://another/'),
    callback.replace(handoff, handoff.slice(1)),
  ]) assert.equal(parseOneCallback(raw), null);
});

test('retires the previous institution before authorizing and consumes the callback once', async () => {
  const { flow, events } = install({ switching: true });
  await flow.start(institution.id, true);
  assert.equal(await flow.receive(callback.replace(state, 'X'.repeat(43))), false);
  assert.equal(await flow.receive(callback), true);
  assert.equal(await flow.receive(callback), false);
  assert.deepEqual(events, ['begin', 'retire-windows', 'logout', 'clear-cache', 'browser', 'exchange', 'reload']);
});

test('an exchanged mailbox in another institution is signed out and cleared before reload', async () => {
  const { flow, events } = install({ result: { organization_id: 'institution-a', mailbox_id: 'mailbox-a' } });
  await flow.start(institution.id, false);
  assert.equal(await flow.receive(callback), true);
  assert.deepEqual(events, [
    'signed-out', 'begin', 'retire-windows', 'clear-cache', 'browser',
    'exchange', 'logout', 'clear-cache', 'error', 'reload',
  ]);
});

test('untrusted browser origins leave the current renderer and credentials alone', async () => {
  const { flow, events } = install({ url: 'https://outside.example/switch-organization', switching: true });
  await flow.start(institution.id, true);
  assert.equal(await flow.receive(callback), false);
  assert.deepEqual(events, ['begin', 'error']);
});

test('the Account menu displays the current institution and only offers another one', () => {
  const current = { id: 'institution-a', name: 'Institution A' };
  const template = buildMenuTemplate({
    platform: 'darwin',
    page: { signedIn: true },
    one: { phase: 'idle', context: { organization: current, organizations: [current, institution] } },
  }, () => {});
  const items = flatItems(template.find((menu) => menu.label === 'Account').submenu);
  assert.equal(items.find((item) => item.id === 'one-current').label, 'Current institution: Institution A');
  assert.ok(items.some((item) => item.id === 'one-institution:institution-b'));
  assert.ok(!items.some((item) => item.id === 'one-institution:institution-a'));
});
