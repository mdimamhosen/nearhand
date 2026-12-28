# Contributing to Nearhand

Thank you for helping. Every kind of contribution counts: bug reports, benchmark results from your hardware, docs, translations and code.

## Set up

```sh
git clone https://github.com/mdimamhosen/nearhand.git
cd nearhand
npm install
npm run build:input   # macOS only
npm test              # unit tests, about one second
npm start
```

## Before you open a pull request

1. `npm test` passes (32 unit tests, about one second).
2. If you touched video, input, networking or a session feature, run `npm run bench` and paste the summary in the pull request. Numbers going the wrong way are fine to share; hiding them is not.
3. If you changed the UI, run `node bench/screenshots.mjs` and commit the updated images in `docs/media`.
4. Keep pull requests small and focused. One feature or fix per pull request.
5. New IPC handlers must validate their arguments and be wrapped in `own()` in `main.mjs`.
6. Write user-facing text in plain words: say what happened and what to do next.

## How the code fits together

Read [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) first. It covers the session flow, the four data channels, every control message, every IPC channel and what each file does.

| Folder | What |
|---|---|
| `packages/protocol` | Wire format and pure helpers. Add tests in `packages/protocol/test` |
| `apps/desktop/*.mjs` | Electron main process: permissions, signalling, files, clipboard, overlay, saving |
| `apps/desktop/preload.cjs` | The only bridge between the page and main (`window.nearhand`) |
| `apps/desktop/renderer` | UI and WebRTC: `host.js`, `viewer.js`, `tools.js`, `ink.js` |
| `native/input` | Platform input helpers |
| `bench` | Benchmark, feature checks and screenshot scripts |
| `site` | The website, deployed to GitHub Pages on every push to `main` |

## Adding a feature: a worked example

Say you want the viewer to send a "thumbs up" that the host sees as a toast.

1. **Message.** Pick a `ctl` key, for example `{ react: 'thumbs-up' }`. If it carries data, write a small checker in `packages/protocol` (see `cleanInk` in `annotate.mjs`) and a test next to it.
2. **Viewer.** In `renderer/viewer.js`, add a button to `index.html` and send `ctl.send(JSON.stringify({ react: 'thumbs-up' }))` when the channel is open.
3. **Host.** In the `ctl` message handler in `renderer/host.js`, check the value against a fixed list, then call `toast(...)` and `logEvent(...)` so it shows in the activity log.
4. **Permission.** If the feature lets the viewer change anything on the host, add a switch to the Allow prompt and enforce it in `main.mjs` (`host.perms`), not only in the page.
5. **Needs the OS?** Add an IPC handler in `main.mjs` wrapped in `own()`, expose it in `preload.cjs`, and check every argument in main.
6. **Check it.** Add a bench hook (see `window.__bench` in `host.js` and `viewer.js`, active when started with `--bench`) and a PASS/FAIL line in `bench/run.mjs`.
7. **Document it.** Add a line to the feature list in `README.md`, the message to `docs/ARCHITECTURE.md`, and any new risk to `SECURITY.md`.

## Running the checks

```sh
npm test                       # unit tests
npm run bench                  # two app windows on this machine: speed + every feature
node bench/screenshots.mjs     # regenerates docs/media/*.png
```

The bench uses the built-in test pattern, so it needs no screen recording permission and moves no real mouse. Results are written to `bench/results/`.

To preview the website, copy `docs/media` to `site/media` and serve the folder, for example `python3 -m http.server -d site`.

## Good first contributions

- **Benchmarks:** run `npm run bench` on your machine and post the JSON from `bench/results/` in a discussion
- **Windows input helper:** a small program that reads the same commands as `native/input/mac/inject.swift` and calls `SendInput`
- **Linux input helper:** the same idea with `uinput`
- **Translations:** the UI text lives in `renderer/index.html` and the `.js` files
- **Accessibility:** screen reader testing and fixes

## Style

- Modern JavaScript (ES modules), two-space indent, no build step
- Comments explain *why*, not *what*
- No new dependencies without a good reason; say why in the pull request

## License

By contributing you agree that your work is released under the [AGPL-3.0](LICENSE).
