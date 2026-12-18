// The audio core. The same module runs in two places:
//
// - As an AudioWorkletProcessor on the audio thread. In stream mode (what
//   createPlayer uses when it can start a Worker) it only plays samples that
//   a render worker computed ahead of time, so heavy moments (a new arc,
//   pattern generation, a rebuild) never block the real-time thread. In
//   engine mode it renders itself, block by block (tests, fallback).
// - As a module Worker that runs the engine ahead of the playhead and sends
//   the samples to the worklet over a MessagePort.
//
// The main thread tells the worklet `frameOffset`: absolute song position
// minus the context's frame counter. Song position for a block is then
// currentFrame + frameOffset. Samples are addressed by song position, so
// the stream stays bit-exact: the worker renders exactly what engine mode
// would have rendered at the same positions.

import { Engine, Fingerprint } from './engine.ts';
import type { Params } from './schema.ts';

/** A piece of rendered audio at a song position; `gen` counts station switches. */
type Chunk = { start: number; L: Float32Array; R: Float32Array; gen: number };
/** worker -> worklet */
type ChunkMessage = { type: 'chunk'; start: number; L: Float32Array; R: Float32Array; gen?: number };
/** worklet -> worker */
type WorkletMessage = { type: 'played'; pos: number } | { type: 'seek'; pos: number };
/** page -> worklet */
type PageMessage =
  | { type: 'anchor'; frameOffset: number }
  | { type: 'params'; params: Params; rebuild?: boolean }
  | { type: 'port' };
/** page -> worker */
type WorkerMessage = { type: 'init'; params: Params } | { type: 'port' } | { type: 'params'; params: Params; rebuild?: boolean };
/** The worker's global scope, as far as it is used here. */
type WorkerScope = { postMessage(m: unknown): void; onmessage: ((e: MessageEvent<WorkerMessage>) => void) | null };
/** A station being built in the background. */
type Build = { engine: Engine; steps: Generator; target: number; params: Params; from: number; later: Params | null };

const RESYNC_TOLERANCE = 240; // samples (5 ms), engine mode. The player filters anchors itself.
const CHUNK = 1024; // samples per message from the worker
const AHEAD = 16384; // samples the worker keeps rendered ahead of the playhead (~340 ms)
const SEEK_LEAD = 9600; // a seek starts this far ahead of the playhead (200 ms)
const MAX_LEAD = 4 * 48000; // a jump never aims further ahead than this
const PARAM_LEAD = 4800; // a rebuilding param change takes effect this far ahead (100 ms)
const HISTORY = 24000; // samples kept behind the playhead, for backward resyncs
const XF = 256; // crossfade length at resyncs
const SPLICE = 2048; // crossfade length where newer audio replaces older (a new station: ~43 ms)

// ---- worklet ---------------------------------------------------------------

/** Chunks of rendered audio keyed by song position. Newer data wins. */
class Stream {
  declare chunks: Chunk[];

  constructor() {
    this.chunks = []; // sorted by start, non-overlapping: { start, L, R }
  }

  end() {
    const c = this.chunks[this.chunks.length - 1];
    return c ? c.start + c.L.length : -Infinity;
  }

  has(pos: number, n: number): boolean {
    let p = pos;
    for (const c of this.chunks) {
      if (c.start + c.L.length <= p) continue;
      if (c.start > p) return false;
      p = c.start + c.L.length;
      if (p >= pos + n) return true;
    }
    return false;
  }

  /** The generation of the data at pos, or null. */
  genAt(pos: number): number | null {
    for (const c of this.chunks) if (c.start <= pos && pos < c.start + c.L.length) return c.gen;
    return null;
  }

  put(start: number, L: Float32Array, R: Float32Array, gen = 0) {
    const end = start + L.length;
    const out: Chunk[] = [];
    for (const c of this.chunks) {
      const ce = c.start + c.L.length;
      if (ce <= start || c.start >= end) { out.push(c); continue; }
      if (c.start < start) out.push({ start: c.start, L: c.L.subarray(0, start - c.start), R: c.R.subarray(0, start - c.start), gen: c.gen });
      if (ce > end) out.push({ start: end, L: c.L.subarray(end - c.start), R: c.R.subarray(end - c.start), gen: c.gen });
    }
    out.push({ start, L, R, gen });
    out.sort((a, b) => a.start - b.start);
    this.chunks = out;
  }

