// Selection: the Artist picks a station from a few start parameters.
//
// The old shuffle rolled every knob on its own dice: tempo, scale, swing,
// form, variation, every part's density, the lead's leaps, the kit. Each
// roll was in range, but together they missed often: a kit swap that left
// the bass 10 dB under the kick, a supersaw that filled the low mids, a
// dark scale on a bright genre at the top of its tempo range.
//
// Selection starts from three things, the start parameters:
//   genre   which style (an index into PRESETS)
//   mood    -1 dark .. 1 bright
//   energy  -1 calm .. 1 driving
// Whatever is not given, the Artist picks from the seed, leaning to the
// middle. Everything else follows from them, the same way every time:
//   tempo        energy places it inside the genre's range
//   scale        mood picks among the genre's own scales, darkest to brightest
//   kit lean     mood leans the kit's warmth, energy its grit
//   density      energy moves every part together, a little
//   lead leaps   energy, a little; swing, form and progression stay the genre's
// Only the taste is drawn from the seed: the key, the composition seed and
// the kit. For those the Artist drafts candidates and auditions each one
// (a few seconds of the first drop, rendered): a candidate must hold the
// genre's kick/bass balance, add no mud and clash no more than the genre's
// own kit does. The first candidate that passes is the station; if none
// does, the one closest to the genre. The genre's reference kit is the last
// candidate, so the worst case is the genre as it was written.
//
// A pure function of (n, start): same input, same station, in every
// browser. The audition renders audio, which the stream itself never may
// (docs/CONCEPTS.md): selection runs once, before the station exists, and
// its result is plain params. It measures with basic arithmetic only
// (src/math.ts) on the Machine's bit-exact output, so a shuffle number in an
// embed selects the same station everywhere.

import { rand, randInt } from '../prng.ts';
import { PRESETS, type Genre } from '../presets.ts';
import { resolveParams, type Params } from '../schema.ts';
import { GENRES, SHUFFLE_GENRES } from '../brief.ts';
import { assembleKit } from './curator.ts';
import { compileScore } from '../score.ts';
import { Engine } from '../engine.ts';
import { SR, STEPS_PER_BAR } from '../constants.ts';
import { DROP } from './shared.ts';
import { dcos, dlog2, dsin, PI } from '../math.ts';

/** What the Artist starts from. Each value is optional; mood and energy are -1..1. */
export type Start = { genre?: number; mood?: number; energy?: number };

/** Compositions (key and seed) the Artist reads before it settles for the least clashing. */
export const COMPOSITIONS = 12;
/** Kits the Artist auditions before it falls back to the genre's own kit. */
export const CANDIDATES = 5;
/** How far a kit may stray from the genre's own kit on the same music, and how much a drop may clash. */
const TOL = { kickBass: 2.5, mud: 0.05, clash: 0.03, outside: 0.04 };
/** A kit that strays this far is no better than the genre's own kit. */
const TOL_HOME = 1;
/** Bars auditioned: the mix (dry, unpolished), and kick and bass alone. */
const AUDITION = { mix: 1, solo: 1 };

const SYL = ['ka', 'lo', 'mi', 'ra', 'ze', 'tu', 'no', 'vi', 'sa', 'de', 'ko', 'ny', 'ba', 'fe', 'gu', 'xi'];

/** How bright a scale sounds, for the mood. */
const BRIGHTNESS: Record<string, number> = {
  phrygian: -3, harmonicMinor: -2, minor: -1.5, pentaMinor: -1, dorian: 0, mixolydian: 1, pentaMajor: 1.5, major: 2, lydian: 3,
};

const clamp1 = (x: number) => Math.max(-1, Math.min(1, x));
/** A seeded value in -1..1 that leans to the middle (the mean of two draws). */
const middling = (n: number, a: number) => rand(n, a, 0) + rand(n, a, 1) - 1;

