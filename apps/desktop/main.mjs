// Nearhand desktop.
import { app, BrowserWindow, clipboard, desktopCapturer, globalShortcut, ipcMain, protocol, screen, session, shell, systemPreferences } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startSignalServer } from './signal-lan.mjs';
import { connectSignal } from './signal-client.mjs';
import { createInjector } from './input.mjs';
import { createReceiver, createHasher, uniquePath } from './files.mjs';
import { decodeInput } from '../../packages/protocol/index.mjs';
import { cleanInk } from '../../packages/protocol/annotate.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const args = Object.fromEntries(process.argv.slice(1).map((a) => /^--([a-z][a-z-]*)(?:=(.*))?$/.exec(a)).filter(Boolean).map((m) => [m[1], m[2] ?? true]));
const SOURCES = ['screen', 'window', 'synthetic'];
const SIGNAL_TYPES = new Set(['offer', 'answer', 'ice', 'deny', 'bye']);
const STOP_SHORTCUT = 'CommandOrControl+Shift+Escape';
const DEFAULT_PORT = 47800;
const MAX_CLIP = 200_000; // characters; WebRTC messages above ~256 KB are not portable
const MAX_SHOT = 64 * 1024 ** 2;
const MAX_REC = 16 * 1024 ** 3;
const newRoom = () => String(crypto.randomInt(100_000_000, 1_000_000_000));

if (typeof args.profile === 'string' && /^[a-z0-9-]{1,32}$/.test(args.profile)) app.setPath('userData', path.join(os.tmpdir(), `nearhand-${args.profile}`));
const downloadsDir = () => (args.bench ? path.join(os.tmpdir(), `nearhand-bench-downloads-${args.role ?? 'x'}`) : path.join(app.getPath('downloads'), 'Nearhand'));

protocol.registerSchemesAsPrivileged([{ scheme: 'nearhand', privileges: { standard: true, secure: true } }]);

let win = null;
let host = null; // { source, lan, inject, room, server, client, display, allowed, perms, injector }
let viewer = null; // { client, clipboard }
let receiver = null;
const hasher = createHasher();
const clip = { timer: 0, last: '' };
let overlay = null; // transparent window over the shared screen for the viewer's drawings
const overlayQueue = [];
const saved = new Map(); // id -> path of a screenshot or recording this app saved
const recs = new Map(); // id -> { p, fh, size, chain }
let savedNext = 1;

// ---------- static files over nearhand://app/ (the renderer never gets file:// access) ----------
const ROUTES = { renderer: path.join(here, 'renderer'), protocol: path.join(root, 'packages', 'protocol') };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' blob:; base-uri 'none'; form-action 'none'";

async function serve(req) {
  const notFound = new Response('Not found', { status: 404 });
  const u = new URL(req.url);
  if (u.host !== 'app') return notFound;
  const [, top, ...rest] = u.pathname.split('/');
  const base = ROUTES[top];
  if (!base) return notFound;
  const file = path.resolve(base, ...rest.map(decodeURIComponent));
  const type = MIME[path.extname(file)];
  if (!file.startsWith(base + path.sep) || !type) return notFound;
  try {
    return new Response(await fs.promises.readFile(file), { headers: { 'content-type': type, 'content-security-policy': CSP, 'x-content-type-options': 'nosniff' } });
  } catch { return notFound; }
}