  /** Copy [pos, pos + n) into L/R at offset o; returns the number of samples missing (zeroed). */
  read(pos: number, L: Float32Array, R: Float32Array | null, n: number, o = 0): number {
    let missing = 0;
    let k = 0;
    while (k < n) {
      const p = pos + k;
      let c: Chunk | null = null;
      for (const x of this.chunks) if (x.start <= p && p < x.start + x.L.length) { c = x; break; }
      if (!c) { L[o + k] = 0; if (R) R[o + k] = 0; missing++; k++; continue; }
      const i = p - c.start, m = Math.min(n - k, c.L.length - i);
      for (let j = 0; j < m; j++) { L[o + k + j] = c.L[i + j]; if (R) R[o + k + j] = c.R[i + j]; }
      k += m;
    }
    return missing;
  }

  drop(before: number) {
    while (this.chunks.length && this.chunks[0].start + this.chunks[0].L.length <= before) this.chunks.shift();
  }
}

if (typeof registerProcessor === 'function') {
  class FlowcastProcessor extends AudioWorkletProcessor {
    declare streaming: boolean;
    declare engine: Engine | null;
    declare stream: Stream;
    declare frameOffset: number | null;
    declare fingerprint: Fingerprint | null;
    declare worker: MessagePort | null;
    declare seekAt: number | null;
    declare reported: number;
    declare fadeFrom: number | null;
    declare fadeLeft: number;
    declare splice: { at: number; L: Float32Array; R: Float32Array } | null;
    declare tmpL: Float32Array;
    declare tmpR: Float32Array;

    constructor(options: AudioWorkletNodeOptions) {
      super();
      const o = options.processorOptions || {};
      this.streaming = !!o.stream;
      this.engine = this.streaming ? null : new Engine(o.params);
      this.stream = new Stream();
      this.frameOffset = typeof o.frameOffset === 'number' ? o.frameOffset : null;
      this.fingerprint = o.fingerprint === false ? null : new Fingerprint();
      this.worker = null; // MessagePort to the render worker
      this.seekAt = null; // position a pending seek asked for
      this.reported = -Infinity;
      this.fadeFrom = null; // old frame offset while a resync crossfades
      this.fadeLeft = 0;
      this.splice = null; // { at, L, R }: the data a newer chunk replaced, for a crossfade
      this.tmpL = new Float32Array(128);
      this.tmpR = new Float32Array(128);
      this.port.onmessage = e => this.onMessage(e.data, e.ports);
    }

    onMessage(m: PageMessage, ports: readonly MessagePort[]) {
      if (m.type === 'anchor') {
        if (this.frameOffset === null) { this.frameOffset = m.frameOffset; return; }
        if (m.frameOffset === this.frameOffset) return;
        if (!this.streaming) {
          if (Math.abs(m.frameOffset - this.frameOffset) > RESYNC_TOLERANCE) this.frameOffset = m.frameOffset;
          return;
        }
        // stream mode: the player only sends real corrections; crossfade into them
        this.fadeFrom = this.frameOffset;
        this.fadeLeft = XF;
        this.frameOffset = m.frameOffset;
      } else if (m.type === 'params') {
        if (this.engine) this.engine.setParams(m.params, !!m.rebuild);
      } else if (m.type === 'port') {
        this.worker = ports[0];
        this.worker.onmessage = (e: MessageEvent<ChunkMessage>) => this.onChunk(e.data);
      }
    }

    onChunk(m: ChunkMessage) {
      if (m.type !== 'chunk') return;
      const playhead = this.frameOffset === null ? -Infinity : currentFrame + this.frameOffset;
      // A chunk of a new generation (a new station, a jump) that replaces
      // data not yet played: keep the old samples for a crossfade. Later
      // chunks of the same generation continue it without a splice of their own.
      const gen = m.gen || 0;
      if (m.start > playhead && this.stream.has(m.start, SPLICE) && this.stream.genAt(m.start) !== gen &&
          (!this.splice || m.start <= this.splice.at)) {
        const L = new Float32Array(SPLICE), R = new Float32Array(SPLICE);
        this.stream.read(m.start, L, R, SPLICE);
        this.splice = { at: m.start, L, R };
      }
      this.stream.put(m.start, m.L, m.R, gen);
      // the worker is delivering what was asked for (not just a stale chunk
      // it rendered before the request reached it)
      if (this.seekAt !== null && m.start + m.L.length > this.seekAt - SEEK_LEAD) this.seekAt = null;
    }

    process(_inputs: Float32Array[][], outputs: Float32Array[][]): boolean {
      const out = outputs[0];
      if (this.frameOffset === null) return true;
      const L = out[0], R = out[1] || null;
      const n = L.length;
      const n0 = currentFrame + this.frameOffset;
      let clean = true;
      if (!this.streaming) {
        this.engine!.render(L, R, n0, n);
      } else {
        clean = this.play(L, R, n0, n);
      }
      if (this.fingerprint) {
        const fp = this.fingerprint.push(L, R || L, n0, n);
        if (fp) this.port.postMessage({ type: 'fingerprint', ...fp, voices: this.engine ? this.engine.voices.length : 0 });
        // a second with a gap or a crossfade is not the station's exact audio
        if (!clean) this.fingerprint.reset();
      }
      return true;
    }

    /** Play [n0, n0 + n) from the stream. Returns false if the block is not exact (a gap or a fade). */
    play(L: Float32Array, R: Float32Array | null, n0: number, n: number): boolean {
      const s = this.stream;
      const missing = s.read(n0, L, R, n);
      const clean = missing === 0 && this.fadeLeft === 0 && !this.splice;
      // a resync: fade from where the old offset would have played
      if (this.fadeLeft > 0) {
        const old = currentFrame + this.fadeFrom!;
        if (s.read(old, this.tmpL, this.tmpR, n) === 0) {
          for (let i = 0; i < n && this.fadeLeft > 0; i++, this.fadeLeft--) {
            const k = this.fadeLeft / XF;
            L[i] = L[i] * (1 - k) + this.tmpL[i] * k;
            if (R) R[i] = R[i] * (1 - k) + this.tmpR[i] * k;
          }
        } else this.fadeLeft = 0;
      }
      // a splice: fade from the data a newer chunk replaced
      const sp = this.splice;
      if (sp) {
        for (let i = 0; i < n; i++) {
          const j = n0 + i - sp.at;
          if (j < 0 || j >= SPLICE) continue;
          const k = 1 - j / SPLICE;
          L[i] = L[i] * (1 - k) + sp.L[j] * k;
          if (R) R[i] = R[i] * (1 - k) + sp.R[j] * k;
        }
        if (n0 + n >= sp.at + SPLICE) this.splice = null;
      }
      if (!this.worker) return clean;
      if (missing > 0 && this.seekAt === null && s.end() <= n0) {
        // nothing rendered here or ahead (start, a jump): ask for it
        this.seekAt = n0 + SEEK_LEAD;
        this.worker.postMessage({ type: 'seek', pos: this.seekAt });
      }
      if (n0 - this.reported >= CHUNK || n0 < this.reported) {
        this.reported = n0;
        this.worker.postMessage({ type: 'played', pos: n0 });
      }
      s.drop(n0 - HISTORY);
      return clean;
    }
  }

  registerProcessor('flowcast', FlowcastProcessor);
}

