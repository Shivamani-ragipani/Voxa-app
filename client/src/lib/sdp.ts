/**
 * Opus SDP tuning for voice: browsers default Opus to a conservative
 * bitrate. Rewrite the opus fmtp line in the SDP we send: 32 kbps mono
 * (the sweet spot for speech — clear voice at half the data of 64k),
 * in-band FEC on (repairs lost packets on mobile data), DTX OFF
 * (walkie-talkie speech starts instantly — DTX can clip the first
 * syllable), 20 ms packets (minptime=20 — the standard voice
 * packetisation: half the packet rate of 10 ms, so half the header
 * overhead and radio wake-ups, at one frame of extra latency).
 */
export function tuneOpusSdp(sdp: string): string {
  const m = sdp.match(/a=rtpmap:(\d+) opus\/48000\/2/);
  if (!m) return sdp;
  const pt = m[1];
  const fmtp = `a=fmtp:${pt} minptime=20;useinbandfec=1;usedtx=0;stereo=0;maxaveragebitrate=32000`;
  if (new RegExp(`a=fmtp:${pt} `).test(sdp)) return sdp.replace(new RegExp(`a=fmtp:${pt} [^\r\n]*`), fmtp);
  return sdp.replace(m[0], `${m[0]}\r\n${fmtp}`);
}
