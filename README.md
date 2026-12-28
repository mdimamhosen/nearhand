<div align="center">

<img src="docs/media/logo.svg" width="88" height="88" alt="Nearhand logo">

# Nearhand

**Open-source remote desktop with no ads, no account and no tracking.**<br>
Peer to peer, encrypted, and measured: every speed claim below comes from a test you can run yourself.

[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-5b8cff)](LICENSE)
[![CI](https://github.com/mdimamhosen/nearhand/actions/workflows/ci.yml/badge.svg)](https://github.com/mdimamhosen/nearhand/actions/workflows/ci.yml)
![Status: alpha](https://img.shields.io/badge/status-alpha-f2b84b)

**[Website](https://mdimamhosen.github.io/nearhand/)** · **[How it works](docs/ARCHITECTURE.md)** · **[Contribute](CONTRIBUTING.md)**
![Platforms](https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Windows%20%C2%B7%20Linux-7c5cff)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-3fb984)](CONTRIBUTING.md)

<img src="docs/media/viewer.png" width="860" alt="Nearhand viewer showing a remote screen at 61 fps, 1920×1080, H.264, direct peer-to-peer connection">

<a href="docs/media/nearhand-features.mp4"><b>▶ Watch the 90-second film: every feature, explained</b></a>

</div>

> [!IMPORTANT]
> **Nearhand is alpha software.** It works on one computer or a local network today. Connecting over the internet needs the hosted signalling service on the [roadmap](#roadmap). Please don't use it for anything critical yet, and read [what is not done](#what-is-not-done-yet).

## Why another remote desktop?

AnyDesk and TeamViewer are closed, nag free users and keep flagging "commercial use". RustDesk is a great open-source option, but it is a large Rust and Flutter codebase that many web and app developers find hard to contribute to.

Nearhand bets on a different stack: **WebRTC**, the same real-time engine browsers use for video calls. That gives us hardware video encoding, NAT traversal, congestion control and end-to-end encryption that billions of people already rely on. Everything else is plain, readable JavaScript and a few hundred lines of native code.

## Measured, not promised

Run `npm run bench` and you get these numbers for your own machine. The latest run on an Apple silicon MacBook, with both ends on the same computer:

| What | Result | Target |
|---|---|---|
| Input to screen (click → changed pixel on the viewer), median | **51–58 ms** | ≤ 80 ms |
| Input to screen, 95th percentile | **78–84 ms** | — |
| Frame rate at 1920×1080 | **55–61 fps** | ≥ 55 fps |
| Time to first frame | **0.8–1.5 s** (one run took 3.6 s) | ≤ 2 s |
| Encoder | **Hardware (VideoToolbox)**, 8–11 ms per 1080p frame | hardware |
| File transfer, 6 MB, SHA-256 verified | **1–6 MB/s** (IPC-bound; faster path planned) | — |
| Drawing, pause, request for control, screenshot, 3 s recording (with host notice) | **all pass** in the same run |
| Video after a forced network-path change (ICE restart) | **keeps playing, 47–58 fps** | no drop |

<details>
<summary>How these are measured, and what they don't cover</summary>

- The viewer sends a probe over the same channel as mouse clicks. The host flips a square from black to white, and the viewer times how long until the decoded video shows the change. Both timestamps come from the viewer's clock, so no clock sync is needed. 200 probes per run.
- These runs use the built-in test pattern. With real screen capture on a Retina Mac, we measured 2940×1912 with VideoToolbox, but only **~48 fps**, because one Mac was capturing, encoding, decoding and displaying its own screen at once. Real two-computer numbers are still to come (help wanted!).
- Same machine means no real network. Expect your network's round-trip time on top.
- Raw results are written to `bench/results/*.json`.

</details>

One finding worth sharing: on macOS, Chromium picks the **OpenH264 software encoder** for H.264 Constrained Baseline, but **VideoToolbox hardware** for High profile. Preferring High profile moved encoding to the hardware encoder and cut encode time from about 13 ms to about 8 ms per 1080p frame. See [`rtc.js`](apps/desktop/renderer/rtc.js).

## Features

<table>
<tr><td width="50%" valign="top">

**Connect safely**
- One-time 9-digit codes: a code stops working as soon as someone uses it
- Nothing happens until the host presses **Allow**, with a warning about scam calls
- The Allow prompt shows **where the request comes from** (this computer or a network address)
- Ten wrong codes from one address lock it out for a minute
- Recent addresses remembered locally (codes never stored)

**See**
- Hardware H.264 at up to 60 fps
- **Smooth** mode (motion) and **Sharp** mode (full resolution for text)
- Fit to window or 1:1 pixels, full screen
- Live details: fps, resolution, codec, direct or relayed path, round trip, buffer
- Choose which screen to share when the host has several

**Control** (macOS host for now)
- Mouse, drag, right and middle click, double and triple click, scroll, keyboard with modifiers
- **Ask for control** from a view-only session; the host gets a prompt
- **Special keys menu**: ⌘Tab, ⌘Space, Mission Control, Esc, lock screen
- Held keys and buttons are always released when a session ends
- Global shortcut <kbd>⌘</kbd><kbd>⇧</kbd><kbd>Esc</kbd> takes control back at once

</td><td width="50%" valign="top">

**Show, don't tell**
- **Draw on their screen** in five colours. Lines fade after a few seconds
- **Laser pointer** to show where to click, even in view-only sessions
- Works on the real screen through a click-through overlay, so the host keeps using their computer

**Work together**
- Chat both ways
- File transfer both ways, drag and drop, progress and speed, **SHA-256 verified**
- Clipboard text sync
- **Screenshots** of the remote screen saved as PNG
- **Record the session** to an MP4 file. The host is always told, in the app and in the activity log

**The host stays in charge**
- Change any permission during the session: control, clipboard, files, drawing
- **Pause the screen** without ending the session; the viewer sees a pause notice
- **Time limit**: end the session by itself after 15, 30 or 60 minutes, with a warning a minute before
- **Activity log**: who connected, what was allowed, files, recording, drawing
- **Session history** on the start screen, kept only on this computer

**Stay connected, respect the user**
- Survives network-path changes with automatic ICE restart; signalling resumes on its own
- Keyboard shortcuts for every tool, with a built-in list (<kbd>⌘</kbd><kbd>⌥</kbd><kbd>/</kbd>)
- No ads, no account, no telemetry. System, dark or light theme. Keyboard navigation and reduced motion

</td></tr>
</table>

| | |
|---|---|
| <img src="docs/media/host-allow.png" alt="Allow prompt with the request's origin and a scam warning"> | <img src="docs/media/viewer-draw.png" alt="Viewer drawing a circle and an arrow on the host's screen, with the colour palette open"> |
| **Allow first.** The prompt says what they ask for and where they connect from. | **Draw and point.** Lines and the laser show up on the host's real screen. |
| <img src="docs/media/host-session.png" alt="Host session card with permission switches, recording notice, pause, time limit and activity log"> | <img src="docs/media/viewer-panel.png" alt="Viewer with chat and a file delivered and verified by SHA-256"> |
| **Host controls.** Switches, pause, time limit, the recording notice and the activity log. | **Chat and files.** Every received file is checked with SHA-256 before it is kept. |
| <img src="docs/media/viewer-menu.png" alt="Viewer tools menu with screenshot, connection details and special keys"> | <img src="docs/media/viewer-paused.png" alt="Viewer showing that the host paused their screen"> |
| **Tools menu.** Screenshots, details and special keys. | **Pause.** The host can hide their screen for a moment. |

## How it compares

An honest snapshot. ✅ done · 🟡 partial · 🗺️ on the roadmap · ? not checked yet (corrections welcome)

| | Nearhand | RustDesk | AnyDesk / TeamViewer |
|---|---|---|---|
| Open source | ✅ AGPL-3.0 | ✅ AGPL-3.0 | ❌ |
| Ads or upsell nags | ✅ none | ✅ none | ❌ free tier nags |
| Account needed | ✅ no | ✅ no | 🟡 for some features |
| Peer to peer, end-to-end encrypted | ✅ | ✅ | ✅ |
| Internet connections (NAT traversal, relay) | 🗺️ next | ✅ | ✅ |
| Self-hostable server | 🗺️ next | ✅ | 🟡 paid |
| Control a Mac | ✅ | ✅ | ✅ |
| Control Windows / Linux | 🗺️ | ✅ | ✅ |
| Android, iOS apps | 🗺️ | ✅ | ✅ |
| Unattended access | 🗺️ | ✅ | ✅ |
| One-time codes | ✅ by default | ✅ option | 🟡 |
| SHA-256 shown for every received file | ✅ | — | — |
| Built-in, reproducible latency benchmark | ✅ | ❌ | ❌ |
| Draw and laser pointer on the remote screen | ✅ | ? | ? |
| Host is told when the session is recorded | ✅ | ? | ? |
| Small codebase in plain JavaScript | ✅ ~2.7k lines + 0.6k tests | ❌ large Rust + Flutter | ❌ closed |

## Quick start

You need [Node.js](https://nodejs.org) 22 or newer.

```sh
git clone https://github.com/mdimamhosen/nearhand.git
cd nearhand
npm install
npm run build:input   # macOS only: builds the small input helper (needs Xcode Command Line Tools)
npm start
```

1. On the computer you want to share, choose **Share this screen**. Tick *Reachable from other devices on this network* if the viewer is on another computer.
2. On the other computer, choose **Connect to a screen**, type the address and the 9-digit code shown on the host.
3. The host presses **Allow**.

**Try it without any permissions:** pick *Test pattern* as the source, then open a second window with `npx electron . --role=viewer --room=<code>`.

**macOS permissions:** screen sharing needs *Screen Recording*, and remote control needs *Accessibility*, both in System Settings › Privacy & Security.

## How it works

```mermaid
flowchart LR
  subgraph Host
    C[Screen capture] --> E[Hardware H.264 encoder]
    I[Input helper<br/>CGEvent] 
  end
  subgraph Viewer
    D[Decoder] --> V[Video]
    K[Mouse + keyboard]
  end
  E -- "video (SRTP)" --> D
  K -- "move: unordered<br/>clicks & keys: reliable" --> I
  S[(Signalling<br/>codes + tokens only)] -. "introduces the peers" .- Host
  S -. .- Viewer
```

| Path | Contents |
|---|---|
| [`apps/desktop`](apps/desktop) | Electron app. `main.mjs` (permissions, IPC, files, clipboard), `renderer/` (UI and WebRTC) |
| [`packages/protocol`](packages/protocol) | Binary input format, key map, SDP tweaks. Pure and fully tested |
| [`native/input`](native/input) | macOS input helper in Swift (one command per line on stdin) |
| [`bench`](bench) | The latency and feature benchmark, and the screenshot script |

## Security model

Remote-access tools are a favourite of scammers, so safety is a feature, not an afterthought.

- **Consent first.** A viewer sees nothing until the host presses Allow, and the prompt warns about unexpected support calls.
- **One-time codes.** A code is replaced as soon as it is used. Ten wrong codes from one address lock it out for a minute.
- **Least privilege.** Viewing, control, clipboard and files are separate permissions the host can change at any time. The main process enforces them, not just the UI.
- **Encrypted media.** Video and data travel over WebRTC (DTLS-SRTP). Signalling only carries connection setup.
- **Safe files.** Names are cleaned (no paths, reserved names or right-to-left tricks), files are never overwritten, and a file is only kept if its SHA-256 matches.
- **Hardened Electron.** Context isolation, sandboxed renderer, no Node in the page, strict CSP, a custom protocol instead of `file://`, and validated IPC.
- **Visible always.** A red bar shows whenever the screen is shared or controlled, with an End button.

### What is not done yet

Being upfront matters more than looking finished:

- 🔴 **Signalling is not authenticated end to end yet.** On a hostile local network, someone who controls the signalling path could attempt a man-in-the-middle attack. The planned fix is a password-authenticated key exchange bound to both DTLS fingerprints, using a reviewed library.
- 🔴 The local signalling server uses plain HTTP. It only carries connection setup, never screen content.
- 🟡 Remote control works with a macOS host only. Windows and Linux hosts can be viewed but not controlled yet.
- 🟡 "Only this window" capture connects but sends no frames on macOS.
- 🟡 No signed builds or auto-update yet.

Found a security problem? Please follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## Roadmap

- [x] **M0: speed test.** Bare pipeline, measured against targets
- [x] Chat, file transfer, clipboard, quality modes, reconnect, one-time codes, per-session permissions
- [ ] **M1: internet.** Cloudflare Worker signalling, STUN/TURN, password-authenticated key exchange, self-host with Docker
- [ ] **M2: everyday use.** Windows and Linux input, multiple displays, remote audio, non-US keyboard layouts
- [ ] **M3: polish.** Onboarding for macOS permissions, Bangla and more languages, address book
- [ ] **M4: release.** Signed builds for macOS and Windows, auto-update
- [ ] **Android** (control and be controlled), **iOS** (control others; Apple does not allow remote control of an iPhone)
- [ ] Unattended access with a device password

## Contributing

Contributions are very welcome, from typo fixes to whole platforms. Start with [CONTRIBUTING.md](CONTRIBUTING.md) (setup, checks, and a worked example of adding a feature), then [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) (session flow, data channels, every message and IPC channel). Good first areas:

- Run `npm run bench` on your hardware and share the JSON
- Windows input helper (`SendInput`), Linux input helper (`uinput`)
- The Cloudflare Worker for internet signalling
- Translations

## License

[AGPL-3.0](LICENSE). You can use, study, change and share Nearhand. If you run a modified version as a service, you must share your changes.

<div align="center"><sub>Built by <a href="https://github.com/mdimamhosen">Md. Imam Hosen</a> and contributors. No ads, ever.</sub></div>
