// Two laptops in the dark. Scrolling moves one camera between them while their screens show the real app.
// Native scroll is never hijacked: only the scene is smoothed.
import * as T from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';

const loader = document.getElementById('loader');
const open = () => loader.classList.add('done');
setTimeout(open, 6000); // the page must open even if 3D is slow or fails

const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
const portrait = () => innerWidth / innerHeight < 0.9;

/* One key per <section>. cam/look: camera; fh/fv: how much the camera focuses the host / viewer screen;
   link: strength of the direct connection; host/viewer: what each screen shows. m: phone overrides. */
const KEYS = [
  { cam: [-2.6, 1.7, 11.2], look: [-4.0, 0.3, 0], fh: 0, fv: 0, link: 0, host: 'host-code', viewer: 'home', m: { cam: [0, 2.4, 15.5], look: [0, -1.6, 0] } },
  { cam: [-1.6, 1.3, 7.2], look: [-0.9, 0.7, 0], fh: 0.55, fv: 0, link: 0.18, code: 1, host: 'host-code', viewer: 'home', m: { cam: [0, 2.2, 14], look: [0, -1.2, 0], fh: 0 } },
  { cam: [-1.6, 1.3, 7.2], look: [-0.9, 0.7, 0], fh: 1, fv: 0, link: 0.18, host: 'host-allow', viewer: 'home', m: { fh: 0.75 } },
  { cam: [-1.0, 2.9, 10.4], look: [-2.4, 0.35, 0], fh: 0, fv: 0, link: 1, host: 'host-session', viewer: 'viewer', m: { cam: [0, 3.2, 15], look: [0, -1.3, 0] } },
  { cam: [1.6, 1.3, 7.2], look: [0.9, 0.7, 0], fh: 0, fv: 1, link: 1, host: 'host-session', viewer: 'viewer-draw', m: { fv: 0.75 } },
  { cam: [-0.4, 3.6, 11.5], look: [0.4, 0.2, 0], fh: 0, fv: 0, link: 1, host: 'host-session', viewer: 'viewer-panel', m: { cam: [0, 3.6, 17], look: [0, -1.4, 0] } },
];

const r = new T.WebGLRenderer({ canvas: document.getElementById('c'), antialias: true, alpha: false, powerPreference: 'high-performance' });
r.setClearColor('#07090f');
r.toneMapping = T.ACESFilmicToneMapping;
r.toneMappingExposure = 1.0;
const scene = new T.Scene();
scene.fog = new T.Fog('#07090f', 12, 30);
const cam = new T.PerspectiveCamera(32, 1, 0.1, 80);
scene.environment = new T.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.35;
const key = new T.DirectionalLight(0xc8d4ff, 1.4); key.position.set(-4, 6, 5); scene.add(key);
const rim = new T.DirectionalLight(0x8a6bff, 1.8); rim.position.set(5, 2, -6); scene.add(rim);

// floor: a soft dotted grid that fades into the dark
{
  const c = document.createElement('canvas'); c.width = c.height = 512;
  const g = c.getContext('2d'); g.fillStyle = '#07090f'; g.fillRect(0, 0, 512, 512); g.fillStyle = '#2a3350';
  for (let y = 16; y < 512; y += 32) for (let x = 16; x < 512; x += 32) { g.beginPath(); g.arc(x, y, 1.6, 0, 7); g.fill(); }
  const tex = new T.CanvasTexture(c); tex.wrapS = tex.wrapT = T.RepeatWrapping; tex.repeat.set(14, 14); tex.colorSpace = T.SRGBColorSpace;
  const floor = new T.Mesh(new T.PlaneGeometry(60, 60), new T.MeshBasicMaterial({ map: tex }));
  floor.rotation.x = -Math.PI / 2; floor.position.y = -0.62; scene.add(floor);
}

