import test from 'node:test';
import assert from 'node:assert/strict';
import { withBitrate } from '../sdp.mjs';

const SDP = [
  'v=0', 'm=video 9 UDP/TLS/RTP/SAVPF 96 97 102 103',
  'a=rtpmap:96 VP8/90000', 'a=rtpmap:97 rtx/90000', 'a=fmtp:97 apt=96',
  'a=rtpmap:102 H264/90000', 'a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f;x-google-start-bitrate=300',
  'a=rtpmap:103 rtx/90000', 'a=fmtp:103 apt=102', '',
].join('\r\n');

test('adds bitrate hints to video codecs only, replacing old ones', () => {
  const out = withBitrate(SDP, { startKbps: 5000, minKbps: 800, maxKbps: 9000 });
  const lines = out.split('\r\n');
  assert.ok(lines.includes('a=fmtp:96 x-google-start-bitrate=5000;x-google-min-bitrate=800;x-google-max-bitrate=9000'));
  assert.ok(lines.includes('a=fmtp:102 level-asymmetry-allowed=1;packetization-mode=1;profile-level-id=42e01f;x-google-start-bitrate=5000;x-google-min-bitrate=800;x-google-max-bitrate=9000'));
  assert.ok(lines.includes('a=fmtp:97 apt=96'));
  assert.ok(lines.includes('a=fmtp:103 apt=102'));
  assert.equal(out.match(/x-google-start-bitrate/g).length, 2);
  assert.ok(out.endsWith('\r\n'));
});

test('is idempotent and keeps LF line endings', () => {
  const lf = SDP.replaceAll('\r\n', '\n');
  const once = withBitrate(lf);
  assert.equal(withBitrate(once), once);
  assert.ok(!once.includes('\r'));
});
