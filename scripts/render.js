// Render a stretch of the stream to a WAV file, offline.
//
//   node scripts/render.js [out.wav] [seconds] [isoTimeOrEpochMs]
//
// Without a start time it renders "now", i.e. what the radio is playing.

import { writeFileSync } from 'node:fs';
import { Engine } from '../src/engine.js';
import { SR, EPOCH_MS } from '../src/constants.js';

const out = process.argv[2] || 'flowcast.wav';
const seconds = Number(process.argv[3] || 30);
const at = process.argv[4] ? (isNaN(process.argv[4]) ? Date.parse(process.argv[4]) : Number(process.argv[4])) : Date.now();
const n0 = Math.round((at - EPOCH_MS) * SR / 1000);
const frames = Math.round(seconds * SR);

const engine = new Engine();
const L = new Float32Array(frames), R = new Float32Array(frames);
const t = performance.now();
for (let i = 0; i < frames; i += 128) {
  const n = Math.min(128, frames - i);
  engine.render(L.subarray(i, i + n), R.subarray(i, i + n), n0 + i, n);
}
const ms = performance.now() - t;

const data = Buffer.alloc(44 + frames * 4);
data.write('RIFF', 0); data.writeUInt32LE(36 + frames * 4, 4); data.write('WAVE', 8);
data.write('fmt ', 12); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(2, 22);
data.writeUInt32LE(SR, 24); data.writeUInt32LE(SR * 4, 28); data.writeUInt16LE(4, 32); data.writeUInt16LE(16, 34);
data.write('data', 36); data.writeUInt32LE(frames * 4, 40);
for (let i = 0; i < frames; i++) {
  data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(L[i] * 32767))), 44 + i * 4);
  data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(R[i] * 32767))), 46 + i * 4);
}
writeFileSync(out, data);
console.log(`${out}: ${seconds}s from ${new Date(at).toISOString()} rendered in ${ms.toFixed(0)} ms (${(seconds * 1000 / ms).toFixed(0)}x realtime)`);
