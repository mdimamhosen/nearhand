# How Nearhand works

This page is for people who want to change the code. It explains how a session runs, where each piece lives and which rules every change must keep.

## The big picture

```
        HOST (shares its screen)                         VIEWER (watches, may control)
 ┌───────────────────────────────┐                 ┌───────────────────────────────┐
 │ main.mjs  (Electron main)     │                 │ main.mjs  (Electron main)     │
 │  permissions, input, files,   │                 │  saves screenshots/recordings │
 │  overlay window, signalling   │                 │  and received files           │
 │        ▲ IPC (preload.cjs)    │                 │        ▲ IPC (preload.cjs)    │
 │ renderer/host.js              │◄── WebRTC ────► │ renderer/viewer.js            │
 │  capture, encode, data chans  │  video + 4 data │  decode, draw, send input     │
 └───────────────────────────────┘     channels    └───────────────────────────────┘
              ▲                                                  ▲
              └──── signal-lan.mjs: HTTP + server-sent events ───┘
                    (only to introduce the two sides)
```

- **Signalling** (`apps/desktop/signal-lan.mjs`) runs inside the host app. It hands out a one-time 9-digit code, relays the offer, answer and ICE candidates, and then steps aside. No video or input passes through it.
- **Media and data** go straight between the two computers over WebRTC, encrypted with DTLS-SRTP.
- **The main process** is the only part that touches the operating system: input injection, clipboard, files, windows. The renderer asks for these over IPC, and main checks every request.

## One session, step by step

1. The host presses **Share this screen**. `host:start` in `main.mjs` starts the signalling server and returns a code.
2. The viewer types the code. `viewer:start` joins the room; the host gets a `joined` message with the viewer's address (`from`).
3. The host sees the **Allow** prompt, which shows what is asked for and where the request comes from. `session:allow` stores the chosen permissions in main.
4. `host.js` captures the screen, creates the peer connection and the data channels, and sends an offer (H.264 is preferred; see `packages/protocol/sdp.mjs`).
5. `viewer.js` answers. Video plays; input, chat, files and drawing flow over the data channels.
6. Either side ends the session, or the host presses the global stop shortcut. Main closes the overlay, open files and recordings (`endSessionState`, `stopAll`).

If the network path changes, the host restarts ICE and the session keeps going.

## Data channels

| Channel | Settings | Carries |
|---|---|---|
| `move` | unordered, no retries | Mouse movement (binary, newest wins) |
| `input` | ordered, reliable | Clicks, wheel, keys, latency probes (binary) |
| `ctl` | ordered, reliable | JSON control messages (table below) |
| `files` | ordered, reliable | File chunks; each file is checked with SHA-256 |

The binary input format lives in `packages/protocol/index.mjs` (`encodeMove`, `encodeButton`, `encodeWheel`, `encodeKey`, `encodeProbe`, `decodeInput`).

### Control messages (`ctl`)

Each message is one JSON object with one main key.

| Key | Direction | Meaning |
|---|---|---|
| `perms` | host → viewer | Current permissions: `{ control, clipboard, files, draw }` |
| `pad` | host → viewer | Screen area and size used to map coordinates |
| `stats` | host → viewer | Encoder, frame rate, bitrate for the stats panel |
| `paused` | host → viewer | `true` while the host has paused the picture |
| `askAnswer` | host → viewer | `'no'` or `'unavailable'` after a request for control |
| `mode` | viewer → host | `'smooth'` or `'sharp'` quality preference |
| `ask` | viewer → host | `'control'`: the viewer asks for control |
| `ink` | viewer → host | A pen stroke, laser point or `clear` (checked by `cleanInk`) |
| `rec` | viewer → host | `true`/`false`: the viewer started or stopped recording |
| `chat` | both | A chat message |
| `clip` | both | Clipboard text, only when clipboard sharing is on |

The receiving side must treat every message as untrusted: check its type and size, and ignore anything unexpected.

## Signalling messages

Over the signalling relay: `t: 'offer' | 'answer' | 'ice' | 'deny' | 'bye'`, plus system messages `sys: 'joined' | 'away' | 'back' | 'left'`. Codes are single use, wrong guesses are rate limited per address, and every request carries a token. Tests: `apps/desktop/test/signal.test.mjs`.

## IPC (renderer → main)

Every handler is wrapped in `own()`, which refuses calls from any window but the main one. Arguments are checked in main, never trusted from the renderer.

| Group | Channels |
|---|---|
| App | `config`, `stop`, `window:fullscreen` |
| Host | `host:start`, `host:pad-rect`, `host:displays`, `host:display`, `session:allow`, `session:perms`, `session:end` |
| Viewer | `viewer:start`, `viewer:clipboard`, `signal:send` |
| Input | `input` (fire-and-forget; dropped unless control is allowed) |
| Clipboard | `clip:write`, `clip:read` |
| Files | `file:begin`, `file:chunk`, `file:end`, `file:abort`, `file:show`, `hash:start`, `hash:update`, `hash:end` |
| Drawing | `overlay:ink` (needs `perms.draw` and a real screen source) |
| Saving | `shot:save` (PNG only), `rec:start`, `rec:chunk`, `rec:end`, `saved:show` |

Main picks every file name and folder. Files are written with mode 0600 and never overwrite an existing file (`uniquePath` in `files.mjs`).

## Files

| File | What it does |
|---|---|
| `packages/protocol/index.mjs` | Binary input format, coordinate mapping, modifier keys |
| `packages/protocol/keys.mjs` | DOM key codes ↔ index ↔ macOS key codes |
| `packages/protocol/sdp.mjs` | Codec preference and bitrate hints |
| `packages/protocol/annotate.mjs` | Ink validation (`cleanInk`), colours, special key combos |
| `apps/desktop/main.mjs` | Windows, IPC, permissions, overlay, saving |
| `apps/desktop/preload.cjs` | The only bridge: `window.nearhand.*` |
| `apps/desktop/signal-lan.mjs` | Local signalling server |
| `apps/desktop/signal-client.mjs` | Signalling client used by main |
| `apps/desktop/input.mjs` | Talks to the native input helper |
| `apps/desktop/files.mjs` | Receiving files, hashing, safe file names |
| `renderer/app.js` | Screens, theme, recent devices, history |
| `renderer/host.js` | Host side of a session |
| `renderer/viewer.js` | Viewer side of a session: toolbar, drawing, menu, shortcuts |
| `renderer/rtc.js` | WebRTC settings and codec order shared by both sides |
| `renderer/tools.js` | Chat, clipboard and file transfer panel |
| `renderer/ink.js` | Draws strokes and the laser, with fading |
| `renderer/overlay.*` | Transparent click-through window that shows ink on the host's real screen |
| `renderer/history.js`, `recent.js` | Local session history and recent codes (localStorage) |
| `renderer/ui.js` | Small helpers: `$`, `show`, `clock`, `toast` |
| `native/input/mac/inject.swift` | macOS input helper (CGEvent) |
| `bench/run.mjs` | End-to-end benchmark and feature checks |
| `bench/screenshots.mjs` | Regenerates every screenshot in `docs/media` |
| `site/` | The website (three.js), deployed by `.github/workflows/pages.yml` |

## Rules every change keeps

1. **The host decides.** Nothing happens before Allow, and each permission can be turned off during the session. Enforce permissions in main, not only in the UI.
2. **Validate at the edge.** Data-channel messages, IPC arguments and signalling messages are untrusted.
3. **No hidden mode.** The host always sees that a session is running, and is told when the viewer records.
4. **Measure, don't guess.** Speed claims come from `npm run bench`.

See [SECURITY.md](../SECURITY.md) for the threat model.
