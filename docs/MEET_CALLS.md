# Taifa Meet calls in the desktop app

A Taifa Meet link pressed in the app (a call, the history or a recording) opens
Meet's own web page in a second window, so mail stays usable. Meet's home and
settings still open in the browser.

| File | What it does |
|---|---|
| `src/meet-policy.js` | The rules: which links, which addresses, who may use media. No Electron. |
| `src/meet-calls.js` | The window, its session, the questions before a call is left |
| `src/media-access.js` | macOS and Windows privacy switches, and the messages about them |
| `src/screen-picker.js`, `src/meet/` | The app's own screen picker |

## Rules

- **Own session.** The window uses the partition `persist:taifameet`. The mail
  session never learns about media, and `ALLOWED_PERMISSIONS` stays as it was.
- **Media** goes only to Meet's exact origin, in the call window, while that
  window shows Meet. Both the request and the check handler apply it. Frames
  from other sites, `about:srcdoc` frames and the sign-in page are refused.
- **Navigation** stays on Meet and `accounts.taifa.go.ke`. Other links go to the
  browser through `openExternally`. Frames may also load Taifa Chat and Taifa
  Sign (Meet embeds both) and the human check on the sign-up page.
- **No preload** and no bridge in the call window.
- **Known limit.** Electron reports `getDisplayMedia()` and the older
  `getUserMedia({ chromeMediaSource })` as the same `display-capture` request,
  and the older form skips every picker. Script running on Meet's own origin
  could therefore capture a screen without the picker. Mail pages cannot.

## Is a call running

Read from the page: Meet's `data-testid="call"` or `"connecting"`, or sound
playing on a room page. A steadier signal would be a small Meet change: set
`document.documentElement.dataset.call = 'active'` while the phase is `call` or
`connecting`, and remove it after.

## Sharing a screen

macOS 15 and later show the system's picker. Windows, Linux on X11 and older
macOS show the app's own. On Wayland the desktop asks by itself.

## Sign-in

The app signs in to Taifa One in the person's browser (`src/one-native.js`), so
the call window has no Taifa One session of its own. Meet sends a signed-out
person to the Taifa One page, in the call window; the session is then kept for
later calls. No cookie or token is copied between sessions. Signing out of Mail
does not sign the call window out.

A silent sign-in needs a server change. Mail can already ask for a session only
Meet accepts (`POST /v1/mailbox/meet/session`, taifa-mail `docs/MEET-SESSION.md`),
but it returns the value to the app, and Meet's web page reads a cookie. Missing:

1. Taifa One or Mail issues a one-time code for that session: used once, valid
   for about a minute, tied to the person and to Meet.
2. Meet gets an endpoint that takes the code in a POST, exchanges it from server
   to server, sets its own `HttpOnly`, `Secure`, host-only cookie and redirects
   to a checked path on Meet.
3. The app asks Mail for the code and opens that endpoint in the call window.
   On any refusal it opens the plain link, as now.

## Development

```bash
TAIFA_MEET_ORIGIN=http://127.0.0.1:8080 npm run dev
```

The value follows the rules of `TAIFA_APP_ORIGIN`, and packaged builds ignore it.
`TAIFA_MEET_PICKER=app` shows the app's own picker on macOS 15 and later, also in
development only.
