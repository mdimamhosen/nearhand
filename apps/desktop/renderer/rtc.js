// WebRTC settings shared by host and viewer.
export const RTC_CONFIG = { iceServers: [], bundlePolicy: 'max-bundle', rtcpMuxPolicy: 'require' };

/**
 * Put H.264 first and keep every other codec, including RTX, RED and FEC.
 * High profile (64...) comes first: on macOS, Constrained Baseline (42e0...) silently
 * falls back to the OpenH264 software encoder, while High uses VideoToolbox.
 * Measured on Apple silicon: 13 ms -> 8 ms encode per 1080p frame.
 */
export function preferH264(transceiver) {
  const caps = globalThis.RTCRtpReceiver?.getCapabilities?.('video');
  if (!caps || !transceiver?.setCodecPreferences) return;
  const isH264 = (c) => c.mimeType.toLowerCase() === 'video/h264';
  const score = (c) => (/packetization-mode=1/.test(c.sdpFmtpLine ?? '') ? 4 : 0) + (/profile-level-id=64/.test(c.sdpFmtpLine ?? '') ? 2 : 0);
  const h264 = caps.codecs.filter(isH264).sort((a, b) => score(b) - score(a));
  if (!h264.length) return;
  try { transceiver.setCodecPreferences([...h264, ...caps.codecs.filter((c) => !isH264(c))]); } catch { /* keep browser default */ }
}

export const SMOOTH_MAX_WIDTH = 1920;

/** How much Smooth mode scales a capture down so it can hold 60 fps (Retina screens are ~3000 px wide). */
export const smoothScale = (width) => (width > SMOOTH_MAX_WIDTH ? width / SMOOTH_MAX_WIDTH : 1);

/** Smooth keeps frame rate under pressure (at most 1920 px wide), Sharp keeps full resolution for text. */
export async function tuneSender(sender, mode = 'smooth') {
  const p = sender.getParameters();
  if (!p.encodings?.length) p.encodings = [{}];
  const width = sender.track?.getSettings?.().width ?? 0;
  p.encodings[0].maxBitrate = mode === 'sharp' ? 20_000_000 : 12_000_000;
  p.encodings[0].maxFramerate = 60;
  p.encodings[0].scaleResolutionDownBy = mode === 'sharp' ? 1 : smoothScale(width);
  p.degradationPreference = mode === 'sharp' ? 'maintain-resolution' : 'maintain-framerate';
  try { await sender.setParameters(p); } catch (e) { console.warn('setParameters failed', e); }
}

function byType(report, type) { const out = []; report.forEach((s) => { if (s.type === type) out.push(s); }); return out; }

export async function outboundStats(pc) {
  const r = await pc.getStats();
  const o = byType(r, 'outbound-rtp').find((s) => s.kind === 'video');
  if (!o) return null;
  const codec = o.codecId ? r.get(o.codecId) : null;
  return {
    encoder: o.encoderImplementation ?? '?', powerEfficient: o.powerEfficientEncoder ?? null, codec: codec?.mimeType ?? '?',
    fps: o.framesPerSecond ?? 0, width: o.frameWidth ?? 0, height: o.frameHeight ?? 0, limit: o.qualityLimitationReason ?? 'none',
    bytesSent: o.bytesSent ?? 0, framesEncoded: o.framesEncoded ?? 0, totalEncodeTime: o.totalEncodeTime ?? 0, timestamp: o.timestamp,
  };
}

export async function inboundStats(pc) {
  const r = await pc.getStats();
  const i = byType(r, 'inbound-rtp').find((s) => s.kind === 'video');
  const transport = byType(r, 'transport')[0];
  const pair = transport?.selectedCandidatePairId ? r.get(transport.selectedCandidatePairId) : byType(r, 'candidate-pair').find((p) => p.nominated && p.state === 'succeeded');
  const local = pair?.localCandidateId ? r.get(pair.localCandidateId) : null;
  const codec = i?.codecId ? r.get(i.codecId) : null;
  return i ? {
    decoder: i.decoderImplementation ?? '?', powerEfficient: i.powerEfficientDecoder ?? null, codec: codec?.mimeType ?? '?',
    fps: i.framesPerSecond ?? 0, width: i.frameWidth ?? 0, height: i.frameHeight ?? 0,
    framesDecoded: i.framesDecoded ?? 0, framesDropped: i.framesDropped ?? 0, totalDecodeTime: i.totalDecodeTime ?? 0,
    jitterBufferMs: i.jitterBufferEmittedCount ? (1000 * i.jitterBufferDelay) / i.jitterBufferEmittedCount : null,
    bytesReceived: i.bytesReceived ?? 0, timestamp: i.timestamp,
    rttMs: pair?.currentRoundTripTime != null ? pair.currentRoundTripTime * 1000 : null,
    path: local?.candidateType === 'relay' ? 'relayed' : local ? 'direct' : '?',
  } : null;
}
