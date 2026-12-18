// Public browser API.
//
//   import { createPlayer } from 'flowcast';
//   const player = createPlayer({ params, timeUrl: '/time' });
//   button.onclick = () => player.start();

import { SR, EPOCH_MS } from './constants.js';
import { Clock } from './clock.js';
import { decodeParams } from './share.js';
import { resolveParams, DEFAULT_PARAMS } from './schema.js';
import { claimPlaybackSession } from './session.js';

export { Engine, Fingerprint } from './engine.js';
export { compileScore } from './score.js';
export {
  DEFAULT_PARAMS, SCALES, PROGRESSIONS, FORMS, ARPS, ROLES, RHYTHMS, GLOBAL_KNOBS, CHANNEL_KNOBS, MAX_CHANNELS,
  resolveParams, quantize, isEnum, setKit, setPatch, reloadChannel,
} from './schema.js';
export { PRESETS } from './presets.js';
export { PATCHES, PATCH_NAMES, KITS, KIT_NAMES, SOUND_KNOBS, genPatch } from './patches.js';
export { CATALOGUE, CATEGORIES, PADS, TAGS, ROLE_CATEGORIES, patchesIn } from './library.js';
export { encodeParams, decodeParams } from './share.js';
export { shuffleParams, genreOf, GENRES } from './shuffle.js';
export { Clock } from './clock.js';
export { claimPlaybackSession } from './session.js';
export { SR, EPOCH_MS };

/* global __FLOWCAST_WORKLET__ */
let inlineWorklet = null;
function workletUrl(explicit) {
  if (explicit) return explicit;
  if (typeof __FLOWCAST_WORKLET__ === 'string') {
    return inlineWorklet || (inlineWorklet = URL.createObjectURL(new Blob([__FLOWCAST_WORKLET__], { type: 'text/javascript' })));
  }
  return new URL('./worklet.js', import.meta.url).href;
}

const ANCHOR_INTERVAL_MS = 2000;
// Clock readings jitter (on iOS by several milliseconds). The player keeps
// the median of the last few and corrects the playhead only when it is off
// by more than this; the worklet crossfades into a correction.
const ANCHOR_WINDOW = 5;
const ANCHOR_TOLERANCE = 1200; // samples (25 ms)

const toParams = p => (typeof p === 'string' ? decodeParams(p) : resolveParams(p));

/**
 * @param {object} [opts]
 * @param {object|string} [opts.params] params object or string from encodeParams
 * @param {string} [opts.timeUrl]    endpoint returning server epoch ms
 * @param {number} [opts.epochMs]    station epoch (song position 0)
 * @param {string} [opts.workletUrl] override the worklet module URL
 * @param {AudioNode} [opts.destination] node to connect to (default: the context's destination)
 * @param {AudioContext} [opts.context] a context created by the caller, e.g. synchronously inside a
 *   user gesture before the engine was loaded. Must run at 48 kHz. The player takes ownership and
 *   closes it on stop(); a later start() creates a new one.
 * @param {boolean} [opts.stream=true] render in a Worker ahead of the playhead and only play in the
 *   worklet (glitch-free on slow devices). false: render inside the worklet.
 * @param {boolean} [opts.playbackSession=true] claim the iOS playback audio session on start().
 *   Pass false if the caller already did (see claimPlaybackSession).
 */
