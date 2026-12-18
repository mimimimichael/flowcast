// Embed: a <flowcast-player> element that any page can drop in.
//
//   <script src="https://example.com/flowcast/embed.js" async></script>
//   <flowcast-player genre="deep house"></flowcast-player>
//
// or, as an ES module:
//
//   import { mount } from './embed.esm.js';
//   const el = mount(document.body, { station: 'AbC...', volume: 0.6 });
//
// This file stays tiny: it renders the controls and loads the engine
// (flowcast.js, next to this file) only when it is about to be needed, on
// hover, focus or the first touch, or on connect with loading="eager". The
// AudioContext is created synchronously inside the click, before the engine
// has loaded, so browser autoplay rules are satisfied even on a cold start.

import { SR } from './constants.ts';
import { claimPlaybackSession } from './session.ts';
import type { Params, ParamsInput } from './schema.ts';
import type { Player } from './flowcast.ts';

/** The engine module (flowcast.js), loaded on demand. */
type EngineModule = typeof import('./flowcast.ts');

/** What an element plays, from its attributes and the params property. */
type Options = {
  station?: string | null; genre?: string | null; shuffle?: string | number | null; seed?: string | null; kit?: string | null;
  params?: ParamsInput | null; timeUrl?: string | null; engine?: string | null;
};

const TAG = 'flowcast-player';

// Where this file was loaded from. Classic <script>: document.currentScript,
// which is only set while the script runs, so read it now. ES module:
// import.meta.url (the classic build has no import.meta and skips it).
const BASE = (typeof document !== 'undefined' && document.currentScript && (document.currentScript as HTMLScriptElement).src) || import.meta.url;

const engines = new Map<string, Promise<EngineModule>>();
function loadEngine(url?: string | null): Promise<EngineModule> {
  const href = new URL(url || 'flowcast.js', BASE).href;
  if (!engines.has(href)) {
    const p = import(/* webpackIgnore: true */ /* @vite-ignore */ href);
    p.catch(() => engines.delete(href));
    engines.set(href, p);
  }
  return engines.get(href)!;
}

// Attributes that choose the music; changing one while playing switches live.
const MUSIC = ['station', 'genre', 'shuffle', 'seed', 'kit'];
const ATTRS = [...MUSIC, 'volume', 'muted', 'label', 'time-url', 'engine', 'ui', 'loading'];

/** Params for an element's options, given the loaded engine module. */
function paramsFor(m: EngineModule, o: Options): Params {
  let p: Params;
  if (o.params) p = m.resolveParams(o.params);
  else if (o.station) p = m.decodeParams(o.station);
  else if (o.genre) {
    const name = String(o.genre).trim().toLowerCase();
    const preset = m.PRESETS.find(x => x.name === name);
    if (!preset) throw new Error(`flowcast: unknown genre "${o.genre}"`);
    // with shuffle too: a shuffled station in that genre
    p = o.shuffle != null && o.shuffle !== '' ? m.shuffleParams(Number(o.shuffle) >>> 0, m.PRESETS.indexOf(preset))
      : m.resolveParams(preset);
  } else if (o.shuffle != null && o.shuffle !== '') p = m.shuffleParams(Number(o.shuffle) >>> 0);
  else p = m.DEFAULT_PARAMS;
  if (o.seed != null && o.seed !== '') p = m.resolveParams({ ...p, seed: String(o.seed) });
  if (o.kit) p = m.setKit(p, String(o.kit).toLowerCase());
  return p;
}

// Only one element plays at a time unless it opts out (el.exclusive = false).
const playing = new Set<FlowcastPlayer>();

const ICON = {
  play: '<path d="M5 3.5v9l8-4.5z"/>',
  stop: '<rect x="4" y="4" width="8" height="8" rx="1"/>',
  on: '<path d="M2 6h2.5L8 3v10L4.5 10H2z"/><path d="M10.5 5.5a3.5 3.5 0 0 1 0 5M12.5 3.5a6.5 6.5 0 0 1 0 9" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
  off: '<path d="M2 6h2.5L8 3v10L4.5 10H2z"/><path d="M10.5 6l4 4m0-4l-4 4" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/>',
};
const svg = (d: string) => `<svg viewBox="0 0 16 16" width="16" height="16" fill="currentColor" aria-hidden="true">${d}</svg>`;

