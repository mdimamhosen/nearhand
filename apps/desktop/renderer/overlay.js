// A transparent, click-through window over the shared screen that shows what the viewer draws.
import { createInk } from './ink.js';

const canvas = document.getElementById('ink');
const g = canvas.getContext('2d');
const ink = createInk();
let running = false;

function fit() {
  const r = devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * r);
  canvas.height = Math.round(innerHeight * r);
}
addEventListener('resize', fit);
fit();

function frame() {
  g.clearRect(0, 0, canvas.width, canvas.height);
  ink.draw(g, 0, 0, canvas.width, canvas.height);
  if (ink.busy()) requestAnimationFrame(frame); else { g.clearRect(0, 0, canvas.width, canvas.height); running = false; }
}

window.nearhand.onInk((m) => {
  ink.add(m);
  if (!running) { running = true; requestAnimationFrame(frame); }
});