/** The start parameters with every gap filled from seed `n`. */
export function startOf(n: number, start: Start = {}): Required<Start> {
  n >>>= 0;
  const genre = start.genre !== undefined && GENRES.includes(start.genre) ? start.genre : SHUFFLE_GENRES[randInt(n, SHUFFLE_GENRES.length, 0x5e1)];
  return {
    genre,
    mood: start.mood !== undefined ? clamp1(start.mood) : middling(n, 0x5e2),
    energy: start.energy !== undefined ? clamp1(start.energy) : middling(n, 0x5e3),
  };
}

/** The genre's scale for a mood: its scales ranked dark to bright, mood picks one. */
export function scaleFor(g: Genre, mood: number): string {
  const s = [...g.scales].sort((a, b) => (BRIGHTNESS[a] ?? 0) - (BRIGHTNESS[b] ?? 0) || (a < b ? -1 : 1));
  return s[Math.min(s.length - 1, Math.floor((mood + 1) / 2 * s.length))];
}

/** The genre's tempo for an energy: calm sits low in its range, driving high, never at the very edge. */
export function tempoFor(g: Genre, energy: number): number {
  const [lo, hi] = g.bpmRange;
  return Math.round(lo + (hi - lo) * (0.5 + 0.4 * energy));
}

/** Everything the start parameters decide, before the taste: params without key, seed and kit. */
function frame(s: Required<Start>): Params {
  const g = PRESETS[s.genre] as Genre;
  const p = resolveParams(g);
  p.bpm = tempoFor(g, s.energy);
  p.scale = scaleFor(g, s.mood);
  p.variation = Math.min(0.4, p.variation * (1 + 0.3 * s.energy));
  for (const c of p.channels) {
    c.density = Math.min(1, c.density * (1 + 0.15 * s.energy));
    if (c.role === 'lead') c.leap = Math.max(0.1, Math.min(0.45, c.leap + 0.08 * s.energy));
  }
  return p;
}

/**
 * Composition draft `j` for seed `n`: the frame with a key and a composition
 * seed of its own. Half the drafts keep the mood's scale; the rest try the
 * genre's scales next to it in brightness, in case the mood's scale fights
 * the genre's progressions.
 */
function compose(base: Params, g: Genre, n: number, j: number): Params {
  const p = resolveParams(base);
  const near = [...g.scales].sort((a, b) => Math.abs((BRIGHTNESS[a] ?? 0) - (BRIGHTNESS[base.scale] ?? 0)) - Math.abs((BRIGHTNESS[b] ?? 0) - (BRIGHTNESS[base.scale] ?? 0)) || (a < b ? -1 : 1));
  if (j >= COMPOSITIONS / 2) p.scale = near[Math.min(near.length - 1, 1 + ((j - COMPOSITIONS / 2) >> 1))];
  const r = (x: number) => rand(n, 0x5e4, j, x);
  const pick = <T>(list: readonly T[], x: number): T => list[Math.floor(r(x) * list.length)];
  p.seed = pick(SYL, 1) + pick(SYL, 2) + pick(SYL, 3) + '-' + Math.floor(r(4) * 100);
  p.key = Math.floor(r(5) * 12);
  return p;
}

/** Kit draft `j` for seed `n`: the Curator's kit for the genre, leaned by mood and energy. */
function dress(p: Params, g: Genre, s: Required<Start>, n: number, j: number): Params {
  return assembleKit(p, g, (n ^ Math.imul(j + 1, 0x9e3779b1)) >>> 0, { warmth: 0.6 * s.mood, grit: 0.4 * s.energy });
}

// ---- the audition ------------------------------------------------------------

/** What the Artist hears in a kit: kick over bass in dB (null when one rests), and the share of low mids. */
export type Heard = { kickBass: number | null; mud: number };

/** Render `bars` bars of `params` from step `s0`, dry and unpolished, as mono. */
function renderAt(params: Params, s0: number, bars: number): Float32Array {
  const e = new Engine({ ...params, polish: false, space: 0 });
  const n0 = e.score.stepStart(s0);
  const frames = e.score.stepStart(s0 + bars * STEPS_PER_BAR) - n0;
  const L = new Float32Array(frames), R = new Float32Array(frames);
  for (let i = 0; i < frames; i += 128) {
    const k = Math.min(128, frames - i);
    e.render(L.subarray(i, i + k), R.subarray(i, i + k), n0 + i, k);
  }
  for (let i = 0; i < frames; i++) L[i] = 0.5 * (L[i] + R[i]);
  return L;
}