// ---------- helpers ----------
const send = (channel, value) => { if (win && !win.isDestroyed()) win.webContents.send(channel, value); };
const own = (fn) => (event, ...a) => {
  if (!win || event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error('Refused');
  return fn(...a);
};
const lanAddresses = () => Object.values(os.networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).map((n) => n.address);
const screenAccess = () => (process.platform === 'darwin' ? systemPreferences.getMediaAccessStatus('screen') : 'granted');
const accessibility = () => (process.platform === 'darwin' ? systemPreferences.isTrustedAccessibilityClient(false) : true);
const bool = (v) => v === true;
const inSession = () => !!host?.allowed || !!viewer;
const canClipboard = () => (host?.allowed ? host.perms.clipboard : !!viewer?.clipboard);
const canFiles = () => (host?.allowed ? host.perms.files : !!viewer);

function preset() {
  if (args.role === 'host') {
    const source = SOURCES.includes(args.source) ? args.source : 'synthetic';
    return { role: 'host', source, lan: false, inject: false, autoAllow: !!args.bench && !!args['auto-allow'], port: Number(args.port) || DEFAULT_PORT };
  }
  if (args.role === 'viewer') return { role: 'viewer', url: typeof args.signal === 'string' ? args.signal : `http://127.0.0.1:${DEFAULT_PORT}`, room: args.room };
  return null;
}

// Clipboard: poll while a session allows it, and never echo back what the other side just sent.
function startClipboardWatch() {
  stopClipboardWatch();
  clip.last = clipboard.readText();
  clip.timer = setInterval(() => {
    if (!canClipboard()) return;
    const t = clipboard.readText();
    if (t !== clip.last) { clip.last = t; if (t && t.length <= MAX_CLIP) send('clip:changed', t); }
  }, 600);
}
function stopClipboardWatch() { clearInterval(clip.timer); clip.timer = 0; }

function endControl() {
  if (!host) return;
  host.allowed = false;
  host.injector?.close();
  host.injector = null;
  globalShortcut.unregister(STOP_SHORTCUT);
}

// ---------- drawing overlay ----------
function ensureOverlay() {
  if (overlay && !overlay.isDestroyed()) return overlay;
  const b = host.display.bounds;
  overlay = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height, show: false, frame: false, transparent: true, backgroundColor: '#00000000',
    focusable: false, skipTaskbar: true, hasShadow: false, resizable: false, movable: false, minimizable: false, maximizable: false, fullscreenable: false, enableLargerThanScreen: true,
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, spellcheck: false },
  });
  overlay.setIgnoreMouseEvents(true);
  overlay.setAlwaysOnTop(true, 'screen-saver');
  overlay.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlay.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  overlay.webContents.on('will-navigate', (e) => e.preventDefault());
  overlay.webContents.on('did-finish-load', () => { while (overlayQueue.length) overlay?.webContents.send('ink', overlayQueue.shift()); });
  overlay.once('ready-to-show', () => overlay?.showInactive());
  overlay.on('closed', () => { overlay = null; overlayQueue.length = 0; });
  overlay.loadURL('nearhand://app/renderer/overlay.html');
  return overlay;
}
function closeOverlay() { if (overlay && !overlay.isDestroyed()) overlay.destroy(); overlay = null; overlayQueue.length = 0; }

async function closeRecordings() {
  for (const [id, r] of recs) { recs.delete(id); await r.chain.catch(() => {}); await r.fh.close().catch(() => {}); saved.set(id, r.p); }
}

function endSessionState() {
  endControl();
  closeOverlay();
  stopClipboardWatch();
  receiver?.abortAll();
  receiver = null;
}

async function stopAll() {
  endSessionState();
  await closeRecordings();
  if (host) { host.client?.close(); await host.server?.close(); host = null; }
  if (viewer) { viewer.client.close(); viewer = null; }
}

const signalHandlers = () => ({
  onMessage: (m) => send('signal:message', m),
  onState: (state, detail) => send('signal:state', { state, detail }),
});

// ---------- IPC ----------
ipcMain.handle('config', own(() => ({ platform: process.platform, bench: !!args.bench, preset: preset(), screenAccess: screenAccess(), accessibility: accessibility(), stopShortcut: STOP_SHORTCUT, version: app.getVersion() })));

