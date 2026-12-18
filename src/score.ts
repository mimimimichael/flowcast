// The score: a tracker whose patterns are generated from hashes.
//
// Structure, top down:
//   section  `sectionBars` bars. Each channel plays or rests for a whole
//            section (`presence`). The last bar may get fills.
//   theme    every `evolve` sections a new theme starts: new chord
//            progression, new patterns.
//   slot     a section is cut into pattern slots of `patternBars` bars. The
//            `form` (e.g. AABA) says which of the theme's patterns plays in
//            each slot, so material repeats like an order list.
//   pattern  `patternBars * 16` rows per channel, generated as a whole from
//            (seed, channel, theme, letter). Notes are scale degrees relative
//            to the current chord root, so a pattern transposes with the
//            chords, like transposed tracks in old C64 tunes. `variation`
//            re-rolls single rows each time a pattern is played.
//   row      one 16th step. A row holds notes with tracker effects:
//            arpeggio, portamento (glide), vibrato.
//
// On top of that sits the arrangement (`arrange`): sections are grouped into
// arcs (one theme long, or 4 sections), and each section in an arc is a
// groove, a breakdown or a drop. Breakdowns strip the drums and bass, the
// end of the section before a drop builds up (snare roll, noise riser,
// filters opening, a short silence), and drops bring every channel in.
// Filters and accents follow the energy of the section. The kick can duck
// the melodic channels (`duck`): the engine does that from the kick events.
//
// Everything is a pure function of (params, step): no state is carried from
// one step to the next, so any moment of the song can be computed directly.
// Patterns are cached, but the cache only saves work.

import { SR, STEPS_PER_BAR, WAVE, FILTER, WAVE_NAMES, FILTER_NAMES } from './constants.ts';
import { hash, rand, seedOf } from './prng.ts';
import { mtof, dsin, dcos, dexp2, clamp, PI } from './math.ts';
import { SCALES, PROGRESSIONS, ARPS, RHYTHMS, resolveParams, setPatch, type Channel, type ParamsInput } from './schema.ts';
import { PATCHES, SOUND_KNOBS, kitPatch } from './patches.ts';
import { fits, isTuned, matchGain, paletteOf } from './match.ts';
import { ROLE_CATEGORIES, patchesIn } from './library.ts';
import { paletteFor, chordScale, voiceLead, type Progression } from './harmony.ts';
import type { VoiceSpec } from './voice.ts';
import { MELODY_RHYTHMS, MELODY_CONTOURS, rhythmCell } from './melody.ts';
import { GROOVES, grooveLine, BASS_STEP } from './grooves.ts';

export { SCALES, PROGRESSIONS, FORMS, ARPS, ROLES, RHYTHMS, DEFAULT_PARAMS, resolveParams } from './schema.ts';

const DRUM_NOTES: Record<string, number> = { kick: 33, snare: 96, hat: 120, clap: 110, ohat: 118, perc: 76 };
const MELODIC: Record<string, number> = { bass: 1, lead: 1, arp: 1, pad: 1 };
const MAX_TIE = 16; // rows: longest legato connection for a glide
const CACHE_LIMIT = 512;

// Arrangement: section kinds, their energy, and who sits out a breakdown.
const GROOVE = 0, BREAK = 1, DROP = 2;
const ENERGY = [0.7, 0.45, 1];
const BREAK_LIFT = 2.4; // what is left in a breakdown plays louder
const DROP_LIFT = 1.12; // and a drop a touch louder than a groove (+1 dB)
const BREAK_MUTE: Record<string, number> = { kick: 1, snare: 1, clap: 1, hat: 1, ohat: 1, perc: 1, bass: 1 };
const TAIL_MUTE: Record<string, number> = { kick: 1, bass: 1 };
const TAIL_BACK: Record<string, number> = { hat: 1, ohat: 1, perc: 1 }; // return during the build
const GAP = 2; // silent rows right before a drop
const RISER_LEVEL = 0.1;
const ROLL_DENSITY: Record<string, number> = { 4: 1, 2: 0.7071067811865476, 1: 0.5 }; // 1/sqrt(hits per beat)

// Motifs and groove.
const HOOK_THEMES = 3; // themes a hook lasts
const STAB_MOVES = [2, -1, 3, -2, 4, 1];
const INVERSION_MOVES = [1, -1, 2, 1, -2, -1];
// Studio mix. Trims bring each role to a sensible level next to the kick
// (measured over all genres: hats sat 40 dB below it, claps 27 dB), sends
// feed the reverb, and the master is driven a little into the soft clipper.
const TRIM: Record<string, number> = { snare: 3.2, clap: 8.9, hat: 11.2, ohat: 6, perc: 2.5, pad: 1.12, lead: 1.19, arp: 3.2 };
const SEND: Record<string, number> = { snare: 0.25, clap: 0.3, hat: 0.1, ohat: 0.15, perc: 0.2, lead: 0.25, arp: 0.3, pad: 0.35 };
const PAD_SPREAD = 0.25;
// Polish (studio mix): high-pass corners per role, so only kick and bass own
// the low end; a presence lift on the parts that carry the tune; and width,
// small pan moves per hit on the parts that repeat fast.
const EQ_HP: Record<string, number> = { bass: 35, snare: 100, clap: 140, perc: 160, hat: 350, ohat: 300, lead: 180, arp: 220, pad: 160 };
const EQ_PRES: Record<string, number> = { lead: 0.8, arp: 0.5, pad: 0.3, snare: 0.3, clap: 0.3, hat: 0.5, ohat: 0.4, perc: 0.3 };
const WIDTH: Record<string, number> = { hat: 0.12, ohat: 0.18, perc: 0.28, arp: 0.22 };
const EQ_MUD: Record<string, number> = { pad: 0.5, bass: 0.3, lead: 0.25, arp: 0.25, snare: 0.2 };
const HAAS: Record<string, number> = { pad: 0.011, arp: 0.009, ohat: 0.006, perc: 0.007 }; // seconds; the side alternates per row
const POLISH_PAD_SPREAD = 0.4;
const STUDIO_GAIN = 1.8;
const DRIFT = 0.04; // semitones
const VEL_BRIGHT = 1.2; // octaves of cutoff per unit of velocity
const CLICK_OF: Record<string, number> = { kick: 0.35, snare: 0.25, clap: 0.15, perc: 0.15 };
// Expression (`expr`): no two hits alike, and velocity shapes the sound.
const HIT_PITCH = 0.06; // semitones of pitch scatter per drum hit (either way)
const HIT_VEL_PITCH = 0.25; // semitones higher per unit of velocity (a harder hit)
const HIT_DECAY = 0.06; // decay scatter per drum hit
const HIT_VEL_DECAY = 0.3; // longer decay per unit of velocity
const HIT_CUT = 0.08; // cutoff scatter per drum hit
const VEL_TONE = 0.35; // pluck, mallet and percussion hardness per unit of velocity
const VEL_MOD = 0.4; // filter envelope and FM depth per unit of velocity
const VEL_CLICK = 0.6; // transient per unit of velocity
// A filter envelope of its own: a pluck on parts whose patch has none
// (octaves at full velocity, decay in seconds), and a faster, lower one
// under the patch's own envelope.
const FENV_AMT: Record<string, number> = { bass: 0.8, arp: 0.6, lead: 0.4 };
const FENV_DECAY: Record<string, number> = { bass: 0.16, arp: 0.14, lead: 0.3 };
const FENV_SPEED = 0.75; // filter decay relative to the amp decay
const FENV_SUSTAIN = 1; // filter sustain relative to the amp sustain
const FENV_SETTLE = 0.5; // the cutoff a pluck settles to, in octaves below the patch's per octave of pluck
const WANDER = 0.035; // semitones of slow analog pitch drift inside a note
const WARM = 0.08; // gentle cubic saturation before the filter (oscillator synths)
const RESPOND = 0.75;
const PHRASE_BARS = 8;
const BACK_VEL = 0.6; // background melodic parts while another one leads
const BACK_DAMP = 0.7;
// Conductor.
const PLAN_CANDIDATES = 8;
const TEMPO_CYCLE = 16; // arcs before the tempo map repeats
const TEMPO_SPAN = 8; // BPM an arc may sit off the home tempo at tempoDrift 1
const KEY_MOVES = [5, -5, 7, 2, -2, 3];
// The planner (`plan`): arcs group into tracks, like records in a DJ set.
const TRACK_ARCS = 2; // divides TEMPO_CYCLE
const TRACK_KEYS = [5, 0, -5]; // a track's key: home, or a fifth away either way (circle of fifths)
const SWAP_ROLES: Record<string, number> = { lead: 1, arp: 1, pad: 1 };
// The drift field also swaps these, hard on the first beat of an arc (a DJ's
// EQ swap) where melodic parts crossfade.
const DRIFT_SWAP: Record<string, number> = { bass: 0.25, hat: 0.3, ohat: 0.3, perc: 0.35 };
const XFADE_BARS = 16; // crossfade of a melodic part into its new sound
const MUTE_ROLES: Record<string, number> = { snare: 1, clap: 1, hat: 1, ohat: 1, perc: 1, lead: 1, arp: 1, pad: 1 }; // chance a responder rests where the lead starts a note
const PAD_CENTER = 5; // pad voicings gather around this many semitones above the channel's key note
const GHOST = [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 1]; // ghost note rows of a bar
const GHOST_VEL = 0.3;
// Accent per row of a bar (index 0 = downbeat), by role. Missing roles: flat.
const ACCENT: Record<string, number[]> = {
  kick: [1, .8, .8, .8, .9, .8, .8, .8, .95, .8, .8, .8, .9, .8, .8, .8],
  snare: [.75, .65, .7, .65, 1, .65, .7, .7, .75, .65, .7, .65, 1, .65, .75, .7],
  hat: [.7, .45, 1, .5, .65, .45, 1, .55, .7, .45, 1, .5, .65, .45, 1, .6],
  perc: [1, .6, .8, .65, .9, .6, .8, .65, 1, .6, .8, .65, .9, .6, .8, .7],
  bass: [1, .75, .85, .75, .95, .75, .85, .8, 1, .75, .85, .75, .95, .75, .85, .8],
  lead: [1, .8, .9, .8, .95, .8, .9, .8, 1, .8, .9, .8, .95, .8, .9, .85],
};
ACCENT.clap = ACCENT.snare;
ACCENT.ohat = ACCENT.hat;
ACCENT.arp = ACCENT.lead;
// Micro-timing in seconds: laid-back backbeat, pushed percussion. Delays
// only, shorter than the shortest row minus the largest swing.
const LATE: Record<string, number> = { snare: 0.006, clap: 0.007, perc: 0.004 };
const HAT_JITTER = 0.003;
export const DUCK_ATTACK = 96; // samples (2 ms) for the sidechain to pull down

