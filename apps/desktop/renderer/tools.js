// In-session tools shared by both sides: chat, file transfer and clipboard sync.
import { $ } from './ui.js';

const CHUNK = 64 * 1024;
const HIGH_WATER = 8 * 1024 * 1024;
const MAX_CHAT = 2000;
const fmtSize = (n) => (n < 1024 ? `${n} B` : n < 1024 ** 2 ? `${(n / 1024).toFixed(0)} KB` : n < 1024 ** 3 ? `${(n / 1024 ** 2).toFixed(1)} MB` : `${(n / 1024 ** 3).toFixed(2)} GB`);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function createTools({ api, prefix, me, them, onChange = () => {}, onEvent = () => {} }) {
  let ctl = null, files = null;
  const outgoing = new Map(); // id -> { file, row, resolve }
  const incoming = new Map(); // remote id -> { local, row, got, size }
  let nextId = 1, chain = Promise.resolve(), unread = 0;
  const state = { clipboard: true, files: true };
  const log = [];

  // ---------- chat ----------
  const chatList = $(`${prefix}-chat-list`), chatForm = $(`${prefix}-chat-form`), chatInput = $(`${prefix}-chat-input`);
  function addChat(who, text, mine) {
    const li = el('li', mine ? 'mine' : 'theirs');
    li.append(el('span', 'who', who), el('span', 'msg', text), el('time', null, new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })));
    chatList.append(li);
    chatList.scrollTop = chatList.scrollHeight;
    log.push({ who, text });
    if (!mine) { unread++; onChange({ unread }); }
  }
  chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = chatInput.value.trim().slice(0, MAX_CHAT);
    if (!text || ctl?.readyState !== 'open') return;
    ctl.send(JSON.stringify({ chat: text }));
    addChat(me, text, true);
    chatInput.value = '';
  });

  // ---------- files ----------
  const fileList = $(`${prefix}-file-list`), filePick = $(`${prefix}-file-pick`), drop = $(`${prefix}-drop`);
  function row(name, size, dir) {
    const li = el('li', `file ${dir}`);
    const top = el('div', 'file-top');
    top.append(el('span', 'file-name', name), el('span', 'file-size muted', fmtSize(size)));
    const bar = el('progress'); bar.max = Math.max(1, size); bar.value = 0;
    const status = el('span', 'file-status muted', dir === 'out' ? 'Waiting for the other side…' : 'Receiving…');
    li.append(top, bar, status);
    fileList.prepend(li);
    return { li, bar, status, set(v, s) { bar.value = v; if (s) status.textContent = s; } };
  }
  async function sendFile(file) {
    if (files?.readyState !== 'open') return;
    const id = nextId++;
    const r = row(file.name, file.size, 'out');
    const accepted = new Promise((resolve) => outgoing.set(id, { file, row: r, resolve }));
    files.send(JSON.stringify({ op: 'begin', id, name: file.name.slice(0, 255), size: file.size }));
    const answer = await accepted;
    if (!answer.ok) { r.set(0, `Not sent: ${answer.reason}`); r.li.classList.add('failed'); outgoing.delete(id); return; }
    const hid = await api.hashStart();
    let sent = 0;
    const reader = file.stream().getReader();
    const t0 = performance.now();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      for (let off = 0; off < value.length; off += CHUNK) {
        const part = value.subarray(off, off + CHUNK);
        if (files.readyState !== 'open') { r.set(sent, 'Stopped: the connection closed.'); return; }
        if (files.bufferedAmount > HIGH_WATER) await new Promise((res) => { files.onbufferedamountlow = () => { files.onbufferedamountlow = null; res(); }; });
        const frame = new Uint8Array(4 + part.length);
        new DataView(frame.buffer).setUint32(0, id);
        frame.set(part, 4);
        files.send(frame);
        api.hashUpdate(hid, part);
        sent += part.length;
      }
      const secs = (performance.now() - t0) / 1000;
      r.set(sent, `${fmtSize(sent)} of ${fmtSize(file.size)} · ${fmtSize(sent / Math.max(secs, 0.001))}/s`);
    }
    files.send(JSON.stringify({ op: 'end', id, sha256: await api.hashEnd(hid) }));
    r.set(sent, 'Checking…');
  }
  function onFileMessage(data) {
    chain = chain.then(() => handleFile(data)).catch((e) => console.warn('file', e));
  }
  async function handleFile(data) {
    if (typeof data === 'string') {
      let m;
      try { m = JSON.parse(data); } catch { return; }
      if (m.op === 'begin' && Number.isSafeInteger(m.id) && !incoming.has(m.id)) {
        const r = row(String(m.name ?? 'file'), Number(m.size) || 0, 'in');
        try {
          const { id: local, name } = await api.fileBegin(String(m.name ?? 'file'), Number(m.size));
          r.li.querySelector('.file-name').textContent = name;
          incoming.set(m.id, { local, row: r, got: 0, size: Number(m.size) });
          files.send(JSON.stringify({ op: 'accepted', id: m.id }));
        } catch (e) {
          const reason = String(e?.message ?? e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
          r.set(0, `Refused: ${reason}`); r.li.classList.add('failed');
          files.send(JSON.stringify({ op: 'rejected', id: m.id, reason }));
        }
      } else if (m.op === 'end' && incoming.has(m.id)) {
        const f = incoming.get(m.id);
        incoming.delete(m.id);
        const res = await api.fileEnd(f.local, String(m.sha256 ?? ''));
        files.send(JSON.stringify({ op: 'done', id: m.id, ok: res.ok, reason: res.reason }));
        if (res.ok) {
          f.row.set(f.size, 'Received and verified (SHA-256)');
          const show = el('button', 'link', 'Show in folder');
          show.onclick = () => api.fileShow(f.local);
          f.row.li.append(show);
          f.row.li.classList.add('ok');
          log.push({ file: res.name, ok: true, sha256: res.sha256 });
          onEvent(`File received and verified: ${res.name}`);
        } else { f.row.set(0, res.reason); f.row.li.classList.add('failed'); log.push({ file: f.local, ok: false }); }
      } else if (m.op === 'accepted' || m.op === 'rejected') {
        outgoing.get(m.id)?.resolve({ ok: m.op === 'accepted', reason: String(m.reason ?? 'refused') });
      } else if (m.op === 'done' && outgoing.has(m.id)) {
        const o = outgoing.get(m.id);
        outgoing.delete(m.id);
        o.row.set(m.ok ? o.file.size : 0, m.ok ? 'Delivered and verified (SHA-256)' : `Failed: ${m.reason ?? 'unknown error'}`);
        o.row.li.classList.add(m.ok ? 'ok' : 'failed');
        log.push({ sent: o.file.name, ok: !!m.ok });
        onEvent(m.ok ? `File delivered and verified: ${o.file.name}` : `File failed: ${o.file.name}`);
      }
      return;
    }
    const buf = new Uint8Array(data);
    if (buf.length < 5) return;
    const id = new DataView(buf.buffer).getUint32(0);
    const f = incoming.get(id);
    if (!f) return;
    const part = buf.subarray(4);
    if (!(await api.fileChunk(f.local, part))) { incoming.delete(id); f.row.set(0, 'Stopped: more data than announced.'); f.row.li.classList.add('failed'); return; }
    f.got += part.length;
    f.row.set(f.got, `${fmtSize(f.got)} of ${fmtSize(f.size)}`);
  }
  filePick.addEventListener('change', () => { for (const f of filePick.files) sendFile(f); filePick.value = ''; });
  for (const t of [drop]) {
    t.addEventListener('dragover', (e) => { e.preventDefault(); t.classList.add('over'); });
    t.addEventListener('dragleave', () => t.classList.remove('over'));
    t.addEventListener('drop', (e) => { e.preventDefault(); t.classList.remove('over'); for (const f of e.dataTransfer.files) sendFile(f); });
  }

  // ---------- clipboard ----------
  api.onClip((text) => { if (state.clipboard && ctl?.readyState === 'open') ctl.send(JSON.stringify({ clip: text })); });
  const counts = () => ({ sent: log.filter((x) => x.sent && x.ok).length, received: log.filter((x) => x.file && x.ok).length });

  return {
    attach(channels) {
      ctl = channels.ctl ?? ctl;
      if (channels.files) { files = channels.files; files.binaryType = 'arraybuffer'; files.bufferedAmountLowThreshold = 1024 * 1024; files.onmessage = (e) => onFileMessage(e.data); }
    },
    /** Returns true when the ctl message belonged to these tools. */
    handle(m) {
      if (typeof m.chat === 'string') { addChat(them, m.chat.slice(0, MAX_CHAT), false); return true; }
      if (typeof m.clip === 'string') { if (state.clipboard) api.clipWrite(m.clip); return true; }
      return false;
    },
    set(next) { Object.assign(state, next); },
    sendFile,
    readUnread() { unread = 0; onChange({ unread }); },
    log: () => log.slice(),
    counts,
    reset() { outgoing.clear(); incoming.clear(); ctl = null; files = null; },
  };
}