ipcMain.handle('host:start', own(async (o) => {
  const source = SOURCES.includes(o?.source) ? o.source : null;
  if (!source) throw new Error('Unknown source');
  const port = Number.isInteger(o.port) && o.port >= 0 && o.port < 65536 ? o.port : DEFAULT_PORT;
  await stopAll();
  const room = args.bench && /^\d{9}$/.test(args.room ?? '') ? args.room : newRoom();
  const lan = bool(o.lan);
  let server;
  try {
    server = await startSignalServer({ host: lan ? '0.0.0.0' : '127.0.0.1', port, room });
  } catch (e) {
    throw new Error(e.code === 'EADDRINUSE' ? `Port ${port} is busy. Is Nearhand already sharing in another window?` : e.message);
  }
  host = { source, lan, inject: bool(o.inject) && source === 'screen', room, server, display: screen.getPrimaryDisplay(), allowed: false, injector: null, perms: { control: false, clipboard: false, files: false, draw: true } };
  host.client = await connectSignal({ url: `http://127.0.0.1:${server.port}`, room, role: 'host', ...signalHandlers() });
  return { room, port: server.port, addresses: lan ? lanAddresses() : ['127.0.0.1'], inject: host.inject, screenAccess: screenAccess(), displays: screen.getAllDisplays().length };
}));

ipcMain.handle('host:pad-rect', own(() => (host ? { content: win.getContentBounds(), display: host.display.bounds } : null)));

// Several screens: the host picks which one is shared. Control and drawings follow the new screen.
ipcMain.handle('host:displays', own(() => {
  const primary = screen.getPrimaryDisplay().id;
  return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: `Screen ${i + 1}${d.id === primary ? ' (main)' : ''} · ${d.size.width}×${d.size.height}`, current: d.id === host?.display.id }));
}));
ipcMain.handle('host:display', own((id) => {
  const d = host && screen.getAllDisplays().find((x) => x.id === Number(id));
  if (!d) return false;
  host.display = d;
  closeOverlay();
  if (host.injector) { host.injector.close(); host.injector = null; globalShortcut.unregister(STOP_SHORTCUT); if (host.allowed) setPerms(host.perms); }
  return true;
}));

// What the viewer draws, shown on top of the real screen (the test pattern draws it itself).
ipcMain.handle('overlay:ink', own((m) => {
  if (!host?.allowed || !host.perms.draw || host.source !== 'screen') return false;
  const ink = cleanInk(m);
  if (!ink) return false;
  const o = ensureOverlay();
  if (o.webContents.isLoading()) { if (overlayQueue.length < 500) overlayQueue.push(ink); } else o.webContents.send('ink', ink);
  return true;
}));

/** The host approved a viewer. The code is used up at once, so it cannot be reused by anyone else. */
ipcMain.handle('session:allow', own((p) => {
  if (!host) throw new Error('Not sharing');
  host.allowed = true;
  if (!args.bench) { host.room = newRoom(); host.server.setRoom(host.room); }
  const result = setPerms(p);
  startClipboardWatch();
  receiver = createReceiver(downloadsDir());
  return { ...result, room: host.room };
}));

function setPerms(p) {
  host.perms = { control: bool(p?.control) && host.inject, clipboard: bool(p?.clipboard), files: bool(p?.files), draw: p?.draw !== false };
  if (!host.perms.draw) closeOverlay();
  let reason = '';
  if (host.perms.control && !host.injector) {
    host.injector = createInjector({ helperPath: path.join(root, 'native', 'input', 'build', 'nearhand-input'), bounds: host.display.bounds });
    if (!host.injector.available) { reason = host.injector.reason; host.perms.control = false; host.injector = null; }
    else globalShortcut.register(STOP_SHORTCUT, () => { host.perms.control = false; host.injector?.close(); host.injector = null; send('session:killed'); });
  } else if (!host.perms.control && host.injector) {
    host.injector.close(); host.injector = null; globalShortcut.unregister(STOP_SHORTCUT);
  }
  if (host.perms.control && !accessibility()) reason = 'macOS has not allowed Accessibility for Nearhand yet, so clicks may be ignored.';
  return { perms: host.perms, reason };
}
ipcMain.handle('session:perms', own((p) => (host?.allowed ? setPerms(p) : null)));

