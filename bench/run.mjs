// M0 speed test. Starts a host and a viewer on this computer, connects them, then measures
// frame rate, connect time and input-to-screen latency, and checks that input arrives.
// Real input is never injected: the host only records what it received.
//   node bench/run.mjs [--sources=synthetic,window,screen] [--probes=200]
import { _electron as electron } from 'playwright-core';
import electronPath from 'electron';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const arg = (name, fallback) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split('=')[1] ?? fallback;
const sources = arg('sources', 'synthetic').split(',');
const probes = Number(arg('probes', 200));
const ROOM = '424242424';
const TARGET = { fps: 55, medianMs: 80, stopMs: 120, connectMs: 2000 };

const withTimeout = (p, ms, what) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error(`${what} took longer than ${ms / 1000} s`)), ms))]);

async function launch(extra, errors, label) {
  const app = await electron.launch({ executablePath: electronPath, args: [root, '--bench', ...extra], timeout: 20_000 });
  const log = { softwareH264: false, closed: null };
  // Chromium hides encoderImplementation from pages without capture permission, so read the process log too.
  app.process().stderr?.on('data', (d) => { if (/OpenH264/.test(String(d))) log.softwareH264 = true; });
  app.process().on('exit', (code, signal) => { log.closed = `exit ${code ?? signal}`; });
  const page = await app.firstWindow();
  page.on('console', (m) => { if (m.type() === 'error') errors.push(`${label}: ${m.text()}`); });
  page.on('pageerror', (e) => errors.push(`${label}: ${e.message}`));
  page.on('crash', () => errors.push(`${label}: renderer crashed`));
  return { app, page, log };
}

function checkInput(got) {
  const moves = got.filter((m) => m.type === 1).length;
  const downs = got.filter((m) => m.type === 2 && m.down && m.button === 0);
  const keys = got.filter((m) => m.type === 4).map((m) => `${m.code}${m.down ? '↓' : '↑'}`);
  const click = downs.at(-1);
  const clickOk = !!click && Math.abs(click.x - 0.5) < 0.03 && Math.abs(click.y - 0.5) < 0.03;
  const keysOk = ['KeyA↓', 'KeyA↑', 'KeyB↓', 'KeyB↑'].every((k) => keys.includes(k));
  return { ok: moves > 0 && clickOk && keysOk, moves, click: click ? { x: +click.x.toFixed(3), y: +click.y.toFixed(3) } : null, keys };
}

