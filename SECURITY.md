# Security

Nearhand gives other people access to a computer, so security reports get top priority.

## Reporting a problem

Please **do not open a public issue.** Use GitHub's [private vulnerability reporting](https://github.com/mdimamhosen/nearhand/security/advisories/new) instead.

Include what you found, how to reproduce it, and what an attacker could do with it. You will get a reply within 7 days. Once a fix is out, you are credited in the release notes unless you would rather not be.

## Supported versions

Nearhand is alpha software. Only the latest commit on `main` gets security fixes.

## Threat model

**In scope**
- Anyone on the same network as the host, and any website the host or viewer opens
- A viewer who was allowed in and tries to do more than the host granted
- Malicious file names, oversized files and malformed messages from the other side

**Known limits (being worked on)**
- **Signalling is not authenticated end to end.** Whoever controls the signalling path could try a man-in-the-middle attack during connection setup. The planned fix is a password-authenticated key exchange bound to both peers' DTLS fingerprints, using a reviewed library. Until it ships, use Nearhand only on networks you trust.
- The local signalling server uses plain HTTP. It carries connection setup only, never screen content, input or files.
- There are no signed builds yet.

## What is already in place

| Protection | Where |
|---|---|
| Host must press Allow; the prompt warns about scam calls | `renderer/host.js` |
| One-time codes, replaced as soon as a viewer is allowed | `main.mjs`, `signal-lan.mjs` |
| 10 wrong codes from one address = 60 s lockout | `signal-lan.mjs` |
| Browsers cannot reach the signalling server (Origin check plus a required custom header) | `signal-lan.mjs` |
| After joining, peers use a random 192-bit token, not the code | `signal-lan.mjs` |
| Control, clipboard and files are separate permissions, enforced in the main process | `main.mjs` |
| Strict binary input decoder; anything malformed is dropped | `packages/protocol/index.mjs` |
| Held keys and buttons are released when a session ends | `input.mjs` |
| Global shortcut to take control back | `main.mjs` |
| File names cleaned, no overwrites, files written as `0600`, SHA-256 checked before a file is kept | `files.mjs` |
| Context isolation, sandboxed renderer, no Node in the page, strict CSP, custom protocol instead of `file://`, IPC checks the sender | `main.mjs`, `preload.cjs` |
| Permission requests limited to screen capture and notifications | `main.mjs` |
| Drawings are strictly checked (shape, point count, range, colour list) before anything is drawn; the overlay window is click-through and cannot take focus | `packages/protocol/annotate.mjs`, `main.mjs` |
| The host can turn drawing off at any time, and the main process refuses drawings when it is off | `main.mjs` |
| Recording always tells the host (prompt, banner and activity log) | `renderer/viewer.js`, `renderer/host.js` |
| Screenshots and recordings get names chosen by the main process, are written as `0600`, and never overwrite a file | `main.mjs` |
| The Allow prompt shows the address a request comes from | `signal-lan.mjs`, `renderer/host.js` |
