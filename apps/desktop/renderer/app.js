import { $, show, text } from './ui.js';
import { startHost } from './host.js';
import { startViewer } from './viewer.js';
import { recent, forget } from './recent.js';
import { history, clearHistory } from './history.js';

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

// ---------- theme ----------
const THEMES = ['system', 'dark', 'light'];
function applyTheme(t) {
  if (t === 'system') delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = t;
  $('theme').textContent = `Theme: ${t[0].toUpperCase()}${t.slice(1)}`;
}
let theme = THEMES.includes(localStorage.getItem('nearhand.theme')) ? localStorage.getItem('nearhand.theme') : 'system';
applyTheme(theme);
$('theme').onclick = () => { theme = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]; localStorage.setItem('nearhand.theme', theme); applyTheme(theme); };

// ---------- session history ----------
const ago = (t) => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(); };
const dur = (ms) => { const m = Math.round((ms ?? 0) / 60000); return m < 1 ? 'under a minute' : m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
function renderHistory() {
  const list = history();
  $('hist-wrap').hidden = !list.length;
  $('hist-list').replaceChildren(...list.slice(0, 6).map((h) => {
    const li = document.createElement('li');
    const role = Object.assign(document.createElement('span'), { className: `role ${h.role}`, textContent: h.role === 'host' ? 'Shared' : 'Viewed' });
    const what = [h.role === 'host' ? `with ${h.peer ?? 'a viewer'}` : `${h.peer ?? 'a screen'}`, dur(h.ms), h.control ? 'with control' : 'view only', h.sent || h.received ? `${h.sent ?? 0} sent, ${h.received ?? 0} received` : null].filter(Boolean).join(' · ');
    const main = Object.assign(document.createElement('span'), { textContent: what });
    const when = Object.assign(document.createElement('span'), { className: 'when', textContent: ago(h.at) });
    li.append(role, main, when);
    return li;
  }));
}
renderHistory();
$('hist-clear').onclick = () => { clearHistory(); renderHistory(); };

$('h-start').onclick = () => run(() => startHost(api, cfg, { source: $('h-source').value, lan: $('h-lan').checked, inject: $('h-inject').checked }));
$('v-start').onclick = () => run(() => startViewer(api, cfg, { url: $('v-url').value.trim(), room: $('v-room').value }));

// ---------- presets (command line and bench) ----------
const p = cfg.preset;
if (cfg.bench) window.__bench = { ready: false, error: null };
if (p?.role === 'host') run(() => startHost(api, cfg, p));
else if (p?.role === 'viewer') run(() => startViewer(api, cfg, p));
else show('home');
