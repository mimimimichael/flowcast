// Playback stress test: the real worklet processor on a virtual audio clock
// and the real render worker in a thread, with station changes (shuffles)
// while it plays. --speed N plays N times faster than real time, which is
// what a device N times slower than this machine goes through.
//
//   npm run stream -- --speed 3 --at 3,6,6.3,9 --seconds 20
//
// Reports audio the worklet did not have when it had to play it (gaps) and
// checks that the last two seconds are bit-identical to a fresh listener of
// the last station. Exits 1 on a gap after the first second, or a mismatch.

import { Worker, MessageChannel } from 'node:worker_threads';
import { parseArgs } from 'node:util';
import { SR } from '../src/constants.js';
import { Engine } from '../src/engine.js';
import { shuffleParams } from '../src/shuffle.js';
import { resolveParams, DEFAULT_PARAMS } from '../src/schema.js';

const { values: o } = parseArgs({ options: {
  speed: { type: 'string', default: '2' },
  at: { type: 'string', default: '3,6,6.3,9,12' },
  seconds: { type: 'string', default: '18' },
  seed: { type: 'string', default: '0' },
} });
const SPEED = Number(o.speed), DUR = Number(o.seconds), SEED = Number(o.seed) >>> 0;
const AT = o.at.split(',').filter(Boolean).map(Number);
const WORKLET = new URL('../src/worklet.js', import.meta.url).href;

// the worklet side: AudioWorkletProcessor stand-ins on this thread
let Processor = null;
globalThis.AudioWorkletProcessor = class { constructor() { this.port = { postMessage() {}, onmessage: null }; } };
globalThis.registerProcessor = (_name, cls) => { Processor = cls; };
globalThis.currentFrame = 0;
await import(WORKLET);

// the worker side: the same module in a thread, with `self` shimmed
const worker = new Worker(`
  const { parentPort } = require('node:worker_threads');
  globalThis.self = {
    postMessage: (m, t) => parentPort.postMessage(m, t),
    set onmessage(fn) { parentPort.on('message', d => fn({ data: d, ports: d && d.port ? [d.port] : [] })); },
  };
  import(${JSON.stringify(WORKLET)});
`, { eval: true });
let cost = null;
worker.on('message', m => { if (m.type === 'cost') cost = m.msPerSecond; });

const OFFSET = 1000 * SR * 3600;
let params = resolveParams(DEFAULT_PARAMS);
worker.postMessage({ type: 'init', params });
const proc = new Processor({ processorOptions: { stream: true, frameOffset: OFFSET, fingerprint: false } });
const ch = new MessageChannel();
worker.postMessage({ type: 'port', port: ch.port1 }, [ch.port1]);
proc.onMessage({ type: 'port' }, [ch.port2]);

const L = new Float32Array(128), R = new Float32Array(128);
let missing = 0;
const read = proc.stream.read.bind(proc.stream);
proc.stream.read = (...a) => { const m = read(...a); if (a[1] === L) missing = m; return m; };

const TAIL = 2 * SR;
const tail = [];
let blocks = 0, gapBlocks = 0, run = 0, worst = 0, next = 0;
const t0 = performance.now();
await new Promise(done => {
  const tick = () => {
    const due = Math.floor((performance.now() - t0) * SR / 1000 * SPEED / 128);
    while (blocks < due) {
      currentFrame = blocks * 128;
      missing = 0;
      proc.process([], [[L, R]]);
      if (missing > 0 && blocks * 128 > SR) { gapBlocks++; run++; worst = Math.max(worst, run); } else run = 0;
      if (blocks * 128 >= DUR * SR - TAIL) tail.push([currentFrame + OFFSET, Float32Array.from(L), Float32Array.from(R)]);
      blocks++;
      const sec = blocks * 128 / SR;
      if (next < AT.length && sec >= AT[next]) {
        params = shuffleParams((SEED + next * 2654435761) >>> 0);
        worker.postMessage({ type: 'params', params, rebuild: true });
        next++;
      }
    }
    if (blocks * 128 >= DUR * SR) done(); else setTimeout(tick, 2);
  };
  tick();
});
await worker.terminate();

const fresh = new Engine(params);
const bl = new Float32Array(128), br = new Float32Array(128);
let exact = true;
for (const [n0, l, r] of tail) {
  fresh.render(bl, br, n0, 128);
  for (let i = 0; i < 128; i++) if (bl[i] !== l[i] || br[i] !== r[i]) exact = false;
}
const ms = b => Math.round(b * 128 / SR * 1000);
console.log(`speed ${SPEED}x, ${DUR} s, ${AT.length} station changes`);
console.log(`gaps: ${ms(gapBlocks)} ms in total, longest ${ms(worst)} ms`);
console.log(`last ${TAIL / SR} s ${exact ? 'bit-identical to a fresh listener' : 'DIFFER from a fresh listener'}`);
if (cost !== null) console.log(`render cost: ${cost.toFixed(1)} ms per second of audio on this machine`);
process.exit(gapBlocks === 0 && exact ? 0 : 1);