const CSS = `
:host { display: inline-block; vertical-align: middle; font: 13px/1 system-ui, sans-serif;
  --_bg: var(--flowcast-bg, #0d0f14); --_fg: var(--flowcast-fg, #d7dce5);
  --_acc: var(--flowcast-accent, #7cf0b0); --_r: var(--flowcast-radius, 999px); }
:host([hidden]), :host([ui=none]) { display: none; }
.fc { display: flex; align-items: center; gap: 8px; padding: 4px 10px 4px 4px; background: var(--_bg);
  color: var(--_fg); border-radius: var(--_r); box-sizing: border-box; }
button { all: unset; display: grid; place-items: center; width: 28px; height: 28px; border-radius: 50%;
  cursor: pointer; color: inherit; flex: none; }
button:focus-visible, input:focus-visible { outline: 2px solid var(--_acc); outline-offset: 1px; }
.play { background: var(--_acc); color: var(--_bg); }
.label { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 16em; }
.dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; opacity: .35; flex: none; }
[data-state=playing] .dot { background: var(--_acc); opacity: 1; }
[data-state=loading] .dot { animation: p .8s infinite alternate; }
@keyframes p { to { opacity: 1; } }
input { width: 64px; accent-color: var(--_acc); margin: 0; }
`;

// Outside a browser (Node, SSR) the class still loads, on an empty base.
export class FlowcastPlayer extends ((typeof HTMLElement === 'undefined' ? class {} : HTMLElement) as typeof HTMLElement) {
  declare params: ParamsInput | null;
  declare exclusive: boolean;
  declare player: Player | null;
  declare _state: 'idle' | 'loading' | 'playing';
  declare _gen: number;
  declare _gain: GainNode | null;
  declare _release: (() => void) | null;
  declare _ui: { root: HTMLElement; play: HTMLElement; label: HTMLElement; mute: HTMLElement; vol: HTMLInputElement } | null;

  static get observedAttributes() { return ATTRS; }

  constructor() {
    super();
    /** JS-only options. Set before play() or change any time. */
    this.params = null; // params object; wins over the attributes
    this.exclusive = true; // stop other players on this page when this one starts
    this.player = null; // the engine's player while playing (see createPlayer)
    this._state = 'idle';
    this._gen = 0;
    this._gain = null;
    this._release = null;
    this._ui = null;
  }

  // Options from attributes (and the params property).
  _opts(): Options {
    const a = (n: string) => this.getAttribute(n);
    return {
      station: a('station'), genre: a('genre'), shuffle: a('shuffle'), seed: a('seed'), kit: a('kit'),
      params: this.params, timeUrl: a('time-url'), engine: a('engine'),
    };
  }

  /** "idle" | "loading" | "playing" */
  get state() { return this._state; }

  get volume(): number {
    const v = parseFloat(this.getAttribute('volume') as string);
    return Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0.8;
  }
  set volume(v: number | string) { this.setAttribute('volume', String(Math.min(1, Math.max(0, +v || 0)))); }

  get muted() { return this.hasAttribute('muted'); }
  set muted(m: boolean) { this.toggleAttribute('muted', !!m); }

  connectedCallback() {
    if (!this.shadowRoot) this._render();
    if (this.getAttribute('loading') === 'eager') this.preload();
  }

  disconnectedCallback() {
    // A move within the page disconnects and reconnects in the same task.
    queueMicrotask(() => { if (!this.isConnected) this.stop(); });
  }

  attributeChangedCallback(name: string, old: string | null, val: string | null) {
    if (old === val) return;
    if (name === 'volume' || name === 'muted') { this._applyGain(); this._sync(); this._emit('volumechange'); }
    else if (name === 'label') this._sync();
    else if (MUSIC.includes(name)) { this._sync(); this.refresh(); }
  }

  /** Start fetching the engine now (it is fetched on hover/focus/touch anyway). */
  preload() {
    return loadEngine(this.getAttribute('engine')).catch(() => {});
  }

  /** Start playing. Call from a user gesture (click, key press) when the UI is hidden. */
  play() {
    if (this._state !== 'idle') return Promise.resolve();
    const gen = ++this._gen;
    if (this.exclusive) for (const p of playing) if (p !== this && p.exclusive) p.stop();
    playing.add(this);
    // Synchronous part: runs inside the user gesture.
    this._release = claimPlaybackSession();
    const ctx = new AudioContext({ sampleRate: SR, latencyHint: 'playback' });
    ctx.resume().catch(() => {});
    this._gain = ctx.createGain();
    this._gain.connect(ctx.destination);
    this._applyGain(true);
    this._setState('loading');
    const opts = this._opts();
    return loadEngine(opts.engine).then(async m => {
      if (gen !== this._gen) return; // stopped while loading; stop() closed the context
      const player = m.createPlayer({
        params: paramsFor(m, opts), timeUrl: opts.timeUrl || undefined,
        context: ctx, destination: this._gain!, playbackSession: false,
      });
      this.player = player;
      player.on(e => { if (e.type === 'error') this._emit('error', { error: e.error }); });
      await player.start();
      if (gen !== this._gen) return;
      this._setState('playing');
      this._emit('play');
    }).catch(error => {
      if (gen !== this._gen) return;
      this.stop();
      this._emit('error', { error });
    });
  }

