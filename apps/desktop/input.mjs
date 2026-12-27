// Host side of remote control: turns decoded input messages into commands for the native helper.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import { MSG, MAC_KEYCODES } from '../../packages/protocol/index.mjs';

/** Pure: one decoded message -> one helper command line, or null. bounds are in display points. */
export function helperLine(msg, bounds) {
  const px = (x) => (bounds.x + x * bounds.width).toFixed(1);
  const py = (y) => (bounds.y + y * bounds.height).toFixed(1);
  switch (msg?.type) {
    case MSG.MOVE: return `m ${px(msg.x)} ${py(msg.y)}`;
    case MSG.BUTTON: return `b ${msg.button} ${msg.down ? 1 : 0} ${px(msg.x)} ${py(msg.y)}`;
    case MSG.WHEEL: return `w ${msg.dx} ${msg.dy}`;
    case MSG.KEY: {
      const kc = MAC_KEYCODES[msg.code];
      return kc === undefined ? null : `k ${kc} ${msg.down ? 1 : 0} ${msg.mods}`;
    }
    default: return null;
  }
}

/** Tracks held keys and buttons so a session can never end with something stuck down. */
export function createHeldTracker() {
  const keys = new Map(); // code -> true
  const buttons = new Map(); // button -> last message
  let last = { x: 0.5, y: 0.5 };
  return {
    note(msg) {
      if (msg.type === MSG.MOVE || msg.type === MSG.BUTTON) last = { x: msg.x, y: msg.y };
      if (msg.type === MSG.KEY) msg.down ? keys.set(msg.code, true) : keys.delete(msg.code);
      if (msg.type === MSG.BUTTON) msg.down ? buttons.set(msg.button, msg) : buttons.delete(msg.button);
    },
    releases() {
      const out = [];
      for (const code of keys.keys()) out.push({ type: MSG.KEY, code, down: false, mods: 0 });
      for (const b of buttons.keys()) out.push({ type: MSG.BUTTON, button: b, down: false, ...last });
      keys.clear(); buttons.clear();
      return out;
    },
  };
}

export function createInjector({ helperPath, bounds }) {
  const off = (reason) => ({ available: false, trusted: false, reason, handle() {}, close() {} });
  if (process.platform !== 'darwin') return off('Remote control is built for macOS only in M0.');
  if (!fs.existsSync(helperPath)) return off('Input helper missing. Run: npm run build:input');

  const child = spawn(helperPath, [], { stdio: ['pipe', 'pipe', 'ignore'] });
  const held = createHeldTracker();
  const state = { available: true, trusted: null, reason: '' };
  let open = true;
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (s) => {
    const m = /ready trusted=(\d)/.exec(s);
    if (m) state.trusted = m[1] === '1';
  });
  child.on('exit', () => { open = false; });
  child.stdin.on('error', () => { open = false; });
  const write = (msg) => { const line = helperLine(msg, bounds); if (line && open) child.stdin.write(line + '\n'); };

  return {
    get available() { return state.available; },
    get trusted() { return state.trusted; },
    get reason() { return state.reason; },
    handle(msg) { held.note(msg); write(msg); },
    close() {
      for (const r of held.releases()) write(r);
      if (open) child.stdin.end();
      setTimeout(() => { if (open) child.kill(); }, 500).unref();
    },
  };
}