const rms = (x: Float32Array) => { let s = 0; for (let i = 0; i < x.length; i++) s += x[i] * x[i]; return Math.sqrt(s / Math.max(1, x.length)); };
/** Level in dB of an RMS value (basic arithmetic only, so every browser selects alike). */
const db = (x: number) => 20 * 0.30102999566398120 * dlog2(x + 1e-9);

/** Band-pass (RBJ, constant peak gain) around `f` Hz with quality `q`, on a copy. */
function band(x: Float32Array, f: number, q: number): Float32Array {
  const w = 2 * PI * f / SR, al = dsin(w) / (2 * q), a0 = 1 + al;
  const b0 = al / a0, b2 = -al / a0, a1 = -2 * dcos(w) / a0, a2 = (1 - al) / a0;
  const y = new Float32Array(x.length);
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
  }
  return y;
}

/** Share of a signal's level in the low mids (200-500 Hz), 0..1. */
function mudOf(x: Float32Array): number {
  const m = rms(band(x, 316, 1.1)), all = rms(x);
  return all > 0 ? (m * m) / (all * all) : 0;
}

/** First step of the first drop of arc `arc`: where the whole band plays. */
function dropStep(sc: ReturnType<typeof compileScore>, arc = 1): number {
  const plan = sc.arcPlanOf?.(arc);
  const k = plan ? Math.max(0, plan.kinds.indexOf(DROP)) : 0;
  return (arc * sc.arcLen + k) * sc.params.sectionBars * STEPS_PER_BAR;
}

/** What the Artist reads in a composition, from the score alone. */
export type Read = {
  /** Share of melodic steps where two parts clash a semitone apart on a note outside the chord. */
  clash: number;
  /** Share of melodic note time outside the scale the track plays in. */
  outside: number;
};

/** Read a composition where it matters: the first drops of its first two tracks. */
const readOf = (sc: ReturnType<typeof compileScore>) => readScore(sc, [dropStep(sc, 1), dropStep(sc, 3)], 8);

/** Read `bars` bars of a score from each start step. */
function readScore(sc: ReturnType<typeof compileScore>, starts: number[], bars: number): Read {
  const p = sc.params;
  const melodic = p.channels.map(c => c.role === 'bass' || c.role === 'lead' || c.role === 'arp' || c.role === 'pad');
  let steps = 0, hits = 0, all = 0, outside = 0;
  for (const s0 of starts) {
  let sounding: { midi: number; end: number }[][] = p.channels.map(() => []);
  for (let s = s0; s < s0 + bars * STEPS_PER_BAR; s++) {
    const ctx = sc.context(s);
    const tonic = p.key + ctx.shift;
    const ch = ctx.h ? ctx.h.prog.chords[ctx.chord] : null;
    const pcs = ch ? ch.tones.map(t => (t + p.key + ctx.shift) % 12) : null;
    sc.cells(s).forEach((cell, k) => {
      if (!melodic[k]) return;
      if (cell === 'off') { sounding[k] = []; return; }
      if (!cell) return;
      sounding[k] = cell.map(x => ({ midi: x.midi, end: s + Math.max(1, x.len) }));
      for (const x of cell) {
        const len = Math.min(Math.max(1, x.len), 16);
        all += len;
        if (ctx.h && !ctx.h.scale.includes((((x.midi - tonic) % 12) + 12) % 12)) outside += len;
      }
    });
    sounding = sounding.map(l => l.filter(x => x.end > s));
    const now: [number, number][] = [];
    sounding.forEach((l, k) => { for (const x of l) now.push([k, x.midi]); });
    if (!now.length) continue;
    steps++;
    const out = (m: number) => !!pcs && !pcs.includes(((m % 12) + 12) % 12);
    let clash = false;
    for (let a = 0; a < now.length && !clash; a++) for (let z = a + 1; z < now.length; z++) {
      const iv = Math.abs(now[a][1] - now[z][1]) % 12;
      if (now[a][0] !== now[z][0] && (iv === 1 || iv === 11) && (out(now[a][1]) || out(now[z][1]))) { clash = true; break; }
    }
    if (clash) hits++;
  }
  }
  return { clash: steps ? hits / steps : 0, outside: all ? outside / all : 0 };
}

