// iOS routes Web Audio through the "ambient" audio session, which the
// ring/silent switch mutes. Ask for the "playback" session instead (Safari
// 16.4+), and on older iOS keep a silent looping <audio> element playing,
// which switches the page to the playback session as a side effect.
// Must run synchronously inside the user gesture. Returns a release function.

function silentWavUrl() {
  const n = 800, buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
  const w = (o: number, s: string) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 16000, true); v.setUint16(32, 2, true);
  v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, n * 2, true);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}

export function claimPlaybackSession(): () => void {
  const session = typeof navigator !== 'undefined' && navigator.audioSession;
  if (session) {
    try { session.type = 'playback'; return () => { session.type = 'auto'; }; } catch { /* fall through */ }
  }
  if (typeof Audio === 'undefined') return () => {};
  const el = new Audio(silentWavUrl());
  el.loop = true;
  el.setAttribute('playsinline', '');
  el.play().catch(() => {});
  return () => { el.pause(); URL.revokeObjectURL(el.src); };
}