ipcMain.handle('session:end', own(() => {
  endSessionState();
  if (host) { host.server.kick(); if (!args.bench) { host.room = newRoom(); host.server.setRoom(host.room); } return { room: host.room }; }
  return null;
}));
ipcMain.handle('stop', own(() => stopAll()));

ipcMain.handle('viewer:start', own(async (o) => {
  let url;
  try { url = new URL(o?.url); } catch { throw new Error('That address is not valid. Example: http://192.168.1.20:47800'); }
  if (url.protocol !== 'http:' || url.pathname !== '/' || url.search || url.username || url.password) throw new Error('Use an address like http://192.168.1.20:47800');
  const room = String(o?.room ?? '').replace(/\D/g, '');
  if (room.length !== 9) throw new Error('The code has 9 digits.');
  await stopAll();
  viewer = { client: await connectSignal({ url: url.href, room, role: 'viewer', ...signalHandlers() }), clipboard: o.clipboard !== false };
  receiver = createReceiver(downloadsDir());
  startClipboardWatch();
  return { ok: true };
}));

ipcMain.handle('viewer:clipboard', own((on) => { if (viewer) viewer.clipboard = bool(on); return !!viewer?.clipboard; }));

ipcMain.handle('signal:send', own(async (msg) => {
  const client = host?.client ?? viewer?.client;
  if (!client || !msg || typeof msg !== 'object' || !SIGNAL_TYPES.has(msg.t)) return false;
  if (JSON.stringify(msg).length > 60_000) return false;
  return client.send(msg);
}));

ipcMain.on('input', (event, bytes) => {
  if (!win || event.sender !== win.webContents || !host?.allowed || !host.perms.control || !host.injector) return;
  const msg = decodeInput(bytes);
  if (msg) host.injector.handle(msg);
});

// Clipboard written by the other side.
ipcMain.handle('clip:write', own((text) => {
  if (!inSession() || !canClipboard() || typeof text !== 'string' || text.length > MAX_CLIP) return false;
  clip.last = text;
  clipboard.writeText(text);
  return true;
}));
ipcMain.handle('clip:read', own(() => (inSession() && canClipboard() ? clipboard.readText().slice(0, MAX_CLIP) : null)));

// Files from the other side. Each one is checked against its SHA-256 before it is kept.
ipcMain.handle('file:begin', own((name, size) => {
  if (!receiver || !canFiles()) throw new Error('File transfer is not allowed in this session.');
  return receiver.begin(String(name), Number(size));
}));
ipcMain.handle('file:chunk', own((id, bytes) => !!receiver && receiver.chunk(id, bytes)));
ipcMain.handle('file:end', own((id, sha256) => (receiver ? receiver.end(id, sha256) : { ok: false, reason: 'Session ended' })));
ipcMain.handle('file:abort', own((id) => { receiver?.abort(id); }));
ipcMain.handle('file:show', own((id) => { const p = receiver?.pathOf(id); if (p) shell.showItemInFolder(p); return !!p; }));
ipcMain.handle('hash:start', own(() => hasher.start()));
ipcMain.handle('hash:update', own((id, bytes) => hasher.update(id, bytes)));
ipcMain.handle('hash:end', own((id) => hasher.end(id)));

