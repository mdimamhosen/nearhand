// Receiving files safely: clean names, no overwrites, size limit, SHA-256 check before a file is kept.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const MAX_FILE_BYTES = 4 * 1024 ** 3;
const RESERVED = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** Turn whatever the other side calls a file into one safe file name. */
export function safeName(name) {
  let n = String(name ?? '').split(/[\\/]/).pop().normalize('NFC');
  n = n.replace(/[\u0000-\u001f\u007f<>:"|?*\u202a-\u202e\u2066-\u2069]/g, '_').replace(/^[.\s]+|[.\s]+$/g, '');
  if (n.length > 120) { const ext = path.extname(n).slice(0, 16); n = n.slice(0, 120 - ext.length) + ext; }
  if (!n) return 'file';
  return RESERVED.test(n) ? `file-${n}` : n;
}

export function uniquePath(dir, name) {
  const ext = path.extname(name), base = name.slice(0, name.length - ext.length);
  let p = path.join(dir, name);
  for (let i = 1; fs.existsSync(p); i++) p = path.join(dir, `${base} (${i})${ext}`);
  return p;
}

export function createReceiver(dir) {
  const open = new Map(); // id -> { p, part, fd, size, got, hash }
  const kept = new Map(); // id -> final path
  let next = 1;
  const drop = (id) => {
    const f = open.get(id);
    if (!f) return;
    open.delete(id);
    try { fs.closeSync(f.fd); } catch { /* already closed */ }
    fs.rmSync(f.part, { force: true });
  };
  return {
    begin(name, size) {
      if (!Number.isSafeInteger(size) || size < 0 || size > MAX_FILE_BYTES) throw new Error('That file is too large (limit 4 GB).');
      fs.mkdirSync(dir, { recursive: true });
      const p = uniquePath(dir, safeName(name));
      const part = `${p}.nearhand-part`;
      const id = next++;
      open.set(id, { p, part, fd: fs.openSync(part, 'wx', 0o600), size, got: 0, hash: crypto.createHash('sha256') });
      return { id, name: path.basename(p) };
    },
    chunk(id, bytes) {
      const f = open.get(id);
      if (!f || !(bytes instanceof Uint8Array)) return false;
      if (f.got + bytes.length > f.size) { drop(id); return false; }
      fs.writeSync(f.fd, bytes);
      f.hash.update(bytes);
      f.got += bytes.length;
      return true;
    },
    end(id, sha256) {
      const f = open.get(id);
      if (!f) return { ok: false, reason: 'Unknown transfer' };
      open.delete(id);
      fs.closeSync(f.fd);
      const digest = f.hash.digest('hex');
      if (f.got !== f.size || typeof sha256 !== 'string' || digest !== sha256.toLowerCase()) {
        fs.rmSync(f.part, { force: true });
        return { ok: false, reason: f.got !== f.size ? 'The file arrived incomplete.' : 'The file was damaged on the way (checksum mismatch).' };
      }
      const finalPath = fs.existsSync(f.p) ? uniquePath(path.dirname(f.p), path.basename(f.p)) : f.p;
      fs.renameSync(f.part, finalPath);
      kept.set(id, finalPath);
      return { ok: true, name: path.basename(finalPath), sha256: digest };
    },
    abort: drop,
    abortAll() { for (const id of [...open.keys()]) drop(id); },
    pathOf: (id) => kept.get(id) ?? null,
  };
}

/** Incremental SHA-256 for files being sent, so the renderer never needs to load a whole file. */
export function createHasher() {
  const live = new Map();
  let next = 1;
  return {
    start() { const id = next++; live.set(id, crypto.createHash('sha256')); return id; },
    update(id, bytes) { const h = live.get(id); if (h && bytes instanceof Uint8Array) h.update(bytes); return !!h; },
    end(id) { const h = live.get(id); live.delete(id); return h ? h.digest('hex') : null; },
  };
}