async function runOne(source, index) {
  const port = 47811 + index;
  const errors = [];
  const host = await launch([`--role=host`, `--source=${source}`, '--auto-allow', `--port=${port}`, `--room=${ROOM}`, '--profile=bench-host'], errors, 'host');
  let viewer;
  try {
    await host.page.waitForFunction(() => window.__bench?.ready === true || window.__bench?.error, null, { timeout: 15_000 });
    const access = await host.page.evaluate(() => window.nearhand.config().then((c) => c.screenAccess));
    if (source !== 'synthetic' && access !== 'granted') return { source, skipped: `macOS Screen Recording is "${access}" for Electron` };
    const hostError = await host.page.evaluate(() => window.__bench?.error);
    if (hostError) throw new Error(`host: ${hostError}`);

    viewer = await launch([`--role=viewer`, `--signal=http://127.0.0.1:${port}`, `--room=${ROOM}`, '--profile=bench-viewer'], errors, 'viewer');
    await viewer.page.waitForFunction(() => typeof window.__bench?.run === 'function' || window.__bench?.error, null, { timeout: 15_000 });
    const result = await withTimeout(viewer.page.evaluate((o) => window.__bench.run(o), { probes, fpsSeconds: 10, warmup: 5 }), 90_000, 'Measuring');

    // Features: chat both ways, a 6 MB file with SHA-256 check, then an ICE restart (new network path) mid-session.
    await viewer.page.evaluate(() => window.__bench.forceControl());
    await viewer.page.mouse.move(120, 300); await viewer.page.mouse.move(140, 320, { steps: 3 }); // wake the auto-hiding toolbar
    await viewer.page.click('#v-panel-btn');
    await viewer.page.fill('#v-chat-input', 'hello from the viewer');
    await viewer.page.evaluate(() => document.getElementById('v-chat-form').requestSubmit());
    await host.page.fill('#h-chat-input', 'hello back');
    await host.page.evaluate(() => document.getElementById('h-chat-form').requestSubmit());
    const t0 = Date.now();
    await viewer.page.evaluate(() => window.__bench.sendTestFile(6 * 1024 * 1024));
    await viewer.page.waitForFunction(() => window.__bench.files().some((f) => 'sent' in f), null, { timeout: 30_000 }).catch(() => {});
    const fileSecs = (Date.now() - t0) / 1000;
    const sent = await viewer.page.evaluate(() => window.__bench.files());
    const got = await host.page.evaluate(() => window.__bench.files());
    const chatOk = got.some((m) => m.text === 'hello from the viewer') && sent.some((m) => m.text === 'hello back');
    result.features = { chat: chatOk, file: { ok: sent.some((f) => f.sent && f.ok) && got.some((f) => f.file && f.ok), mbPerSec: +(6 / fileSecs).toFixed(1) } };
    await host.page.evaluate(() => window.__bench.iceRestart());
    await viewer.page.waitForTimeout(1500);
    const afterFps = await viewer.page.evaluate(() => window.__bench.framesDuring(3));
    result.features.iceRestart = { ok: afterFps > 30, fpsAfter: +afterFps.toFixed(1), state: await viewer.page.evaluate(() => window.__bench.iceState()) };

    const box = await viewer.page.locator('#stage').boundingBox();
    const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
    await viewer.page.mouse.move(cx - 60, cy - 20);
    await viewer.page.mouse.move(cx, cy, { steps: 4 });
    await viewer.page.mouse.down();
    await viewer.page.mouse.up();
    await viewer.page.keyboard.type('ab');
    await viewer.page.waitForTimeout(500);
    result.input = checkInput(await host.page.evaluate(() => window.__bench.received()));

    // Newer tools: drawing, pause, asking for control, screenshot, recording (with the host told).
    await viewer.page.evaluate(() => window.__bench.drawTest());
    await viewer.page.waitForTimeout(500);
    const inkSeen = await host.page.evaluate(() => window.__bench.inkSeen());
    await host.page.evaluate(() => window.__bench.setPaused(true));
    await viewer.page.waitForTimeout(500);
    const pausedSeen = await viewer.page.evaluate(() => window.__bench.paused());
    await host.page.evaluate(() => window.__bench.setPaused(false));
    await viewer.page.evaluate(() => window.__bench.askControl());
    await viewer.page.waitForTimeout(500);
    const asked = await host.page.evaluate(() => window.__bench.asked());
    const dl = path.join(os.tmpdir(), 'nearhand-bench-downloads-viewer');
    const size = (name) => { try { return fs.statSync(path.join(dl, name)).size; } catch { return 0; } };
    const shot = await viewer.page.evaluate(() => window.__bench.screenshot());
    const rec = await viewer.page.evaluate(() => window.__bench.recordFor(3000));
    await viewer.page.waitForTimeout(300);
    const activity = await host.page.evaluate(() => window.__bench.activity());
    result.tools = {
      ink: inkSeen >= 2, inkSeen, paused: pausedSeen, asked: asked >= 1,
      screenshot: { ok: !!shot && size(shot.name) > 1000, bytes: shot ? size(shot.name) : 0 },
      recording: { ok: !!rec && size(rec.name) > 10_000, bytes: rec ? size(rec.name) : 0, name: rec?.name, hostTold: activity.some((a) => /started recording/.test(a)) && activity.some((a) => /stopped recording/.test(a)) },
    };
    if (result.host && result.host.encoder === '?') result.host.encoder = host.log.softwareH264 ? 'OpenH264 (software, from log)' : 'hardware (no software encoder in log)';
    return { source, ...result, errors };
  } catch (e) {
    throw new Error(`${e.message}${host.log.closed ? ` (host ${host.log.closed})` : ''}${viewer?.log.closed ? ` (viewer ${viewer.log.closed})` : ''}${errors.length ? `; ${errors.join('; ')}` : ''}`);
  } finally {
    await viewer?.app.close().catch(() => {});
    await host.app.close().catch(() => {});
  }
}

