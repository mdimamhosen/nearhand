import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanInk, COMBOS, INK_COLORS, MAX_POINTS } from '../annotate.mjs';
import { KEY_CODES } from '../keys.mjs';

test('pen strokes pass with rounding and a known colour', () => {
  assert.deepEqual(cleanInk({ kind: 'pen', id: 3, color: '#3fb984', pts: [[0.123456, 0.5], [1, 0]] }), { kind: 'pen', id: 3, color: '#3fb984', pts: [[0.1235, 0.5], [1, 0]] });
});

test('unknown colours fall back to the first colour', () => {
  assert.equal(cleanInk({ kind: 'pen', id: 1, color: 'url(javascript:x)', pts: [[0, 0]] }).color, INK_COLORS[0]);
});

test('pointer keeps only the last point', () => {
  assert.deepEqual(cleanInk({ kind: 'pointer', pts: [[0.1, 0.1], [0.2, 0.3]] }), { kind: 'pointer', pts: [[0.2, 0.3]] });
});

test('clear has no payload', () => {
  assert.deepEqual(cleanInk({ kind: 'clear', pts: 'whatever' }), { kind: 'clear' });
});

test('bad messages are refused', () => {
  const bad = [
    null, 'pen', { kind: 'eraser', pts: [[0, 0]] },
    { kind: 'pen', id: 1, pts: [] },
    { kind: 'pen', id: 1, pts: [[0, 1.01]] },
    { kind: 'pen', id: 1, pts: [[-0.1, 0]] },
    { kind: 'pen', id: 1, pts: [[NaN, 0]] },
    { kind: 'pen', id: 1, pts: [['0.5', 0.5]] },
    { kind: 'pen', id: 1, pts: [[0, 0, 0]] },
    { kind: 'pen', id: -1, pts: [[0, 0]] },
    { kind: 'pen', id: 1.5, pts: [[0, 0]] },
    { kind: 'pen', pts: [[0, 0]] },
    { kind: 'pen', id: 1, pts: Array.from({ length: MAX_POINTS + 1 }, () => [0, 0]) },
  ];
  for (const m of bad) assert.equal(cleanInk(m), null, JSON.stringify(m)?.slice(0, 80));
});

test('every key combo uses keys the protocol knows', () => {
  for (const [name, [mods, key]] of Object.entries(COMBOS)) {
    for (const k of [...mods, key]) assert.ok(KEY_CODES.includes(k), `${name}: ${k}`);
  }
});
