// Binary input messages sent from the viewer to the host over WebRTC data channels.
// Coordinates are normalised to the shared video frame (0..1) and sent as u16, big-endian.
import { KEY_CODES, KEY_INDEX } from './keys.mjs';

export { KEY_CODES, KEY_INDEX, MAC_KEYCODES } from './keys.mjs';

export const MSG = Object.freeze({ MOVE: 1, BUTTON: 2, WHEEL: 3, KEY: 4, PROBE: 5 });
export const MODS = Object.freeze({ SHIFT: 1, CTRL: 2, ALT: 4, META: 8 });
export const MAX_BUTTON = 4; // DOM: 0 left, 1 middle, 2 right, 3 back, 4 forward
const LEN = { [MSG.MOVE]: 5, [MSG.BUTTON]: 7, [MSG.WHEEL]: 5, [MSG.KEY]: 5, [MSG.PROBE]: 5 };
const U16 = 65535;

const toU16 = (v) => Math.round(Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0)) * U16);
const toI16 = (v) => Math.max(-32768, Math.min(32767, Math.round(Number.isFinite(v) ? v : 0)));
const frame = (type) => { const v = new DataView(new ArrayBuffer(LEN[type])); v.setUint8(0, type); return v; };
const bytes = (v) => new Uint8Array(v.buffer);

export function encodeMove(x, y) {
  const v = frame(MSG.MOVE); v.setUint16(1, toU16(x)); v.setUint16(3, toU16(y)); return bytes(v);
}
export function encodeButton(button, down, x, y) {
  if (!Number.isInteger(button) || button < 0 || button > MAX_BUTTON) return null;
  const v = frame(MSG.BUTTON); v.setUint8(1, button); v.setUint8(2, down ? 1 : 0);
  v.setUint16(3, toU16(x)); v.setUint16(5, toU16(y)); return bytes(v);
}
export function encodeWheel(dx, dy) {
  const v = frame(MSG.WHEEL); v.setInt16(1, toI16(dx)); v.setInt16(3, toI16(dy)); return bytes(v);
}
/** Returns null for keys this build cannot send (unknown KeyboardEvent.code). */
export function encodeKey(code, down, mods = 0) {
  const index = KEY_INDEX.get(code);
  if (index === undefined) return null;
  const v = frame(MSG.KEY); v.setUint8(1, down ? 1 : 0); v.setUint8(2, mods & 15); v.setUint16(3, index); return bytes(v);
}
export function encodeProbe(seq) {
  const v = frame(MSG.PROBE); v.setUint32(1, seq >>> 0); return bytes(v);
}

/** Strict decoder: anything malformed returns null so the host ignores it. */
export function decodeInput(data) {
  const buf = data instanceof ArrayBuffer ? new Uint8Array(data) : ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : null;
  if (!buf || buf.length < 1) return null;
  const type = buf[0];
  if (LEN[type] !== buf.length) return null;
  const v = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  switch (type) {
    case MSG.MOVE: return { type, x: v.getUint16(1) / U16, y: v.getUint16(3) / U16 };
    case MSG.BUTTON: {
      const button = v.getUint8(1), down = v.getUint8(2);
      if (button > MAX_BUTTON || down > 1) return null;
      return { type, button, down: down === 1, x: v.getUint16(3) / U16, y: v.getUint16(5) / U16 };
    }
    case MSG.WHEEL: return { type, dx: v.getInt16(1), dy: v.getInt16(3) };
    case MSG.KEY: {
      const down = v.getUint8(1), mods = v.getUint8(2), index = v.getUint16(3);
      if (down > 1 || mods > 15 || index >= KEY_CODES.length) return null;
      return { type, down: down === 1, mods, code: KEY_CODES[index] };
    }
    case MSG.PROBE: return { type, seq: v.getUint32(1) };
    default: return null;
  }
}

export function modsOf(e) {
  return (e.shiftKey ? MODS.SHIFT : 0) | (e.ctrlKey ? MODS.CTRL : 0) | (e.altKey ? MODS.ALT : 0) | (e.metaKey ? MODS.META : 0);
}

/**
 * Map a pointer position in the viewer window to the video frame, allowing for
 * letterboxing from object-fit: contain. Returns null outside the picture unless clamp is set.
 */
export function mapToVideo(clientX, clientY, rect, videoWidth, videoHeight, clamp = false) {
  if (!videoWidth || !videoHeight || !rect.width || !rect.height) return null;
  const scale = Math.min(rect.width / videoWidth, rect.height / videoHeight);
  const w = videoWidth * scale, h = videoHeight * scale;
  const left = rect.left + (rect.width - w) / 2, top = rect.top + (rect.height - h) / 2;
  let x = (clientX - left) / w, y = (clientY - top) / h;
  if (x < 0 || x > 1 || y < 0 || y > 1) {
    if (!clamp) return null;
    x = Math.min(1, Math.max(0, x)); y = Math.min(1, Math.max(0, y));
  }
  return { x, y };
}