// ---------- laptops ----------
const SW = 2.04, SH = 1.36; // screen size, 3:2 like the screenshots
const aluminium = new T.MeshPhysicalMaterial({ color: '#2a2f3c', metalness: 0.85, roughness: 0.32, clearcoat: 0.4 });
const bezel = new T.MeshStandardMaterial({ color: '#05060a', roughness: 0.4 });
const keysMat = new T.MeshStandardMaterial({ color: '#141824', roughness: 0.7 });
function laptop(sign) {
  const root = new T.Group();
  const base = new T.Mesh(new RoundedBoxGeometry(2.4, 0.09, 1.62, 4, 0.04), aluminium); base.position.set(0, -0.56, 0.62); root.add(base);
  const deck = new T.Mesh(new T.PlaneGeometry(2.04, 0.78), keysMat); deck.rotation.x = -Math.PI / 2; deck.position.set(0, -0.512, 0.42); root.add(deck);
  const pad = new T.Mesh(new T.PlaneGeometry(0.8, 0.46), new T.MeshStandardMaterial({ color: '#1d2230', roughness: 0.5 })); pad.rotation.x = -Math.PI / 2; pad.position.set(0, -0.511, 1.12); root.add(pad);
  const lid = new T.Group(); lid.position.set(0, -0.52, -0.16); root.add(lid);
  const shell = new T.Mesh(new RoundedBoxGeometry(2.4, 1.62, 0.07, 4, 0.04), aluminium); shell.position.set(0, 0.81, -0.02); lid.add(shell);
  const glass = new T.Mesh(new T.PlaneGeometry(2.3, 1.52), bezel); glass.position.set(0, 0.81, 0.016); lid.add(glass);
  const screen = new T.Mesh(new T.PlaneGeometry(SW, SH), new T.MeshBasicMaterial({ color: '#0b0e16', toneMapped: false })); screen.position.set(0, 0.83, 0.018); lid.add(screen);
  const glow = new T.Mesh(new T.PlaneGeometry(SW * 1.6, SH * 1.9), new T.MeshBasicMaterial({ color: sign < 0 ? '#5b8cff' : '#7c5cff', transparent: true, opacity: 0.07, depthWrite: false, blending: T.AdditiveBlending })); glow.position.set(0, 0.83, 0.01); lid.add(glow);
  lid.rotation.x = -0.18;
  root.position.set(sign * 2.15, 0, 0);
  root.rotation.y = -sign * 0.42;
  scene.add(root);
  return { root, lid, screen };
}
const host = laptop(-1), viewer = laptop(1);

// ---------- textures: the real screenshots ----------
const NAMES = ['host-code', 'host-allow', 'host-session', 'home', 'viewer', 'viewer-draw', 'viewer-panel'];
const tex = {};
const tl = new T.TextureLoader();
let loaded = 0;
const setLoad = () => { document.getElementById('loadtxt').textContent = `Loading the screens… ${loaded}/${NAMES.length}`; if (loaded === NAMES.length) open(); };
for (const n of NAMES) {
  tl.load(`media/${n}.png`, (t) => {
    t.colorSpace = T.SRGBColorSpace; t.anisotropy = Math.min(8, r.capabilities.getMaxAnisotropy());
    // crop to 3:2 from the top, so taller screenshots still fill the screen
    const img = t.image, want = img.width / 1.5;
    if (img.height > want + 2) { t.repeat.set(1, want / img.height); t.offset.set(0, 1 - want / img.height); }
    tex[n] = t; loaded++; setLoad();
  }, undefined, () => { loaded++; setLoad(); });
}
const show = (lap, name) => { const t = tex[name]; if (t && lap.screen.material.map !== t) { lap.screen.material.map = t; lap.screen.material.color.set('#ffffff'); lap.screen.material.needsUpdate = true; } };

// ---------- the link: light flowing from one screen to the other ----------
const screenPoint = (lap, out = new T.Vector3()) => lap.screen.getWorldPosition(out);
const N = 220;
const pts = new Float32Array(N * 3), seeds = Float32Array.from({ length: N }, (_, i) => (i * 0.61803) % 1);
const pg = new T.BufferGeometry(); pg.setAttribute('position', new T.BufferAttribute(pts, 3));
const dotTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d'); const q = g.createRadialGradient(32, 32, 0, 32, 32, 32); q.addColorStop(0, '#fff'); q.addColorStop(0.25, '#b9c8ff'); q.addColorStop(1, '#5b8cff00'); g.fillStyle = q; g.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c); })();
const pm = new T.PointsMaterial({ size: 0.11, map: dotTex, transparent: true, depthWrite: false, blending: T.AdditiveBlending, color: '#9fb4ff', opacity: 0 });
scene.add(new T.Points(pg, pm));
const lineGeo = new T.BufferGeometry().setFromPoints(Array.from({ length: 64 }, () => new T.Vector3()));
const lineMat = new T.LineBasicMaterial({ color: '#7c8cff', transparent: true, opacity: 0, blending: T.AdditiveBlending });
scene.add(new T.Line(lineGeo, lineMat));

// the one-time code, flying across
const codeTex = (() => { const c = document.createElement('canvas'); c.width = 1024; c.height = 200; const g = c.getContext('2d'); g.font = '800 128px -apple-system, "SF Pro Display", "Segoe UI", sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.shadowColor = '#5b8cff'; g.shadowBlur = 30; g.fillStyle = '#fff'; g.fillText('482 913 657', 512, 104); const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; return t; })();
const code = new T.Sprite(new T.SpriteMaterial({ map: codeTex, transparent: true, opacity: 0, depthWrite: false }));
code.scale.set(1.3, 0.254, 1); scene.add(code);

// ---------- scroll to state ----------
const secs = [...document.querySelectorAll('main section')], caps = secs.map((s) => s.firstElementChild);
const lerp = T.MathUtils.lerp, V = (a) => new T.Vector3(...a);
const keyAt = (i) => (portrait() ? { ...KEYS[i], ...KEYS[i].m } : KEYS[i]);
function progress() {
  const y = scrollY; let p = 0;
  for (let i = 0; i < secs.length - 1; i++) { const a = secs[i].offsetTop, h = secs[i].offsetHeight; if (y >= a) p = i + T.MathUtils.smootherstep(T.MathUtils.clamp((y - a) / h, 0, 1), 0.38, 1); }
  return p;
}
function size() {
  r.setPixelRatio(Math.min(devicePixelRatio, innerWidth < 760 ? 1.5 : 2));
  r.setSize(innerWidth, innerHeight, false);
  cam.aspect = innerWidth / innerHeight;
  cam.updateProjectionMatrix();
}
addEventListener('resize', size); size();
let mx = 0, my = 0;
addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { mx = e.clientX / innerWidth - 0.5; my = e.clientY / innerHeight - 0.5; } });

