// Public browser API.
//
//   import { createPlayer } from 'flowcast';
//   const player = createPlayer({ params, timeUrl: '/time' });
//   button.onclick = () => player.start();

import { SR, EPOCH_MS } from './constants.js';
import { Clock } from './clock.js';
import { resolveParams, DEFAULT_PARAMS } from './score.js';

export { Engine, Fingerprint } from './engine.js';
export { DEFAULT_PARAMS, SCALES, resolveParams, compileScore } from './score.js';
export { Clock } from './clock.js';
export { SR, EPOCH_MS };

/* global __FLOWCAST_WORKLET__ */
function workletUrl(explicit) {
  if (explicit) return explicit;
  if (typeof __FLOWCAST_WORKLET__ === 'string') {
    return URL.createObjectURL(new Blob([__FLOWCAST_WORKLET__], { type: 'text/javascript' }));
  }
  return new URL('./worklet.js', import.meta.url).href;
}

const ANCHOR_INTERVAL_MS = 2000;

/**
 * @param {object} [opts]
 * @param {object} [opts.params]     composition params (see DEFAULT_PARAMS)
 * @param {string} [opts.timeUrl]    endpoint returning server epoch ms
 * @param {number} [opts.epochMs]    station epoch (song position 0)
 * @param {string} [opts.workletUrl] override the worklet module URL
 * @param {AudioNode} [opts.destination]
 */
export function createPlayer(opts = {}) {
  const clock = new Clock();
  const epochMs = opts.epochMs ?? EPOCH_MS;
  let params = resolveParams(opts.params || DEFAULT_PARAMS);
  let ctx = null;
  let node = null;
  let timer = null;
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
      // Create the context synchronously inside the gesture, await later.
      ctx = ctx || new AudioContext({ sampleRate: SR, latencyHint: 'playback' });
      const resumed = ctx.resume();
      if (opts.timeUrl) {
        try {
          const r = await clock.sync(opts.timeUrl);
          emit('clock', { offsetMs: r.offset, rttMs: r.rtt });
        } catch (err) {
          emit('error', { error: err });
        }
      }
      await ctx.audioWorklet.addModule(workletUrl(opts.workletUrl));
      await resumed;
      node = new AudioWorkletNode(ctx, 'flowcast', {
        numberOfInputs: 0,
        outputChannelCount: [2],
        processorOptions: { params, frameOffset: null },
      });
      node.port.onmessage = e => emit(e.data.type, e.data);
      node.connect(opts.destination || ctx.destination);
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
      emit('stop', {});
    },

    /** Change params live. `rebuild` recomputes exactly what a fresh listener hears. */
    setParams(next, { rebuild = false } = {}) {
      params = resolveParams(next);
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
