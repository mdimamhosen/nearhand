import test from 'node:test';
import assert from 'node:assert/strict';
import {
  MSG, MODS, KEY_CODES, MAC_KEYCODES, encodeMove, encodeButton, encodeWheel, encodeKey, encodeProbe, decodeInput, mapToVideo, modsOf,
} from '../index.mjs';

const near = (a, b, eps = 1 / 65535) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('move round-trips and clamps to the frame', () => {
  const m = decodeInput(encodeMove(0.25, 0.75));
  assert.equal(m.type, MSG.MOVE); near(m.x, 0.25); near(m.y, 0.75);
  const c = decodeInput(encodeMove(-3, 9));
  assert.equal(c.x, 0); assert.equal(c.y, 1);
  const n = decodeInput(encodeMove(NaN, Infinity));
  assert.equal(n.x, 0); assert.equal(n.y, 0);
});

test('button round-trips and rejects bad buttons', () => {
  const b = decodeInput(encodeButton(2, true, 0.5, 0.5));
  assert.deepEqual({ ...b, x: 0, y: 0 }, { type: MSG.BUTTON, button: 2, down: true, x: 0, y: 0 });
  assert.equal(encodeButton(5, true, 0, 0), null);
  assert.equal(encodeButton(1.5, true, 0, 0), null);
  const bad = encodeButton(0, true, 0, 0); bad[1] = 9; assert.equal(decodeInput(bad), null);
  const bad2 = encodeButton(0, true, 0, 0); bad2[2] = 2; assert.equal(decodeInput(bad2), null);
});

test('wheel keeps sign and clamps to int16', () => {
  assert.deepEqual(decodeInput(encodeWheel(-12.4, 40.6)), { type: MSG.WHEEL, dx: -12, dy: 41 });
  assert.deepEqual(decodeInput(encodeWheel(1e9, -1e9)), { type: MSG.WHEEL, dx: 32767, dy: -32768 });
});

test('key round-trips, unknown codes are not sent', () => {
  assert.deepEqual(decodeInput(encodeKey('KeyA', true, MODS.META | MODS.SHIFT)), { type: MSG.KEY, down: true, mods: 9, code: 'KeyA' });
  assert.equal(encodeKey('NotAKey', true), null);
  const bad = encodeKey('KeyA', false); bad[3] = 0xff; bad[4] = 0xff; assert.equal(decodeInput(bad), null);
  const bad2 = encodeKey('KeyA', false); bad2[2] = 16; assert.equal(decodeInput(bad2), null);
});

test('probe round-trips', () => {
  assert.deepEqual(decodeInput(encodeProbe(4_000_000_000)), { type: MSG.PROBE, seq: 4_000_000_000 });
});

test('decoder rejects wrong lengths, unknown types and non-binary input', () => {
  assert.equal(decodeInput(new Uint8Array([MSG.MOVE, 0, 0, 0])), null);
  assert.equal(decodeInput(new Uint8Array([MSG.MOVE, 0, 0, 0, 0, 0])), null);
  assert.equal(decodeInput(new Uint8Array([99, 0, 0, 0, 0])), null);
  assert.equal(decodeInput(new Uint8Array([])), null);
  assert.equal(decodeInput('hello'), null);
  assert.equal(decodeInput(null), null);
});

test('decoder accepts ArrayBuffer and offset views', () => {
  const m = encodeMove(1, 0);
  assert.equal(decodeInput(m.buffer).x, 1);
  const big = new Uint8Array(10); big.set(m, 3);
  assert.equal(decodeInput(big.subarray(3, 8)).x, 1);
});

test('every key has a unique macOS code', () => {
  const mac = KEY_CODES.map((c) => MAC_KEYCODES[c]);
  assert.ok(mac.every((k) => Number.isInteger(k) && k >= 0 && k < 128));
  assert.equal(new Set(mac).size, mac.length);
  assert.ok(KEY_CODES.length < 65536);
});

test('mapToVideo handles letterboxing', () => {
  const rect = { left: 0, top: 0, width: 1000, height: 1000 };
  // 16:9 video in a square: bars top and bottom, picture is 1000x562.5 starting at y=218.75
  assert.deepEqual(mapToVideo(500, 500, rect, 1920, 1080), { x: 0.5, y: 0.5 });
  assert.equal(mapToVideo(500, 100, rect, 1920, 1080), null);
  assert.deepEqual(mapToVideo(500, 100, rect, 1920, 1080, true), { x: 0.5, y: 0 });
  const p = mapToVideo(0, 218.75, rect, 1920, 1080); near(p.x, 0); near(p.y, 0);
  assert.equal(mapToVideo(1, 1, rect, 0, 0), null);
  // Offset window
  assert.deepEqual(mapToVideo(150, 70, { left: 100, top: 20, width: 100, height: 100 }, 100, 100), { x: 0.5, y: 0.5 });
});

test('modsOf builds the bit mask', () => {
  assert.equal(modsOf({ shiftKey: true, ctrlKey: false, altKey: true, metaKey: true }), MODS.SHIFT | MODS.ALT | MODS.META);
});
