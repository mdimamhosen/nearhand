// The controlling side: show the remote screen, send input, chat, files, measure.
import { encodeButton, encodeKey, encodeMove, encodeProbe, encodeWheel, mapToVideo, modsOf } from '/protocol/index.mjs';
import { COMBOS, INK_COLORS } from '/protocol/annotate.mjs';
import { $, show, text, sleep, clock, toast } from './ui.js';
import { RTC_CONFIG, preferH264, inboundStats } from './rtc.js';
import { createTools } from './tools.js';
import { remember } from './recent.js';
import { createInk } from './ink.js';
import { record } from './history.js';

export async function startViewer(api, cfg, opts) {
  const t0 = performance.now();
  await api.viewerStart({ ...opts, clipboard: !cfg.bench });
  remember(opts.url);
  show('viewer');
  const video = $('video'), stage = $('stage'), shell = $('viewer');
  const pc = new RTCPeerConnection(RTC_CONFIG);
  const pending = [];
  const held = new Set();
  let move = null, input = null, ctl = null, pad = null, hostStats = null, firstFrameAt = null, statsTimer = 0, clockTimer = 0, ended = false;
  let perms = { control: false, clipboard: false, files: false, draw: true }, mode = 'smooth', fit = 'contain', hideTimer = 0;
  let tool = null, color = INK_COLORS[0], stroke = null, strokeId = 0, lastFlush = 0, lastLaser = 0, inkRunning = false, controlEver = false, askedAt = 0;
  let recorder = null, recId = 0, recChain = Promise.resolve(), recStartedAt = 0, recTimer = 0;
  const inkLocal = createInk();
  const peer = (() => { try { const h = new URL(opts.url).hostname; return h === '127.0.0.1' || h === 'localhost' ? 'this computer' : h; } catch { return 'a screen'; } })();
  const status = (s) => text('v-status', s);
  const tools = createTools({ api, prefix: 'v', me: 'You', them: 'Host', onChange: ({ unread }) => { text('v-unread', unread ? String(unread) : ''); } });

  // ---------- connection ----------
  pc.ontrack = (e) => {
    video.srcObject = e.streams[0] ?? new MediaStream([e.track]);
    try { e.receiver.jitterBufferTarget = 0; } catch { /* older engines */ }
    try { e.receiver.playoutDelayHint = 0; } catch { /* older engines */ }
    video.requestVideoFrameCallback(() => {
      firstFrameAt = performance.now();
      status(`Connected in ${Math.round(firstFrameAt - t0)} ms`);
      shell.dataset.state = 'live';
      clockTimer = setInterval(() => text('v-time', clock(performance.now() - firstFrameAt)), 1000);
      stage.focus();
    });
  };
  pc.ondatachannel = ({ channel: ch }) => {
    ch.binaryType = 'arraybuffer';
    if (ch.label === 'move') move = ch;
    else if (ch.label === 'input') input = ch;
    else if (ch.label === 'files') tools.attach({ files: ch });
    else if (ch.label === 'ctl') { ctl = ch; tools.attach({ ctl: ch }); ch.onmessage = (e) => onCtl(e.data); }
  };
  pc.onicecandidate = (e) => { if (e.candidate) api.signal({ t: 'ice', candidate: e.candidate.toJSON() }); };
  pc.oniceconnectionstatechange = () => {
    const s = pc.iceConnectionState;
    if (s === 'disconnected' || s === 'failed') { shell.dataset.state = 'trouble'; status('Network trouble. Reconnecting…'); }
    else if ((s === 'connected' || s === 'completed') && firstFrameAt) { shell.dataset.state = 'live'; status('Connected'); }
  };

  api.onSignal(async (m) => {
    if (m.t === 'offer') {
      await pc.setRemoteDescription({ type: 'offer', sdp: m.sdp });
      for (const tr of pc.getTransceivers()) preferH264(tr);
      await pc.setLocalDescription(await pc.createAnswer());
      await api.signal({ t: 'answer', sdp: pc.localDescription.sdp });
      while (pending.length) pc.addIceCandidate(pending.shift()).catch(() => {});
    } else if (m.t === 'ice' && m.candidate) {
      if (pc.remoteDescription) pc.addIceCandidate(m.candidate).catch(() => {}); else pending.push(m.candidate);
    } else if (m.t === 'deny') end('The other side declined.');
    else if (m.sys === 'left') end('The other side ended the session.');
  });
  api.onSignalState(({ state, detail }) => {
    if (state === 'offline' && !ended) status(firstFrameAt ? 'Signalling link lost; the picture keeps running. Reconnecting…' : 'Lost the connection. Retrying…');
    if (state === 'online' && firstFrameAt && !ended) status('Connected');
    if (state === 'gone' && !firstFrameAt) end(detail);
  });
  status('Waiting for the other side to allow…');
  shell.dataset.state = 'waiting';

  function onCtl(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (tools.handle(m)) return;
    if (m.pad) pad = m.pad;
    if (m.stats) hostStats = m.stats;
    if (m.perms) {
      const had = perms.control;
      perms = { control: !!m.perms.control, clipboard: !!m.perms.clipboard, files: !!m.perms.files, draw: m.perms.draw !== false };
      text('v-perms', perms.control ? 'You have control' : 'View only · Ask for control');
      shell.dataset.control = perms.control ? 'yes' : 'no';
      $('v-clip').disabled = !perms.clipboard;
      $('v-panel-files').classList.toggle('disabled', !perms.files);
      $('v-draw').disabled = $('v-laser').disabled = !perms.draw;
      for (const b of document.querySelectorAll('#v-menu .combo')) b.disabled = !perms.control;
      if (!perms.draw && tool) { setTool(null); toast('The host turned off drawing on their screen.'); }
      if (perms.control && !had && firstFrameAt) toast('You have control now. Click the picture to start.');
      if (!perms.control && had) toast('The host took control back. You can still see the screen.');
      controlEver ||= perms.control;
    }
    if (typeof m.paused === 'boolean') { shell.dataset.paused = m.paused ? 'yes' : 'no'; }
    if (m.askAnswer === 'no') toast('The host said not now.');
    if (m.askAnswer === 'unavailable') toast('Remote control is not turned on for that computer.');
  }

  // ---------- input ----------
  const sendReliable = (b) => { if (b && input?.readyState === 'open' && perms.control) input.send(b); };
  const at = (e, clamp = false) => mapToVideo(e.clientX, e.clientY, video.getBoundingClientRect(), video.videoWidth, video.videoHeight, clamp);
  stage.addEventListener('pointermove', (e) => {
    poke();
    if (tool) return inkMove(e);
    if (move?.readyState !== 'open' || !perms.control) return;
    for (const ev of e.getCoalescedEvents?.() ?? [e]) { const p = at(ev); if (p) move.send(encodeMove(p.x, p.y)); }
  });
  stage.addEventListener('pointerdown', (e) => {
    stage.focus(); stage.setPointerCapture(e.pointerId); e.preventDefault();
    if (tool) return inkDown(e);
    const p = at(e); if (p) sendReliable(encodeButton(e.button, true, p.x, p.y));
  });
  stage.addEventListener('pointerup', (e) => { if (tool) return inkUp(); const p = at(e, true); if (p) sendReliable(encodeButton(e.button, false, p.x, p.y)); });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    sendReliable(encodeWheel(e.deltaX * k, e.deltaY * k));
  }, { passive: false });
  const key = (down) => (e) => {
    if (down && (e.metaKey || e.ctrlKey) && e.altKey && SHORTCUTS[e.code]) { e.preventDefault(); SHORTCUTS[e.code](); return; }
    if (tool && e.code === 'Escape') { e.preventDefault(); if (down) setTool(null); return; }
    const b = encodeKey(e.code, down, modsOf(e));
    if (!b) return;
    e.preventDefault();
    down ? held.add(e.code) : held.delete(e.code);
    sendReliable(b);
  };
  stage.addEventListener('keydown', key(true));
  stage.addEventListener('keyup', key(false));
  stage.addEventListener('blur', () => { for (const c of held) sendReliable(encodeKey(c, false, 0)); held.clear(); });

  // ---------- toolbar ----------
  const poke = () => { shell.classList.remove('idle'); clearTimeout(hideTimer); hideTimer = setTimeout(() => shell.classList.add('idle'), 2500); };
  shell.addEventListener('pointermove', poke);
  const toggleFullscreen = async () => { const on = await api.fullscreen(); $('v-full').setAttribute('aria-pressed', String(on)); };
  $('v-full').onclick = toggleFullscreen;
  $('v-mode').onclick = () => {
    mode = mode === 'smooth' ? 'sharp' : 'smooth';
    $('v-mode').textContent = mode === 'smooth' ? 'Smooth' : 'Sharp';
    $('v-mode').title = mode === 'smooth' ? 'Smooth: keeps motion fluid. Click for Sharp (best for text).' : 'Sharp: keeps text crisp. Click for Smooth.';
    if (ctl?.readyState === 'open') ctl.send(JSON.stringify({ mode }));
  };
  $('v-fit').onclick = () => {
    fit = fit === 'contain' ? 'actual' : 'contain';
    stage.classList.toggle('actual', fit === 'actual');
    $('v-fit').textContent = fit === 'contain' ? 'Show actual pixels (1:1)' : 'Fit to window';
    closeMenu();
  };
  $('v-clip').onclick = async () => {
    const t = await api.clipRead();
    if (t && ctl?.readyState === 'open') { ctl.send(JSON.stringify({ clip: t })); flashButton('v-clip', 'Sent'); }
  };
  $('v-stats-btn').onclick = () => { $('v-stats').classList.toggle('open'); closeMenu(); };
  $('v-panel-btn').onclick = () => { const open = shell.classList.toggle('panel-open'); $('v-panel-btn').setAttribute('aria-pressed', String(open)); if (open) tools.readUnread(); };
  $('v-end').onclick = () => end('You ended the session.');

  // ---------- more menu, keys, help ----------
  const closeMenu = () => { $('v-menu').hidden = true; $('v-more').setAttribute('aria-expanded', 'false'); };
  $('v-more').onclick = (e) => { e.stopPropagation(); const open = $('v-menu').hidden; $('v-menu').hidden = !open; $('v-more').setAttribute('aria-expanded', String(open)); };
  document.addEventListener('pointerdown', (e) => { if (!$('v-menu').hidden && !e.target.closest('#v-menu') && e.target !== $('v-more')) closeMenu(); });
  for (const b of document.querySelectorAll('#v-menu .combo')) b.onclick = () => { sendCombo(b.dataset.combo); closeMenu(); stage.focus(); };
  function sendCombo(name) {
    if (!perms.control) { toast('Ask for control first to send keys.'); return; }
    const [mods, key] = COMBOS[name];
    const bits = { ShiftLeft: 1, ControlLeft: 2, AltLeft: 4, MetaLeft: 8 };
    let m = 0;
    for (const k of mods) { m |= bits[k]; sendReliable(encodeKey(k, true, m)); }
    sendReliable(encodeKey(key, true, m));
    sendReliable(encodeKey(key, false, m));
    for (const k of [...mods].reverse()) { m &= ~bits[k]; sendReliable(encodeKey(k, false, m)); }
  }
  const openHelp = () => { closeMenu(); $('help').hidden = false; $('help-close').focus(); };
  $('v-help-btn').onclick = openHelp;
  $('help-close').onclick = () => { $('help').hidden = true; stage.focus(); };
  $('help').addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('help').hidden = true; stage.focus(); } });

  // ---------- ask for control ----------
  $('v-perms').onclick = () => {
    if (perms.control || ctl?.readyState !== 'open') return;
    if (Date.now() - askedAt < 8000) { toast('Already asked. Waiting for the host…'); return; }
    askedAt = Date.now();
    ctl.send(JSON.stringify({ ask: 'control' }));
    toast('Asked the host for control. They will see a prompt.');
  };

  // ---------- draw and laser pointer ----------
  const inkCanvas = $('v-ink'), ig = inkCanvas.getContext('2d');
  const sendInk = (m) => { if (ctl?.readyState === 'open' && perms.draw) ctl.send(JSON.stringify({ ink: m })); if (fit === 'contain') { inkLocal.add(m); kickInk(); } };
  function setTool(next) {
    tool = tool === next ? null : next;
    shell.dataset.tool = tool ?? '';
    $('v-draw').setAttribute('aria-pressed', String(tool === 'draw'));
    $('v-laser').setAttribute('aria-pressed', String(tool === 'laser'));
    $('v-palette').hidden = tool !== 'draw';
    if (tool) { closeMenu(); stage.focus(); toast(tool === 'draw' ? 'Drawing: they see your lines for a few seconds. Esc to stop.' : 'Laser pointer: move over the picture. Esc to stop.'); }
  }
  $('v-draw').onclick = () => setTool('draw');
  $('v-laser').onclick = () => setTool('laser');
  for (const b of document.querySelectorAll('#v-palette [data-color]')) b.onclick = () => {
    color = b.dataset.color;
    for (const o of document.querySelectorAll('#v-palette [data-color]')) o.setAttribute('aria-pressed', String(o === b));
    stage.focus();
  };
  $('v-ink-clear').onclick = () => { sendInk({ kind: 'clear' }); stage.focus(); };
  const pointsOf = (e) => (e.getCoalescedEvents?.() ?? [e]).map((ev) => at(ev)).filter(Boolean).map((p) => [p.x, p.y]);
  function flushStroke() {
    if (!stroke || !stroke.buf.length) return;
    while (stroke.buf.length) sendInk({ kind: 'pen', id: stroke.id, color, pts: stroke.buf.splice(0, 60) });
    lastFlush = performance.now();
  }
  function inkDown(e) {
    if (tool === 'draw' && e.button === 0) { stroke = { id: ++strokeId, buf: pointsOf(e) }; flushStroke(); }
    if (tool === 'laser') inkMove(e);
  }
  function inkMove(e) {
    const pts = pointsOf(e);
    if (!pts.length) return;
    const now = performance.now();
    if (tool === 'laser' && now - lastLaser > 30) { lastLaser = now; sendInk({ kind: 'pointer', pts: [pts[pts.length - 1]] }); }
    if (tool === 'draw' && stroke) { stroke.buf.push(...pts); if (stroke.buf.length >= 24 || now - lastFlush > 40) flushStroke(); }
  }
  function inkUp() { flushStroke(); stroke = null; }
  function contentRect() {
    const vb = video.getBoundingClientRect(), sb = stage.getBoundingClientRect();
    const vw = video.videoWidth || 16, vh = video.videoHeight || 9, k = Math.min(vb.width / vw, vb.height / vh);
    const w = vw * k, h = vh * k;
    return { x: vb.left - sb.left + (vb.width - w) / 2, y: vb.top - sb.top + (vb.height - h) / 2, w, h };
  }
  function kickInk() { if (!inkRunning) { inkRunning = true; requestAnimationFrame(inkFrame); } }
  function inkFrame() {
    const d = devicePixelRatio || 1, sb = stage.getBoundingClientRect();
    if (inkCanvas.width !== Math.round(sb.width * d) || inkCanvas.height !== Math.round(sb.height * d)) { inkCanvas.width = Math.round(sb.width * d); inkCanvas.height = Math.round(sb.height * d); }
    ig.clearRect(0, 0, inkCanvas.width, inkCanvas.height);
    const r = contentRect();
    inkLocal.draw(ig, r.x * d, r.y * d, r.w * d, r.h * d);
    if (inkLocal.busy()) requestAnimationFrame(inkFrame); else { ig.clearRect(0, 0, inkCanvas.width, inkCanvas.height); inkRunning = false; }
  }

  // ---------- screenshot ----------
  async function screenshot() {
    closeMenu();
    if (!video.videoWidth) return null;
    const c = new OffscreenCanvas(video.videoWidth, video.videoHeight);
    c.getContext('2d').drawImage(video, 0, 0);
    const blob = await c.convertToBlob({ type: 'image/png' });
    const res = await api.shotSave(new Uint8Array(await blob.arrayBuffer()));
    toast(`Screenshot saved: ${res.name}`, { label: 'Show', run: () => api.savedShow(res.id) });
    return res;
  }
  $('v-shot').onclick = () => screenshot().catch((e) => toast(String(e.message ?? e)));

  // ---------- recording (the host is always told) ----------
  async function startRecording() {
    if (recorder || !video.srcObject) return;
    const type = ['video/mp4;codecs=avc1', 'video/mp4', 'video/webm;codecs=vp9', 'video/webm'].find((t) => MediaRecorder.isTypeSupported(t));
    recId = await api.recStart(type?.startsWith('video/mp4') ? 'mp4' : 'webm');
    recorder = new MediaRecorder(video.srcObject, { mimeType: type, videoBitsPerSecond: 8_000_000 });
    recorder.ondataavailable = (e) => { if (e.data.size) { const id = recId; recChain = recChain.then(async () => api.recChunk(id, new Uint8Array(await e.data.arrayBuffer()))); } };
    recorder.start(1000);
    recStartedAt = performance.now();
    if (ctl?.readyState === 'open') ctl.send(JSON.stringify({ rec: true }));
    $('v-rec').setAttribute('aria-pressed', 'true');
    const tick = () => { $('v-rec').textContent = `● ${clock(performance.now() - recStartedAt)} Stop`; };
    tick(); recTimer = setInterval(tick, 1000);
    toast('Recording. The host can see that you are recording.');
  }
  async function stopRecording() {
    if (!recorder) return null;
    const r = recorder; recorder = null;
    clearInterval(recTimer);
    await new Promise((res) => { r.onstop = res; r.stop(); });
    await recChain;
    const out = await api.recEnd(recId);
    if (ctl?.readyState === 'open') ctl.send(JSON.stringify({ rec: false }));
    $('v-rec').setAttribute('aria-pressed', 'false'); $('v-rec').textContent = 'Record';
    if (out) toast(`Recording saved: ${out.name}`, { label: 'Show', run: () => api.savedShow(out.id) });
    return out;
  }
  $('v-rec').onclick = () => (recorder ? stopRecording() : startRecording()).catch((e) => toast(String(e.message ?? e)));

  const SHORTCUTS = {
    KeyF: () => toggleFullscreen(), KeyD: () => perms.draw && setTool('draw'), KeyL: () => perms.draw && setTool('laser'),
    KeyC: () => $('v-panel-btn').click(), KeyR: () => $('v-rec').click(), KeyS: () => $('v-shot').click(), Slash: openHelp,
  };
  $('v-again').onclick = () => location.reload();
  const flashButton = (id, label) => { const b = $(id), old = b.textContent; b.textContent = label; setTimeout(() => { b.textContent = old; }, 1200); };

  // ---------- live stats ----------
  const ms = (v) => (v == null ? '–' : `${Math.round(v)} ms`);
  statsTimer = setInterval(async () => {
    const s = await inboundStats(pc);
    if (!s) return;
    const h = hostStats;
    const q = s.rttMs == null ? 'unknown' : s.rttMs < 30 && s.fps > 45 ? 'excellent' : s.rttMs < 80 && s.fps > 25 ? 'good' : 'poor';
    $('v-quality').dataset.q = q;
    $('v-quality').title = `Connection: ${q}`;
    text('v-stats', [
      `${Math.round(s.fps)} fps`, `${s.width}×${s.height}`, s.codec.replace('video/', ''), s.path === 'relayed' ? 'relayed' : 'direct (peer to peer)',
      `round trip ${ms(s.rttMs)}`, `buffer ${ms(s.jitterBufferMs)}`, h ? `host limit: ${h.limit}` : null, 'encrypted (DTLS-SRTP)',
    ].filter(Boolean).join(' · '));
  }, 1000);

  async function end(reason) {
    if (ended) return;
    ended = true;
    clearInterval(statsTimer); clearInterval(clockTimer);
    await stopRecording().catch(() => {});
    if (firstFrameAt) record({ role: 'viewer', peer, ms: performance.now() - firstFrameAt, control: controlEver, ...tools.counts(), reason: reason ?? 'Ended' });
    setTool(null);
    for (const c of held) sendReliable(encodeKey(c, false, 0));
    held.clear();
    await api.signal({ t: 'bye' }).catch(() => {});
    pc.close();
    tools.reset();
    shell.dataset.state = 'ended';
    status(reason ?? 'Session ended.');
    text('v-ended-reason', reason ?? 'Session ended.');
    await api.stop();
  }

  // ---------- measurement (bench builds only) ----------
  if (!cfg.bench) return;
  const probeCanvas = new OffscreenCanvas(1, 1);
  const pg = probeCanvas.getContext('2d', { willReadFrequently: true });
  const isWhite = () => {
    const w = video.videoWidth, h = video.videoHeight;
    pg.drawImage(video, (pad.x + pad.w * 0.25) * w, (pad.y + pad.h * 0.25) * h, pad.w * 0.5 * w, pad.h * 0.5 * h, 0, 0, 1, 1);
    const [r, g, b] = pg.getImageData(0, 0, 1, 1).data;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b > 128;
  };
  // Probes always go on the reliable channel, even in view-only sessions, so latency can be measured.
  const sendProbe = (seq) => { if (input?.readyState === 'open') input.send(encodeProbe(seq)); };
  const probe = (seq) => new Promise((resolve) => {
    const want = seq % 2 === 1;
    const start = performance.now();
    sendProbe(seq);
    const check = () => {
      const now = performance.now();
      if (isWhite() === want) resolve(now - start);
      else if (now - start > 2000) resolve(null);
      else video.requestVideoFrameCallback(check);
    };
    video.requestVideoFrameCallback(check);
  });
  // Uses the compositor's own presentedFrames counter, so a late callback does not hide a frame.
  const countFrames = (seconds) => new Promise((resolve) => {
    let first = null;
    const tick = (now, meta) => {
      first ??= { now, n: meta.presentedFrames };
      if (now - first.now < seconds * 1000) video.requestVideoFrameCallback(tick);
      else resolve(((meta.presentedFrames - first.n) * 1000) / (now - first.now));
    };
    video.requestVideoFrameCallback(tick);
  });
  const pct = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))];

  window.__bench = {
    perms: () => perms,
    files: () => tools.log(),
    // Force input on for the input check: the host still decides whether to act on it.
    forceControl() { perms = { ...perms, control: true }; },
    async sendTestFile(bytes) {
      const data = new Uint8Array(bytes);
      for (let i = 0; i < data.length; i += 65536) crypto.getRandomValues(data.subarray(i, Math.min(i + 65536, data.length)));
      await tools.sendFile(new File([data], 'bench test file.bin'));
    },
    async framesDuring(seconds) { return countFrames(seconds); },
    iceState: () => pc.iceConnectionState,
    paused: () => shell.dataset.paused === 'yes',
    askControl: () => ctl?.readyState === 'open' && ctl.send(JSON.stringify({ ask: 'control' })),
    drawTest() { setTool('draw'); stroke = { id: ++strokeId, buf: [[0.3, 0.4], [0.4, 0.45], [0.5, 0.42], [0.6, 0.5]] }; flushStroke(); stroke = null; sendInk({ kind: 'pointer', pts: [[0.7, 0.6]] }); setTool(null); },
    screenshot: () => screenshot(),
    async recordFor(ms) { await startRecording(); await sleep(ms); return stopRecording(); },
    async run({ probes = 200, fpsSeconds = 10, warmup = 5 } = {}) {
      const deadline = performance.now() + 20_000;
      while ((!firstFrameAt || !pad || input?.readyState !== 'open') && performance.now() < deadline) await sleep(50);
      if (!firstFrameAt) throw new Error('No video arrived within 20 s');
      if (!pad) throw new Error('The host did not send its probe square');
      const connectMs = firstFrameAt - t0;
      await sleep(warmup * 1000);
      const s1 = await inboundStats(pc);
      const presentedFps = await countFrames(fpsSeconds);
      const s2 = await inboundStats(pc);
      const dt = (s2.timestamp - s1.timestamp) / 1000;
      const decoded = s2.framesDecoded - s1.framesDecoded;
      if (isWhite()) await probe(0); // make sure the square starts black
      const lat = [];
      let timeouts = 0;
      for (let i = 1; i <= probes; i++) {
        const v = await probe(i);
        v == null ? timeouts++ : lat.push(v);
        await sleep(25 + Math.random() * 45); // avoid locking to the frame clock
      }
      lat.sort((a, b) => a - b);
      const s3 = await inboundStats(pc);
      return {
        connectMs: Math.round(connectMs),
        fps: { decoded: +(decoded / dt).toFixed(1), presented: +presentedFps.toFixed(1), dropped: s2.framesDropped - s1.framesDropped },
        size: `${s3.width}x${s3.height}`,
        codec: s3.codec, decoder: s3.decoder, decodePowerEfficient: s3.powerEfficient,
        decodeMsPerFrame: decoded ? +((1000 * (s2.totalDecodeTime - s1.totalDecodeTime)) / decoded).toFixed(2) : null,
        jitterBufferMs: s3.jitterBufferMs != null ? +s3.jitterBufferMs.toFixed(1) : null,
        rttMs: s3.rttMs, path: s3.path, host: hostStats,
        latencyMs: lat.length ? { count: lat.length, timeouts, min: +lat[0].toFixed(1), median: +pct(lat, 0.5).toFixed(1), p95: +pct(lat, 0.95).toFixed(1), max: +lat[lat.length - 1].toFixed(1) } : { count: 0, timeouts },
      };
    },
  };
}