// ---- render worker -----------------------------------------------------------

if (typeof registerProcessor !== 'function' && typeof self !== 'undefined' && typeof self.postMessage === 'function') {
  let engine: Engine | null = null;
  let port: MessagePort | null = null;
  let pos: number | null = null; // next song position to render
  let played: number | null = null; // the worklet's playhead
  let pumping = false;
  // How far ahead a jump has to land: a rebuild takes time, and the playhead
  // moves on meanwhile. Learned from the last rebuild on this device.
  let lead = 48000; // first guess: one second (only the start waits on it)
  // A jump that landed behind the playhead anyway (a throttled or busy
  // device, where wall time undercounts) doubles this floor under the lead.
  let floor = SEEK_LEAD;
  let seeks = 0;
  const missedJump = () => { floor = Math.min(2 * Math.max(floor, lead), MAX_LEAD); lead = floor; };
  // A station change rebuilds the new engine in slices while the old one
  // keeps playing: { engine, steps, target, params, from, later }; its lead
  // is learned from how far the playhead moved during the last build.
  let next: Build | null = null;
  let switchLead = 48000;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let gen = 0; // bumped at every station switch; the worklet crossfades between generations
  // render cost, reported to the page: ms spent per second of audio
  let costMs = 0, costSamples = 0;

  const render = (e: Engine, at: number) => {
    const L = new Float32Array(CHUNK), R = new Float32Array(CHUNK);
    e.render(L, R, at, CHUNK);
    port!.postMessage({ type: 'chunk', start: at, L, R, gen }, [L.buffer, R.buffer]);
  };

  const pump = () => {
    if (pumping || !engine || !port || pos === null || played === null) return;
    pumping = true;
    // fell behind the playhead (a slow device, a long rebuild): skip ahead
    if (pos < played) { missedJump(); pos = played + lead; }
    // A jump renders right away, however far ahead it lands: waiting for
    // the playhead to come within AHEAD would start the rebuild too late,
    // land behind the playhead and jump again, forever.
    while (pos < played + AHEAD || engine.playhead !== pos) {
      const t = performance.now();
      const jump = engine.playhead !== pos;
      if (jump) gen++;
      render(engine, pos);
      const ms = performance.now() - t;
      if (jump) lead = Math.max(floor, Math.round(1.5 * ms * 48) + CHUNK);
      else { costMs += ms; costSamples += CHUNK; }
      pos += CHUNK;
    }
    if (costSamples >= 2 * 48000) {
      (self as unknown as WorkerScope).postMessage({ type: 'cost', msPerSecond: costMs * 48000 / costSamples });
      costMs = 0; costSamples = 0;
    }
    pumping = false;
  };

  // Start building `params` in the background, to take over at a position
  // far enough ahead that the build finishes first.
  const prepare = (params: Params, e = new Engine(params)) => {
    const target = played! + Math.max(PARAM_LEAD, switchLead);
    next = { engine: e, steps: e.prepare(target), target, params, from: played!, later: null };
    if (timer === null) timer = setTimeout(step, 0);
  };

  // One slice of the background build (a few ms), then let messages in:
  // the old station keeps being rendered in between.
  const step = () => {
    timer = null;
    if (!next) return;
    const n = next;
    const until = performance.now() + 8;
    let done: boolean | undefined = false;
    while (!(done = n.steps.next().done) && performance.now() < until);
    if (!done) { timer = setTimeout(step, 0); return; }
    next = null;
    // how far the playhead moved while this build ran (counted in audio, so a
    // busy or throttled device counts as slow)
    const took = played! - n.from;
    const missed = n.target < played! + 2 * CHUNK;
    switchLead = Math.max(PARAM_LEAD, Math.round((missed ? 2 : 1.5) * took) + 2 * CHUNK);
    // missed: the playhead got (too close) past the target; try again further ahead
    if (missed) { prepare(n.params); next!.later = n.later; return; }
    // the old station plays up to the target and a little past it, so the
    // worklet can crossfade into the new one there
    if (pos !== null && engine!.playhead === pos) {
      while (pos < n.target + SPLICE) { render(engine!, pos); pos += CHUNK; }
    }
    engine = n.engine;
    gen++;
    if (n.later) engine.setParams(n.later, false);
    pos = n.target;
    pump();
  };

  const fromWorklet = (m: WorkletMessage) => {
    if (m.type === 'played') {
      played = m.pos;
      if (pos === null) pos = played + lead;
    } else if (m.type === 'seek') {
      // The worklet ran dry and asks for audio from m.pos on. A seek that
      // arrives after the worker already jumped past it is stale (it queued
      // behind the rebuild): the jump answers it.
      const at = m.pos - SEEK_LEAD;
      if (played === null || at > played) played = at;
      if (pos === null || pos <= m.pos || engine!.playhead !== pos) {
        // after the first start, a dry worklet means the last jump came too late
        if (seeks++ > 0) missedJump();
        pos = played + lead;
      }
    }
    pump();
  };

  (self as unknown as WorkerScope).onmessage = e => {
    const m = e.data;
    if (m.type === 'init') {
      engine = new Engine(m.params);
    } else if (m.type === 'port') {
      port = e.ports[0];
      port.onmessage = (ev: MessageEvent<WorkletMessage>) => fromWorklet(ev.data);
    } else if (m.type === 'params') {
      const playing = played !== null && pos !== null && engine!.playhead === pos;
      if (next && !m.rebuild) {
        // a knob moved while a station builds: the old one hears it now,
        // the new one as soon as it takes over
        next.later = m.params;
        engine!.setParams(m.params, false);
      } else if (playing || next) {
        const e = new Engine(m.params);
        if (next || m.rebuild || e.score.bus !== engine!.score.bus) {
          // a new station: build it in the background while the old one
          // keeps playing (a newer one replaces a build in progress)
          prepare(m.params, e);
        } else engine!.setParams(m.params, false);
      } else {
        engine!.setParams(m.params, !!m.rebuild);
        if (m.rebuild && played !== null) pos = played + Math.max(PARAM_LEAD, lead);
      }
      pump();
    }
  };
}