  /** Stop playing and release the audio context. Starting again rejoins the live station. */
  stop() {
    if (this._state === 'idle') return;
    this._gen++;
    playing.delete(this);
    const { player } = this;
    this.player = null;
    if (player) player.stop().catch(() => {});
    else if (this._gain) (this._gain.context as AudioContext).close().catch(() => {});
    this._gain = null;
    if (this._release) { this._release(); this._release = null; }
    this._setState('idle');
    this._emit('stop');
  }

  toggle() { return this._state === 'idle' ? this.play() : this.stop(); }

  /** Re-read the music attributes (and params) and switch to them live. */
  async refresh() {
    if (!this.player) return;
    try {
      const m = await loadEngine(this.getAttribute('engine'));
      if (this.player) this.player.setParams(paramsFor(m, this._opts()), { rebuild: true });
    } catch (error) { this._emit('error', { error }); }
  }

  /** Stop and remove the element. */
  destroy() { this.stop(); this.remove(); }

  _applyGain(now?: boolean) {
    if (!this._gain) return;
    const v = this.muted ? 0 : this.volume;
    const g = this._gain.gain, t = this._gain.context.currentTime;
    if (now) g.value = v * v;
    else g.setTargetAtTime(v * v, t, 0.02); // squared: closer to perceived loudness
  }

  _emit(type: string, detail = {}) { this.dispatchEvent(new CustomEvent(type, { detail })); }

  _setState(s: FlowcastPlayer['_state']) { this._state = s; this._sync(); }

  _render() {
    const root = this.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><div class="fc" part="root">`
      + '<button class="play" part="play"></button><span class="dot"></span>'
      + '<span class="label" part="label"></span>'
      + '<button class="mute" part="mute"></button>'
      + '<input type="range" part="volume" min="0" max="1" step="0.01" aria-label="Volume"></div>';
    const q = (s: string) => root.querySelector(s) as HTMLElement;
    this._ui = { root: q('.fc'), play: q('.play'), label: q('.label'), mute: q('.mute'), vol: q('input') as HTMLInputElement };
    const { play, mute, vol } = this._ui;
    play.onclick = () => this.toggle();
    mute.onclick = () => { this.muted = !this.muted; };
    vol.oninput = () => { this.volume = vol.value; if (this.muted && +vol.value > 0) this.muted = false; };
    const warm = () => this.preload();
    for (const ev of ['pointerover', 'focusin', 'touchstart']) root.addEventListener(ev, warm, { once: true, passive: true });
    this._sync();
  }

  _sync() {
    const ui = this._ui;
    if (!ui) return;
    const on = this._state !== 'idle';
    ui.root.dataset.state = this._state;
    ui.play.innerHTML = svg(on ? ICON.stop : ICON.play);
    ui.play.setAttribute('aria-label', on ? 'Stop' : 'Play');
    ui.mute.innerHTML = svg(this.muted ? ICON.off : ICON.on);
    ui.mute.setAttribute('aria-label', 'Mute');
    ui.mute.setAttribute('aria-pressed', String(this.muted));
    ui.vol.value = String(this.volume);
    const g = this.getAttribute('genre');
    ui.label.textContent = this.getAttribute('label') || g?.toLowerCase() || 'flowcast';
  }
}

if (typeof customElements !== 'undefined' && !customElements.get(TAG)) customElements.define(TAG, FlowcastPlayer);

/**
 * Create a <flowcast-player> inside `target` (element or CSS selector).
 * Options: station, genre, shuffle, seed, kit, volume, muted, label, timeUrl,
 * engine, ui ('none' hides the controls), loading ('eager'), params (object),
 * exclusive (boolean).
 */
export function mount(target: Element | string, options: Record<string, unknown> & { params?: ParamsInput; exclusive?: boolean } = {}): FlowcastPlayer {
  const parent = typeof target === 'string' ? document.querySelector(target) : target;
  if (!parent) throw new Error(`flowcast: mount target ${target} not found`);
  const el = document.createElement(TAG) as FlowcastPlayer;
  const { params, exclusive, ...attrs } = options;
  if (params) el.params = params;
  if (exclusive === false) el.exclusive = false;
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    el.setAttribute(k.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), v === true ? '' : String(v));
  }
  parent.appendChild(el);
  return el;
}
