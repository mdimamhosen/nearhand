// Main-process client for the local signalling relay. Runs in Node, so it sends no browser Origin header.
// If the event stream drops (Wi-Fi blip, laptop sleep), it reconnects by itself with back-off.
const ERRORS = { 410: 'The session expired while the connection was down.', 404: 'No screen is shared with that code, or the code was already used.', 409: 'Someone is already connected.', 429: 'Too many wrong codes. Wait a minute and try again.' };
const HEADERS = { 'x-nearhand': '1' };

export async function connectSignal({ url, room, role, onMessage, onState = () => {}, retry = true }) {
  const base = new URL(url);
  let token = null, resumeToken = null, abort = null, closed = false, attempt = 0;

  async function open() {
    abort = new AbortController();
    const path = resumeToken ? `/events?resume=${encodeURIComponent(resumeToken)}` : `/events?room=${encodeURIComponent(room)}&role=${role}`;
    let res;
    try {
      res = await fetch(new URL(path, base), { signal: abort.signal, headers: { ...HEADERS, accept: 'text/event-stream' } });
    } catch {
      throw Object.assign(new Error(`Could not reach ${base.host}. Check the address and that both devices are on the same network.`), { retryable: true });
    }
    if (!res.ok) throw Object.assign(new Error(ERRORS[res.status] ?? `The signalling server answered ${res.status}.`), { retryable: false });
    return res;
  }

  async function pump(res) {
    const decoder = new TextDecoder();
    let buf = '';
    try {
      for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = block.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).trimStart()).join('\n');
          if (!data) continue;
          let msg;
          try { msg = JSON.parse(data); } catch { continue; }
          if (msg.sys === 'hello') { token = resumeToken = msg.token; attempt = 0; onState('online'); } else onMessage(msg);
        }
      }
    } catch { /* aborted or dropped */ }
    token = null;
    if (closed) return;
    onState('offline');
    if (retry) reconnect();
  }

  async function reconnect() {
    while (!closed) {
      const wait = Math.min(5000, 250 * 2 ** attempt++);
      await new Promise((r) => setTimeout(r, wait));
      if (closed) return;
      try { const res = await open(); pump(res); return; } catch (e) {
        if (!e.retryable) { onState('gone', e.message); return; } // e.g. the code changed and we were not in the room any more
      }
    }
  }

  pump(await open());
  // Wait for the server's hello so send() has a token.
  for (let i = 0; i < 100 && !token; i++) await new Promise((r) => setTimeout(r, 20));

  return {
    get online() { return !!token; },
    async send(msg) {
      for (let i = 0; i < 50 && !token && !closed; i++) await new Promise((r) => setTimeout(r, 100)); // ride out a short reconnect
      if (!token) return false;
      try {
        const r = await fetch(new URL(`/send?token=${encodeURIComponent(token)}`, base), { method: 'POST', headers: { ...HEADERS, 'content-type': 'application/json' }, body: JSON.stringify(msg) });
        return r.ok;
      } catch { return false; }
    },
    /** Leave on purpose: the other side is told at once instead of waiting for a resume that never comes. */
    close() {
      if (closed) return;
      closed = true;
      const t = token;
      if (t) fetch(new URL(`/leave?token=${encodeURIComponent(t)}`, base), { method: 'POST', headers: HEADERS }).catch(() => {}).finally(() => abort?.abort());
      else abort?.abort();
    },
  };
}
