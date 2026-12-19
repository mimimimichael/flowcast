// Public browser API.
//
//   import { createPlayer } from 'flowcast';
//   const player = createPlayer({ params, timeUrl: '/time' });
//   button.onclick = () => player.start();

import { SR, EPOCH_MS } from './constants.ts';
import { Clock } from './clock.ts';
import { decodeParams } from './share.ts';
import { resolveParams, DEFAULT_PARAMS, type Params, type ParamsInput } from './schema.ts';
import { claimPlaybackSession } from './session.ts';

export { Engine, Fingerprint } from './engine.ts';
export { compileScore } from './score.ts';
export { planAhead, trackBars, bpmAt, XFADE_BARS } from './plan.ts';
export type { Plan, PlanTrack, PlanSection, PlanClip, PlanSwap, PlanPart, Phase } from './plan.ts';
export {
  DEFAULT_PARAMS, SCALES, PROGRESSIONS, FORMS, ARPS, ROLES, RHYTHMS, GLOBAL_KNOBS, CHANNEL_KNOBS, MAX_CHANNELS,
  resolveParams, quantize, isEnum, setKit, setPatch, reloadChannel,
} from './schema.ts';
export { PRESETS } from './presets.ts';
export { PATCHES, PATCH_NAMES, KITS, KIT_NAMES, SOUND_KNOBS, genPatch } from './patches.ts';
export { CATALOGUE, CATEGORIES, PADS, TAGS, ROLE_CATEGORIES, patchesIn } from './library.ts';
export { encodeParams, decodeParams } from './share.ts';
export { shuffleParams, genreOf, GENRES } from './shuffle.ts';
export { selectStation, select, startOf, type Start } from './artist/selection.ts';
export { genreTree, styleOf, familyOf, shuffleFamily, BLURBS, type Family, type Style } from './genres.ts';
export { newKit, nextSound, soundLabel, type Bias } from './artist/curator.ts';
export { Clock } from './clock.ts';
export { claimPlaybackSession } from './session.ts';
export { SR, EPOCH_MS };

let inlineWorklet: string | null = null;
function workletUrl(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof __FLOWCAST_WORKLET__ === 'string') {
    return inlineWorklet || (inlineWorklet = URL.createObjectURL(new Blob([__FLOWCAST_WORKLET__], { type: 'text/javascript' })));
  }
  return new URL('./worklet.ts', import.meta.url).href;
}

const ANCHOR_INTERVAL_MS = 2000;
// Clock readings jitter (on iOS by several milliseconds). The player keeps
// the median of the last few and corrects the playhead only when it is off
// by more than this; the worklet crossfades into a correction.
const ANCHOR_WINDOW = 5;
const ANCHOR_TOLERANCE = 1200; // samples (25 ms)

const toParams = (p: ParamsInput | string): Params => (typeof p === 'string' ? decodeParams(p) : resolveParams(p));

export type PlayerOptions = {
  /** params object or string from encodeParams */
  params?: ParamsInput | string;
  /** endpoint returning server epoch ms */
  timeUrl?: string;
  /** station epoch (song position 0) */
  epochMs?: number;
  /** override the worklet module URL */
  workletUrl?: string;
  /** node to connect to (default: the context's destination) */
  destination?: AudioNode;
  /**
   * a context created by the caller, e.g. synchronously inside a user gesture
   * before the engine was loaded. Must run at 48 kHz. The player takes
   * ownership and closes it on stop(); a later start() creates a new one.
   */
  context?: AudioContext;
  /**
   * render in a Worker ahead of the playhead and only play in the worklet
   * (glitch-free on slow devices). false: render inside the worklet. Default true.
   */
  stream?: boolean;
  /**
   * claim the iOS playback audio session on start(). Pass false if the
   * caller already did (see claimPlaybackSession). Default true.
   */
  playbackSession?: boolean;
};

/** What a player emits (start, stop, clock, error, cost, ...) with its data. */
export type PlayerEvent = { type: string; [data: string]: unknown };

export type Player = ReturnType<typeof createPlayer>;

export function createPlayer(opts: PlayerOptions = {}) {
  const clock = new Clock();
  const epochMs = opts.epochMs ?? EPOCH_MS;
  let params = toParams(opts.params || DEFAULT_PARAMS);
  let ctx: AudioContext | null = opts.context || null;
  let node: AudioWorkletNode | null = null;
  let timer: number | null = null;
  let releaseSession: (() => void) | null = null;
  let worker: Worker | null = null; // render worker (stream mode)
  let anchors: number[] = [];
  let sentOffset: number | null = null;
  const listeners = new Set<(e: PlayerEvent) => void>();

  function emit(type: string, data: object) {
    for (const fn of listeners) fn({ type, ...data });
  }

  // Song position (in samples) that the output is playing right now, and the
  // frame offset that maps the context's frame counter onto it.
  // Only called while playing, so ctx is set. Older Safari has no
  // getOutputTimestamp; where it exists both times are set.
  function frameOffset(): number {
    let ctxTime: number, perfTime: number;
    const ts = (ctx as Partial<AudioContext>).getOutputTimestamp ? ctx!.getOutputTimestamp() : null;
    if (ts && ts.performanceTime! > 0 && ts.contextTime! > 0) {
      ctxTime = ts.contextTime!;
      perfTime = ts.performanceTime!;
    } else {
      ctxTime = ctx!.currentTime;
      perfTime = performance.now() + ((ctx!.outputLatency || ctx!.baseLatency || 0) * 1000);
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
  function startWorker(url: string): Worker | null {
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
      clearInterval(timer as number | undefined);
      timer = null;
      if (node) { node.disconnect(); node = null; }
      if (worker) { worker.terminate(); worker = null; }
      if (ctx) { await ctx.close(); ctx = null; }
      if (releaseSession) { releaseSession(); releaseSession = null; }
      emit('stop', {});
    },

    /** Change params (object or string) live. `rebuild` recomputes exactly what a fresh listener hears. */
    setParams(next: ParamsInput | string, { rebuild = false } = {}) {
      params = toParams(next);
      if (worker) worker.postMessage({ type: 'params', params, rebuild });
      else if (node) node.port.postMessage({ type: 'params', params, rebuild });
    },

    /** Current song position in seconds since the station epoch. */
    position() {
      return (clock.now() - epochMs) / 1000;
    },

    on(fn: (e: PlayerEvent) => void): () => boolean {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };
}