/** Audition a station: a few seconds of its first drop, and its kick and bass alone. */
export function audition(params: Params): Heard {
  const sc = compileScore(params);
  const p = sc.params, s0 = dropStep(sc);
  const mix = renderAt(p, s0, AUDITION.mix);
  const solo = (role: string) => {
    const k = p.channels.findIndex(c => c.on && c.role === role);
    if (k < 0) return null;
    const level = db(rms(renderAt({ ...p, channels: p.channels.map((c, j) => ({ ...c, on: j === k })) }, s0, AUDITION.solo)));
    return level > -60 ? level : null; // resting in this bar: not heard
  };
  const kick = solo('kick'), bass = solo('bass');
  return { kickBass: kick !== null && bass !== null ? kick - bass : null, mud: mudOf(mix) };
}

/** How far a kit strays from the genre's own kit on the same music, beyond the tolerances (0 passes). */
export function strayOf(heard: Heard, home: Heard): number {
  const kb = heard.kickBass !== null && home.kickBass !== null ? Math.abs(heard.kickBass - home.kickBass) : 0;
  return Math.max(0, kb - TOL.kickBass) / TOL.kickBass + Math.max(0, heard.mud - home.mud - TOL.mud) / TOL.mud;
}

/** One step of the selection: a draft and what the Artist made of it. */
export type Tried = { params: Params; read?: Read; heard?: Heard; stray: number };

/**
 * The Artist's selection. First the composition: up to COMPOSITIONS drafts
 * of key and composition seed, read from the score (no audio), keeping the
 * first whose drops neither clash nor leave the scale, else the closest. Then the kit: the
 * genre's own kit is auditioned on that composition, then up to CANDIDATES
 * kits from the Curator; the first that holds the balance of the genre's
 * kit is kept, else the closest, else the genre's own kit.
 */
export function select(n: number, start: Start = {}): { start: Required<Start>; params: Params; compositions: Tried[]; kits: Tried[] } {
  n >>>= 0;
  const s = startOf(n, start);
  const g = PRESETS[s.genre] as Genre;
  const base = frame(s);
  // the genre as written sets the bar: a palette with dominants in minor
  // leaves the scale more than a modal one, and may
  const own = readOf(compileScore(resolveParams(g)));
  const lim = { clash: Math.max(TOL.clash, own.clash), outside: Math.max(TOL.outside, own.outside + TOL.outside / 2) };
  const compositions: Tried[] = [];
  for (let j = 0; j < COMPOSITIONS; j++) {
    const params = compose(base, g, n, j);
    const sc = compileScore(params);
    const read = readOf(sc);
    const stray = Math.max(0, read.clash - lim.clash) / TOL.clash + Math.max(0, read.outside - lim.outside) / TOL.outside;
    compositions.push({ params, read, stray });
    if (stray === 0) break;
  }
  const song = compositions.reduce((a, b) => (b.stray < a.stray ? b : a)).params;
  const home = audition(song);
  const kits: Tried[] = [{ params: song, heard: home, stray: TOL_HOME }];
  for (let j = 0; j < CANDIDATES; j++) {
    const params = dress(song, g, s, n, j);
    const heard = audition(params);
    const stray = strayOf(heard, home);
    kits.push({ params, heard, stray });
    if (stray === 0) break;
  }
  const best = kits.reduce((a, b) => (b.stray < a.stray ? b : a));
  return { start: s, params: resolveParams(best.params), compositions, kits };
}

/** A station the Artist selects from seed `n` and the start parameters. */
export function selectStation(n: number, start: Start = {}): Params {
  return select(n, start).params;
}
