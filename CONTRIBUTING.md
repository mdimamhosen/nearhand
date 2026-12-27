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

1. `npm test` passes.
2. If you touched video, input or networking, run `npm run bench` and paste the summary in the pull request. Numbers going the wrong way are fine to share; hiding them is not.
3. Keep pull requests small and focused. One feature or fix per pull request.
4. New IPC handlers must validate their arguments and check the sender with `own()` in `main.mjs`.
5. Write user-facing text in plain words: say what happened and what to do next.

## Where things live

| Folder | What |
|---|---|
| `packages/protocol` | Wire format and pure helpers. Add tests in `packages/protocol/test` |
| `apps/desktop/*.mjs` | Electron main process: permissions, signalling, files, clipboard |
| `apps/desktop/renderer` | UI and WebRTC |
| `native/input` | Platform input helpers |
| `bench` | Benchmark and screenshot scripts |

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
