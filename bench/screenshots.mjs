// Takes the README screenshots from the real app (test pattern, so no private screen content).
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = (n) => path.join(root, 'docs', 'media', n);
const launch = async (args) => { const app = await electron.launch({ executablePath: electronPath, args: [root, ...args] }); const page = await app.firstWindow(); await page.waitForLoadState('domcontentloaded'); return { app, page }; };
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

const home = await launch(['--profile=shot-home']);
await home.page.waitForSelector('#home:not([hidden])');
await home.page.evaluate(() => localStorage.setItem('nearhand.recent', JSON.stringify([{ url: 'http://192.168.1.24:47800/', at: Date.now() }])));
await home.page.reload(); await home.page.waitForSelector('#home:not([hidden])');
await pause(400);
await home.page.screenshot({ path: out('home.png') });
await home.app.close();

const host = await launch(['--bench', '--role=host', '--source=synthetic', '--port=47870', '--room=482913657', '--profile=shot-host']);
await host.page.waitForFunction(() => window.__bench?.ready);
await host.page.evaluate(() => { document.getElementById('pad').hidden = true; });
await pause(300);
await host.page.screenshot({ path: out('host-code.png') });
const viewer = await launch(['--bench', '--role=viewer', '--signal=http://127.0.0.1:47870', '--room=482913657', '--profile=shot-viewer']);
await host.page.waitForSelector('#h-ask:not([hidden])');
await pause(300);
await host.page.screenshot({ path: out('host-allow.png') });
await host.page.click('#h-allow');
await viewer.page.waitForFunction(() => document.getElementById('viewer').dataset.state === 'live', null, { timeout: 20000 });
await pause(2500);
await viewer.page.click('#v-panel-btn');
await viewer.page.fill('#v-chat-input', 'Can you open the invoice folder?');
await viewer.page.evaluate(() => document.getElementById('v-chat-form').requestSubmit());
await host.page.fill('#h-chat-input', 'Sure, sending the file now.');
await host.page.evaluate(() => document.getElementById('h-chat-form').requestSubmit());
await viewer.page.evaluate(() => window.__bench.sendTestFile(3 * 1024 * 1024));
await pause(2500);
await pause(400);
await viewer.page.screenshot({ path: out('viewer-panel.png') });
await viewer.page.click('#v-panel-btn');
await viewer.page.click('#v-stats-btn');
await viewer.page.mouse.move(300, 200);
await pause(1200);
await viewer.page.screenshot({ path: out('viewer.png') });
await host.page.screenshot({ path: out('host-session.png') });
await viewer.app.close(); await host.app.close();
console.log('saved', ['home', 'host-code', 'host-allow', 'viewer', 'viewer-panel', 'host-session'].map((n) => `docs/media/${n}.png`).join(' '));
process.exit(0);
