import test from 'node:test';
import assert from 'node:assert/strict';
import { helperLine, createHeldTracker } from '../input.mjs';
import { MSG, decodeInput, encodeButton, encodeKey, encodeMove, encodeWheel } from '../../../packages/protocol/index.mjs';

const bounds = { x: -1440, y: 0, width: 1440, height: 900 }; // a display left of the main one

test('maps normalised points onto the captured display', () => {
  assert.equal(helperLine(decodeInput(encodeMove(0, 0)), bounds), 'm -1440.0 0.0');
  assert.equal(helperLine(decodeInput(encodeMove(1, 1)), bounds), 'm 0.0 900.0');
  assert.equal(helperLine(decodeInput(encodeButton(2, true, 0.5, 0.5)), bounds), 'b 2 1 -720.0 450.0');
});

test('wheel and keys become helper commands', () => {
  assert.equal(helperLine(decodeInput(encodeWheel(3, -40)), bounds), 'w 3 -40');
  assert.equal(helperLine(decodeInput(encodeKey('KeyC', true, 8)), bounds), 'k 8 1 8');
  assert.equal(helperLine(decodeInput(encodeKey('Escape', false, 0)), bounds), 'k 53 0 0');
  assert.equal(helperLine({ type: MSG.PROBE, seq: 1 }, bounds), null);
  assert.equal(helperLine(null, bounds), null);
});

test('everything held is released at the end of a session', () => {
  const t = createHeldTracker();
  t.note(decodeInput(encodeKey('ShiftLeft', true)));
  t.note(decodeInput(encodeKey('KeyA', true)));
  t.note(decodeInput(encodeKey('KeyA', false)));
  t.note(decodeInput(encodeButton(0, true, 0.2, 0.3)));
  const r = t.releases();
  assert.deepEqual(r.map((m) => [m.type, m.code ?? m.button, m.down]), [[MSG.KEY, 'ShiftLeft', false], [MSG.BUTTON, 0, false]]);
  assert.ok(Math.abs(r[1].x - 0.2) < 1e-3);
  assert.deepEqual(t.releases(), []);
});
