'use strict';
// Issue #5: TAIFA_APP_ORIGIN is a development override. A packaged app ignores
// it, and in development a malformed value stops the app with a message that
// names the variable instead of leaving a blank window.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { spawnSync } = require('child_process');
const { resolveAppOrigin, DEFAULT_APP_ORIGIN } = require('../src/config');

const CONFIG = path.join(__dirname, '..', 'src', 'config.js');

test('unset or empty uses the production origin', () => {
  for (const raw of [undefined, '', '   ']) {
    assert.deepEqual(resolveAppOrigin(raw), { origin: DEFAULT_APP_ORIGIN, warning: null });
  }
  assert.equal(DEFAULT_APP_ORIGIN, 'https://mail.govconnect.ke');
});

test('a packaged build ignores the variable and says so', () => {
  for (const raw of ['https://evil.example', 'http://localhost:5173', 'mail.example.org']) {
    const r = resolveAppOrigin(raw, { packaged: true });
    assert.equal(r.origin, DEFAULT_APP_ORIGIN, raw);
    assert.match(r.warning, /TAIFA_APP_ORIGIN is ignored in packaged builds/);
  }
});

test('valid development origins are accepted, trailing slashes normalised', () => {
  const cases = {
    'https://staging.mail.govconnect.ke': 'https://staging.mail.govconnect.ke',
    'https://staging.mail.govconnect.ke/': 'https://staging.mail.govconnect.ke',
    'https://staging.mail.govconnect.ke///': 'https://staging.mail.govconnect.ke',
    'http://localhost:5173': 'http://localhost:5173',
    'http://localhost:5173/': 'http://localhost:5173',
    'http://127.0.0.1:18768': 'http://127.0.0.1:18768',
    'http://[::1]:8080': 'http://[::1]:8080',
    'HTTPS://Staging.Mail.GovConnect.ke:443': 'https://staging.mail.govconnect.ke',
  };
  for (const [raw, want] of Object.entries(cases)) {
    assert.deepEqual(resolveAppOrigin(raw), { origin: want, warning: null }, raw);
  }
});

test('malformed development values are rejected with the variable named', () => {
  for (const raw of [
    'mail.example.org',                    // no scheme: the blank-window case
    'localhost:5173',                      // parses as a "localhost:" scheme
    'http://staging.mail.govconnect.ke',   // http off loopback
    'ftp://mail.example.org',
    'https://mail.example.org/app',        // path
    'https://mail.example.org/?x=1',       // query
    'https://mail.example.org/#x',         // fragment
    'https://user:pw@mail.example.org',    // credentials
    'not a url',
  ]) {
    assert.throws(() => resolveAppOrigin(raw), /TAIFA_APP_ORIGIN/, raw);
  }
});

function loadConfig(env) {
  return spawnSync(process.execPath, ['-e', `const c = require(${JSON.stringify(CONFIG)}); console.log(c.APP_ORIGIN)`], {
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
}

test('in development a malformed value exits with a message naming TAIFA_APP_ORIGIN', () => {
  const r = loadConfig({ TAIFA_APP_ORIGIN: 'mail.example.org' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /TAIFA_APP_ORIGIN is not a valid URL: "mail\.example\.org"/);
  assert.equal(r.stdout, '');
});

test('in development a valid value is used, trailing slash normalised', () => {
  const r = loadConfig({ TAIFA_APP_ORIGIN: 'http://localhost:5173/' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(r.stdout.trim(), 'http://localhost:5173');
});
