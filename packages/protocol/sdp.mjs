// SDP tweaks applied by the sending side to the description it receives (the answer).
// Chromium reads x-google-*-bitrate from the remote description, so video starts sharp
// instead of ramping up from a few hundred kbit/s.
const VIDEO = /^a=rtpmap:(\d+) (H264|VP8|VP9|AV1)\/90000/i;

export function withBitrate(sdp, { startKbps = 6000, minKbps = 1000, maxKbps = 12000 } = {}) {
  const params = `x-google-start-bitrate=${startKbps};x-google-min-bitrate=${minKbps};x-google-max-bitrate=${maxKbps}`;
  const eol = sdp.includes('\r\n') ? '\r\n' : '\n';
  const lines = sdp.split(eol);
  const pts = new Set(lines.map((l) => VIDEO.exec(l)?.[1]).filter(Boolean));
  const withFmtp = new Set();
  const out = lines.map((l) => {
    const m = /^a=fmtp:(\d+) (.*)$/.exec(l);
    if (!m || !pts.has(m[1])) return l;
    withFmtp.add(m[1]);
    const rest = m[2].split(';').filter((p) => !/^x-google-(start|min|max)-bitrate=/.test(p.trim()));
    return `a=fmtp:${m[1]} ${[...rest, params].join(';')}`;
  });
  return out.flatMap((l) => {
    const pt = VIDEO.exec(l)?.[1];
    return pt && !withFmtp.has(pt) ? [l, `a=fmtp:${pt} ${params}`] : [l];
  }).join(eol);
}
