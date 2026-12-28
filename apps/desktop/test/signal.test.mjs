import test from 'node:test';
import assert from 'node:assert/strict';
import { startSignalServer } from '../signal-lan.mjs';
import { connectSignal } from '../signal-client.mjs';

const ROOM = '123456789';
const nextMessage = (list) => new Promise((resolve) => { list.wait = resolve; });
function peer(port, role, room = ROOM) {
  const got = [];
  const onMessage = (m) => { got.push(m); got.wait?.(m); got.wait = null; };
  return connectSignal({ url: `http://127.0.0.1:${port}`, room, role, onMessage }).then((c) => ({ c, got }));
}

test('relays messages between host and viewer and reports joins and leaves', async () => {
  const s = await startSignalServer({ port: 0, room: ROOM });
  try {
    const host = await peer(s.port, 'host');
    const joined = nextMessage(host.got);
    const viewer = await peer(s.port, 'viewer');
    assert.deepEqual(await joined, { sys: 'joined', role: 'viewer', from: '127.0.0.1' });
    const offer = nextMessage(viewer.got);
    assert.equal(await host.c.send({ t: 'offer', sdp: 'x' }), true);
    assert.deepEqual(await offer, { t: 'offer', sdp: 'x' });
    const left = nextMessage(host.got);
    viewer.c.close();
    assert.deepEqual(await left, { sys: 'left', role: 'viewer' });
    host.c.close();
  } finally { await s.close(); }
});

test('refuses a second viewer, wrong codes, browsers and forged system messages', async () => {
  const s = await startSignalServer({ port: 0, room: ROOM });
  try {
    const host = await peer(s.port, 'host');
    const viewer = await peer(s.port, 'viewer');
    await assert.rejects(peer(s.port, 'viewer'), /already connected/);
    await assert.rejects(peer(s.port, 'viewer', '999999999'), /No screen/);
    const browser = await fetch(`http://127.0.0.1:${s.port}/events?room=${ROOM}&role=viewer`, { headers: { origin: 'https://evil.example', 'x-nearhand': '1' } });
    assert.equal(browser.status, 403);
    const noHeader = await fetch(`http://127.0.0.1:${s.port}/events?room=${ROOM}&role=viewer`);
    assert.equal(noHeader.status, 403);
    assert.equal(await viewer.c.send({ sys: 'left', role: 'host' }), false);
    host.c.close(); viewer.c.close();
  } finally { await s.close(); }
});

test('locks out an address after 10 wrong codes', async () => {
  const s = await startSignalServer({ port: 0, room: ROOM });
  try {
    for (let i = 0; i < 10; i++) await assert.rejects(peer(s.port, 'viewer', '000000000'), /No screen/);
    await assert.rejects(peer(s.port, 'viewer'), /Too many/); // even the right code is refused while locked
  } finally { await s.close(); }
});

test('rejects bodies over 64 KB', async () => {
  const s = await startSignalServer({ port: 0, room: ROOM });
  try {
    const host = await rawJoin(s.port, `room=${ROOM}&role=host`);
    const r = await fetch(`http://127.0.0.1:${s.port}/send?token=${host.token}`, { method: 'POST', headers: { 'x-nearhand': '1' }, body: 'x'.repeat(70_000) }).catch(() => ({ status: 413 }));
    assert.equal(r.status, 413);
    host.drop();
  } finally { await s.close(); }
});

async function rawJoin(port, query) {
  const ac = new AbortController();
  const res = await fetch(`http://127.0.0.1:${port}/events?${query}`, { signal: ac.signal, headers: { 'x-nearhand': '1' } });
  if (!res.ok) return { status: res.status };
  const reader = res.body.getReader();
  const { value } = await reader.read();
  const token = /"token":"([^"]+)"/.exec(new TextDecoder().decode(value))?.[1];
  return { status: res.status, token, drop: () => ac.abort() };
}

test('one-time codes: a new code blocks new joins but keeps the connected viewer', async () => {
  const s = await startSignalServer({ port: 0, room: ROOM });
  try {
    const host = await peer(s.port, 'host');
    const viewer = await peer(s.port, 'viewer');
    s.setRoom('555555555');
    viewer.c.close();
    await new Promise((r) => setTimeout(r, 50));
    await assert.rejects(peer(s.port, 'viewer'), /already connected|already used/); // slot held for resume, old code dead either way
    host.c.close();
  } finally { await s.close(); }
});

test('a dropped viewer can resume with its token, and the host sees away then back', async () => {
  const s = await startSignalServer({ port: 0, room: ROOM });
  try {
    const host = await peer(s.port, 'host');
    const v = await rawJoin(s.port, `room=${ROOM}&role=viewer`);
    assert.equal(v.status, 200);
    await new Promise((r) => setTimeout(r, 30));
    s.setRoom('555555555');
    const away = nextMessage(host.got);
    v.drop();
    assert.deepEqual(await away, { sys: 'away', role: 'viewer' });
    assert.equal((await rawJoin(s.port, `resume=not-a-token`)).status, 410);
    const back = nextMessage(host.got);
    const again = await rawJoin(s.port, `resume=${v.token}`);
    assert.equal(again.status, 200);
    assert.equal(again.token, v.token);
    assert.deepEqual(await back, { sys: 'back', role: 'viewer' });
    const r = await fetch(`http://127.0.0.1:${s.port}/send?token=${v.token}`, { method: 'POST', headers: { 'x-nearhand': '1' }, body: '{"t":"ice"}' });
    assert.equal(r.status, 204);
    again.drop(); host.c.close();
  } finally { await s.close(); }
});

test('kick ends the viewer and its token', async () => {
  const s = await startSignalServer({ port: 0, room: ROOM });
  try {
    const host = await peer(s.port, 'host');
    const v = await rawJoin(s.port, `room=${ROOM}&role=viewer`);
    await new Promise((r) => setTimeout(r, 30));
    const left = nextMessage(host.got);
    s.kick();
    assert.deepEqual(await left, { sys: 'left', role: 'viewer' });
    assert.equal((await rawJoin(s.port, `resume=${v.token}`)).status, 410);
    host.c.close();
  } finally { await s.close(); }
});
