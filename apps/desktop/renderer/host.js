// The shared side: capture, send video, receive input, chat and files.
import { decodeInput, MSG } from '/protocol/index.mjs';
import { withBitrate } from '/protocol/sdp.mjs';
import { cleanInk } from '/protocol/annotate.mjs';
import { $, show, text, formatCode, clock, toast } from './ui.js';
import { RTC_CONFIG, preferH264, tuneSender, outboundStats } from './rtc.js';
import { createTools } from './tools.js';
import { createInk } from './ink.js';
import { record } from './history.js';

const PAD = 96; // CSS or canvas pixels; the viewer watches this square to time input round trips
const RESTART_AFTER_MS = 2500;
const GIVE_UP_MS = 45_000;

export async function startHost(api, cfg, opts) {
  const info = await api.hostStart(opts);
  show('host');
  const synthetic = opts.source === 'synthetic';
  const received = [];
  let pc = null, stream = null, ctl = null, sender = null, statsTimer = 0, clockTimer = 0, padWhite = false, drawFrame = null;
  let perms = { control: false, clipboard: false, files: false, draw: true }, startedAt = 0, troubleSince = 0, restartTimer = 0;
  let paused = false, limitTimer = 0, limitEnd = 0, warned = false, viewerFrom = '', controlEver = false, lastInkLog = 0, inkSeen = 0, recording = false, asked = 0;
  const ink = createInk();
  const bench = cfg.bench ? (window.__bench = {
    ready: false, error: null, received: () => received.slice(), files: () => tools.log(), iceRestart: () => restartIce('bench'),
    inkSeen: () => inkSeen, recording: () => recording, asked: () => asked, activity: () => [...$('s-log').children].map((li) => li.lastChild.textContent),
    setPaused: (on) => setPaused(on),
  }) : null;
  const who = () => (!viewerFrom ? 'the viewer' : viewerFrom === '127.0.0.1' || viewerFrom === '::1' ? 'this computer' : viewerFrom);
  function logEvent(message) {
    const li = document.createElement('li');
    li.append(Object.assign(document.createElement('time'), { textContent: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) }), Object.assign(document.createElement('span'), { textContent: message }));
    $('s-log').prepend(li);
    while ($('s-log').children.length > 60) $('s-log').lastChild.remove();
  }

  const status = (s) => text('h-status', s);
  const showCode = (room) => { text('h-room', formatCode(room)); $('h-copy').onclick = () => navigator.clipboard.writeText(room).then(() => flash('h-copy', 'Copied')); };
  const flash = (id, label) => { const b = $(id), old = b.textContent; b.textContent = label; setTimeout(() => { b.textContent = old; }, 1200); };
  const setPad = (white) => { padWhite = white; if (synthetic) drawFrame?.(); else $('pad').classList.toggle('white', white); };
  showCode(info.room);
  $('pad').hidden = !cfg.bench; // the timing square is for measurements only
  text('h-addr', opts.lan ? `On other devices, connect to ${info.addresses.map((a) => `http://${a}:${info.port}`).join(' or ')}` : `This computer only · http://127.0.0.1:${info.port}`);
  $('p-control').disabled = !info.inject;
  $('p-control-row').title = info.inject ? '' : 'Turn on "Let the viewer use my mouse and keyboard" when you start sharing.';
  if (!info.inject) $('p-control').checked = false;

  const tools = createTools({ api, prefix: 'h', me: 'You', them: 'Viewer', onChange: ({ unread }) => text('h-unread', unread ? String(unread) : ''), onEvent: logEvent });

  if (!synthetic && info.screenAccess !== 'granted') {
    status('macOS has not allowed screen recording yet. Open System Settings › Privacy & Security › Screen Recording, turn on Nearhand, then restart it.');
  }
  $('h-stop').onclick = async () => { await end(); await api.stop(); location.reload(); };
  $('h-end').onclick = () => end('You ended the session.');
  $('h-deny').onclick = async () => { $('h-ask').hidden = true; await api.signal({ t: 'deny' }); status('You declined. Waiting for a viewer…'); };
  $('h-allow').onclick = () => allow().catch(fail);
  for (const k of ['control', 'clipboard', 'files', 'draw']) $(`s-${k}`).addEventListener('change', () => updatePerms());
  $('s-pause').onclick = () => setPaused(!paused);
  $('s-limit').onchange = () => setLimit(Number($('s-limit').value));
  $('s-display').onchange = () => switchDisplay($('s-display').value).catch((e) => toast(e.message));
  $('h-askctl-yes').onclick = () => { $('h-askctl').hidden = true; $('s-control').checked = true; updatePerms(); };
  $('h-askctl-no').onclick = () => { $('h-askctl').hidden = true; ctl?.readyState === 'open' && ctl.send(JSON.stringify({ askAnswer: 'no' })); logEvent('You said not now to control'); };
  api.onKilled(() => { $('s-control').checked = false; updatePerms(); status('Control stopped with the keyboard shortcut. The viewer can still see your screen.'); });
  api.onSignalState(({ state }) => { if (state === 'offline' && pc) status('Signalling link lost. The session keeps running; reconnecting in the background…'); });

  api.onSignal(async (m) => {
    if (m.sys === 'joined' && m.role === 'viewer') { viewerFrom = typeof m.from === 'string' ? m.from.slice(0, 64) : ''; return opts.autoAllow ? allow().catch(fail) : ask(); }
    if (m.sys === 'away') return pc && status('The viewer\'s connection dropped. Waiting up to a minute for it to come back…');
    if (m.sys === 'back') return pc && status('The viewer is back.');
    if (m.sys === 'left') return end(pc ? 'The viewer left.' : '');
    if (!pc) return;
    if (m.t === 'answer') { await pc.setRemoteDescription({ type: 'answer', sdp: withBitrate(m.sdp) }); flush(); }
    else if (m.t === 'ice' && m.candidate) queue(m.candidate);
    else if (m.t === 'bye') end('The viewer ended the session.');
  });

  const pending = [];
  const queue = (c) => (pc.remoteDescription ? pc.addIceCandidate(c).catch(() => {}) : pending.push(c));
  const flush = () => { while (pending.length) pc.addIceCandidate(pending.shift()).catch(() => {}); };

  function ask() {
    for (const k of ['control', 'clipboard', 'files']) $(`s-${k}`).checked = $(`p-${k}`).checked && !$(`p-${k}`).disabled;
    text('h-ask-detail', [
      $('p-control').checked && info.inject ? 'use your mouse and keyboard' : 'see your screen',
      $('p-clipboard').checked ? 'share the clipboard' : null,
      $('p-files').checked ? 'send and receive files' : null,
    ].filter(Boolean).join(', '));
    text('h-ask-from', `Connecting from ${who()}${viewerFrom && who() !== 'this computer' ? ' on your network' : ''}. Only allow it if you know who this is.`);
    $('h-ask').hidden = false;
    $('h-allow').focus();
    status('Someone is asking to connect.');
    if (!document.hasFocus()) new Notification('Nearhand', { body: 'Someone is asking to connect to this computer.', silent: false });
  }

  function fail(e) { status(e?.message ?? String(e)); if (bench) bench.error = e?.message ?? String(e); end(); }

  async function allow() {
    $('h-ask').hidden = true;
    const wanted = opts.autoAllow ? { control: false, clipboard: false, files: true, draw: true } : { control: $('p-control').checked, clipboard: $('p-clipboard').checked, files: $('p-files').checked, draw: $('s-draw').checked };
    const granted = await api.allow(wanted);
    perms = granted.perms;
    if (granted.room) showCode(granted.room);
    for (const k of ['control', 'clipboard', 'files', 'draw']) $(`s-${k}`).checked = perms[k];
    controlEver = perms.control;
    $('s-log').replaceChildren();
    logEvent(`You allowed ${who()} to connect (${perms.control ? 'with control' : 'view only'})`);
    $('s-control').disabled = !info.inject;
    tools.set({ clipboard: perms.clipboard });
    stream = synthetic ? testPattern() : await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: false });
    const track = stream.getVideoTracks()[0];
    track.contentHint = 'motion';
    track.onended = () => end('Screen capture stopped.');
    pc = new RTCPeerConnection(RTC_CONFIG);
    const tr = pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
    sender = tr.sender;
    preferH264(tr);
    const move = pc.createDataChannel('move', { ordered: false, maxRetransmits: 0 });
    const input = pc.createDataChannel('input', { ordered: true });
    ctl = pc.createDataChannel('ctl', { ordered: true });
    const files = pc.createDataChannel('files', { ordered: true });
    tools.attach({ ctl, files });
    for (const ch of [move, input]) { ch.binaryType = 'arraybuffer'; ch.onmessage = (e) => onInput(e.data); }
    ctl.onopen = () => { sendPad(); sendPerms(); };
    ctl.onmessage = (e) => onCtl(e.data);
    pc.onicecandidate = (e) => { if (e.candidate) api.signal({ t: 'ice', candidate: e.candidate.toJSON() }); };
    pc.oniceconnectionstatechange = watchConnection;
    await pc.setLocalDescription(await pc.createOffer());
    await api.signal({ t: 'offer', sdp: pc.localDescription.sdp });
    await tuneSender(sender, 'smooth');
    statsTimer = setInterval(async () => {
      if (ctl?.readyState !== 'open') return;
      const s = await outboundStats(pc);
      if (s) ctl.send(JSON.stringify({ stats: s }));
    }, 1000);
    startedAt = Date.now();
    clockTimer = setInterval(() => text('s-time', clock(Date.now() - startedAt)), 1000);
    $('controlled').hidden = false;
    $('h-session').hidden = false;
    $('h-waiting').hidden = true;
    describe(granted.reason);
    status('Connected.');
    listDisplays().catch(() => {});
  }

  // Pause: the viewer sees a notice instead of your screen, and the session stays connected.
  function setPaused(on) {
    if (!pc || paused === on) return;
    paused = on;
    const track = stream?.getVideoTracks()[0];
    if (track) track.enabled = !on;
    $('s-pause').setAttribute('aria-pressed', String(on));
    $('s-pause').textContent = on ? 'Resume screen' : 'Pause screen';
    $('controlled').classList.toggle('paused', on);
    if (ctl?.readyState === 'open') ctl.send(JSON.stringify({ paused: on }));
    logEvent(on ? 'You paused the screen' : 'You resumed the screen');
    describe();
  }

  // Time limit: the session ends by itself, with a warning a minute before.
  function setLimit(minutes) {
    clearInterval(limitTimer); limitTimer = 0; warned = false;
    if (!minutes || !pc) { limitEnd = 0; text('s-limit-left', ''); return; }
    limitEnd = Date.now() + minutes * 60_000;
    logEvent(`The session will end by itself in ${minutes} minutes`);
    const tick = () => {
      const left = limitEnd - Date.now();
      if (left <= 0) return end('The time limit was reached.');
      text('s-limit-left', `${clock(left)} left`);
      if (left < 60_000 && !warned) {
        warned = true;
        toast('The session ends in one minute.');
        if (ctl?.readyState === 'open') ctl.send(JSON.stringify({ chat: 'Note from Nearhand: this session ends in one minute (time limit set by the host).' }));
      }
    };
    tick();
    limitTimer = setInterval(tick, 1000);
  }

  async function listDisplays() {
    if (opts.source !== 'screen') return;
    const list = await api.hostDisplays();
    $('s-display-row').hidden = list.length < 2;
    $('s-display').replaceChildren(...list.map((d) => Object.assign(document.createElement('option'), { value: String(d.id), textContent: d.label, selected: d.current })));
  }
  async function switchDisplay(id) {
    if (!pc || !(await api.hostDisplay(Number(id)))) return;
    const next = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 60, max: 60 } }, audio: false });
    const track = next.getVideoTracks()[0];
    track.contentHint = stream?.getVideoTracks()[0]?.contentHint || 'motion';
    track.enabled = !paused;
    track.onended = () => end('Screen capture stopped.');
    await sender.replaceTrack(track);
    stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = next;
    sendPad();
    logEvent(`You switched to ${$('s-display').selectedOptions[0]?.textContent ?? 'another screen'}`);
  }

  // Network trouble: try an ICE restart (new network path) instead of dropping the session.
  function watchConnection() {
    const s = pc?.iceConnectionState;
    if (!s) return;
    if (s === 'connected' || s === 'completed') { troubleSince = 0; clearTimeout(restartTimer); text('s-net', 'Connected'); $('h-session').dataset.net = 'ok'; return; }
    if (s === 'disconnected' || s === 'failed') {
      troubleSince ||= Date.now();
      text('s-net', 'Reconnecting…'); $('h-session').dataset.net = 'bad';
      clearTimeout(restartTimer);
      restartTimer = setTimeout(() => {
        if (!pc) return;
        if (Date.now() - troubleSince > GIVE_UP_MS) return end('The connection could not be restored.');
        restartIce('network');
      }, s === 'failed' ? 0 : RESTART_AFTER_MS);
    }
  }
  async function restartIce(reason) {
    if (!pc) return false;
    await pc.setLocalDescription(await pc.createOffer({ iceRestart: true }));
    await api.signal({ t: 'offer', sdp: pc.localDescription.sdp, restart: reason });
    if (reason === 'network') restartTimer = setTimeout(watchConnection, 8000);
    return true;
  }

  async function updatePerms() {
    if (!pc) return;
    const res = await api.setPerms({ control: $('s-control').checked, clipboard: $('s-clipboard').checked, files: $('s-files').checked, draw: $('s-draw').checked });
    if (!res) return;
    const names = { control: 'mouse and keyboard', clipboard: 'clipboard', files: 'files', draw: 'drawing on your screen' };
    for (const k of Object.keys(names)) if (res.perms[k] !== perms[k]) logEvent(`${res.perms[k] ? 'Turned on' : 'Turned off'}: ${names[k]}`);
    perms = res.perms;
    controlEver ||= perms.control;
    $('s-draw').checked = perms.draw;
    if (!perms.draw) ink.add({ kind: 'clear' });
    $('s-control').checked = perms.control;
    tools.set({ clipboard: perms.clipboard });
    describe(res.reason);
    sendPerms();
  }
  function describe(reason) {
    const what = paused ? 'paused (the viewer sees a pause notice)' : perms.control ? `controlled. Press ${cfg.stopShortcut.replace('CommandOrControl', cfg.platform === 'darwin' ? '⌘' : 'Ctrl').replace('Shift', '⇧').replace('Escape', 'Esc').replaceAll('+', '')} to take control back` : 'shared (view only)';
    text('controlled-ctl', what);
    if (reason !== undefined) text('s-reason', reason ?? '');
  }
  const sendPerms = () => { if (ctl?.readyState === 'open') ctl.send(JSON.stringify({ perms })); };

  async function onCtl(raw) {
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (tools.handle(m)) return;
    if (m.ink) {
      const c = cleanInk(m.ink);
      if (!c || !perms.draw) return;
      inkSeen++;
      if (synthetic) ink.add(c); else api.overlayInk(c);
      if (c.kind !== 'clear' && Date.now() - lastInkLog > 15_000) { lastInkLog = Date.now(); logEvent(c.kind === 'pointer' ? 'The viewer is pointing at your screen' : 'The viewer is drawing on your screen'); }
      return;
    }
    if (typeof m.rec === 'boolean') {
      recording = m.rec;
      $('s-rec').hidden = !m.rec;
      logEvent(m.rec ? 'The viewer started recording' : 'The viewer stopped recording');
      if (m.rec) toast('The viewer started recording this session.');
      return;
    }
    if (m.ask === 'control') {
      asked++;
      if (perms.control) return;
      if (!info.inject) { ctl.send(JSON.stringify({ askAnswer: 'unavailable' })); logEvent('The viewer asked for control (not turned on for this computer)'); return; }
      $('h-askctl').hidden = false;
      $('h-askctl-yes').focus();
      logEvent('The viewer asked to use your mouse and keyboard');
      if (!document.hasFocus()) new Notification('Nearhand', { body: 'The viewer asks to use your mouse and keyboard.' });
      return;
    }
    if ((m.mode === 'smooth' || m.mode === 'sharp') && sender) {
      stream?.getVideoTracks()[0] && (stream.getVideoTracks()[0].contentHint = m.mode === 'sharp' ? 'detail' : 'motion');
      await tuneSender(sender, m.mode);
    }
  }

  function onInput(data) {
    const m = decodeInput(data);
    if (!m) return;
    if (m.type === MSG.PROBE) return setPad(m.seq % 2 === 1);
    if (bench && received.length < 1000) received.push(m);
    if (perms.control) api.input(new Uint8Array(data));
  }

  async function sendPad() {
    let pad;
    if (synthetic) pad = { x: 0, y: 0, w: PAD / 1920, h: PAD / 1080 };
    else if (opts.source === 'window') pad = { x: 0, y: 0, w: PAD / innerWidth, h: PAD / innerHeight };
    else {
      const r = await api.hostPadRect();
      pad = { x: (r.content.x - r.display.x) / r.display.width, y: (r.content.y - r.display.y) / r.display.height, w: PAD / r.display.width, h: PAD / r.display.height };
    }
    ctl.send(JSON.stringify({ pad }));
  }

  function testPattern() {
    const c = $('h-canvas');
    const g = c.getContext('2d', { alpha: false });
    const t0 = performance.now();
    drawFrame = () => {
      const t = (performance.now() - t0) / 1000;
      g.fillStyle = '#141a24'; g.fillRect(0, 0, 1920, 1080);
      for (let i = 0; i < 8; i++) {
        g.fillStyle = `hsl(${(i * 45 + t * 60) % 360} 60% 55%)`;
        g.fillRect(((t * 420 + i * 270) % 2300) - 200, 170 + i * 100, 190, 64);
      }
      g.fillStyle = '#d0d7de'; g.font = '34px system-ui, sans-serif';
      g.fillText(`Nearhand test pattern  ${t.toFixed(2)} s`, 170, 1010);
      ink.draw(g, 0, 0, 1920, 1080);
      g.fillStyle = padWhite ? '#ffffff' : '#000000'; g.fillRect(0, 0, PAD, PAD);
    };
    const loop = () => { drawFrame(); requestAnimationFrame(loop); };
    loop();
    return c.captureStream(60);
  }

  async function end(reason) {
    clearInterval(statsTimer); clearInterval(clockTimer); clearTimeout(restartTimer); clearInterval(limitTimer);
    const wasLive = !!pc;
    if (wasLive) {
      record({ role: 'host', peer: who(), ms: Date.now() - startedAt, control: controlEver, ...tools.counts(), reason: reason || 'Ended' });
      logEvent(reason || 'Session ended');
    }
    paused = false; recording = false; limitEnd = 0; controlEver = false;
    $('s-pause').setAttribute('aria-pressed', 'false'); $('s-pause').textContent = 'Pause screen';
    $('controlled').classList.remove('paused'); $('s-rec').hidden = true; $('h-askctl').hidden = true; $('s-limit').value = '0'; text('s-limit-left', '');
    ink.add({ kind: 'clear' });
    if (pc) { pc.close(); pc = null; }
    if (stream && !synthetic) stream.getTracks().forEach((t) => t.stop());
    stream = null; ctl = null; sender = null; pending.length = 0; troubleSince = 0;
    tools.reset();
    $('controlled').hidden = true;
    $('h-ask').hidden = true;
    $('h-session').hidden = true;
    $('h-waiting').hidden = false;
    const r = await api.endSession();
    if (r?.room) showCode(r.room);
    if (reason || wasLive) status(`${reason || 'Session ended.'} The old code no longer works. Waiting for a viewer…`);
  }

  if (bench) bench.ready = true;
}
