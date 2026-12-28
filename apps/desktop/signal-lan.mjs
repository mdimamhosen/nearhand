// Local-network signalling: a tiny HTTP + server-sent-events relay run by the host, for one room and two peers.
// It only introduces the peers; video and input go directly between them over WebRTC.
// Joining needs the 9-digit code. Once joined, each peer gets a random token for sending, so the
// host can replace the code (one-time codes) without cutting off the person already connected.
// Browsers are refused (Origin header present or the x-nearhand header missing), so a web page cannot talk to it.
import crypto from 'node:crypto';
import http from 'node:http';

const MAX_BODY = 64 * 1024;
const MAX_FAILS = 10;
const LOCK_MS = 60_000;
const RESUME_MS = 60_000; // a dropped peer may come back with its token for this long
const ROOM = /^\d{9}$/;

export function startSignalServer({ host = '127.0.0.1', port = 47800, room }) {
  if (!ROOM.test(room)) throw new Error('Room code must be 9 digits');
  let current = room;
  const peers = new Map(); // role -> { res, token }
  const tokens = new Map(); // token -> role
  const away = new Map(); // role -> timer, while a dropped peer may still resume
  const fails = new Map(); // ip -> { n, until }
  const other = (role) => (role === 'host' ? 'viewer' : 'host');
  const push = (role, msg) => { const p = peers.get(role); if (p) p.res.write(`data: ${JSON.stringify(msg)}\n\n`); return !!p; };
  const forget = (role) => { clearTimeout(away.get(role)); away.delete(role); for (const [t, r] of tokens) if (r === role) tokens.delete(t); };
  const drop = (role) => { const p = peers.get(role); forget(role); if (p) { peers.delete(role); p.res.end(); } push(other(role), { sys: 'left', role }); };
  const addrOf = (req) => String(req.socket.remoteAddress ?? '?').replace(/^::ffff:/, '');
  function attach(role, token, res, req, resumed) {
    clearTimeout(away.get(role)); away.delete(role);
    res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
    peers.set(role, { res, token, from: addrOf(req) });
    tokens.set(token, role);
    push(role, { sys: 'hello', token });
    const ping = setInterval(() => res.write(': ping\n\n'), 10_000);
    if (resumed) push(other(role), { sys: 'back', role });
    else if (peers.has(other(role))) { push(other(role), { sys: 'joined', role, from: peers.get(role).from }); push(role, { sys: 'joined', role: other(role), from: peers.get(other(role)).from }); }
    req.on('close', () => {
      clearInterval(ping);
      if (peers.get(role)?.res !== res) return;
      peers.delete(role);
      push(other(role), { sys: 'away', role });
      away.set(role, setTimeout(() => { forget(role); push(other(role), { sys: 'left', role }); }, RESUME_MS).unref());
    });
  }

  const server = http.createServer((req, res) => {
    const end = (code, text = '') => { if (!res.headersSent) res.writeHead(code, { 'content-type': 'text/plain', 'cache-control': 'no-store' }); res.end(text); };
    // A web page cannot add a custom header cross-origin without a CORS preflight, and this server never approves one.
    if (req.headers.origin || req.headers['x-nearhand'] !== '1') return end(403);
    const url = new URL(req.url ?? '/', 'http://local');

    if (req.method === 'POST' && url.pathname === '/leave') {
      const role = tokens.get(url.searchParams.get('token') ?? '');
      if (!role) return end(401, 'Not connected');
      drop(role);
      return end(204);
    }

    if (req.method === 'POST' && url.pathname === '/send') {
      const role = tokens.get(url.searchParams.get('token') ?? '');
      if (!role) return end(401, 'Not connected');
      let size = 0; const chunks = [];
      req.on('data', (c) => { size += c.length; if (size > MAX_BODY) { end(413); req.destroy(); } else chunks.push(c); });
      req.on('end', () => {
        if (res.writableEnded) return;
        let msg;
        try { msg = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return end(400); }
        if (!msg || typeof msg !== 'object' || Array.isArray(msg) || 'sys' in msg) return end(400);
        return push(other(role), msg) ? end(204) : end(409, 'The other side is not connected');
      });
      return;
    }

    if (req.method === 'GET' && url.pathname === '/events') {
      const resume = url.searchParams.get('resume');
      if (resume) {
        const role = tokens.get(resume);
        if (!role || peers.has(role)) return end(410, 'Session expired');
        return attach(role, resume, res, req, true);
      }
      const ip = req.socket.remoteAddress ?? '?';
      const f = fails.get(ip);
      if (f && f.until > Date.now()) return end(429, 'Too many attempts');
      if (url.searchParams.get('room') !== current) {
        const n = (f?.n ?? 0) + 1;
        fails.set(ip, n >= MAX_FAILS ? { n: 0, until: Date.now() + LOCK_MS } : { n, until: 0 });
        return end(404, 'No such room');
      }
      fails.delete(ip);
      const role = url.searchParams.get('role');
      if (role !== 'host' && role !== 'viewer') return end(400);
      if (peers.has(role) || away.has(role)) return end(409, 'Already connected');
      return attach(role, crypto.randomBytes(24).toString('base64url'), res, req, false);
    }
    end(404);
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => {
      resolve({
        port: server.address().port,
        get room() { return current; },
        /** One-time codes: the old code stops working for new joins. Connected peers keep their token. */
        setRoom(next) { if (!ROOM.test(next)) throw new Error('Room code must be 9 digits'); current = next; },
        /** Disconnect the viewer, for example when the host ends the session. */
        kick: () => drop('viewer'),
        close: () => new Promise((r) => { for (const t of away.values()) clearTimeout(t); away.clear(); for (const p of peers.values()) p.res.end(); peers.clear(); tokens.clear(); server.close(() => r()); server.closeAllConnections?.(); }),
      });
    });
  });
}
