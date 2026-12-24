# The bundled webmail (0.2.0 and later)

Taifa Mail desktop used to be a thin shell: a window that loaded
https://mail.govconnect.ke over the network. From 0.2.0 the app's UI is the
Taifa Mail webmail itself, built from the taifa-mail repo and packaged inside
the app. A fix to the webmail reaches the desktop app by rebuilding the app.

This page records the design, why it was chosen over the plan on the
`native-rebuild` branch (NATIVE_REBUILD_PLAN.md), and its security properties.

## Pieces

| Where | What |
|---|---|
| taifa-mail `webmail/svelte.config.desktop.js`, `webmail/vite.config.desktop.ts`, `webmail/scripts/build-desktop.mjs` | A second, static build of the unchanged webmail: the same routes, components, CSP directives and fonts, written to `webmail/.desktop/build` as an SPA (`index.html` fallback, `_app/`, static files, the app-shell fonts). The browser build does not read these files. |
| this repo `scripts/stage-webmail.mjs` | Copies that build into `renderer/` (git-ignored), or builds it first with `--build`. `npm run dist` runs it, and fails if there is no bundle. |
| `src/bundle.js` | Serves `renderer/` for the webmail origin from inside the app. |
| `src/main.js`, `src/security.js`, `src/config.js` | Window, menus, tray, badge, mailto, theme, navigation lock. |

## How a request flows

The window loads `https://mail.govconnect.ke/`. In the app's own session
(`persist:taifamail`, never the default session) `src/bundle.js` registers a
handler for `https` with `session.protocol.handle`:

- **Page and asset paths on mail.govconnect.ke** (`/`, `/login`, `/settings`,
  `/_app/...`, `/fonts/...`) are answered from `renderer/`, from memory after
  the first read. Unknown app routes get `index.html`, the SPA shell. Nothing
  goes to the network before first paint.
- **Backend paths** (the prefixes nginx routes to the API on that host: `/v1`,
  `/t`, `/auth`, `/oauth`, `/unsubscribe`, `/health`) and **every other host**
  go to the real network through `net.request` on this session
  (`useSessionCookies`, `redirect: 'manual'`, `bypassCustomProtocolHandlers`).
  That is Chromium's own network stack: this session's cookie jar is attached
  and updated (including Set-Cookie on a redirect), connections are pooled and
  kept alive, compression is decoded, and responses stream back with
  backpressure. Request bodies are sent whole with an exact Content-Length,
  because object stores reject a chunked PUT to a presigned URL.
- **Redirects** are not followed in the main process. Every 3xx goes back to
  the renderer as a 3xx, so Chromium follows it exactly as for any page:
  `will-redirect`, the navigation lock and CORS all apply, and a redirect to
  another site can never come back as that site's content under the webmail
  origin. (The first version used `ses.fetch`, which follows redirects inside
  the main process and reports neither `redirected` nor the final URL;
  `redirect: 'manual'` on `ses.fetch` never resolves in Electron 45. Both
  measured.)
- **Credentials and cache modes** of the page's request cannot be carried over:
  the Request a protocol handler receives always reports `credentials:
  'same-origin'`, `cache: 'default'` and `mode: 'cors'`, whatever the page set
  (measured). Every request therefore goes with the session's cookies, as with
  `ses.fetch` before: each host only ever receives its own cookies, under the
  jar's SameSite rules.
- **The websocket** (`wss://mail.govconnect.ke/ws/mailbox`) is not an https
  request, so the handler never sees it. Chromium opens it directly to the
  backend with the real Origin and this session's cookies.

The backend therefore sees exactly what a browser on mail.govconnect.ke sends:
the real Host, the real Origin, its own SameSite=Lax cookies, and the
double-submit `tfm_csrf` cookie echoed in `X-CSRF-Token` by the webmail's JS.
**Zero backend changes and zero changes to existing webmail code.**

## Why not `app://taifa` (the earlier plan)

The earlier plan served the bundle from a privileged custom scheme,
`app://taifa`, and proxied the API from the main process. Before building it,
both of its load-bearing assumptions were tested in Electron 45 (throwaway
probe, results below), and both fail:

| Test | `app://taifa` | real origin, intercepted (chosen) |
|---|---|---|
| Set-Cookie on a response from the handler is stored | no, jar stayed empty | yes, `tfm_csrf` stored for `.govconnect.ke` |
| Page JS can read `tfm_csrf` (double-submit CSRF) | no, `document.cookie` empty | yes |
| Websocket from `location.host` (`/ws/mailbox`) | `ws://taifa/ws/mailbox`: unresolvable; a webRequest redirect to a relay never fired, socket closed 1006 | goes natively to `wss://mail.govconnect.ke/ws/mailbox` with Origin `https://mail.govconnect.ke` and the jar's cookies |

Making `app://taifa` work would have needed a second, hand-maintained cookie
mirror for the CSRF cookie and a loopback websocket relay holding the session,
plus Host and Origin rewriting on everything. Serving the bundle for the real
origin needs none of it.

