'use strict';

// The call window's rules, as pure functions: which links it takes, where it may
// go, and who may use the camera, the microphone and the screen. meet-calls.js
// applies them; nothing here touches Electron.

const ROOM = /^\/([a-z0-9]{3}-[a-z0-9]{3}-[a-z0-9]{3})\/?$/i;
const PAGES = /^\/(history|recordings)(\/[A-Za-z0-9_-]+){0,2}\/?$/;

// Suite panels Meet embeds (its own CSP names these two), and the human check on
// Taifa One's sign-up page. Frames only, and never with a permission.
const FRAME_ORIGINS = new Set([
  'https://chat.taifa.go.ke',
  'https://sign.taifa.go.ke',
  'https://challenges.cloudflare.com',
]);

// What Meet uses besides media. Everything else is refused.
const CALL_PERMISSIONS = new Set([
  'media',
  'display-capture',
  'speaker-selection',
  'screen-wake-lock',
  'clipboard-sanitized-write',
  'fullscreen',
]);

function hasOrigin(url, origin) {
  try {
    return new URL(url).origin === origin;
  } catch (_) {
    return false;
  }
}

// The address the call window opens for a link, or null when the link is not a
// call, the history or a recording. Rebuilt from its parts: a room link loses
// its query (an invitation's parameters are not ours to pass on, as in the
// webmail's taifaRoom), and nothing keeps a user name or a fragment.
function meetLink(raw, meetOrigin) {
  if (!hasOrigin(raw, meetOrigin)) return null;
  const url = new URL(raw);
  const room = ROOM.exec(url.pathname);
  if (room) return `${meetOrigin}/${room[1].toLowerCase()}`;
  if (PAGES.test(url.pathname)) return meetOrigin + url.pathname.replace(/\/$/, '') + url.search;
  return null;
}

function isRoom(url, meetOrigin) {
  return hasOrigin(url, meetOrigin) && ROOM.test(new URL(url).pathname);
}

function allowMain(url, { meetOrigin, signInOrigin }) {
  return hasOrigin(url, meetOrigin) || hasOrigin(url, signInOrigin);
}

function allowFrame(url, origins) {
  if (url === 'about:blank' || url === 'about:srcdoc') return true;
  if (allowMain(url, origins)) return true;
  try {
    return FRAME_ORIGINS.has(new URL(url).origin);
  } catch (_) {
    return false;
  }
}

// Is this Meet itself asking, from the call window? Three things must hold: the
// request comes from the call window's own contents, that window shows Meet, and
// every address Electron names for the asking frame is Meet's exact origin. So a
// frame from another site inside Meet is refused, and so is Taifa One's sign-in
// page in the same window. A null `wc` (Electron's answer for a cross-origin
// frame's check) is refused too.
function isMeetInCall({ wc, callContents, meetOrigin, urls }) {
  if (!wc || !callContents || wc !== callContents || wc.isDestroyed()) return false;
  if (!hasOrigin(wc.getURL(), meetOrigin)) return false;
  const named = urls.filter((u) => u !== undefined && u !== null && u !== '');
  return named.length > 0 && named.every((u) => hasOrigin(u, meetOrigin));
}

function mayRequest({ wc, callContents, meetOrigin, permission, details }) {
  if (!CALL_PERMISSIONS.has(permission)) return false;
  const d = details || {};
  return isMeetInCall({ wc, callContents, meetOrigin, urls: [d.requestingUrl, d.securityOrigin] });
}

function mayCheck({ wc, callContents, meetOrigin, permission, requestingOrigin, details }) {
  if (!CALL_PERMISSIONS.has(permission)) return false;
  const d = details || {};
  return isMeetInCall({ wc, callContents, meetOrigin, urls: [requestingOrigin, d.requestingUrl, d.securityOrigin, d.embeddingOrigin] });
}

module.exports = { CALL_PERMISSIONS, allowFrame, allowMain, hasOrigin, isRoom, mayCheck, mayRequest, meetLink };
