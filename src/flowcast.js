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
export { shuffleParams, GENRES } from './shuffle.js';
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
    node.port.postMessage({ type: 'anchor', frameOffset: frameOffset() });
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
      await c.audioWorklet.addModule(workletUrl(opts.workletUrl));
      await resumed;
      if (ctx !== c || node) return; // stop() (or another start()) ran meanwhile
      node = new AudioWorkletNode(c, 'flowcast', {
        numberOfInputs: 0,
        outputChannelCount: [2],
        processorOptions: { params, frameOffset: null },
      });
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
      if (ctx) { await ctx.close(); ctx = null; }
      if (releaseSession) { releaseSession(); releaseSession = null; }
      emit('stop', {});
    },

    /** Change params (object or string) live. `rebuild` recomputes exactly what a fresh listener hears. */
    setParams(next, { rebuild = false } = {}) {
      params = toParams(next);
      if (node) node.port.postMessage({ type: 'params', params, rebuild });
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
