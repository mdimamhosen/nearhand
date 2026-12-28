// Takes the README and video screenshots from the real app (test pattern, so no private screen content).
// A few states are opened by script (a prompt, a menu) so that each can be photographed on its own.
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (n) => path.join(root, 'docs', 'media', n);
const launch = async (args) => { const app = await electron.launch({ executablePath: electronPath, args: [root, ...args] }); const page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded'); return { app, page }; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const saved = [];
// Where things are in each screenshot (0..1 of the page), for the video and for docs. Written to bench/results/.
const rects = {};
const SEL = {
  'host-code': ['.code-row'], 'host-allow': ['#h-ask', '#h-ask-from', '#h-ask .warn', '#h-allow'],
  'viewer-panel': ['.drawer', '#v-chat-list', '#v-file-list'], 'viewer-draw': ['#v-palette', '.toolbar'], 'viewer-menu': ['#v-menu'], 'viewer-help': ['.sheet-card'],
  'viewer-recording': ['#v-rec', '.toolbar'], 'host-askctl': ['#h-askctl'], 'host-session': ['#h-session', '#s-rec', '.session-tools', '#s-log', '#h-session .switch'],
  'viewer-paused': ['.paused-card p'], home: ['#hist-wrap', '#theme', '.cards'], viewer: ['#v-stats', '.toolbar'],
};
const shot = async (page, name) => {
  await page.screenshot({ path: out(`${name}.png`) });
  saved.push(name);
  rects[name] = await page.evaluate((sels) => Object.fromEntries(sels.map((q) => { const e = document.querySelector(q); if (!e) return [q, null]; const r = e.getBoundingClientRect(); return [q, [r.left / innerWidth, r.top / innerHeight, r.right / innerWidth, r.bottom / innerHeight].map((v) => +v.toFixed(4))]; })), SEL[name] ?? []);
};
const wake = async (page) => { await page.mouse.move(150, 320); await page.mouse.move(170, 340, { steps: 3 }); await pause(350); };

// ---------- home, with some history ----------
const home = await launch(['--profile=shot-home']);
await home.page.waitForSelector('#home:not([hidden])');
await home.page.evaluate(() => {
  const now = Date.now();
  localStorage.setItem('nearhand.recent', JSON.stringify([{ url: 'http://192.168.1.24:47800/', at: now }]));
  localStorage.setItem('nearhand.history', JSON.stringify([
    { role: 'viewer', peer: '192.168.1.24', ms: 23 * 60_000, control: true, sent: 2, received: 1, reason: 'You ended the session.', at: now - 40 * 60_000 },
    { role: 'host', peer: '192.168.1.31', ms: 9 * 60_000, control: false, sent: 0, received: 3, reason: 'The viewer left.', at: now - 26 * 3600_000 },
  ]));
});
await home.page.reload(); await home.page.waitForSelector('#home:not([hidden])');
await home.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; const b = w.getBounds(); w.setBounds({ ...b, height: 1000 }); });
await pause(600);
await shot(home.page, 'home');
await home.app.close();

// ---------- host waiting, then the Allow prompt ----------
const host = await launch(['--bench', '--role=host', '--source=synthetic', '--port=47870', '--room=482913657', '--profile=shot-host']);
await host.page.waitForFunction(() => window.__bench?.ready);
await host.page.evaluate(() => { document.getElementById('pad').hidden = true; });
await pause(300);
await shot(host.page, 'host-code');
const viewer = await launch(['--bench', '--role=viewer', '--signal=http://127.0.0.1:47870', '--room=482913657', '--profile=shot-viewer']);
await host.page.waitForSelector('#h-ask:not([hidden])');
await pause(300);
await shot(host.page, 'host-allow');
await host.page.click('#h-allow');
await viewer.page.waitForFunction(() => document.getElementById('viewer').dataset.state === 'live', null, { timeout: 20000 });
await pause(2500);