function verdict(r) {
  if (r.skipped || r.error) return [];
  const out = [];
  const big = /^1920x1080$|^(19|2[0-9]|3[0-9])\d\dx/.test(r.size);
  out.push(`${r.fps.presented >= TARGET.fps ? 'PASS' : 'FAIL'} frame rate ${r.fps.presented} fps shown (target ${TARGET.fps})${big ? '' : `, at ${r.size} not 1080p`}`);
  const med = r.latencyMs.median;
  if (r.latencyMs.timeouts > Math.max(2, r.latencyMs.count * 0.1)) out.push(`INVALID input-to-screen: ${r.latencyMs.timeouts} probes timed out, so the probe square is not visible in this capture (macOS leaves the app's own window out of screen capture). Use the test pattern for latency.`);
  else out.push(`${med <= TARGET.medianMs ? 'PASS' : med <= TARGET.stopMs ? 'WARN' : 'STOP'} input to screen median ${med} ms, p95 ${r.latencyMs.p95} ms (target ${TARGET.medianMs}, stop above ${TARGET.stopMs})`);
  out.push(`${r.connectMs <= TARGET.connectMs ? 'PASS' : 'FAIL'} connected in ${r.connectMs} ms (target ${TARGET.connectMs})`);
  const hw = /videotoolbox|mediafoundation|nvenc|qsv|amf|d3d12|vaapi|^hardware/i.test(r.host?.encoder ?? '') || r.host?.powerEfficient === true;
  if (r.host?.framesEncoded) out.push(`INFO encode ${(1000 * r.host.totalEncodeTime / r.host.framesEncoded).toFixed(1)} ms per frame on the host`);
  out.push(`${hw ? 'PASS' : 'FAIL'} hardware encoder: ${r.host?.encoder ?? '?'} (power efficient: ${r.host?.powerEfficient})`);
  const f = r.features ?? {};
  out.push(`${f.chat ? 'PASS' : 'FAIL'} chat both ways`);
  out.push(`${f.file?.ok ? 'PASS' : 'FAIL'} 6 MB file sent and verified by SHA-256 (${f.file?.mbPerSec} MB/s)`);
  out.push(`${f.iceRestart?.ok ? 'PASS' : 'FAIL'} video survives an ICE restart (${f.iceRestart?.fpsAfter} fps after, ${f.iceRestart?.state})`);
  const t = r.tools ?? {};
  out.push(`${t.ink ? 'PASS' : 'FAIL'} drawing and laser pointer reached the host (${t.inkSeen} messages)`);
  out.push(`${t.paused ? 'PASS' : 'FAIL'} pause shown to the viewer`);
  out.push(`${t.asked ? 'PASS' : 'FAIL'} request for control reached the host`);
  out.push(`${t.screenshot?.ok ? 'PASS' : 'FAIL'} screenshot saved (${Math.round((t.screenshot?.bytes ?? 0) / 1024)} KB)`);
  out.push(`${t.recording?.ok && t.recording?.hostTold ? 'PASS' : 'FAIL'} 3 s recording saved (${Math.round((t.recording?.bytes ?? 0) / 1024)} KB, ${t.recording?.name}) and the host was told: ${t.recording?.hostTold}`);
  out.push(`${r.input.ok ? 'PASS' : 'FAIL'} input arrived: ${r.input.moves} moves, click at ${JSON.stringify(r.input.click)}, keys ${r.input.keys.join(' ')}`);
  return out;
}

const results = [];
for (const [i, source] of sources.entries()) {
  process.stdout.write(`\n== ${source} ==\n`);
  let r;
  try { r = await runOne(source, i); } catch (e) { r = { source, error: e.message }; }
  results.push(r);
  if (r.skipped) console.log(`SKIPPED: ${r.skipped}`);
  else if (r.error) console.log(`ERROR: ${r.error}`);
  else {
    for (const line of verdict(r)) console.log(line);
    console.log(`details: ${r.size}, ${r.codec}, decoder ${r.decoder}, decode ${r.decodeMsPerFrame} ms/frame, jitter buffer ${r.jitterBufferMs} ms, RTT ${r.rttMs} ms, ${r.path}, decoded ${r.fps.decoded} fps, dropped ${r.fps.dropped}, timeouts ${r.latencyMs.timeouts}, host limit "${r.host?.limit}"`);
    if (r.errors.length) console.log(`console errors:\n  ${r.errors.join('\n  ')}`);
  }
}
fs.mkdirSync(path.join(root, 'bench', 'results'), { recursive: true });
const file = path.join(root, 'bench', 'results', `${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
fs.writeFileSync(file, JSON.stringify({ when: new Date().toISOString(), platform: process.platform, arch: process.arch, results }, null, 2));
console.log(`\nSaved ${path.relative(root, file)}`);
process.exit(results.some((r) => r.error) ? 1 : 0);
