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

import { Engine, Fingerprint } from './engine.js';

const RESYNC_TOLERANCE = 240; // samples (5 ms), engine mode. The player filters anchors itself.
const CHUNK = 1024; // samples per message from the worker
const AHEAD = 16384; // samples the worker keeps rendered ahead of the playhead (~340 ms)
const SEEK_LEAD = 9600; // a seek starts this far ahead of the playhead (200 ms)
const PARAM_LEAD = 4800; // a rebuilding param change takes effect this far ahead (100 ms)
const HISTORY = 24000; // samples kept behind the playhead, for backward resyncs
const XF = 256; // crossfade length at splices and resyncs

// ---- worklet ---------------------------------------------------------------

/** Chunks of rendered audio keyed by song position. Newer data wins. */
class Stream {
  constructor() {
    this.chunks = []; // sorted by start, non-overlapping: { start, L, R }
  }

  end() {
    const c = this.chunks[this.chunks.length - 1];
    return c ? c.start + c.L.length : -Infinity;
  }

  has(pos, n) {
    let p = pos;
    for (const c of this.chunks) {
      if (c.start + c.L.length <= p) continue;
      if (c.start > p) return false;
      p = c.start + c.L.length;
      if (p >= pos + n) return true;
    }
    return false;
  }

  put(start, L, R) {
    const end = start + L.length;
    const out = [];
    for (const c of this.chunks) {
      const ce = c.start + c.L.length;
      if (ce <= start || c.start >= end) { out.push(c); continue; }
      if (c.start < start) out.push({ start: c.start, L: c.L.subarray(0, start - c.start), R: c.R.subarray(0, start - c.start) });
      if (ce > end) out.push({ start: end, L: c.L.subarray(end - c.start), R: c.R.subarray(end - c.start) });
    }
    out.push({ start, L, R });
    out.sort((a, b) => a.start - b.start);
    this.chunks = out;
  }

  /** Copy [pos, pos + n) into L/R at offset o; returns the number of samples missing (zeroed). */
  read(pos, L, R, n, o = 0) {
    let missing = 0;
    let k = 0;
    while (k < n) {
      const p = pos + k;
      let c = null;
      for (const x of this.chunks) if (x.start <= p && p < x.start + x.L.length) { c = x; break; }
      if (!c) { L[o + k] = 0; if (R) R[o + k] = 0; missing++; k++; continue; }
      const i = p - c.start, m = Math.min(n - k, c.L.length - i);
      for (let j = 0; j < m; j++) { L[o + k + j] = c.L[i + j]; if (R) R[o + k + j] = c.R[i + j]; }
      k += m;
    }
    return missing;
  }

  drop(before) {
    while (this.chunks.length && this.chunks[0].start + this.chunks[0].L.length <= before) this.chunks.shift();
  }
}

if (typeof registerProcessor === 'function') {
  class FlowcastProcessor extends AudioWorkletProcessor {
    constructor(options) {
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

    onMessage(m, ports) {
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
        this.worker.onmessage = e => this.onChunk(e.data);
      }
    }

    onChunk(m) {
      if (m.type !== 'chunk') return;
      const playhead = this.frameOffset === null ? -Infinity : currentFrame + this.frameOffset;
      // a chunk that replaces data not yet played: keep the old samples for a crossfade
      if (m.start > playhead && this.stream.has(m.start, XF)) {
        const L = new Float32Array(XF), R = new Float32Array(XF);
        this.stream.read(m.start, L, R, XF);
        this.splice = { at: m.start, L, R };
      }
      this.stream.put(m.start, m.L, m.R);
      this.seekAt = null; // the worker is delivering
    }

    process(inputs, outputs) {
      const out = outputs[0];
      if (this.frameOffset === null) return true;
      const L = out[0], R = out[1] || null;
      const n = L.length;
      const n0 = currentFrame + this.frameOffset;
      let clean = true;
      if (!this.streaming) {
        this.engine.render(L, R, n0, n);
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
    play(L, R, n0, n) {
      const s = this.stream;
      const missing = s.read(n0, L, R, n);
      const clean = missing === 0 && this.fadeLeft === 0 && !this.splice;
      // a resync: fade from where the old offset would have played
      if (this.fadeLeft > 0) {
        const old = currentFrame + this.fadeFrom;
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
          if (j < 0 || j >= XF) continue;
          const k = 1 - j / XF;
          L[i] = L[i] * (1 - k) + sp.L[j] * k;
          if (R) R[i] = R[i] * (1 - k) + sp.R[j] * k;
        }
        if (n0 + n >= sp.at + XF) this.splice = null;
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
  let engine = null;
  let port = null;
  let pos = null; // next song position to render
  let played = null; // the worklet's playhead
  let pumping = false;
  // How far ahead a jump has to land: a rebuild takes time, and the playhead
  // moves on meanwhile. Learned from the last rebuild on this device.
  let lead = 48000; // first guess: one second (only the start waits on it)

  const pump = () => {
    if (pumping || !engine || !port || pos === null || played === null) return;
    pumping = true;
    // fell behind the playhead (a slow device, a long rebuild): skip ahead
    if (pos < played) pos = played + lead;
    while (pos < played + AHEAD) {
      const L = new Float32Array(CHUNK), R = new Float32Array(CHUNK);
      const jump = engine.playhead !== pos;
      const t = jump ? performance.now() : 0;
      engine.render(L, R, pos, CHUNK);
      if (jump) lead = Math.max(SEEK_LEAD, Math.round(1.5 * (performance.now() - t) * 48) + CHUNK);
      port.postMessage({ type: 'chunk', start: pos, L, R }, [L.buffer, R.buffer]);
      pos += CHUNK;
    }
    pumping = false;
  };

  const fromWorklet = m => {
    if (m.type === 'played') {
      played = m.pos;
      if (pos === null) pos = played + lead;
    } else if (m.type === 'seek') {
      played = m.pos - SEEK_LEAD;
      pos = played + lead;
    }
    pump();
  };

  self.onmessage = e => {
    const m = e.data;
    if (m.type === 'init') {
      engine = new Engine(m.params);
    } else if (m.type === 'port') {
      port = e.ports[0];
      port.onmessage = ev => fromWorklet(ev.data);
    } else if (m.type === 'params') {
      engine.setParams(m.params, !!m.rebuild);
      // a rebuilding change takes effect shortly ahead of the playhead; the
      // worklet crossfades into the new samples there
      if (m.rebuild && played !== null) pos = played + Math.max(PARAM_LEAD, lead);
      pump();
    }
  };
}
