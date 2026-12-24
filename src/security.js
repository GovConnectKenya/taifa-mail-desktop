'use strict';
const { shell } = require('electron');
const { APP_ORIGIN, ALLOWED_PERMISSIONS, isAllowedNav, isExternallyOpenable } = require('./config');
const { conversationRouteFromUrl } = require('./route');
const { permissionCheck, permissionRequest } = require('./notify-state');

// Hands a URL to the OS, but only if config vouches for the scheme. Every
// openExternal in this app goes through here: shell.openExternal on an
// unfiltered, attacker-supplied URL is the classic Electron RCE.
function openExternally(url) {
  if (!isExternallyOpenable(url)) return;
  shell.openExternal(url).catch(() => { /* the OS had no handler; nothing to do */ });
}

// Set by main.js: opens a conversation route in a new app window.
let openAppWindow = null;
function setAppWindowOpener(fn) {
  openAppWindow = typeof fn === 'function' ? fn : null;
}

// Set by main.js: takes a Taifa Meet link into the call window (meet-calls.js)
// and answers true, or answers false for any other link.
let openCall = null;
function setCallOpener(fn) {
  openCall = typeof fn === 'function' ? fn : null;
}

// A link the user pressed: a Meet link opens in the call window, everything
// else goes to the browser.
function openLink(url) {
  if (openCall && openCall(url)) return;
  openExternally(url);
}

// The call window and the screen picker follow their own navigation rules, not
// the mail window's: { allowMain(url), allowFrame(url), onLink(url) }. Looked up
// when a page navigates, because harden() runs before the window's owner can
// name its policy. A WebContents with no policy gets the mail rules.
const navPolicies = new WeakMap();
function setNavPolicy(wc, policy) {
  navPolicies.set(wc, policy);
}

// ---------- per-WebContents hardening ----------
function harden(wc) {
  // A same-origin navigation keeps our preload, so anything leaving the webmail
  // origin must never load in this window: it would inherit the bridge. Send it
  // to the real browser instead, where it gets an address bar and no preload.
  const guardNav = (e, url) => {
    const policy = navPolicies.get(wc);
    if (policy) {
      // A redirect inside a frame reports here too.
      if (e.isMainFrame === false) {
        if (!policy.allowFrame(url)) e.preventDefault();
        return;
      }
      if (policy.allowMain(url)) return;
      e.preventDefault();
      policy.onLink(url);
      return;
    }
    if (isAllowedNav(url)) return;
    e.preventDefault();
    openLink(url);
  };
  wc.on('will-navigate', guardNav);
  // Frames, only where a policy asks for it. A refused frame opens nothing in
  // the browser: nobody pressed it.
  wc.on('will-frame-navigate', (e) => {
    const policy = navPolicies.get(wc);
    if (policy && !e.isMainFrame && !policy.allowFrame(e.url)) e.preventDefault();
  });
  // will-redirect matters as much as will-navigate, and is easy to forget: a 302
  // to an off-origin host does not fire will-navigate, so guarding only the
  // latter leaves the door open to any redirector.
  wc.on('will-redirect', guardNav);

  wc.setWindowOpenHandler(({ url, disposition }) => {
    const policy = navPolicies.get(wc);
    if (policy) {
      policy.onLink(url);
      return { action: 'deny' };
    }
    // One exception, and it never returns 'allow' either: the webmail's own
    // "Open in new window" (a script window.open with window features, so
    // disposition 'new-window') on a conversation route of the webmail origin.
    // Main makes that window itself, with this app's own webPreferences. A link
    // in an email is an <a target=_blank> (disposition 'foreground-tab'), and
    // email bodies run no script, so mail content cannot take this path.
    const route = disposition === 'new-window' && openAppWindow ? conversationRouteFromUrl(url, APP_ORIGIN) : null;
    if (route) {
      openAppWindow(route);
      return { action: 'deny' };
    }
    openLink(url);
    // ALWAYS deny. Never 'allow', under any circumstance.
    //
    // This handler sits on a path an attacker controls by merely sending our
    // user an email: MailReader renders email HTML in an iframe with
    // sandbox="allow-same-origin allow-popups" and injects <base target="_blank">,
    // so every link in every received message arrives here with a URL the sender
    // chose. Returning 'allow' would open a chromeless Electron window carrying
    // our preload and webPreferences, at that URL, with no address bar for the
    // user to check. Those links reach the real browser or they go nowhere.
    return { action: 'deny' };
  });

  // Belt and braces: webviewTag is already false in webPreferences, so no
  // <webview> should ever get this far. If one ever does (a webPreferences
  // regression, a future Electron default flip), it must not attach: a <webview>
  // is a fresh renderer whose preferences the page's own markup gets to specify.
  wc.on('will-attach-webview', (e) => e.preventDefault());
}

// ---------- per-Session handlers ----------
// `notify` is { snapshot(), onBlockedRequest(), onFirstRequest?() }: the true OS notification state,
// and what to do when the webmail's enable action reaches a blocked OS.
function installSessionHandlers(ses, notify) {
  // BOTH permission handlers are required, and they are not redundant.
  // Notification.requestPermission() (the async prompt) routes through the
  // REQUEST handler, while Notification.permission (the sync getter) routes
  // through the CHECK handler. Implement only one and the other silently reports
  // 'denied', which would break notifications in Phase 2 in a way that reads as a
  // webmail bug rather than a shell bug.
  //
  // Both are deny-by-default via the ALLOWED_PERMISSIONS allowlist, so any
  // permission Chromium adds in a future Electron bump is denied automatically
  // rather than inherited.
  ses.setPermissionRequestHandler(async (wc, permission, callback, details) => {
    // The requesting frame is not always the top-level document (email bodies
    // render in an iframe), so prefer the URL Electron attributes the request to
    // and fall back to the WebContents URL only when it gives us nothing.
    const url = details?.requestingUrl || wc.getURL();
    // The first notification request re-reads the OS state: the launch-time
    // probe can run before macOS has logged its authorization verdict.
    if (permission === 'notifications' && notify.onFirstRequest) {
      try { await notify.onFirstRequest(); } catch (_) { /* keep the last known state */ }
    }
    const r = permissionRequest({ permission, url, allowlist: ALLOWED_PERMISSIONS, isAllowedOrigin: isAllowedNav, snapshot: notify.snapshot() });
    // Open the OS settings when blocked, and answer denied either way.
    if (r.openSettings) notify.onBlockedRequest(wc);
    callback(r.grant);
  });

  // requestingOrigin is compared as a parsed origin, not as a string: Electron
  // may hand it over as a URL with a trailing slash, and a literal comparison
  // then denies every check, so Notification.permission reads 'denied' and the
  // webmail never shows a new-mail notification. For 'notifications' the answer
  // also follows the TRUE OS state, so the webmail's own permission UI shows a
  // blocked OS exactly as it shows a blocked browser.
  ses.setPermissionCheckHandler((_wc, permission, requestingOrigin) =>
    permissionCheck({ permission, origin: requestingOrigin, allowlist: ALLOWED_PERMISSIONS, isAllowedOrigin: isAllowedNav, snapshot: notify.snapshot() }));

  // No HID, USB, or serial. A mail client has no business enumerating hardware,
  // and this one line keeps a compromised page from trying.
  //
  // It also blocks hardware security keys over HID. That is moot today because
  // Electron does not implement WebAuthn at all, so passkeys do not work in the
  // shell either way. Revisit if that changes.
  ses.setDevicePermissionHandler(() => false);
}

module.exports = { harden, installSessionHandlers, openExternally, openLink, setAppWindowOpener, setCallOpener, setNavPolicy };