function floorDiv(a: number, b: number): number {
  return Math.floor(a / b);
}

function mod(a: number, b: number): number {
  return ((a % b) + b) % b;
}

function arpOrder(offs: number[], dir: string): number[] {
  if (dir === 'down') return offs.slice().reverse();
  if (dir === 'updown' && offs.length > 2) return offs.concat(offs.slice(1, -1).reverse());
  return offs;
}

/**
 * Compile params into a score object with `events(step, out)`.
 * Events are pushed in a canonical order; the engine relies on that order.
 */
/** A note in a pattern row. Melodic notes carry a degree (`d`, or `kd` in key space, `ct` a chord tone, `vx` a pad voice), drums a MIDI note (`m`). */
export type PatNote = {
  d?: number; m?: number; v: number; len: number;
  /** row this note glides from */
  from?: number;
  vx?: number; sh?: number; kd?: number; s?: number; ct?: number;
};
/** A pattern: one entry per row, null for a rest. */
export type Rows = (PatNote[] | null)[];
/** A theme's harmony: its progression, pad voicings and chord scales. */
export type Harmony = { prog: Progression; voicing: number[][]; cs: number[][] };
/** A score event: a voice to start at sample `start`. */
export type ScoreEvent = { start: number; order: number; spec: VoiceSpec; kick: boolean };
/** A compiled score (see compileScore). */
export type Score = ReturnType<typeof compileScore>;