// ---------- chat and files ----------
await wake(viewer.page);
await viewer.page.click('#v-panel-btn');
await viewer.page.fill('#v-chat-input', 'Can you open the invoice folder?');
await viewer.page.evaluate(() => document.getElementById('v-chat-form').requestSubmit());
await host.page.fill('#h-chat-input', 'Sure, sending the file now.');
await host.page.evaluate(() => document.getElementById('h-chat-form').requestSubmit());
await viewer.page.evaluate(() => window.__bench.sendTestFile(3 * 1024 * 1024));
await viewer.page.waitForFunction(() => window.__bench.files().some((f) => 'sent' in f), null, { timeout: 30000 });
await pause(500);
await shot(viewer.page, 'viewer-panel');
await viewer.page.click('#v-panel-btn');

// ---------- drawing on the host's screen (it comes back in the video) ----------
await wake(viewer.page);
await viewer.page.click('#v-draw');
const box = await viewer.page.locator('#stage').boundingBox();
const draw = async (pts) => { await viewer.page.mouse.move(box.x + pts[0][0] * box.width, box.y + pts[0][1] * box.height); await viewer.page.mouse.down(); for (const [x, y] of pts.slice(1)) await viewer.page.mouse.move(box.x + x * box.width, box.y + y * box.height, { steps: 6 }); await viewer.page.mouse.up(); };
const circle = Array.from({ length: 25 }, (_, i) => [0.62 + 0.11 * Math.cos((i / 24) * Math.PI * 2), 0.56 + 0.15 * Math.sin((i / 24) * Math.PI * 2)]);
await draw(circle);
await viewer.page.click('#v-palette [data-color="#ffb547"]');
await draw([[0.28, 0.78], [0.38, 0.7], [0.46, 0.64]]);
await viewer.page.evaluate(() => { document.getElementById('toast').hidden = true; });
await pause(700);
await shot(viewer.page, 'viewer-draw');
await viewer.page.keyboard.press('Escape');

// ---------- tools menu and shortcuts ----------
await pause(3500);
await wake(viewer.page);
await viewer.page.click('#v-more');
await pause(300);
await shot(viewer.page, 'viewer-menu');
await viewer.page.click('#v-help-btn');
await pause(300);
await shot(viewer.page, 'viewer-help');
await viewer.page.click('#help-close');

// ---------- recording, request for control, pause, time limit ----------
await wake(viewer.page);
await viewer.page.click('#v-rec');
await pause(2200);
await viewer.page.evaluate(() => { document.getElementById('toast').hidden = true; });
await wake(viewer.page);
await shot(viewer.page, 'viewer-recording');
await host.page.selectOption('#s-limit', '30');
await host.page.evaluate(() => { document.getElementById('h-askctl').hidden = false; document.getElementById('toast').hidden = true; });
await pause(1300);
await shot(host.page, 'host-askctl');
await host.page.evaluate(() => { document.getElementById('h-askctl').hidden = true; });
// a taller window so the whole session card (switches, tools, activity) fits
const [hw] = await host.app.windows();
await host.app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; const b = w.getBounds(); w.setBounds({ ...b, height: 900 }); });
await pause(600);
await host.page.evaluate(() => { document.querySelector('.host-main').scrollTop = 1e4; });
await pause(300);
await shot(hw, 'host-session');
await viewer.page.click('#v-rec');
await pause(800);
await host.page.evaluate(() => window.__bench.setPaused(true));
await pause(700);
await viewer.page.evaluate(() => { document.getElementById('toast').hidden = true; });
await shot(viewer.page, 'viewer-paused');
await host.page.evaluate(() => window.__bench.setPaused(false));

// ---------- plain viewer with connection details ----------
await pause(800);
await wake(viewer.page);
await viewer.page.click('#v-more');
await viewer.page.click('#v-stats-btn');
await viewer.page.evaluate(() => { document.getElementById('toast').hidden = true; });
await viewer.page.mouse.move(300, 200);
await pause(1200);
await shot(viewer.page, 'viewer');
await viewer.app.close(); await host.app.close();
fs.mkdirSync(path.join(root, 'bench', 'results'), { recursive: true });
fs.writeFileSync(path.join(root, 'bench', 'results', 'shot-rects.json'), JSON.stringify(rects, null, 1));
console.log('saved', saved.map((n) => `docs/media/${n}.png`).join(' '));
process.exit(0);
