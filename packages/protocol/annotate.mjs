// Drawing on the other side's screen. A viewer may send pen strokes and a laser pointer;
// this is the strict check every message passes before the host draws anything.

export const INK_COLORS = Object.freeze(['#ff4d5e', '#ffb547', '#3fb984', '#5b8cff', '#ffffff']);
export const MAX_POINTS = 64; // points per message

const unit = (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

/** Returns a clean copy of an ink message, or null if anything about it is off. */
export function cleanInk(m) {
  if (!m || typeof m !== 'object') return null;
  if (m.kind === 'clear') return { kind: 'clear' };
  if (m.kind !== 'pen' && m.kind !== 'pointer') return null;
  if (!Array.isArray(m.pts) || m.pts.length === 0 || m.pts.length > MAX_POINTS) return null;
  const pts = [];
  for (const p of m.pts) {
    if (!Array.isArray(p) || p.length !== 2 || !unit(p[0]) || !unit(p[1])) return null;
    pts.push([Math.round(p[0] * 1e4) / 1e4, Math.round(p[1] * 1e4) / 1e4]);
  }
  if (m.kind === 'pointer') return { kind: 'pointer', pts: [pts[pts.length - 1]] };
  if (!Number.isSafeInteger(m.id) || m.id < 0) return null;
  return { kind: 'pen', id: m.id, color: INK_COLORS.includes(m.color) ? m.color : INK_COLORS[0], pts };
}

/** Special key combinations the viewer can send from a menu, as [modifier codes, key code]. */
export const COMBOS = Object.freeze({
  'app-switcher': [['MetaLeft'], 'Tab'],
  spotlight: [['MetaLeft'], 'Space'],
  'mission-control': [['ControlLeft'], 'ArrowUp'],
  escape: [[], 'Escape'],
  'lock-screen': [['ControlLeft', 'MetaLeft'], 'KeyQ'],
});
