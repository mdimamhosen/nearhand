// Draws annotation strokes and the laser pointer, and fades them out.
// Used by the viewer (its own echo), the host's test pattern and the host's screen overlay.
const HOLD = 2600, FADE = 900, POINTER_HOLD = 900, POINTER_FADE = 300;

export function createInk() {
  const strokes = new Map(); // id -> { color, pts, last }
  let pointer = null; // { x, y, at }
  return {
    add(m, now = performance.now()) {
      if (m.kind === 'clear') { strokes.clear(); pointer = null; return; }
      if (m.kind === 'pointer') { pointer = { x: m.pts[0][0], y: m.pts[0][1], at: now }; return; }
      let s = strokes.get(m.id);
      if (!s) {
        if (strokes.size >= 200) strokes.delete(strokes.keys().next().value);
        s = { color: m.color, pts: [], last: now };
        strokes.set(m.id, s);
      }
      if (s.pts.length < 5000) s.pts.push(...m.pts);
      s.last = now;
    },
    busy(now = performance.now()) { return strokes.size > 0 || (!!pointer && now - pointer.at < POINTER_HOLD + POINTER_FADE); },
    count: () => strokes.size,
    /** Draws into the rectangle (x, y, w, h) of a 2D context. */
    draw(g, x, y, w, h, now = performance.now()) {
      const k = Math.max(1, w / 1100);
      for (const [id, s] of strokes) {
        const age = now - s.last;
        if (age > HOLD + FADE) { strokes.delete(id); continue; }
        g.save();
        g.globalAlpha = age < HOLD ? 1 : 1 - (age - HOLD) / FADE;
        g.strokeStyle = s.color; g.lineWidth = 4.5 * k; g.lineCap = 'round'; g.lineJoin = 'round';
        g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = 5 * k;
        g.beginPath();
        s.pts.forEach(([px, py], i) => (i ? g.lineTo(x + px * w, y + py * h) : g.moveTo(x + px * w, y + py * h)));
        if (s.pts.length === 1) g.lineTo(x + s.pts[0][0] * w + 0.5, y + s.pts[0][1] * h);
        g.stroke();
        g.restore();
      }
      if (!pointer) return;
      const age = now - pointer.at;
      if (age > POINTER_HOLD + POINTER_FADE) { pointer = null; return; }
      const cx = x + pointer.x * w, cy = y + pointer.y * h, r = 9 * k;
      g.save();
      g.globalAlpha = age < POINTER_HOLD ? 1 : 1 - (age - POINTER_HOLD) / POINTER_FADE;
      const glow = g.createRadialGradient(cx, cy, 0, cx, cy, r * 3.2);
      glow.addColorStop(0, 'rgba(255,60,80,.6)'); glow.addColorStop(1, 'rgba(255,60,80,0)');
      g.fillStyle = glow; g.beginPath(); g.arc(cx, cy, r * 3.2, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#ff3c50'; g.strokeStyle = '#fff'; g.lineWidth = 2.2 * k;
      g.beginPath(); g.arc(cx, cy, r, 0, Math.PI * 2); g.fill(); g.stroke();
      g.restore();
    },
  };
}