A localhost reverse proxy (`http://127.0.0.1:<port>`) was also considered: it
works for cookies and websockets, but it opens a TCP port that every local
process can reach, needs Host checks against DNS rebinding and a per-launch
secret, changes the storage origin (so existing users would be signed out and
lose their preferences), and depends on a stable port to keep localStorage.

Two further benefits of the real origin:

- **Existing users keep their session.** 0.1.x already used
  `persist:taifamail` on `https://mail.govconnect.ke`, so cookies, localStorage
  and preferences carry over when 0.2.0 auto-updates in.
- **Same CSP, same security headers.** The page's policy is the web build's own
  CSP (emitted by the desktop build as a `<meta>` tag with a hash for its single
  inline bootstrap script); `frame-ancestors 'none'` is added as a header, as on
  the web host.

## Security properties

- **No new network surface.** No TCP port, no proxy process, no relay. The only
  interception is inside the app's own session.
- **The handler never touches credentials.** It does not read, log, copy or
  rewrite cookies, tokens or bodies; Chromium attaches the jar to pass-through
  requests exactly as it would for a browser tab. `TAIFA_NET_LOG=1` logs
  method, path, status and timing only (and, for the websocket, cookie NAMES
  only, never values).
- **Cookies stay app-private and persistent**, in the `persist:taifamail`
  partition under the app's userData folder, as in 0.1.x.
- **The CSRF cookie stays readable by the webmail JS**, as on the web, because
  it is a normal cookie for the page's real origin.
- **Path containment.** Static files resolve strictly inside `renderer/`; any
  path that normalises outside it is refused.
- **Navigation lock is unchanged.** The only navigable origin is
  `https://mail.govconnect.ke`; anything else (a top-level navigation, a
  redirect, `window.open`, a link in an email) is denied in the app and handed
  to the OS browser through the existing scheme allowlist (https, http, mailto).
- **No bridge on the webmail page.** The preload still exposes nothing to it.
  Notifications use the standard Web Notification API (Electron implements it
  natively); the unread badge is read from the document title the webmail
  already sets. Neither needs IPC.
- **The service worker is not served** (`/sw.js` returns 404), and the one 0.1.x
  registered in the same partition is removed on every launch, before the
  window opens (`clearStorageData` for `serviceworkers` and `cachestorage` on
  the webmail origin only; cookies, localStorage and IndexedDB are kept).
  Otherwise that worker would keep answering `/` with its cached copy of the
  old web shell, ahead of the bundle, and could never update itself away. On the web it
  caches the shell for flaky networks and prompts a reload after a deploy; in
  the app the shell is local and changes only with an app update, so a worker
  would only add a stale second copy.
- **Electron fuses** (scripts/after-pack.js, flipped before signing): no
  `ELECTRON_RUN_AS_NODE`, no `NODE_OPTIONS`, no `--inspect`, the app loads only
  from its asar, the asar is checked against the hash sealed in the signed
  Info.plist (macOS; electron-builder 24 cannot embed it on Windows), and
  file:// gets no extra privileges (so the tray popover and offline page load
  through the taifa-ui:// scheme, src/ui-scheme.js, not from file://). Cookies are encrypted at rest (Keychain on
  macOS, DPAPI on Windows); existing plaintext cookies stay readable, so the
  0.1.x session carries over (tested as a profile upgrade). Packaged builds also
  ignore `--remote-debugging-port` / `--remote-debugging-pipe`, which would
  otherwise let any local process read the session over the DevTools protocol.
- **Entitlements** are JIT and unsigned executable memory, plus the camera and
  microphone for Taifa Meet calls. Mail pages are refused both (MEET_CALLS.md).
- **What a compromised bundle could do** is what a compromised webmail can do
  in a browser: the renderer is sandboxed, context-isolated, without Node, and
  without a bridge. The trust boundary is the same as the thin shell's.

## Same pages as the browser

The app appends `TaifaMailApp/<version>` to the user agent, deliberately not the
0.1.x token `TaifaMailDesktop`. The webmail treats `TaifaMailDesktop` as "the old
thin shell" (`isDesktopShell()`): it hides the passkey button and its "or"
divider, hides the workspace-account link, and switches new-mail notifications
on by default. Those branches were written for 0.1.x on Electron 31. With the
new token the webmail takes exactly its browser code paths, so every auth and
onboarding page is the web page. Checked pixel for pixel against a browser build
of the same commit (/login, the sign-in code screen, /mailbox-2fa) and against
the live site for the routes reachable signed out.

Consequence: new-mail notifications follow the web flow. The webmail's own
prompt or the Settings toggle turns them on; the app grants the permission
without a second OS prompt.

## Desktop integration

- macOS title bar: `hiddenInset`, traffic lights at x 18, y 22 (as in Spaci).
  A user stylesheet injected by main makes the webmail's 60px top bar
  (`.tm-shell-topbar`) the drag handle and insets it past the traffic lights;
  its controls stay clickable. Pages without that bar (sign-in) get a 28px drag
  strip that takes no clicks. The browser build never gets this CSS.
- Windows: the native frame, themed through `nativeTheme` to match the webmail
  theme. A title bar overlay was not used: its caption buttons would sit on top
  of the webmail's right-hand toolbar, which has no room reserved for them.
