// Past sessions, kept only on this computer, so people can see who connected and when.
const KEY = 'nearhand.history';
const MAX = 20;

export function history() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.at === 'number').slice(0, MAX) : [];
  } catch { return []; }
}
export function record(entry) {
  localStorage.setItem(KEY, JSON.stringify([{ ...entry, at: Date.now() }, ...history()].slice(0, MAX)));
}
export function clearHistory() { localStorage.removeItem(KEY); }