const sp = new T.Vector3(), nrm = new T.Vector3(), q = new T.Quaternion();
function focusPose(lap, dist) {
  screenPoint(lap, sp);
  lap.screen.getWorldQuaternion(q); nrm.set(0, 0, 1).applyQuaternion(q);
  return { pos: sp.clone().addScaledVector(nrm, dist), look: sp.clone() };
}
const curve = new T.QuadraticBezierCurve3(new T.Vector3(), new T.Vector3(), new T.Vector3());
let cur = null, last = performance.now();
const camPos = new T.Vector3(), camLook = new T.Vector3();

function frame(now) {
  requestAnimationFrame(frame);
  if (document.hidden) return;
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  const goal = progress();
  cur = cur == null || still ? goal : cur + (goal - cur) * (1 - Math.exp(-dt * 6));
  const i = Math.min(KEYS.length - 2, Math.floor(cur)), t = cur - i, a = keyAt(i), b = keyAt(i + 1);
  const k = (n) => lerp(a[n] ?? 0, b[n] ?? 0, t);

  // screens switch content halfway between chapters
  const near = t < 0.5 ? a : b;
  show(host, near.host); show(viewer, near.viewer);

  // camera: blend the chapter pose with close-ups of either screen
  camPos.copy(V(a.cam)).lerp(V(b.cam), t);
  camLook.copy(V(a.look)).lerp(V(b.look), t);
  const d = portrait() ? 5.6 : 3.7;
  const fh = k('fh'), fv = k('fv');
  if (fh > 0) { const f = focusPose(host, d); camPos.lerp(f.pos, fh); camLook.lerp(f.look, fh); }
  if (fv > 0) { const f = focusPose(viewer, d); camPos.lerp(f.pos, fv); camLook.lerp(f.look, fv); }
  if (portrait() && (fh > 0 || fv > 0)) camLook.y -= 1.1 * Math.max(fh, fv);
  if (!portrait()) { const sx = 0.85 * fh - 1.1 * fv; camPos.x += sx; camLook.x += sx; } // keep the screen clear of the caption
  const drift = still ? 0 : 1;
  cam.position.set(camPos.x + mx * 0.35 * drift, camPos.y - my * 0.2 * drift, camPos.z);
  cam.lookAt(camLook);

  // gentle idle motion of the laptops
  const tt = now / 1000;
  host.root.position.y = still ? 0 : Math.sin(tt * 0.8) * 0.03;
  viewer.root.position.y = still ? 0 : Math.sin(tt * 0.8 + 1.4) * 0.03;

  // the link
  const L = k('link');
  const p0 = screenPoint(host, new T.Vector3()), p2 = screenPoint(viewer, new T.Vector3());
  curve.v0.copy(p0); curve.v2.copy(p2); curve.v1.set((p0.x + p2.x) / 2, Math.max(p0.y, p2.y) + 1.5, (p0.z + p2.z) / 2 + 0.6);
  lineGeo.setFromPoints(curve.getPoints(63)); lineMat.opacity = 0.18 + L * 0.3;
  if (L < 0.5) lineMat.opacity *= 0.6;
  for (let n = 0; n < N; n++) {
    const u = (seeds[n] + tt * (0.12 + 0.05 * seeds[(n * 7) % N])) % 1;
    const p = curve.getPoint(u); const w = 0.06 * Math.sin(n * 12.9 + tt * 2);
    pts[n * 3] = p.x + w; pts[n * 3 + 1] = p.y + w * 0.6; pts[n * 3 + 2] = p.z - w;
  }
  pg.attributes.position.needsUpdate = true;
  pm.opacity = Math.pow(L, 1.5) * 0.95;

  // the code flies from host to viewer during chapter 1
  const cu = T.MathUtils.clamp((cur - 0.35) / 1.1, 0, 1);
  code.material.opacity = cu > 0 && cu < 1 ? Math.sin(Math.PI * cu) : 0;
  code.position.copy(curve.getPoint(0.15 + cu * 0.7)).add(new T.Vector3(0, 0.35, 0));

  r.render(scene, cam);

  caps.forEach((c, n) => {
    const qd = Math.abs(cur - n), o = n === 0 && cur < 0.01 ? 1 : T.MathUtils.clamp(1 - qd * 3, 0, 1);
    c.style.setProperty('--o', o);
    c.style.setProperty('--y', still ? '0px' : `${(n - cur) * 60}px`);
    c.style.visibility = o ? 'visible' : 'hidden';
  });
}
requestAnimationFrame(frame);
