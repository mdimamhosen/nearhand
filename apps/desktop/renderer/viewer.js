// The controlling side: show the remote screen, send input, chat, files, measure.
import { encodeButton, encodeKey, encodeMove, encodeProbe, encodeWheel, mapToVideo, modsOf } from '/protocol/index.mjs';
import { $, show, text, sleep, clock } from './ui.js';
import { RTC_CONFIG, preferH264, inboundStats } from './rtc.js';
import { createTools } from './tools.js';
import { remember } from './recent.js';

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
  let perms = { control: false, clipboard: false, files: false }, mode = 'smooth', fit = 'contain', hideTimer = 0;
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
      perms = { control: !!m.perms.control, clipboard: !!m.perms.clipboard, files: !!m.perms.files };
      text('v-perms', perms.control ? 'You have control' : 'View only');
      shell.dataset.control = perms.control ? 'yes' : 'no';
      $('v-clip').disabled = !perms.clipboard;
      $('v-panel-files').classList.toggle('disabled', !perms.files);
    }
  }

  // ---------- input ----------
  const sendReliable = (b) => { if (b && input?.readyState === 'open' && perms.control) input.send(b); };
  const at = (e, clamp = false) => mapToVideo(e.clientX, e.clientY, video.getBoundingClientRect(), video.videoWidth, video.videoHeight, clamp);
  stage.addEventListener('pointermove', (e) => {
    poke();
    if (move?.readyState !== 'open' || !perms.control) return;
    for (const ev of e.getCoalescedEvents?.() ?? [e]) { const p = at(ev); if (p) move.send(encodeMove(p.x, p.y)); }
  });
  stage.addEventListener('pointerdown', (e) => {
    stage.focus(); stage.setPointerCapture(e.pointerId); e.preventDefault();
    const p = at(e); if (p) sendReliable(encodeButton(e.button, true, p.x, p.y));
  });
  stage.addEventListener('pointerup', (e) => { const p = at(e, true); if (p) sendReliable(encodeButton(e.button, false, p.x, p.y)); });
  stage.addEventListener('contextmenu', (e) => e.preventDefault());
  stage.addEventListener('wheel', (e) => {
    e.preventDefault();
    const k = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 400 : 1;
    sendReliable(encodeWheel(e.deltaX * k, e.deltaY * k));
  }, { passive: false });
  const key = (down) => (e) => {
    if (down && (e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyF') { e.preventDefault(); toggleFullscreen(); return; }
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
    $('v-fit').textContent = fit === 'contain' ? 'Fit' : '1:1';
  };
  $('v-clip').onclick = async () => {
    const t = await api.clipRead();
    if (t && ctl?.readyState === 'open') { ctl.send(JSON.stringify({ clip: t })); flashButton('v-clip', 'Sent'); }
  };
  $('v-stats-btn').onclick = () => $('v-stats').classList.toggle('open');
  $('v-panel-btn').onclick = () => { const open = shell.classList.toggle('panel-open'); $('v-panel-btn').setAttribute('aria-pressed', String(open)); if (open) tools.readUnread(); };
  $('v-end').onclick = () => end('You ended the session.');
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
