'use strict';

// Origin policy for the app.
//
// The window loads https://mail.govconnect.ke, and src/bundle.js answers its
// page and asset requests from the webmail build packaged in the app, passing
// only the backend paths to the network. The security model is unchanged from
// the thin shell: it is NOT "mail.govconnect.ke is trusted". It is that a
// compromise of the web app, or of its npm tree, must not become native code
// execution. This module is where the boundary is declared; security.js
// enforces it.

const DEFAULT_APP_ORIGIN = 'https://mail.govconnect.ke';
// Taifa Meet, for the call window (meet-calls.js), and the only other host that
// window may show: Taifa One's sign-in page, where Meet sends a signed-out person.
const DEFAULT_MEET_ORIGIN = 'https://meet.taifa.go.ke';
const MEET_SIGN_IN_ORIGIN = 'https://accounts.taifa.go.ke';
const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

// TAIFA_APP_ORIGIN points a development run (npm run dev / npm start from a
// checkout) at a dev server or staging without editing source.
//
// A packaged app ignores it: the origin is the security boundary (see
// ALLOWED_NAV_ORIGINS below), so an environment variable on a user's machine
// must not be able to move an installed app to another site.
//
// In development the value must be an origin and nothing else: https, or http
// on a loopback host, with no path, query, fragment or credentials. Anything
// else is an error, not a silent fallback: a value like "mail.example.org"
// (no scheme) used to leave every origin comparison failing and the window
// blank with no message. A trailing slash is still accepted and normalised
// away, because URL.origin never has one and every comparison below uses it.
function resolveAppOrigin(raw, { packaged = false } = {}) {
  return resolveOrigin(raw, { name: 'TAIFA_APP_ORIGIN', fallback: DEFAULT_APP_ORIGIN, packaged });
}

// TAIFA_MEET_ORIGIN does the same for the call window, under the same rules: it
// decides who may use the camera, so a packaged app ignores it.
function resolveMeetOrigin(raw, { packaged = false } = {}) {
  return resolveOrigin(raw, { name: 'TAIFA_MEET_ORIGIN', fallback: DEFAULT_MEET_ORIGIN, packaged });
}

function resolveOrigin(raw, { name, fallback, packaged }) {
  if (raw === undefined || raw === null || String(raw).trim() === '') {
    return { origin: fallback, warning: null };
  }
  if (packaged) {
    return {
      origin: fallback,
      warning: `${name} is ignored in packaged builds; using ${fallback}.`,
    };
  }
  const value = String(raw).trim();
  const examples = 'Use an origin such as https://staging.mail.govconnect.ke or http://localhost:5173.';
  let url;
  try {
    url = new URL(value.replace(/\/+$/, ''));
  } catch (_) {
    throw new Error(`${name} is not a valid URL: "${value}". ${examples}`);
  }
  const loopback = LOOPBACK_HOSTS.has(url.hostname);
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) {
    throw new Error(`${name} must use https (or http on localhost, 127.0.0.1 or [::1]): "${value}". ${examples}`);
  }
  if (url.username || url.password) {
    throw new Error(`${name} must not contain credentials: "${value}".`);
  }
  if (url.pathname !== '/' || url.search || url.hash) {
    throw new Error(`${name} must be an origin with no path, query or fragment: "${value}". ${examples}`);
  }
  return { origin: url.origin, warning: null };
}

// Under Electron, require('electron') is the API object; under plain node (the
// unit tests) it is the path to the binary, so there is no app and nothing is
// packaged.
function isPackagedApp() {
  try {
    const electron = require('electron');
    return Boolean(electron && typeof electron === 'object' && electron.app && electron.app.isPackaged);
  } catch (_) {
    return false;
  }
}