- No white flash: the window background is the webmail's `--color-bg`
  (`#f5f8f6` light, `#101010` dark), chosen from the webmail's own
  `taifa-mail-theme` cookie before the window is created, and it follows later
  changes of that cookie and, for "system", of the OS.
- Menus: App (About, Settings Cmd+, , Make Default Email App, Check for
  Updates), File (New Message Cmd/Ctrl+N, Inbox Cmd/Ctrl+Shift+I), Edit, View,
  Window, Help. Menu, tray and mailto routes are opened through the webmail's
  own router (a synthetic link click), so there is no reload.
- mailto: registered for the app (`build.protocols`), handled on macOS through
  `open-url` and on Windows and Linux through the second-instance arguments,
  translated by `src/mailto.js` into the webmail's own compose route
  (`#INBOX?compose=new&to=..&subject=..`). The app never makes itself the
  default mail app on its own; a menu item lets the user choose to.
- Badge: dock count on macOS, an overlay dot on the Windows taskbar button, the
  launcher count on Linux, all from the `(n)` the webmail puts in its title.
- Startup: tray, popover and the updater start only after the window is shown.

## Bundle and backend skew

The bundle is fixed at build time while the backend deploys on its own. Two
safety valves:

- Assets that are not in the bundle (an `/_app/` chunk from a newer build, a
  server-only file) are fetched from the web host as before.
- If a `/health` or `/v1` response carries `X-Taifa-Min-Desktop-Bundle` (the
  ISO 8601 commit date of the oldest webmail the backend supports) and the
  bundle's commit date (`desktop-bundle.json`) is older, the app drops the
  interception for that launch, reloads the live site (the thin shell, which
  always matches the backend) and runs an update check that offers the
  restart.

Follow-up, backend: send that header when an API change breaks older webmail
builds. Nothing sends it yet; the client side is in `src/bundle.js` and
`src/main.js` (`fallBackToLiveSite`).

## Notifications, focus and sound (0.2.1)

All of this lives in the desktop app; none of it needs a webmail change.

- **Enable path.** The webmail's `ensureNotificationPermission()` returns early
  on `denied`, so a blocked OS used to leave its enable button doing nothing.
  Electron's permission check handler can only answer allowed or not, and the
  page then reads `denied`. So while the OS blocks notifications the app
  overrides `Notification.permission` in the page to read `default`
  (`permissionOverrideScript` in `src/notify-state.js`, applied on every
  document and whenever the state flips). The enable button then calls
  `requestPermission()`, the request handler answers `denied` and opens the OS
  settings, at most once per click and not more than every 15 seconds
  (`createSettingsGate`). A request with no click behind it opens nothing.
- **macOS state.** The authorization verdict is re-read on the first
  notification request and four seconds after the first unread badge.
- **Clicking a notification.** A renderer `window.focus()` reaches the browser
  process as nothing in Electron 45 (measured: no event, the window stays
  hidden, minimised or behind). The app wraps `window.focus()` in the page with
  a shim that reports the call as a console marker, and `showWindow()` then
  unhides the app (macOS `app.show()`), restores, shows and focuses. On macOS
  `did-become-active` covers a banner click as well.
- **Sound.** The page is muted whenever the window is not visible, focused and
  not minimised, so a background arrival makes the OS notification sound and not
  also the webmail's chime. In front, no banner is shown and the chime plays.

- **Silent new mail.** The webmail notifies only when the websocket event
  carries the message envelope, which the backend attaches best-effort
  (`backend/app/api/inbound.py`); a hint-only event updates the list and the
  title count but posts nothing. When the title count rises while the window is
  not in front and the page created no Notification around then, the app posts a
  plain "N unread messages" notice itself (`src/notify-fallback.js`), unless the
  webmail's notification setting is off or the OS is known to block.
- **Diagnostics.** A page shim records every Notification attempt (permission,
  shown, failed, clicked, never the content) to `notifications.log` in the app's
  logs folder, page warnings and errors go to `page-console.log`, and
  Help > Send Test Notification posts a native notification and shows the state.

## About window

`About Taifa Mail` (app menu on macOS, Help on Windows and Linux) opens
`src/about/about.html` through `taifa-ui://`. It has its own bridge
(`window.taifaAbout`, `src/preload.js`), gated on that page. `open()` takes a key
from a fixed set (`src/about.js`), never a URL.

## Known limits

- Passkeys: the button is shown exactly as on the web. On macOS, Electron 45
  exposes the WebAuthn API but has no authenticator UI: the platform
  authenticator reports unavailable and a request never answers (measured: still
  pending after 7s with a 5s timeout), so passkey sign-in does not complete on
  macOS. On Windows, Chromium uses the native Windows Hello API; not yet tested
  on a Windows machine. Password and emailed sign-in codes work everywhere.
- "Sign in with SSO" leaves the app for the identity provider (the navigation
  lock sends it to the browser), so SSO sign-in completes in the browser, not in
  the app. Unchanged from 0.1.x.
- Offline: the shell paints with no network, but mail needs the backend; the
  webmail shows its own connection state. Offline reading is a later phase.
