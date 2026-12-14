'use strict';

const { createHash, randomBytes, timingSafeEqual } = require('node:crypto');

const ONE_SCHEME = 'ke.govconnect.taifamail.one';
const NATIVE = '/auth/taifa-one/native';
const SECRET = /^[A-Za-z0-9_-]{43}$/;
const ACCOUNTS_ORIGINS = new Set([
  'https://accounts.taifa.go.ke',
  'https://accounts.taifa.ke',
  'https://accounts-sg.taifa.ke',
]);
const UNAVAILABLE = 'Taifa One sign-in is unavailable.';

function authorizationURL(grant) {
  if (!grant || !SECRET.test(grant.state) || !Number.isSafeInteger(grant.expires_in) ||
      grant.expires_in < 1 || grant.expires_in > 300) throw Error(UNAVAILABLE);
  const url = new URL(grant.url);
  if (!ACCOUNTS_ORIGINS.has(url.origin) || url.pathname !== '/switch-organization' ||
      url.username || url.password || url.hash) throw Error(UNAVAILABLE);
  return url.href;
}

function parseOneCallback(raw) {
  if (typeof raw !== 'string') return null;
  const match = /^ke\.govconnect\.taifamail\.one:\/\/auth\/callback\?state=([A-Za-z0-9_-]{43})&handoff=([A-Za-z0-9_-]{43})$/.exec(raw);
  return match?.[0] === raw ? { state: match[1], handoff: match[2] } : null;
}

function institutions(raw) {
  if (!Array.isArray(raw) || raw.length > 500) throw Error(UNAVAILABLE);
  return raw.filter((row) => row && /^[A-Za-z0-9_:-]{1,128}$/.test(row.id) &&
    typeof row.name === 'string' && row.name.length > 0 && row.name.length <= 160);
}

class OneDesktopMail {
  constructor(session, origin) {
    this.session = session;
    this.origin = origin;
  }

  async request(path, body) {
    const headers = { Accept: 'application/json', Origin: this.origin };
    if (body !== undefined) {
      let rows = await this.session.cookies.get({ url: this.origin + '/', name: 'tfm_csrf' });
      if (!rows.length) {
        await this.request('/auth/csrf');
        rows = await this.session.cookies.get({ url: this.origin + '/', name: 'tfm_csrf' });
      }
      if (rows.length !== 1 || !rows[0].value) throw Error(UNAVAILABLE);
      headers['X-CSRF-Token'] = rows[0].value;
      headers['Content-Type'] = 'application/json';
    }
    const response = await this.session.fetch(this.origin + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers,
      credentials: 'include',
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(15000),
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    if (!response.ok) {
      const error = Error(UNAVAILABLE);
      error.status = response.status;
      throw error;
    }
    return response.json();
  }

  async options() {
    const result = await this.request(NATIVE + '/config?platform=desktop');
    return institutions(result.organizations);
  }

  async context() {
    const result = await this.request(NATIVE + '/context?platform=desktop');
    return {
      organization: institutions(result.organization ? [result.organization] : [])[0] ?? null,
      organizations: institutions(result.organizations),
    };
  }

  async requireSignedOut() {
    try {
      await this.request('/auth/mailbox/me');
    } catch (error) {
      if (error.status === 401) return;
      throw error;
    }
    throw Error('Sign out of the current mailbox first.');
  }

  async clearMailboxData() {
    const rows = await this.session.cookies.get({ url: this.origin + '/' });
    for (const row of rows) {
      if (['tfm_mb_access', 'tfm_mb_refresh', 'tfm_mb_2fa'].includes(row.name) || row.name.startsWith('tfm_mb_acct_')) {
        await this.session.cookies.remove(this.origin + (row.path || '/'), row.name);
      }
    }
    await this.session.cookies.flushStore();
    // The first paint of the next mailbox must never hydrate the old inbox.
    await this.session.clearStorageData({
      origin: this.origin,
      storages: ['indexdb', 'cachestorage', 'serviceworkers'],
    });
  }

  start(organizationId, challenge, switching) {
    return this.request(NATIVE + '/begin', {
      platform: 'desktop', organization_id: organizationId, code_challenge: challenge, switch: switching,
    });
  }

  finish(transaction, handoff) {
    return this.request(NATIVE + '/exchange', {
      platform: 'desktop', state: transaction.state, handoff, code_verifier: transaction.verifier,
    });
  }

  logout() {
    return this.request('/auth/mailbox/logout', {});
  }
}

class OneDesktopFlow {
  constructor({ mail, openBrowser, prepare, complete, onError, onState, now = Date.now }) {
    Object.assign(this, { mail, openBrowser, prepare, complete, onError, onState, now });
    this.phase = 'idle';
    this.pending = null;
  }

  setPhase(phase) {
    this.phase = phase;
    this.onState();
  }

  async start(organizationId, switching) {
    if (this.phase !== 'idle') return;
    this.setPhase('starting');
    let readyToOpen = false;
    let browserLaunched = false;
    try {
      if (!switching) await this.mail.requireSignedOut();
      const verifier = randomBytes(32).toString('base64url');
      const challenge = createHash('sha256').update(verifier, 'ascii').digest('base64url');
      const grant = await this.mail.start(organizationId, challenge, switching);
      const url = authorizationURL(grant);
      const deadline = this.now() + grant.expires_in * 1000;
      await this.prepare();
      if (switching) await this.mail.logout().catch(() => undefined);
      await this.mail.clearMailboxData();
      readyToOpen = true;
      const remaining = deadline - this.now();
      if (remaining <= 0) throw Error(UNAVAILABLE);
      this.pending = { state: grant.state, verifier, organizationId, deadline };
      this.pending.timer = setTimeout(() => {
        this.cancel();
        this.onError('Taifa One sign-in expired. Start again.');
      }, remaining);
      this.setPhase('browser');
      browserLaunched = true;
      await this.openBrowser(url);
    } catch {
      if (browserLaunched && this.phase !== 'browser') return;
      this.clear();
      if (readyToOpen) this.complete();
      this.onError(UNAVAILABLE);
    }
  }

  clear() {
    clearTimeout(this.pending?.timer);
    this.pending = null;
    this.setPhase('idle');
  }

  cancel() {
    if (this.phase !== 'browser') return;
    this.clear();
    this.complete();
  }

  async receive(raw) {
    const callback = parseOneCallback(raw);
    const tx = this.pending;
    if (this.phase !== 'browser' || !callback || !tx || this.now() >= tx.deadline ||
        !timingSafeEqual(Buffer.from(callback.state), Buffer.from(tx.state))) return false;
    clearTimeout(tx.timer);
    this.pending = null;
    this.setPhase('exchange');
    try {
      const result = await this.mail.finish(tx, callback.handoff);
      if (result?.organization_id !== tx.organizationId || !result.mailbox_id) throw Error(UNAVAILABLE);
    } catch {
      await this.mail.logout().catch(() => undefined);
      try {
        await this.mail.clearMailboxData();
      } catch {
        this.clear();
        this.onError('Taifa Mail could not clear its local session. Restart the app before signing in.');
        return true;
      }
      this.onError(UNAVAILABLE);
    }
    this.clear();
    this.complete();
    return true;
  }
}

module.exports = { ONE_SCHEME, OneDesktopFlow, OneDesktopMail, parseOneCallback };