export function compileScore(params: ParamsInput) {
  type Chan = ReturnType<typeof makeChan> & { responds?: boolean };
  type Ctx = ReturnType<typeof context>;
  /** The conductor's plan of an arc: section kinds, layers, breakdown, key shifts, sound swaps. */
  type ArcPlan = { kinds: number[]; layers: number[]; b: number; shift: number[]; swap: Map<number, Chan> };
  const p = resolveParams(params);
  const seed = seedOf(p.seed);
  const sps = Math.round(SR * 15 / p.bpm); // samples per row (16th) at the home tempo, integer
  const tick = sps / p.ticks;
  const scale = SCALES[p.scale];
  const L = scale.length;
  const formIdx = [...p.form].map(ch => ch.charCodeAt(0) - 65);
  const patRows = p.patternBars * STEPS_PER_BAR;
  const cache = new Map<string, Rows>();

  const chans: Chan[] = p.channels.map(makeChan);

  function makeChan(c: Channel, i: number) {
    const fixedArp = Array.isArray(ARPS[c.arp]) ? arpOrder(ARPS[c.arp] as number[], c.arpDir) : null;
    return {
      ...c,
      index: i,
      waveId: Math.max(0, WAVE_NAMES.indexOf(c.wave)),
      filterId: Math.max(0, FILTER_NAMES.indexOf(c.filter)),
      melodic: !!MELODIC[c.role],
      drumNote: c.note || DRUM_NOTES[c.role] || 60,
      fixedArp,
      arpLen: Math.max(16, Math.round(c.arpSpeed * tick)),
      maxRows: Math.max(2 * c.gate, MAX_TIE),
      grid: RHYTHMS[c.rhythm] ? [...RHYTHMS[c.rhythm]!].map(ch => ch === 'x') : null,
      wobblePeriod: Math.max(1, Math.round(c.wobbleSteps * sps)),
    };
  }

  // Mix (`mix` = studio): level trims per role, reverb sends, stereo pads, master gain.
  const studio = p.mix === 'studio';
  const polish = studio && !!p.polish;
  const expr = studio && !!p.expr;

  // Voices that listen to each other (theory composer): the lead, the bass,
  // and responders (arps and chord stabs) that leave room for the lead.
  const leadCh = chans.find(c => c.on && c.role === 'lead') || null;
  const bassCh = chans.find(c => c.on && c.role === 'bass') || null;
  for (const c of chans) c.responds = c !== leadCh && (c.role === 'arp' || (c.role === 'pad' && c.arp === 'off' && c.gate <= 2));

  // Arrangement. Below 0.5, `arrange` only shapes filters and accents; from
  // 0.5 up, sections also change who plays.
  const A = p.arrange;
  const full = A >= 0.5;
  const arcLen = Math.max(p.evolve, Math.ceil(64 / p.sectionBars), 2); // sections, 64 bars or more

  // ---- tempo map (`tempoDrift`) ----------------------------------------------
  // Each arc may sit a few BPM off the home tempo. The offsets repeat every
  // TEMPO_CYCLE arcs, so the sample position of any step is a closed form:
  // whole cycles plus a prefix sum inside the cycle. Rows stay integer
  // samples; with tempoDrift 0 this is exactly step * sps.
  const blockSteps = arcLen * p.sectionBars * STEPS_PER_BAR;
  const planned = !!p.plan && p.conduct > 0 && full;
  const tempoSps: number[] = [], tempoAt = [0];
  {
    const pts = [0, 1, 2, 3].map(j => 2 * rand(seed, -30, j) - 1);
    for (let k = 0; k < TEMPO_CYCLE; k++) {
      // with the planner a whole track keeps one tempo
      const kk = planned ? k - mod(k, TRACK_ARCS) : k;
      const j = floorDiv(kk, 4), f = (kk - 4 * j) / 4, s = f * f * (3 - 2 * f);
      const w = pts[j] + (pts[(j + 1) % 4] - pts[j]) * s;
      const bpm = clamp(p.bpm + Math.round(TEMPO_SPAN * p.tempoDrift * w), 40, 240);
      tempoSps.push(p.tempoDrift > 0 ? Math.round(SR * 15 / bpm) : sps);
      tempoAt.push(tempoAt[k] + blockSteps * tempoSps[k]);
    }
  }
  const tempoCycle = tempoAt[TEMPO_CYCLE];
  const spsMax = Math.max(...tempoSps);
  /** Samples per row at a step. */
  const spsAt = (step: number) => tempoSps[mod(floorDiv(step, blockSteps), TEMPO_CYCLE)];
  /** First sample of a step. */
  function stepStart(s: number) {
    const a = floorDiv(s, blockSteps), k = mod(a, TEMPO_CYCLE);
    return floorDiv(a, TEMPO_CYCLE) * tempoCycle + tempoAt[k] + (s - a * blockSteps) * tempoSps[k];
  }
  /** The step a sample falls in. */
  function stepAt(n: number) {
    const c = floorDiv(n, tempoCycle), r = n - c * tempoCycle;
    let k = 0;
    while (k < TEMPO_CYCLE - 1 && tempoAt[k + 1] <= r) k++;
    return (c * TEMPO_CYCLE + k) * blockSteps + floorDiv(r - tempoAt[k], tempoSps[k]);
  }
  const tailBars = Math.max(1, Math.min(4, floorDiv(p.sectionBars, 2)));
  const tailRows = tailBars * STEPS_PER_BAR;
  const roll = chans.find(c => c.on && c.role === 'snare') || chans.find(c => c.on && c.role === 'clap') || null;
  // A breakdown keeps pads, leads and arps; a station without any keeps
  // everything but the kick.
  const breakMute = chans.some(c => c.on && c.presence > 0 && !BREAK_MUTE[c.role]) ? BREAK_MUTE : { kick: 1 };
  const duckLen = p.duck > 0 ? Math.round(p.duckTime * SR) : 0;

  // ---- the conductor (`conduct`) ------------------------------------------
  // Plans each arc as a whole, the way a producer arranges a track: which
  // sections are grooves, the breakdown and drops; which channels play in
  // each groove, layered in one by one towards the breakdown; a key for the
  // arc (and sometimes a lift for the last drop); and sometimes a new sound
  // for one melodic channel. It draws several candidate plans from the seed
  // and keeps the one whose energy follows a tension curve best while
  // changing something, but not too much, from section to section. A plan
  // is a pure function of (seed, arc), so it is computed, never replayed.
  const conduct = p.conduct > 0 && full;
  const arcPlanCache = new Map<number, ArcPlan>();
  const CORE: Record<string, number> = { kick: 1, bass: 1 };
  const drift = p.drift;
  // Phrase grammar (`phrase`): material repeats exactly inside a phrase of
  // PHRASE_BARS bars; variation is placed (turnarounds on the 4th and 8th
  // bar), and every change of the drift field lands on a phrase line.
  const phrase = !!p.phrase;

  // ---- the drift field (`drift`) --------------------------------------------
  // Smooth seeded value noise: a random walk a listener can join anywhere,
  // since its value at a step is computed from the step alone.
  function wander(key: number, step: number, bars: number) {
    const x = step * p.driftRate / (bars * STEPS_PER_BAR);
    const i = floorDiv(x, 1), f = x - i, s = f * f * (3 - 2 * f);
    const a = rand(seed, -20, key, i), b = rand(seed, -20, key, i + 1);
    return 2 * (a + (b - a) * s) - 1;
  }
  // Three walks on cycles that never line up (8, 21 and 55 bars).
  const drifted = (key: number, step: number) => 0.5 * wander(key, step, 8) + 0.33 * wander(key + 1, step, 21) + 0.17 * wander(key + 2, step, 55);
  /** A part's macros and level at a step: its own setting plus the drift. */
  function macrosAt(c: Chan, step: number) {
    if (drift <= 0) return { bright: c.bright, motion: c.motion, grit: c.grit, wet: c.wet, level: 1 };
    const k = 1000 + c.index * 16;
    return {
      bright: clamp(c.bright + 0.5 * drift * drifted(k, step), -1, 1),
      motion: c.melodic ? clamp(c.motion + 0.5 * drift * (drifted(k + 3, step) + 0.2), 0, 1) : c.motion,
      grit: clamp(c.grit + 0.3 * drift * drifted(k + 6, step), 0, 1),
      wet: clamp(c.wet + 0.4 * drift * (drifted(k + 9, step) + 0.4), 0, 1),
      level: dexp2(0.35 * drift * drifted(k + 12, step)), // a hand on the fader, about +-1.5 dB
    };
  }
  /** Mute jam: a part sits out a few bars now and then (bar-aligned). */
  function jamMuted(c: Chan, step: number) {
    if (drift <= 0 || !MUTE_ROLES[c.role]) return false;
    if (planned && phrase) return phraseMove(step, 0) === c.index;
    // phrase grammar: a part sits out whole phrases, never a stray bar
    const unit = phrase ? PHRASE_BARS : 1;
    const bar = floorDiv(step, unit * STEPS_PER_BAR) * unit * STEPS_PER_BAR;
    return wander(2000 + c.index, bar, phrase ? 13 * PHRASE_BARS / 4 : 13) < -0.85 + 0.4 * drift;
  }

  const LIFT: Record<string, number> = { trance: 1, pop: 1, rave: 1, retro: 1 };

  // Patches a melodic channel may switch to: what the kits use for its role,
  // with a release no longer than lookback allows.
  function swapRelease(c: Chan) {
    return conduct && (SWAP_ROLES[c.role] || (drift > 0 && DRIFT_SWAP[c.role])) ? Math.max(c.release * 1.5, 0.3) : c.release;
  }
  // The sound a channel plays, and the station's style: what swaps must fit.
  const soundName = (c: Chan) => (c.patch === 'kit' ? kitPatch(p.kit, c.role) : c.patch);
  const styles = paletteOf(chans.filter(c => c.on).map(soundName));
  /** Channel `c` wearing sound `name`, as loud as its own sound. */
  function swapTo(c: Chan, name: string) {
    const o = setPatch(p, c.index, name).channels[c.index];
    o.gain = matchGain(c.role, soundName(c), c.gain, name, o.gain, c.gate);
    return makeChan(o, c.index);
  }
  function swapCandidates(c: Chan): string[] {
    const out: string[] = [];
    // a channel tuned away from its patch keeps its sound
    if (c.patch !== 'custom' && c.patch !== 'gen' && isTuned(p.channels[c.index], setPatch(p, c.index, c.patch).channels[c.index], SOUND_KNOBS)) return out;
    for (const cat of ROLE_CATEGORIES[c.role] || []) {
      for (const name of patchesIn(cat)) {
        const pv = PATCHES[name];
        if (name === c.patch) continue;
        if (((pv.release as number | undefined) ?? 0.1) > swapRelease(c)) continue;
        if (c.gate <= 2 && ((pv.attack as number | undefined) ?? 0.002) > 0.05) continue; // stabs stay snappy
        if (!fits(c.role, soundName(c), name, styles, c.gate)) continue; // keeps style, feel and room
        out.push(name);
      }
    }
    return out.sort();
  }

  function arcPlanOf(arc: number): ArcPlan {
    let plan = arcPlanCache.get(arc);
    if (plan) return plan;
    const E = arcLen;
    const on = chans.filter(c => c.on && c.presence > 0);
    // PLAN_CANDIDATES > 0, so some candidate always wins
    let best: ArcPlan | null = null, bestCost = Infinity;
    for (let j = 0; j < PLAN_CANDIDATES; j++) {
      const r = (x: number) => rand(seed, -6, arc, j, x);
      const b = E >= 5 && r(1) < 0.4 ? E - 3 : E - 2; // breakdown
      const kinds = [];
      for (let k = 0; k < E; k++) kinds.push(k < b ? GROOVE : k === b ? BREAK : DROP);
      if (b >= 4 && r(2) < 0.5) kinds[floorDiv(b, 2)] = DROP; // an early peak
      // layering: core channels, then the rest in a seeded order
      const rest = on.filter(c => !CORE[c.role]).map(c => c.index)
        .sort((x, y) => rand(seed, -7, arc, j, x) - rand(seed, -7, arc, j, y));
      // a gentler conductor starts with more of the band already playing
      const start = Math.min(rest.length, 1 + floorDiv(r(3) * 2, 1) + floorDiv((1 - p.conduct) * rest.length, 1));
      const layers = [];
      let mask = 0;
      for (const c of on) if (CORE[c.role]) mask |= 1 << c.index;
      for (let k = 0; k < E; k++) {
        const g = kinds.slice(0, k + 1).filter(x => x === GROOVE).length - 1;
        const n = Math.min(rest.length, start + floorDiv(g * (rest.length - start + 1), Math.max(1, b - 1)));
        let m = mask;
        for (let x = 0; x < n; x++) m |= 1 << rest[x];
        layers.push(m);
      }
      // cost: distance from the tension curve, plus sameness and overload
      let cost = 0;
      const total = on.length || 1;
      for (let k = 0; k < E; k++) {
        const energy = kinds[k] === BREAK ? 0.35 : kinds[k] === DROP ? 1 : bits(layers[k]) / total;
        const target = k < b ? 0.4 + 0.5 * k / Math.max(1, b - 1) : k === b ? 0.35 : 1;
        cost += (energy - target) * (energy - target);
        if (k > 0 && kinds[k] === GROOVE && kinds[k - 1] === GROOVE) {
          const changes = bits(layers[k] ^ layers[k - 1]);
          if (changes === 0) cost += 0.15;
          if (changes > 2) cost += 0.1 * (changes - 2);
        }
      }
      if (cost < bestCost) { bestCost = cost; best = { kinds, layers, b } as ArcPlan; }
    }
    // key: the arc may sit a fourth or fifth or a step away from home; a
    // lift for the last drop in styles that like it
    const kr = (x: number) => rand(seed, -8, arc, x);
    const shift = planned ? trackKey(floorDiv(arc, TRACK_ARCS))
      : arc % 2 && kr(1) < 0.5 * p.conduct ? KEY_MOVES[floorDiv(kr(2) * KEY_MOVES.length, 1)] : 0;
    best!.shift = best!.kinds.map(() => shift);
    // the planner keeps the lift for the last drop of a track
    const liftHere = !planned || mod(arc, TRACK_ARCS) === TRACK_ARCS - 1;
    if (liftHere && LIFT[p.harmony] && kr(3) < 0.35 * p.conduct) best!.shift[E - 1] += kr(4) < 0.5 ? 1 : 2;
    best!.swap = new Map();
    if (planned && mod(arc, TRACK_ARCS) !== 0) {
      // a track keeps its sounds: the same swaps as its first arc
      best!.swap = arcPlanOf(arc - mod(arc, TRACK_ARCS)).swap;
    } else if (drift > 0) {
      // the drift field: every part may wear another sound for this arc,
      // melodic parts more often than the groove
      for (const c of on) {
        const chance = p.swapRate * p.conduct * (SWAP_ROLES[c.role] ? 0.9 : 1.6 * (DRIFT_SWAP[c.role] || 0));
        if (!(rand(seed, -21, arc, c.index) < chance)) continue;
        const cand = swapCandidates(c);
        if (!cand.length) continue;
        const name = cand[floorDiv(rand(seed, -22, arc, c.index) * cand.length, 1)];
        best!.swap.set(c.index, swapTo(c, name));
      }
    }
    // a new sound for one melodic channel
    const swappable = on.filter(c => SWAP_ROLES[c.role]);
    if (best!.swap.size === 0 && (!planned || mod(arc, TRACK_ARCS) === 0) && drift <= 0 && swappable.length && kr(5) < 0.5 * p.conduct) {
      const c = swappable[floorDiv(kr(6) * swappable.length, 1)];
      const cand = swapCandidates(c);
      if (cand.length) {
        const name = cand[floorDiv(kr(7) * cand.length, 1)];
        best!.swap.set(c.index, swapTo(c, name));
      }
    }
    plan = best!;
    if (arcPlanCache.size >= CACHE_LIMIT) arcPlanCache.clear();
    arcPlanCache.set(arc, plan);
    return plan;
  }

  /**
   * Key of a track (planner): a smooth seeded walk over home and the keys a
   * fifth either way, so neighbouring tracks are at most a fifth apart and
   * the set keeps coming home.
   */
  function trackKey(track: number) {
    const x = track / 3, i = floorDiv(x, 1), f = x - i, sm = f * f * (3 - 2 * f);
    const a = rand(seed, -31, i), b = rand(seed, -31, i + 1);
    const v = 1.5 + (a + (b - a) * sm - 0.5) * TRACK_KEYS.length * p.conduct; // conduct 0: always home
    return TRACK_KEYS[clamp(floorDiv(v, 1), 0, TRACK_KEYS.length - 1)];
  }

  /**
   * The planner's change budget: per phrase at most one part sits out
   * (`what` 0) and at most one line shifts (`what` 1). Returns the channel
   * index, or -1. The part that leads the section never sits out.
   */
  const moveCache = new Map();
  function phraseMove(step: number, what: number) {
    const ph = floorDiv(step, PHRASE_BARS * STEPS_PER_BAR);
    const key = ph * 2 + what;
    let m = moveCache.get(key);
    if (m !== undefined) return m;
    const section = floorDiv(ph * PHRASE_BARS, p.sectionBars);
    const fg = foreground(section);
    const cand = chans.filter(c => c.on && c.presence > 0 && (what ? c.role === 'arp' || c.role === 'perc' : MUTE_ROLES[c.role] && c.index !== fg));
    m = -1;
    // a part only sits out a band of four or more
    if (!what && chans.filter(c => c.on && c.presence > 0).length < 4) cand.length = 0;
    if (cand.length && rand(seed, -32 - what, ph) < (what ? 0.6 : 0.5) * drift) m = cand[floorDiv(rand(seed, -34 - what, ph) * cand.length, 1)].index;
    if (moveCache.size >= CACHE_LIMIT) moveCache.clear();
    moveCache.set(key, m);
    return m;
  }

  /** The channel as it sounds in an arc (its home sound or the arc's swap). */
  function soundAt(c: Chan, arc: number) {
    return conduct ? arcPlanOf(arc).swap.get(c.index) || c : c;
  }

  function bits(m: number) {
    let n = 0;
    for (; m; m &= m - 1) n++;
    return n;
  }

  const lookback = Math.max(spsMax, ...chans.map(c => Math.ceil(c.maxRows * spsMax) + Math.round(swapRelease(c) * SR)),
    full ? tailRows * spsMax + Math.round(0.05 * SR) : 0, duckLen + DUCK_ATTACK) + 2 * spsMax;

  /** Section kind: groove, breakdown or drop. */
  function kind(section: number) {
    if (A <= 0) return GROOVE;
    if (conduct) return arcPlanOf(floorDiv(section, arcLen)).kinds[mod(section, arcLen)];
    const arc = floorDiv(section, arcLen), k = section - arc * arcLen;
    if (k === arcLen - 1) return DROP;
    if (k === arcLen - 2) return BREAK;
    if (k === 0) return GROOVE;
    return hash(seed, -2, arc, k) < 0x60000000 ? DROP : GROOVE;
  }

  // Theory composer: progressions from the harmony library, chord scales,
  // voice-led pad voicings (see harmony.ts), one set per theme.
  const theory = p.composer === 'theory';
  const palette = theory ? paletteFor(p.harmony, p.scale) : null;
  const harmCache = new Map<number, Harmony>();

  function harmonyOf(theme: number) {
    let h = harmCache.get(theme);
    if (h) return h;
    const prog = p.progression >= 0
      ? palette![p.progression % palette!.length]
      : palette![floorDiv(hash(seed, -1, theme) * palette!.length, 4294967296)];
    h = {
      prog,
      voicing: voiceLead(prog.chords, PAD_CENTER, 4),
      cs: prog.chords.map(ch => chordScale(scale, ch.tones)),
    };
    if (harmCache.size >= CACHE_LIMIT) harmCache.clear();
    harmCache.set(theme, h);
    return h;
  }

  // Chord at a bar of a section: index, and rows left until the next chord.
  function chordAt(h: Harmony, barInSection: number, i: number) {
    const prog = h.prog;
    const barPos = barInSection % (prog.units * p.chordBars);
    let k = 0;
    while ((prog.chords[k].at! + prog.chords[k].dur) * p.chordBars <= barPos) k++;
    const end = (prog.chords[k].at! + prog.chords[k].dur) * p.chordBars;
    return { chord: k, left: (end - barPos) * STEPS_PER_BAR - i };
  }

  /** Semitones above the key of degree d of a chord scale, counted from the chord root. */
  function csDegree(cs: number[], root: number, d: number) {
    const n = cs.length;
    const idx = cs.indexOf(root % 12) + d;
    const o = floorDiv(idx, n);
    return cs[idx - o * n] + 12 * o + (root % 12 > 6 ? -12 : 0); // roots nearest the tonic
  }

  /** Semitones above the tonic of a scale degree (any integer). */
  function semis(deg: number) {
    const o = floorDiv(deg, L);
    return scale[deg - o * L] + 12 * o;
  }

  function context(step: number) {
    const bar = floorDiv(step, STEPS_PER_BAR);
    const section = floorDiv(bar, p.sectionBars);
    const barInSection = bar - section * p.sectionBars;
    const theme = conduct ? floorDiv(section, planned ? arcLen * TRACK_ARCS : arcLen) : p.evolve ? floorDiv(section, p.evolve) : 0;
    const slot = floorDiv(barInSection, p.patternBars);
    let h: Harmony | null = null, chord: number, left = 0;
    if (theory) {
      h = harmonyOf(theme);
      ({ chord, left } = chordAt(h, barInSection, step - bar * STEPS_PER_BAR));
    } else {
      const prog = p.progression >= 0
        ? PROGRESSIONS[p.progression]
        : PROGRESSIONS[floorDiv(hash(seed, -1, theme) * PROGRESSIONS.length, 4294967296)];
      chord = prog[floorDiv(barInSection, p.chordBars) % prog.length];
    }
    return {
      step,
      bar,
      i: step - bar * STEPS_PER_BAR,
      section,
      barInSection,
      theme,
      slot,
      letter: formIdx[slot % formIdx.length],
      row: step - (section * p.sectionBars + slot * p.patternBars) * STEPS_PER_BAR,
      last: barInSection === p.sectionBars - 1,
      chord,
      h,
      left,
      ...arrangement(section, barInSection, step - bar * STEPS_PER_BAR),
      shift: conduct ? arcPlanOf(floorDiv(section, arcLen)).shift[mod(section, arcLen)] : 0,
    };
  }

  // Where a step sits in the arrangement: section kind, energy (0..1), and
  // the build-up progress q (0..1 over the tail before a drop, else -1).
  function arrangement(section: number, barInSection: number, i: number) {
    const kd = kind(section);
    let q = -1, gap = false, energy = ENERGY[kd];
    if (planned && kd === GROOVE) {
      // the planner's tension arc: grooves warm up towards the breakdown
      const pl = arcPlanOf(floorDiv(section, arcLen));
      energy = 0.5 + 0.35 * mod(section, arcLen) / Math.max(1, pl.b - 1);
    }
    if (A > 0 && kd !== DROP && kind(section + 1) === DROP) {
      const r = (barInSection - p.sectionBars) * STEPS_PER_BAR + i + tailRows;
      if (r >= 0) {
        q = r / tailRows;
        energy += (1 - energy) * q;
        gap = full && r >= tailRows - GAP;
      }
    }
    return { kind: kd, energy, q, gap };
  }

  // One pattern variant: an array of rows, each null or an array of notes
  // {d: degree rel. to chord root | m: MIDI note, v: velocity, len: rows}.
  // With `motif`, bass, lead and chord stabs are built from cells instead.
  // Groove library (`beat`): the line a drum or bass channel plays in a
  // pattern, or null. A theme picks a groove; later pattern letters take the
  // next ones. A busy bass (density >= 0.5) keeps its own line.
  const grooves = p.groove !== 'off' ? GROOVES[p.groove] : null;
  function lineFor(c: Chan, key: number) {
    if (!grooves || (c.melodic && (c.role !== 'bass' || c.density >= 0.5))) return null;
    const n = grooves.length;
    let g: Record<string, string>;
    if (key < 0) g = grooves[floorDiv(rand(seed, -5, key) * n, 1)];
    else {
      const theme = floorDiv(key, 16);
      g = grooves[(floorDiv(rand(seed, -4, theme) * n, 1) + key - theme * 16) % n];
    }
    return grooveLine(g, c.role);
  }

  function rawPattern(c: Chan, key: number) {
    const line = lineFor(c, key);
    const rows = p.motif > 0 && hasMotif(c) ? motifPattern(c, key, line) : generate(c, key, patRows, false, line);
    if (p.feel > 0 && c.role === 'snare') {
      // ghost notes: soft hits around the backbeat, part of the pattern
      for (let r = 0; r < patRows; r++) {
        if (!rows[r] && GHOST[r % 16] && rand(seed, c.index * 16 + 14, key, r) < 0.45 * p.feel) {
          rows[r] = [{ m: c.drumNote, v: GHOST_VEL, len: c.gate }];
        }
      }
    }
    return rows;
  }

  // Rows of a pattern (or, with `cell`, of a motif cell) from hashes.
  function generate(c: Chan, key: number, patRows: number, cell: boolean, line: string | null = null): Rows {
    const rows = new Array(patRows).fill(null);
    const ch = c.index * 16;
    const dens = c.density * p.density;
    const mode = floorDiv(hash(seed, ch + 7, key) * 3, 4294967296);
    const lo = -floorDiv(c.range, 3), hi = c.range - floorDiv(c.range, 3);
    let walk = 0, hits = 0;
    for (let r = 0; r < patRows; r++) {
      const j = mod(r - c.rotate, c.steps);
      const g = line ? line[r % 16] : '';
      const euclid = line ? g !== '.' && g !== '-'
        : c.grid ? c.grid[j % 16] : c.pulses > 0 && (j * c.pulses) % c.steps < c.pulses;
      const weight = (r % 4 === 0 ? 1 : r % 2 === 0 ? 0.75 : 0.5) * (line ? 0.3 : 1);
      if (!euclid && !(rand(seed, ch + 1, key, r) < dens * weight)) continue;
      let v = euclid ? (r % 16 === 0 ? 1 : 0.85) : 0.45 + 0.3 * rand(seed, ch + 2, key, r);
      if (euclid && line) v = g === 'X' ? 1 : g === 'o' ? 0.35 : 0.8;
      const rnd = (k: number) => rand(seed, ch + k, key, r);
      let notes: PatNote[];
      switch (c.role) {
        case 'bass': {
          let d = 0;
          if (euclid && line) {
            // a bass line from the groove library: chord member and length
            d = g === '8' ? L : BASS_STEP[g] ?? 0;
            let len = 1;
            while (line[(r + len) % 16] === '-' && len < 16) len++;
            notes = [{ d, v, len: len > 1 ? len : c.gate }];
            break;
          }
          if (r % 16 !== 0 && rnd(3) < c.leap) d = [4, L, 2, L - 1, -3][floorDiv(rnd(4) * 5, 1)];
          notes = [{ d, v, len: c.gate }];
          break;
        }
        case 'lead': {
          // a motif keeps moving: no repeated notes inside a cell
          let s = rnd(3) < c.leap ? 2 + floorDiv(rnd(4) * 3, 1) : cell ? 1 : floorDiv(rnd(4) * 2, 1);
          if (rnd(5) < 0.5) s = -s;
          walk += s;
          if (r % 4 === 0) walk = 2 * Math.round(walk / 2); // chord tones on beats
          if (walk > hi) walk = 2 * hi - walk;
          if (walk < lo) walk = 2 * lo - walk;
          walk = clamp(walk, lo, hi);
          notes = [{ d: walk, v, len: c.gate * (rnd(6) < 0.3 ? 2 : 1) }];
          break;
        }
        case 'arp': {
          const tones = [0, 2, 4, L];
          const n = tones.length;
          let idx: number;
          if (mode === 0) idx = hits % n;
          else if (mode === 1) idx = n - 1 - (hits % n);
          else { const m = hits % (2 * n - 2); idx = m < n ? m : 2 * n - 2 - m; }
          // theory: the chord's own tones (root, third, fifth, 7th or octave)
          notes = [theory ? { d: 0, ct: idx, v, len: c.gate } : { d: tones[idx], v, len: c.gate }];
          break;
        }
        case 'pad': {
          // a stab riff moves the whole chord along the scale
          if (theory && c.arp === 'off') {
            // voices of the voice-led chord; a stab riff moves through its inversions
            const sh = cell && rnd(3) < 0.4 + 0.6 * c.leap ? INVERSION_MOVES[floorDiv(rnd(4) * INVERSION_MOVES.length, 1)] : 0;
            notes = [0, 1, 2, 3].map(vx => ({ d: 0, vx, sh, v, len: c.gate }));
            break;
          }
          const sh = cell && rnd(3) < 0.4 + 0.6 * c.leap ? STAB_MOVES[floorDiv(rnd(4) * STAB_MOVES.length, 1)] : 0;
          notes = c.arp !== 'off' ? [{ d: 0, v, len: c.gate }] : [0, 2, 4].map(d => ({ d: d + sh, v, len: c.gate }));
          break;
        }
        default:
          notes = [{ m: c.drumNote, v, len: c.gate }];
      }
      hits++;
      rows[r] = notes;
    }
    return rows;
  }

  function hasMotif(c: Chan) {
    return c.role === 'lead' || c.role === 'bass' || (c.role === 'pad' && c.arp === 'off' && c.gate <= 2);
  }

  // A pattern made of motif cells, like a phrase: the cell, then repeats and
  // variations of it (sequenced up or down, inverted, shifted in time). Odd
  // cells end open, on the fifth; the last cell answers on the root. Pattern
  // A of a theme plays the station's hook, which comes back for HOOK_THEMES
  // themes; other letters and variation rows get their own cells.
  function motifPattern(c: Chan, key: number, line: string | null = null): Rows {
    if (theory && c.role === 'lead') return phrasePattern(c, key);
    const cellRows = patRows <= 32 ? patRows / 2 : 16;
    const n = patRows / cellRows;
    let mkey = key;
    if (key >= 0 && key % 16 === 0) mkey = 0x100000 + floorDiv(key / 16, HOOK_THEMES);
    const motif = generate(c, mkey, cellRows, true, line);
    const ch = c.index * 16;
    const lead = c.role === 'lead', bass = c.role === 'bass';
    const hi = c.range - floorDiv(c.range, 3);
    const rows = new Array(patRows).fill(null);
    const change = 0.2 + 0.6 * (1 - p.motif);
    for (let k = 0; k < n; k++) {
      let shift = 0, flip = false, rot = 0;
      if (k > 0 && rand(seed, ch + 12, mkey, k) < change) {
        const t = floorDiv(rand(seed, ch + 13, mkey, k) * 4, 1);
        if (bass) { /* bass lines repeat their cell as it is */ } else if (t === 3) rot = 2;
        else if (t === 2 && lead) flip = true;
        else shift = t === 0 ? 2 : t === 1 ? -1 : 1;
      }
      let last = -1;
      for (let r = 0; r < cellRows; r++) {
        const src = motif[r];
        if (!src) continue;
        const at = k * cellRows + mod(r + rot, cellRows);
        rows[at] = src.map(nt => (nt.vx !== undefined
          ? { d: 0, vx: nt.vx, sh: nt.sh! + shift, v: nt.v, len: nt.len }
          : { d: (flip ? -nt.d! : nt.d!) + shift, v: nt.v, len: nt.len }));
        if (at > last) last = at;
      }
      if (lead && last >= 0 && (k === n - 1 || k % 2 === 1)) {
        const nt = rows[last][0];
        if (k === n - 1) nt.d = nt.d > L / 2 ? L : 0; // answer: home
        else nt.d = 4 <= hi ? 4 : 2; // question: open
      }
    }
    return rows;
  }

  const rhythmCounts = (rows: number) => MELODY_RHYTHMS.map((_, i) => rhythmCell(i, rows).length);
  const RCOUNT: Record<number, number[]> = { 8: rhythmCounts(8), 16: rhythmCounts(16) };
  const CLEAP = MELODY_CONTOURS.map(ct => ct.reduce((m, x, i) => (i ? Math.max(m, Math.abs(x - ct[i - 1])) : 0), 0));

  // Theory lead: a phrase from the melody library. A rhythm cell close to the
  // channel's density and a contour, in scale steps of the key; cells repeat
  // and vary like motifPattern. Odd cells end on the 2nd or 5th (a half
  // cadence), the last on the tonic. Notes keep key degrees (`kd`); midiOf
  // snaps them to the chord when they play.
  function phrasePattern(c: Chan, key: number) {
    const cellRows = patRows <= 32 ? patRows / 2 : 16;
    const n = patRows / cellRows;
    let mkey = key;
    if (key >= 0 && key % 16 === 0) mkey = 0x100000 + floorDiv(key / 16, HOOK_THEMES);
    const ch = c.index * 16;
    const pick = (k: number, len: number) => floorDiv(rand(seed, ch + k, mkey, 0) * len, 1);
    const counts = RCOUNT[cellRows];
    const target = clamp(Math.round(cellRows * (c.pulses / c.steps + 0.6 * c.density * p.density)), 2, cellRows);
    const cand = counts.map((_, i: number) => i)
      .sort((a: number, b: number) => Math.abs(counts[a] - target) - Math.abs(counts[b] - target) || a - b).slice(0, 6);
    let rhythm = rhythmCell(cand[pick(1, cand.length)], cellRows);
    if (c.grid) {
      // a channel with a fixed rhythm grid keeps it
      const on: number[] = [];
      for (let r = 0; r < cellRows; r++) if (c.grid[r % 16]) on.push(r);
      if (on.length) rhythm = on.map((r, j) => ({ r, len: Math.min(c.gate, (on[j + 1] ?? cellRows) - r) }));
    }
    // a contour whose biggest leap fits the channel's `leap`
    const want = 1 + 5 * c.leap;
    const ccand = CLEAP.map((_, i) => i).sort((a, b) => Math.abs(CLEAP[a] - want) - Math.abs(CLEAP[b] - want) || a - b).slice(0, 12);
    const contour = MELODY_CONTOURS[ccand[pick(2, ccand.length)]];
    const start = [0, 2, 4][pick(3, 3)];
    const lo = -floorDiv(c.range, 3), hi = c.range - floorDiv(c.range, 3);
    const fold = (x: number) => { while (x > hi || x < lo) x = x > hi ? 2 * hi - x : 2 * lo - x; return x; };
    const cl = contour.length;
    const line = rhythm.map((_o, j) => fold(start + contour[j % cl] + floorDiv(j, cl) * (contour[cl - 1] - contour[0])));
    const rows = new Array(patRows).fill(null);
    const change = 0.2 + 0.6 * (1 - p.motif);
    const nearest = (x: number, opts: number[]) => opts.reduce((b: number, o: number) => (Math.abs(o - x) < Math.abs(b - x) ? o : b));
    for (let k = 0; k < n; k++) {
      let shift = 0, flip = false, rot = 0;
      if (k > 0 && rand(seed, ch + 12, mkey, k) < change) {
        const t = floorDiv(rand(seed, ch + 13, mkey, k) * 4, 1);
        if (t === 3) rot = 2;
        else if (t === 2) flip = true;
        else shift = t === 0 ? 2 : -1;
      }
      // assigned in the forEach below, which TypeScript does not track
      let last = null as { r: number; nt: PatNote & { kd: number } } | null;
      rhythm.forEach((o, j) => {
        const r = mod(o.r + rot + c.rotate, cellRows);
        const kd = fold((flip ? 2 * line[0] - line[j] : line[j]) + shift);
        const nt = { d: 0, kd, s: r % 4 === 0 || o.len >= 4 ? 1 : 0, v: r % 4 === 0 ? 0.9 : 0.75, len: Math.max(o.len, Math.min(c.gate, 2)) };
        rows[k * cellRows + r] = [nt];
        if (!last || r > last.r) last = { r, nt };
      });
      if (last && (k === n - 1 || k % 2 === 1)) {
        const nt = last.nt, L7 = L;
        nt.kd = k === n - 1 ? nearest(nt.kd, [-L7, 0, L7]) : nearest(nt.kd, [1, 4, L7 + 1, 4 - L7]);
        nt.s = 0; // a cadence note keeps its degree unless it clashes
      }
    }
    return rows;
  }

  // Counterpoint between the outer voices: a strong lead note that would
  // make parallel fifths or octaves with the bass (same perfect interval as
  // the previous strong lead note over its bass, both voices moving) takes
  // the next nearest chord tone instead.
  function counterpoint(c: Chan, ctx: Ctx, x: number, pcs: number[], base: number) {
    const b = bassAt(ctx);
    if (b === null) return x;
    const iv = mod(base + x - b, 12);
    if (iv !== 0 && iv !== 7) return x;
    for (let back = 1; back <= STEPS_PER_BAR; back++) {
      const pctx = context(ctx.step - back);
      if (!active(c, pctx)) return x;
      const n = pattern(c, pctx)[pctx.row];
      if (!n || n[0].kd === undefined || !n[0].s) continue;
      const pb = bassAt(pctx);
      if (pb === null) return x;
      const px = base + snap(semis(n[0].kd), pctx.h!.prog.chords[pctx.chord].tones.map(t => t % 12));
      if (px === base + x || pb === b || mod(px - pb, 12) !== iv) return x;
      return snap(x, pcs.filter(q => q !== mod(x, 12))); // parallel: move to another chord tone
    }
    return x;
  }

  /** Pitch of the bass note sounding at ctx (its last onset, at most a bar back), or null. */
  function bassAt(ctx: Ctx) {
    for (let back = 0; back < STEPS_PER_BAR; back++) {
      const bctx = back ? context(ctx.step - back) : ctx;
      if (!active(bassCh!, bctx)) return null;
      const n = notesAt(bassCh!, bctx);
      if (n) return midiOf(bassCh!, n[0], bctx);
    }
    return null;
  }

  /** Nearest pitch (semitones above the key) to `x` whose pitch class is in `pcs`. */
  function snap(x: number, pcs: number[]) {
    for (let d = 0; d <= 6; d++) {
      if (pcs.includes(mod(x - d, 12))) return x - d;
      if (pcs.includes(mod(x + d, 12))) return x + d;
    }
    return x;
  }

  // Glide links and monophonic note cutting, applied after variation.
  function link(c: Chan, rows: Rows, key: number) {
    let prev = -1;
    for (let r = 0; r < rows.length; r++) {
      const notes = rows[r];
      if (!notes) continue;
      if (prev >= 0) {
        const gap = r - prev;
        if (c.melodic && c.glide > 0 && gap <= MAX_TIE && notes.length === 1 && rows[prev]!.length === 1 &&
            rand(seed, c.index * 16 + 9, key, r) < c.glide) {
          notes[0].from = prev;
          rows[prev]![0].len = gap; // legato into the slide
        }
        if (c.mono) for (const n of rows[prev]!) n.len = Math.min(n.len, gap);
      }
      prev = r;
    }
    if (c.mono && prev >= 0) for (const n of rows[prev]!) n.len = Math.min(n.len, rows.length - prev);
    return rows;
  }

  function pattern(c: Chan, ctx: Ctx) {
    const base = ctx.theme * 16 + ctx.letter;
    const inst = ctx.section * 64 + ctx.slot;
    // bar of the phrase this pattern starts on (phrases run on the absolute bar grid)
    const at = mod(ctx.section * p.sectionBars + ctx.slot * p.patternBars, PHRASE_BARS);
    const ck = p.variation > 0 ? phrase ? `${c.index}:${base}:p${at}` : `${c.index}:${base}:${inst}` : `${c.index}:${base}`;
    let rows = cache.get(ck);
    if (rows) return rows;
    rows = rawPattern(c, base);
    if (p.variation > 0 && phrase) {
      // placed variation: only the 4th and 8th bar of a phrase turn around,
      // the same way every time the phrase comes back
      for (let r = 0; r < patRows; r++) {
        const bar = at + floorDiv(r, STEPS_PER_BAR);
        if (bar % 4 !== 3) continue;
        const k = 0x200000 + base * 2 + (bar % PHRASE_BARS === PHRASE_BARS - 1 ? 1 : 0);
        if (!(rand(seed, c.index * 16 + 8, k, r % STEPS_PER_BAR) < Math.min(1, 3 * p.variation))) continue;
        let alt = cache.get(`alt:${c.index}:${k}`);
        if (!alt) { alt = rawPattern(c, -1 - k); cache.set(`alt:${c.index}:${k}`, alt); }
        rows[r] = alt[r];
      }
    } else if (p.variation > 0) {
      const alt = rawPattern(c, -1 - inst);
      for (let r = 0; r < patRows; r++) {
        if (rand(seed, c.index * 16 + 8, inst, r) < p.variation) rows[r] = alt[r];
      }
    }
    link(c, rows, base);
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(ck, rows);
    return rows;
  }

  // One foreground melodic part per section (lead, arp or stab riff); the
  // others step back, a little softer and darker. -1: nobody competes.
  const FORE: Record<string, number> = { lead: 1, arp: 1, pad: 1 };
  const foreCache = new Map();
  function foreground(section: number) {
    let f = foreCache.get(section);
    if (f !== undefined) return f;
    const arc = floorDiv(section, arcLen);
    const cand = chans.filter(c => c.on && FORE[c.role] && (c.role !== 'pad' || c.responds) && c.presence > 0 &&
      presentIn(c, section) && (!conduct || (arcPlanOf(arc).layers[mod(section, arcLen)] >> c.index & 1) || kind(section) !== GROOVE));
    f = -1;
    if (cand.length > 1) {
      const lead = cand.find(c => c === leadCh);
      f = lead && rand(seed, -26, section) < 0.6 ? lead.index : cand[floorDiv(rand(seed, -27, section) * cand.length, 1)].index;
    }
    if (foreCache.size >= CACHE_LIMIT) foreCache.clear();
    foreCache.set(section, f);
    return f;
  }

  function presentIn(c: Chan, section: number) {
    return c.presence >= 1 || rand(seed, c.index, section, 0, 7) < c.presence;
  }

  /** Whether a channel plays at ctx: its presence, shaped by the arrangement. */
  function active(c: Chan, ctx: Ctx) {
    if (full) {
      if (ctx.gap) return false;
      if (ctx.q >= 0 && c === roll) return true;
      // the kick keeps going through most of a build that follows a groove
      if (ctx.q >= 0 && TAIL_MUTE[c.role] && (c.role !== 'kick' || ctx.kind === BREAK || ctx.q >= 0.75)) return false;
      if (ctx.q >= 0 && TAIL_BACK[c.role]) return presentIn(c, ctx.section);
      if (ctx.kind === BREAK) return !breakMute[c.role] && c.presence > 0;
      if (ctx.kind === DROP) return c.presence > 0;
      // the conductor brings channels in layer by layer; once in, a channel
      // still sits out sections by its own presence
      if (conduct && (arcPlanOf(floorDiv(ctx.section, arcLen)).layers[mod(ctx.section, arcLen)] >> c.index & 1) === 0) return false;
    }
    if (ctx.kind === GROOVE && ctx.q < 0 && jamMuted(c, ctx.step)) return false;
    // a peak is the fullest part of the song: everyone who plays at all is in
    if (A > 0 && ctx.kind === DROP) return c.presence > 0;
    return presentIn(c, ctx.section);
  }

  /** Notes a channel plays in the row at ctx (pattern plus fills). */
  function notesAt(c: Chan, ctx: Ctx) {
    if (full && c === roll && ctx.q >= 0) {
      // snare roll: quarters, then eighths, then sixteenths, getting louder;
      // each hit softer as they get denser, so the roll ends about as loud
      // as the drop's own backbeat instead of towering over it
      const every = ctx.q < 0.5 ? 4 : ctx.q < 0.75 ? 2 : 1;
      if (ctx.i % every) return null;
      return [{ m: c.drumNote, v: (0.3 + 0.5 * ctx.q) * ROLL_DENSITY[every], len: c.gate }];
    }
    let notes: PatNote[] | null;
    if (drift > 0 && (c.role === 'arp' || c.role === 'perc')) {
      // mutation: every four bars the line may shift by a step or three
      const w = phrase ? floorDiv(ctx.step, PHRASE_BARS * STEPS_PER_BAR) : floorDiv(ctx.step * p.driftRate, 4 * STEPS_PER_BAR);
      const moves = planned && phrase ? phraseMove(ctx.step, 1) === c.index : rand(seed, -23, c.index, w) < 0.5 * drift;
      const sh = moves ? 1 + floorDiv(rand(seed, -24, c.index, w) * 3, 1) : 0;
      const pat = pattern(c, ctx);
      notes = pat[mod(ctx.row - sh, pat.length)];
    } else notes = pattern(c, ctx)[ctx.row];
    if (notes && drift > 0 && ctx.i % 4 !== 0 && (c.role === 'hat' || c.role === 'ohat' || c.role === 'perc' || c.role === 'arp')) {
      // mutation: thinning, waxing and waning, never on the beat
      if (phrase) {
        // the same bar shape for a whole phrase, its amount set at the phrase line
        const ph = floorDiv(ctx.step, PHRASE_BARS * STEPS_PER_BAR);
        const at = ph * PHRASE_BARS * STEPS_PER_BAR;
        if (rand(seed, -25, c.index, ph * STEPS_PER_BAR + ctx.i) < 0.4 * drift * Math.max(0, wander(3000 + c.index, at, 11))) return null;
      } else if (rand(seed, -25, c.index, ctx.step) < 0.4 * drift * Math.max(0, wander(3000 + c.index, ctx.step, 11))) return null;
    }
    if (notes && theory && c.responds && leadCh && active(leadCh, ctx) && pattern(leadCh, ctx)[ctx.row] &&
        rand(seed, c.index * 16 + 5, ctx.theme * 16 + ctx.letter, ctx.row) < RESPOND) {
      return null; // call and response: answer in the lead's gaps
    }
    if (notes || !ctx.last || c.fill <= 0) return notes;
    if (rand(seed, c.index * 16 + 10, ctx.section, ctx.i) >= c.fill * (ctx.i >= 8 ? 1 : 0.3)) return null;
    const v = 0.4 + 0.035 * ctx.i;
    if (!c.melodic) return [{ m: c.drumNote, v, len: c.gate }];
    return [{ d: [0, 2, 4][floorDiv(rand(seed, c.index * 16 + 11, ctx.section, ctx.i) * 3, 1)], v, len: c.gate }];
  }

  function midiOf(c: Chan, note: PatNote, ctx: Ctx) {
    if (note.m !== undefined) return note.m;
    const base = 12 * (c.octave + 1) + p.key + ctx.shift;
    if (!theory) return base + semis(ctx.chord + note.d!);
    const h = ctx.h!, k = ctx.chord, ch = h.prog.chords[k];
    if (note.vx !== undefined) {
      // a voice of the pad's voicing; `sh` moves through the inversions
      const v = h.voicing[k], n = v.length, j = note.vx + note.sh!;
      return base + v[mod(j, n)] + 12 * floorDiv(j, n);
    }
    if (note.kd !== undefined) {
      // a key-space melody note: strong notes on chord tones, others on the chord scale
      const pcs = note.s ? ch.tones.map(t => t % 12) : h.cs[k];
      const x = base + snap(semis(note.kd), pcs);
      if (!note.s || c !== leadCh || !bassCh) return x;
      return base + counterpoint(c, ctx, x - base, pcs, base);
    }
    if (note.ct !== undefined) {
      const t = ch.tones, n = t.length;
      return base + t[note.ct % n] + 12 * floorDiv(note.ct, n) + (ch.root > 6 ? -12 : 0);
    }
    if (c.role === 'bass') {
      const nk = (k + 1) % h.prog.chords.length;
      if (ctx.left <= 2 && nk !== k && ctx.i % 4 !== 0 && rand(seed, c.index * 16 + 3, ctx.theme * 16 + ctx.letter, ctx.row) < 0.7) {
        // approach the next chord's bass note: a semitone below or a step above
        const nb = h.prog.pedal ? 0 : h.prog.chords[nk].bass;
        const target = nb > 6 ? nb - 12 : nb;
        return base + (rand(seed, c.index * 16 + 4, ctx.theme * 16 + ctx.letter, ctx.row) < 0.5 ? target - 1 : csDegree(h.cs[nk], nb, 1));
      }
      if (note.d === 0) {
        const b = h.prog.pedal ? 0 : ch.bass;
        return base + (b > 6 ? b - 12 : b);
      }
    }
    return base + csDegree(h.cs[k], ch.root, note.d!);
  }

  function arpFor(c: Chan, note: PatNote, ctx: Ctx) {
    if (c.arp === 'off') return null;
    if (c.fixedArp) return c.fixedArp;
    if (theory && note.m === undefined) {
      // the chord's own tones above the note (7ths and 9ths included)
      const pc = mod(midiOf(c, note, ctx) - p.key - ctx.shift, 12);
      const tones = ctx.h!.prog.chords[ctx.chord].tones.map(t => mod(t - pc, 12)).sort((a: number, b: number) => a - b);
      const offs = [0, ...tones.filter(t => t > 0)].slice(0, c.arp === 'chord' ? 3 : 4);
      return arpOrder(offs, c.arpDir);
    }
    const ks = c.arp === 'chord' ? [0, 2, 4] : [0, 2, 4, 6];
    let offs: number[];
    if (note.m !== undefined) offs = c.arp === 'chord' ? [0, 4, 7] : [0, 4, 7, 10];
    else {
      const b = ctx.chord + note.d!;
      offs = ks.map(k => semis(b + k) - semis(b));
    }
    return arpOrder(offs, c.arpDir);
  }

  function voiceSpec(c: Chan, note: PatNote, ctx: Ctx, echoIdx: number, sound?: Chan) {
    c = sound || soundAt(c, floorDiv(ctx.section, arcLen)); // the conductor's sound swap
    const m = macrosAt(c, ctx.step);
    const midi = midiOf(c, note, ctx);
    let slide = 0;
    if (note.from !== undefined && c.glideTime > 0) {
      const pctx = context(ctx.step - (ctx.row - note.from));
      slide = midiOf(c, pattern(c, pctx)[note.from]![0], pctx) - midi;
    }
    let pan = c.pan;
    if (studio && note.vx !== undefined) pan = clamp(pan + (polish ? POLISH_PAD_SPREAD : PAD_SPREAD) * (note.vx - 1.5), 0, 1); // chord voices across the stereo field
    if (polish && WIDTH[c.role]) pan = clamp(pan + WIDTH[c.role] * (2 * rand(seed, c.index * 16 + 13, ctx.step & 15) - 1), 0, 1); // a fixed pan per row of the bar
    if (echoIdx > 0) pan = echoIdx % 2 ? 0.5 + c.echoSpread / 2 : 0.5 - c.echoSpread / 2;
    const a = PI * 0.5 * clamp(pan, 0, 1);
    let damp = 1, fb = 1;
    for (let e = 0; e < echoIdx; e++) { damp *= c.echoDamp; fb *= c.echoFeedback; }
    if (A > 0) {
      // lower energy: darker filters on melodic channels, softer accents
      const low = A * (1 - ctx.energy);
      if (c.melodic) damp *= dexp2(-(c.role === 'bass' ? 1.5 : 2.5) * low);
      fb *= 1 - 0.3 * low;
      // what is left in a breakdown plays louder; over the build that lift
      // fades out, and what comes back for the build never gets it, so the
      // drop is never quieter than the build before it
      if (ctx.kind === DROP) fb *= 1 + (DROP_LIFT - 1) * A; // a peak sits a little above the rest
      if (full && ctx.kind === BREAK && !breakMute[c.role] && c !== roll) fb *= 1 + (BREAK_LIFT - 1) * (ctx.q >= 0 ? 1 - ctx.q : 1);
    }
    if (p.feel > 0 && ACCENT[c.role]) fb *= 1 - p.feel * (1 - ACCENT[c.role][ctx.i]);
    if (phrase && FORE[c.role] && !(c.role === 'pad' && !c.responds)) {
      const f = foreground(ctx.section);
      if (f >= 0 && f !== c.index) { fb *= BACK_VEL; damp *= BACK_DAMP; } // backs off while another part leads
    }
    const trim = studio ? TRIM[c.role] || 1 : 1;
    // Studio mix: synth notes start at their own phase and drift a few cents,
    // and louder notes are brighter (velocity to cutoff), like real voices.
    let drift = 0, phase = 0, bright = 1;
    if (studio) {
      const h = rand(seed, c.index * 16 + 6, ctx.step, echoIdx, midi);
      if (c.melodic) {
        drift = (h - 0.5) * 2 * DRIFT;
        phase = rand(seed, c.index * 16 + 7, ctx.step, echoIdx, midi);
      }
      bright = dexp2(VEL_BRIGHT * (note.v - 0.8));
    }
    // Expression: every drum hit a little different in pitch, decay and
    // colour; harder hits are higher, longer and harder; synth notes get a
    // filter envelope of their own, slow drift and a little saturation.
    let decay = c.decay, cut = 1, tone = c.tone, envMod = c.envMod, fmAmt = c.fmAmt, click = studio ? CLICK_OF[c.role] || 0 : 0;
    let fDecay = 0, fSus = 0, wander = 0, warm = 0;
    if (expr) {
      const v = clamp(note.v * fb, 0, 1.2) - 0.8;
      const r = (k: number) => rand(seed, c.index * 16 + k, ctx.step, echoIdx, midi) - 0.5;
      if (!c.melodic) {
        drift = 2 * HIT_PITCH * r(8) + HIT_VEL_PITCH * v;
        decay *= (1 + 2 * HIT_DECAY * r(9)) * (1 + HIT_VEL_DECAY * v);
        cut = 1 + 2 * HIT_CUT * r(10);
      }
      if (c.waveId === WAVE.PLUCK || c.waveId === WAVE.MODAL || c.waveId === WAVE.ORGAN) tone = clamp(tone + VEL_TONE * v, 0, 1);
      click *= 1 + VEL_CLICK * v;
      fmAmt *= 1 + VEL_MOD * v;
      if (c.melodic) {
        const own = c.envMod !== 0;
        fDecay = own ? Math.max(0.02, FENV_SPEED * c.decay) : FENV_DECAY[c.role] || 0;
        fSus = own ? FENV_SUSTAIN * c.sustain : 0;
        const pluck = own ? 0 : FENV_AMT[c.role] || 0;
        envMod = c.envMod * (1 + 0.5 * VEL_MOD * v) + pluck * (1 + v);
        cut = dexp2(-FENV_SETTLE * pluck); // the pluck opens from a little below the patch's cutoff
        if (envMod === 0) fDecay = 0;
        wander = WANDER;
        warm = c.waveId <= WAVE.TRI || c.waveId === WAVE.SINE ? WARM : 0;
      }
    }
    return {
      wave: c.waveId,
      freq: mtof(midi + c.detune / 100 + drift),
      pitchAmt: c.pitchAmt,
      pitchDecay: c.pitchDecay,
      arp: arpFor(c, note, ctx),
      arpLen: c.arpLen,
      slide,
      slideLen: slide ? Math.round(c.glideTime * SR) : 0,
      vibDepth: c.vibDepth + 0.25 * m.motion,
      vibRate: c.vibRate,
      vibDelay: Math.round(c.vibDelay * SR),
      pw: c.pw,
      pwmDepth: c.pwmDepth,
      pwmRate: c.pwmRate,
      attack: c.attack,
      decay,
      sustain: c.sustain,
      release: c.release,
      gate: Math.max(1, Math.round(note.len * spsAt(ctx.step))),
      filter: c.filterId,
      cutoff: c.cutoff * damp * bright * cut * (m.bright ? dexp2(2 * m.bright) : 1),
      reso: c.reso,
      envMod,
      fDecay,
      fSus,
      wander,
      warm,
      scatter: expr && !c.melodic ? 1 : 0,
      crush: c.crush,
      hold: c.hold,
      velocity: note.v * fb,
      gainL: c.level * m.level * c.gain * trim * dcos(a),
      gainR: c.level * m.level * c.gain * trim * dsin(a),
      noiseSeed: 0,
      phase,
      click,
      unison: c.unison,
      spread: c.spread,
      sub: c.sub,
      noise: c.noise,
      drive: Math.min(1, c.drive + 0.6 * m.grit),
      fmRatio: c.fmRatio,
      fmAmt,
      bursts: c.bursts,
      // the Motion macro sweeps the filter slowly (two bars) if the patch does not
      wobble: c.wobble + 1.5 * m.motion,
      wobblePeriod: c.wobble > 0 ? c.wobblePeriod : Math.round(32 * sps),
      model: c.model,
      tone: Math.min(1, Math.max(0, tone + 0.4 * m.bright)),
      duck: duckLen > 0 && c.melodic ? 1 : 0,
      send: studio ? ((SEND[c.role] || 0) + 0.8 * m.wet) * p.space : 0,
      eqHp: polish ? EQ_HP[c.role] || 0 : 0,
      eqPres: polish ? EQ_PRES[c.role] || 0 : 0,
      eqMud: polish ? EQ_MUD[c.role] || 0 : 0,
      haas: polish && HAAS[c.role] && echoIdx === 0 ? Math.round(HAAS[c.role] * SR) * ((ctx.step + (note.vx || 0)) & 1 ? 1 : -1) : 0,
    };
  }

  // A noise sweep over the build-up: band-pass rising five and a half
  // octaves and fading in until the gap before the drop.
  function riserSpec(step: number) {
    const gate = (tailRows - GAP) * spsAt(step);
    const g = RISER_LEVEL * A * 0.7071067811865476;
    return {
      wave: WAVE.NOISE, freq: SR, pitchAmt: 0, pitchDecay: 0.05, arp: null, arpLen: 16, slide: 0, slideLen: 0,
      vibDepth: 0, vibRate: 0, vibDelay: 0, pw: 0.5, pwmDepth: 0, pwmRate: 0,
      attack: gate / SR, decay: 1, sustain: 1, release: 0.05, gate,
      filter: FILTER.BP, cutoff: 300, reso: 0.6, envMod: 0, fDecay: 0, fSus: 0, wander: 0, warm: 0, scatter: 0, crush: 0, hold: 1, velocity: 1, gainL: g, gainR: g,
      noiseSeed: hash(seed, -3, step), model: 0, tone: 0.5, unison: 1, spread: 0, sub: 0, noise: 0, drive: 0, fmRatio: 1, fmAmt: 0,
      bursts: 0, wobble: 5.5, wobblePeriod: 2 * gate, duck: 0, send: studio ? 0.4 * p.space : 0, phase: 0, click: 0, eqHp: polish ? 200 : 0, eqPres: 0, eqMud: 0, haas: 0,
    };
  }

  /** Push all events that start in `step` into `out`, in canonical order. */
  function events(step: number, out: ScoreEvent[]) {
    const start = stepStart(step) + (step & 1 ? Math.round(p.swing * spsAt(step)) : 0);
    const from = out.length;
    let order = 0;
    for (const c of chans) {
      if (!c.on) continue;
      for (let e = 0; e <= c.echo; e++) {
        const src = step - e * c.echoSteps;
        const ctx = context(src);
        if (!active(c, ctx)) continue;
        const notes = notesAt(c, ctx);
        if (!notes) continue;
        // a melodic part that changed its sound at this arc crossfades from the
        // old one over the first bars, equal power
        let prev = null, x = 1;
        if (drift > 0 && conduct && SWAP_ROLES[c.role]) {
          const arc = floorDiv(ctx.section, arcLen);
          const into = ((ctx.section - arc * arcLen) * p.sectionBars + ctx.barInSection) * STEPS_PER_BAR + ctx.i;
          if (into < XFADE_BARS * STEPS_PER_BAR) {
            const was = soundAt(c, arc - 1);
            if (was !== soundAt(c, arc)) { prev = was; x = (into + 0.5) / (XFADE_BARS * STEPS_PER_BAR); }
          }
        }
        for (let n = 0; n < notes.length; n++) {
          const spec = voiceSpec(c, notes[n], ctx, e);
          spec.noiseSeed = hash(seed, c.index, src, n, 9);
          const at = start + lateOf(c, src);
          if (prev) {
            const old = voiceSpec(c, notes[n], ctx, e, prev);
            old.noiseSeed = spec.noiseSeed;
            const go = dcos(0.5 * PI * x), gi = dsin(0.5 * PI * x);
            old.gainL *= go; old.gainR *= go; spec.gainL *= gi; spec.gainR *= gi;
            out.push({ start: at, order: order++, spec: old, kick: false });
          }
          out.push({ start: at, order: order++, spec, kick: duckLen > 0 && e === 0 && c.role === 'kick' });
        }
      }
    }
    if (full) {
      const ctx = context(step);
      if (ctx.q === 0) out.push({ start, order: order++, spec: riserSpec(step), kick: false });
    }
    if (p.feel > 0) {
      // micro-timing moved some events: keep the step sorted by start
      const evs = out.splice(from).sort((a, b) => a.start - b.start || a.order - b.order);
      for (const e of evs) out.push(e);
    }
  }

  /** Micro-timing of a channel's notes, in samples (a delay, never early). */
  function lateOf(c: Chan, step: number) {
    if (p.feel <= 0) return 0;
    let t = LATE[c.role] || 0;
    if (c.role === 'hat' || c.role === 'ohat') t = HAT_JITTER * rand(seed, c.index * 16 + 15, step & 15);
    return Math.round(t * p.feel * SR);
  }

  /**
   * What each channel plays at a step, for display (tracker view). Returns
   * one entry per channel: null (rest), 'off' (channel off or resting this
   * section) or a list of {midi, vel, glide, arp}.
   */
  function cells(step: number) {
    const ctx = context(step);
    return chans.map(c => {
      if (!c.on || !active(c, ctx)) return 'off';
      const notes = notesAt(c, ctx);
      return notes ? notes.map(n => ({
        midi: midiOf(c, n, ctx), vel: n.v, len: n.len, glide: n.from !== undefined, arp: c.arp !== 'off',
      })) : notes;
    });
  }

  return {
    params: p,
    seed,
    sps,
    lookback,
    arcLen,
    duck: p.duck,
    duckLen,
    reverb: studio && p.space > 0,
    bus: polish,
    gain: p.master * (studio ? STUDIO_GAIN : 1),
    stepAt,
    stepStart,
    /** The conductor's plan of an arc (null without the conductor). */
    arcPlanOf: conduct ? arcPlanOf : null,
    spsAt,
    events,
    context,
    cells,
  };
}