export function createPlayer(opts = {}) {
  const clock = new Clock();
  const epochMs = opts.epochMs ?? EPOCH_MS;
  let params = toParams(opts.params || DEFAULT_PARAMS);
  let ctx = opts.context || null;
  let node = null;
  let timer = null;
  let releaseSession = null;
  let worker = null; // render worker (stream mode)
  let anchors = [];
  let sentOffset = null;
  const listeners = new Set();

  function emit(type, data) {
    for (const fn of listeners) fn({ type, ...data });
  }

  // Song position (in samples) that the output is playing right now, and the
  // frame offset that maps the context's frame counter onto it.
  function frameOffset() {
    let ctxTime, perfTime;
    const ts = ctx.getOutputTimestamp ? ctx.getOutputTimestamp() : null;
    if (ts && ts.performanceTime > 0 && ts.contextTime > 0) {
      ctxTime = ts.contextTime;
      perfTime = ts.performanceTime;
    } else {
      ctxTime = ctx.currentTime;
      perfTime = performance.now() + ((ctx.outputLatency || ctx.baseLatency || 0) * 1000);
    }
    const songSamples = (clock.fromPerformance(perfTime) - epochMs) * (SR / 1000);
    return Math.round(songSamples - ctxTime * SR);
  }

  function anchor() {
    if (!node) return;
    const f = frameOffset();
    if (!worker) { node.port.postMessage({ type: 'anchor', frameOffset: f }); return; }
    anchors.push(f);
    if (anchors.length > ANCHOR_WINDOW) anchors.shift();
    const m = [...anchors].sort((a, b) => a - b)[anchors.length >> 1];
    if (sentOffset === null || Math.abs(m - sentOffset) > ANCHOR_TOLERANCE) {
      sentOffset = sentOffset === null ? f : m;
      node.port.postMessage({ type: 'anchor', frameOffset: sentOffset });
    }
  }

  // The engine runs in a worker, ahead of the playhead; the worklet only
  // plays what it sends. Falls back to rendering in the worklet.
  function startWorker(url) {
    if (opts.stream === false || typeof Worker !== 'function') return null;
    try {
      const w = new Worker(url, { type: 'module' });
      // the worker reports what rendering costs: { type: 'cost', msPerSecond }
      w.onmessage = e => emit(e.data.type, e.data);
      w.postMessage({ type: 'init', params });
      return w;
    } catch { return null; }
  }

  return {
    clock,
    get context() { return ctx; },
    get node() { return node; },
    get params() { return params; },

    /** Must be called from a user gesture (browser autoplay rules). */
    async start() {
      if (node) return;
      // Everything up to the first await runs inside the user gesture.
      if (opts.playbackSession !== false) releaseSession = releaseSession || claimPlaybackSession();
      ctx = ctx || new AudioContext({ sampleRate: SR, latencyHint: 'playback' });
      const c = ctx;
      const resumed = c.resume();
      if (opts.timeUrl) {
        try {
          const r = await clock.sync(opts.timeUrl);
          emit('clock', { offsetMs: r.offset, rttMs: r.rtt });
        } catch (err) {
          emit('error', { error: err });
        }
      }
      const url = workletUrl(opts.workletUrl);
      await c.audioWorklet.addModule(url);
      await resumed;
      if (ctx !== c || node) return; // stop() (or another start()) ran meanwhile
      worker = startWorker(url);
      anchors = [];
      sentOffset = null;
      node = new AudioWorkletNode(c, 'flowcast', {
        numberOfInputs: 0,
        outputChannelCount: [2],
        processorOptions: { params, frameOffset: null, stream: !!worker },
      });
      if (worker) {
        const ch = new MessageChannel();
        worker.postMessage({ type: 'port' }, [ch.port1]);
        node.port.postMessage({ type: 'port' }, [ch.port2]);
      }
      node.port.onmessage = e => emit(e.data.type, e.data);
      node.connect(opts.destination || c.destination);
      // The output timestamp needs a moment to become valid after resume.
      anchor();
      setTimeout(anchor, 100);
      timer = setInterval(anchor, ANCHOR_INTERVAL_MS);
      emit('start', {});
    },

    async stop() {
      clearInterval(timer);
      timer = null;
      if (node) { node.disconnect(); node = null; }
      if (worker) { worker.terminate(); worker = null; }
      if (ctx) { await ctx.close(); ctx = null; }
      if (releaseSession) { releaseSession(); releaseSession = null; }
      emit('stop', {});
    },

    /** Change params (object or string) live. `rebuild` recomputes exactly what a fresh listener hears. */
    setParams(next, { rebuild = false } = {}) {
      params = toParams(next);
      if (worker) worker.postMessage({ type: 'params', params, rebuild });
      else if (node) node.port.postMessage({ type: 'params', params, rebuild });
    },

    /** Current song position in seconds since the station epoch. */
    position() {
      return (clock.now() - epochMs) / 1000;
    },

    on(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