// Screenshots and recordings the viewer saves. Names are chosen here, never by the page.
const stamp = () => { const d = new Date(), z = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}.${z(d.getMinutes())}.${z(d.getSeconds())}`; };
async function saveDir() { const dir = downloadsDir(); await fs.promises.mkdir(dir, { recursive: true }); return dir; }
ipcMain.handle('shot:save', own(async (bytes) => {
  if (!viewer) throw new Error('Not viewing a screen.');
  if (!(bytes instanceof Uint8Array) || bytes.length < 8 || bytes.length > MAX_SHOT || bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) throw new Error('That is not a PNG image.');
  const p = uniquePath(await saveDir(), `Nearhand screenshot ${stamp()}.png`);
  await fs.promises.writeFile(p, bytes, { mode: 0o600, flag: 'wx' });
  const id = savedNext++;
  saved.set(id, p);
  return { id, name: path.basename(p), size: bytes.length };
}));
ipcMain.handle('rec:start', own(async (ext) => {
  if (!viewer) throw new Error('Not viewing a screen.');
  const p = uniquePath(await saveDir(), `Nearhand recording ${stamp()}.${ext === 'mp4' ? 'mp4' : 'webm'}`);
  const fh = await fs.promises.open(p, 'wx', 0o600);
  const id = savedNext++;
  recs.set(id, { p, fh, size: 0, chain: Promise.resolve() });
  return id;
}));
ipcMain.handle('rec:chunk', own((id, bytes) => {
  const r = recs.get(id);
  if (!r || !(bytes instanceof Uint8Array) || r.size + bytes.length > MAX_REC) return false;
  r.size += bytes.length;
  r.chain = r.chain.then(() => r.fh.write(bytes));
  return true;
}));
ipcMain.handle('rec:end', own(async (id) => {
  const r = recs.get(id);
  if (!r) return null;
  recs.delete(id);
  await r.chain;
  await r.fh.close();
  saved.set(id, r.p);
  return { id, name: path.basename(r.p), size: r.size };
}));
ipcMain.handle('saved:show', own((id) => { const p = saved.get(Number(id)); if (p) shell.showItemInFolder(p); return !!p; }));

ipcMain.handle('window:fullscreen', own(() => { if (win) win.setFullScreen(!win.isFullScreen()); return win?.isFullScreen() ?? false; }));

// ---------- windows and permissions ----------
function createWindow() {
  const p = preset();
  const frameless = !!args.bench && p?.role === 'host' && p.source === 'window';
  win = new BrowserWindow({
    width: 1040, height: 700, minWidth: 720, minHeight: 480, show: false, title: 'Nearhand', backgroundColor: '#0b0d12', frame: !frameless,
    titleBarStyle: process.platform === 'darwin' && !frameless ? 'hiddenInset' : 'default',
    webPreferences: { preload: path.join(here, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false, webSecurity: true, backgroundThrottling: false, spellcheck: false },
  });
  if (args.bench) {
    const wa = screen.getPrimaryDisplay().workArea;
    const w = Math.min(900, Math.floor(wa.width * 0.62)), h = Math.min(600, wa.height - 40);
    win.setBounds(p?.role === 'host' ? { x: wa.x, y: wa.y, width: w, height: h } : { x: wa.x + wa.width - w, y: wa.y + 40, width: w, height: h });
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });
  win.loadURL('nearhand://app/renderer/index.html');
}

app.whenReady().then(() => {
  protocol.handle('nearhand', serve);
  const ses = session.defaultSession;
  // Only what the app needs: screen capture while hosting, and notifications for connection requests.
  const allowed = (permission) => permission === 'notifications' || (!!host && (permission === 'display-capture' || permission === 'media'));
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed(permission)));
  ses.setPermissionCheckHandler((_wc, permission) => allowed(permission));
  ses.setDisplayMediaRequestHandler(async (_req, cb) => {
    try {
      if (!host || host.source === 'synthetic') return cb({});
      const sources = await desktopCapturer.getSources({ types: [host.source], thumbnailSize: { width: 0, height: 0 } });
      const pick = host.source === 'window'
        ? sources.find((s) => s.id === win.getMediaSourceId())
        : sources.find((s) => s.display_id === String(host.display.id)) ?? sources[0];
      cb(pick ? { video: pick } : {});
    } catch { cb({}); }
  });
  createWindow();
});

app.on('window-all-closed', async () => { await stopAll(); app.quit(); });
app.on('will-quit', () => globalShortcut.unregisterAll());