function loadOrigin(resolve, raw) {
  try {
    const { origin, warning } = resolve(raw, { packaged: isPackagedApp() });
    if (warning) console.warn(warning);
    return origin;
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
}

const APP_ORIGIN = loadOrigin(resolveAppOrigin, process.env.TAIFA_APP_ORIGIN);
const MEET_ORIGIN = loadOrigin(resolveMeetOrigin, process.env.TAIFA_MEET_ORIGIN);
const APP_URL = APP_ORIGIN + '/';

// The mailbox host only, deliberately NOT the apex govconnect.ke.
//
// Two reasons, and the second is the load-bearing one. First, this shell is the
// mailbox client and nothing else: the dashboard is a different app that has no
// business inheriting our preload. Second, the mailbox session is host-only
// anyway. The backend's _set_mailbox_cookies (backend/app/api/auth.py) sets no
// `domain` on tfm_mb_access / tfm_mb_refresh, deliberately, so the session never
// leaks to or from the apex. Allowing govconnect.ke here would widen the shell
// to pages that cannot even use the cookies we are hosting, in exchange for
// handing them a native bridge.
const ALLOWED_NAV_ORIGINS = new Set([APP_ORIGIN]);

// Deny-by-default allowlist. Anything absent is denied, which means a permission
// Chromium adds in a future Electron bump is denied on arrival instead of being
// inherited silently. Keep this list to what the webmail actually uses.
//
// Never add 'media' or 'display-capture' here: this list is for mail pages, and
// a mail page or a message must not reach the camera, the microphone or the
// screen. The call window has its own session and its own rules (meet-policy.js).
const ALLOWED_PERMISSIONS = new Set([
  'notifications',
  'clipboard-sanitized-write',
  'fullscreen',
]);

// Schemes we are willing to hand to shell.openExternal, i.e. to the OS.
//
// mailto: is here on purpose. CommandPalette.svelte:96 in the webmail does
// window.open('mailto:support@govconnect.ke', '_self'). That is not a
// navigation we can service in-window, so if mailto never reaches
// shell.openExternal the "Contact support" button is simply dead in the desktop
// app while it works fine in the browser.
//
// Note what is NOT here: file:, smb:, and arbitrary custom schemes. Handing
// those to shell.openExternal is an RCE vector, since the OS resolves them to a
// local handler (a file, a mounted share, some other app's URL handler) chosen
// by whoever wrote the link. On the mail path that is any stranger who can send
// our users an email, so this is an allowlist, never a denylist.
const EXTERNAL_SCHEMES = new Set(['https:', 'http:', 'mailto:']);

// The paths nginx routes to the backend API on mail.govconnect.ke
// (nginx/mail.govconnect.ke.conf in taifa-mail). bundle.js passes exactly these
// to the network; every other path on the webmail origin is the bundled app.
// /ws/ is listed for completeness: websockets are never https requests, so the
// bundle handler never sees them and they always go straight to the backend.
const BACKEND_PATH = /^\/(v1|t|auth|oauth|unsubscribe|health|ws)(\/|$)/;

function isBackendPath(pathname) {
  return BACKEND_PATH.test(pathname);
}

// The webmail's page background (--color-bg in frontend/src/lib/styles/tokens.css,
// light and [data-theme='dark']). The window paints this before the webmail
// does, so a cold start never flashes a different colour.
const THEME_BG = { light: '#f5f8f6', dark: '#101010' };

// The webmail's own theme preference cookie (theme.svelte.ts / theme-init.js):
// 'light' | 'dark' | 'system', light when unset.
const THEME_COOKIE = 'taifa-mail-theme';

// URLs arrive from the network and from email bodies, so they are attacker
// controlled and frequently not URLs at all. Anything that fails to parse gets
// no benefit of the doubt.
function isAllowedNav(url) {
  try {
    return ALLOWED_NAV_ORIGINS.has(new URL(url).origin);
  } catch (_) {
    return false;
  }
}

function isExternallyOpenable(url) {
  try {
    return EXTERNAL_SCHEMES.has(new URL(url).protocol);
  } catch (_) {
    return false;
  }
}

module.exports = {
  APP_ORIGIN,
  APP_URL,
  DEFAULT_APP_ORIGIN,
  DEFAULT_MEET_ORIGIN,
  MEET_ORIGIN,
  MEET_SIGN_IN_ORIGIN,
  ALLOWED_NAV_ORIGINS,
  ALLOWED_PERMISSIONS,
  THEME_BG,
  THEME_COOKIE,
  isAllowedNav,
  isBackendPath,
  isExternallyOpenable,
  resolveAppOrigin,
  resolveMeetOrigin,
};
