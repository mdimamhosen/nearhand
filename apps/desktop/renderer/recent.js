// Recently used addresses, kept only on this computer. Codes are one-time, so they are never stored.
const KEY = 'nearhand.recent';
const MAX = 6;

export function recent() {
  try { const v = JSON.parse(localStorage.getItem(KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x?.url === 'string').slice(0, MAX) : []; } catch { return []; }
}
export function remember(url) {
  const list = [{ url, at: Date.now() }, ...recent().filter((r) => r.url !== url)].slice(0, MAX);
  localStorage.setItem(KEY, JSON.stringify(list));
}
export function forget() { localStorage.removeItem(KEY); }
