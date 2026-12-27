import { $, show, text } from './ui.js';
import { startHost } from './host.js';
import { startViewer } from './viewer.js';
import { recent, forget } from './recent.js';

const api = window.nearhand;
const cfg = await api.config();
document.documentElement.dataset.platform = cfg.platform;

const clean = (e) => String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
async function run(fn) {
  text('home-error', '');
  for (const b of document.querySelectorAll('#home button')) b.disabled = true;
  try { await fn(); } catch (e) {
    show('home');
    text('home-error', clean(e));
    if (window.__bench) window.__bench.error = clean(e);
  } finally { for (const b of document.querySelectorAll('#home button')) b.disabled = false; }
}

// ---------- home ----------
if (cfg.platform !== 'darwin') {
  $('h-inject').disabled = true; $('p-control').disabled = true;
  text('h-inject-hint', 'Remote control of this computer is macOS-only in this build. Viewing, chat and files work everywhere.');
}
const syncInject = () => {
  const ok = $('h-inject').checked && $('h-source').value === 'screen';
  $('p-control').disabled = !ok;
  if (!ok) $('p-control').checked = false;
};
$('h-inject').addEventListener('change', () => { syncInject(); if ($('h-inject').checked) $('p-control').checked = true; });
$('h-source').addEventListener('change', syncInject);
syncInject();

$('v-room').addEventListener('input', () => {
  const digits = $('v-room').value.replace(/\D/g, '').slice(0, 9);
  $('v-room').value = digits.replace(/(\d{3})(?=\d)/g, '$1 ');
});
$('v-room').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('v-start').click(); });

function renderRecent() {
  const list = recent();
  $('recent-wrap').hidden = !list.length;
  $('v-recent').replaceChildren(...list.map((r) => Object.assign(document.createElement('option'), { value: r.url })));
  $('recent-list').replaceChildren(...list.map((r) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.className = 'ghost';
    b.textContent = r.url.replace(/^http:\/\//, '').replace(/\/$/, '');
    b.onclick = () => { $('v-url').value = r.url; $('v-room').focus(); };
    li.append(b);
    return li;
  }), document.createElement('li'));
  const clear = document.createElement('button');
  clear.className = 'link small'; clear.textContent = 'Clear';
  clear.onclick = () => { forget(); renderRecent(); };
  $('recent-list').lastChild.append(clear);
}
renderRecent();

$('h-start').onclick = () => run(() => startHost(api, cfg, { source: $('h-source').value, lan: $('h-lan').checked, inject: $('h-inject').checked }));
$('v-start').onclick = () => run(() => startViewer(api, cfg, { url: $('v-url').value.trim(), room: $('v-room').value }));

// ---------- presets (command line and bench) ----------
const p = cfg.preset;
if (cfg.bench) window.__bench = { ready: false, error: null };
if (p?.role === 'host') run(() => startHost(api, cfg, p));
else if (p?.role === 'viewer') run(() => startViewer(api, cfg, p));
else show('home');
