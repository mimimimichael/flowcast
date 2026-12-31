// The score: a tracker whose patterns are generated from hashes.
//
// Structure, top down:
//   section  `sectionBars` bars. Each channel plays or rests for a whole
//            section (`presence`). The last bar may get fills.
//   theme    every `evolve` sections a new theme starts: new chord
//            progression, new patterns. Its patterns grow from its hook,
//            which keeps half of the last theme's (see motifPattern).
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
import { paletteFor, chordScale, themeScale, voiceLead, parseChord, type Progression, type Chord } from './harmony.ts';
import type { VoiceSpec } from './voice.ts';
import { MELODY_RHYTHMS, MELODY_CONTOURS, rhythmCell } from './melody.ts';
import { GROOVES, grooveLine, BASS_STEP } from './grooves.ts';
import { FIGURES } from './figures.ts';
import { createArtist, GROOVE, BREAK, DROP, GAP, FORE, SWAP_ROLES, PHRASE_BARS, TRACK_ARCS, CACHE_LIMIT, floorDiv, mod } from './artist/index.ts';

export { SCALES, PROGRESSIONS, FORMS, ARPS, ROLES, RHYTHMS, DEFAULT_PARAMS, resolveParams } from './schema.ts';

const DRUM_NOTES: Record<string, number> = { kick: 33, snare: 96, hat: 120, clap: 110, ohat: 118, perc: 76 };
const MELODIC: Record<string, number> = { bass: 1, lead: 1, arp: 1, pad: 1 };
const MAX_TIE = 16; // rows: longest legato connection for a glide
const ECHO_MAX = 2; // repeats at ECHO_GAIN; later ones fade fast, or a line becomes a canon with itself
const ECHO_FADE = 0.35;
const ECHO_GAIN = 0.7; // an echo sits under the dry line
const ECHO_DARK = 0.6; // and is darker
const CHOKE = 0.08; // seconds: release of a note whose pitch is not in the next chord

// Arrangement: how loud sections play and who sits out a breakdown or a build.
const BREAK_LIFT = 2.4; // what is left in a breakdown plays louder
const DROP_LIFT = 1.12; // and a drop a touch louder than a groove (+1 dB)
const BREAK_MUTE: Record<string, number> = { kick: 1, snare: 1, clap: 1, hat: 1, ohat: 1, perc: 1, bass: 1 };
const TAIL_MUTE: Record<string, number> = { kick: 1, bass: 1 };
const TAIL_BACK: Record<string, number> = { hat: 1, ohat: 1, perc: 1 }; // return during the build
const RISER_LEVEL = 0.1;
const ROLL_DENSITY: Record<string, number> = { 4: 1, 2: 0.7071067811865476, 1: 0.5 }; // 1/sqrt(hits per beat)

// Motifs and groove.
// The hook's two halves change on alternate themes: its rhythm on even
// theme lines, its pitches on odd ones, so a new theme (a new track with
// the Planner) always keeps half of the hook it follows.
const HOOK = 0x100000;
const hookKeys = (theme: number) => [HOOK + floorDiv(theme, 2), HOOK + floorDiv(theme + 1, 2)];
/** Key of the draws that vary pattern `letter` of a hook (the hook's own for A). */
const answerKey = (pk: number, letter: number) => (letter ? 0x300000 + pk * 16 + letter : pk);
// An answer (pattern B, C, ...) restates the hook moved: up or down a third,
// up a fifth, or (a lead only) mirrored. Even moves keep notes that sat on
// chord tones on chord tones.
const ANSWER_MOVES = [2, -2, 4, 0];
/** Parts whose groove line changes on even theme lines (the others on odd ones). */
const BACKBONE: Record<string, number> = { kick: 1, snare: 1, clap: 1 };
const STAB_MOVES = [2, -1, 3, -2, 4, 1];
const INVERSION_MOVES = [1, -1, 2, 1, -2, -1];
// Studio mix. Trims bring each role to a sensible level next to the kick
// (measured over all genres: hats sat 40 dB below it, claps 27 dB), sends
// feed the reverb, and the master is driven a little into the soft clipper.
// Density: a part played by more than one sound, as a producer layers it.
// [semitones, level of the layer against the part] per role for `layer:
// 'auto'`; the pair is scaled so its power matches the part alone.
const AUTO_LAYER: Record<string, [number, number]> = { bass: [12, 0.3], lead: [12, 0.4] };
const SINE_OCTAVE = 0.12;
const OCTAVE_LEVEL = 0.45; // `layer: 'octave'`
const PATCH_LEVEL = 0.8; // `layer: <patch>`
// Pads spread over two octaves: the lowest voice doubled an octave down.
const LAYER_DETUNE = 0; // cents: an octave layer in tune fuses with its part (a detuned one beats); the start phase keeps them apart
const LAYER_HAAS = 0.007; // seconds, the layer on the other side
const TRIM: Record<string, number> = { snare: 3.2, clap: 8.9, hat: 11.2, ohat: 6, perc: 2.5, pad: 1.12, lead: 1.19, arp: 3.2 };
const SEND: Record<string, number> = { snare: 0.25, clap: 0.3, hat: 0.1, ohat: 0.15, perc: 0.2, lead: 0.25, arp: 0.3, pad: 0.35 };
const PAD_SPREAD = 0.12;
// Polish (studio mix): high-pass corners per role, so only kick and bass own
// the low end; a presence lift on the parts that carry the tune; and width,
// small pan moves per hit on the parts that repeat fast.
const EQ_HP: Record<string, number> = { bass: 35, snare: 100, clap: 140, perc: 160, hat: 350, ohat: 300, lead: 180, arp: 220, pad: 160 };
const EQ_PRES: Record<string, number> = { lead: 0.8, arp: 0.5, pad: 0.3, snare: 0.3, clap: 0.3, hat: 0.5, ohat: 0.4, perc: 0.3 };
const WIDTH: Record<string, number> = { hat: 0.12, ohat: 0.18, perc: 0.28, arp: 0.22 };
const EQ_MUD: Record<string, number> = { pad: 0.5, bass: 0.3, lead: 0.25, arp: 0.25, snare: 0.2 };
const HAAS: Record<string, number> = { pad: 0.011, arp: 0.009, ohat: 0.006, perc: 0.007 }; // seconds; the side alternates per row
const POLISH_PAD_SPREAD = 0.15;
const STUDIO_GAIN = 1.8;
const DRIFT = 0.015; // semitones, one offset per part and 4 bars, so a part's own intervals stay pure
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
const WANDER = 0.015; // semitones of slow analog pitch drift inside a note
const WARM = 0.08; // gentle cubic saturation before the filter (oscillator synths)
// Colour (`fx`): a chorus on pads, a phaser on arps, tape wow on
// lo-fi patches, and the drums in a room of their own.
const CHORUS: Record<string, number> = { pad: 0.35 }; // only on single-oscillator patches: unison already moves
const CHORUS_SUSTAIN = 0.4; // only held pads: short chord stabs keep their one-sided delay
const PHASER: Record<string, number> = { arp: 0.6 };
const TAPE_WOW = 0.1; // semitones of wow and flutter on lo-fi patches
const RESPOND = 0.75;
const BACK_VEL = 0.6; // background melodic parts while another one leads
const BACK_DAMP = 0.7;
// A ride on a sound without a filter puts a low-pass on it: from RIDE_TOP Hz
// (nothing to hear yet) down by RIDE_OCT octaves when fully closed.
const RIDE_TOP = 16000;
const RIDE_OCT = 3.3;
const THROW_ECHOES = 3; // repeats of a thrown backbeat
const THROW_STEPS = 3; // rows between them (a dotted eighth)
const THROW_FALL = 0.5;
const THROW_DARK = 0.6;
// Tempo map (the Planner keeps one tempo per track).
const TEMPO_CYCLE = 16; // arcs before the tempo map repeats
const TEMPO_SPAN = 8; // BPM an arc may sit off the home tempo at tempoDrift 1
// Track automation: a part's level moves like a fader, never jumps. A sound
// change is the old sound's track fading out while the new one fades in
// (equal power); melodic parts the conductor brings in fade in, and a pad
// that sits out the next groove section fades out. Drums cut on the beat.
const XFADE_BARS = 16; // crossfade of a melodic part into its new sound (drift field)
const SWAP_FADE_BARS = 4; // crossfade into an arc's new sound
const ENTRY_FADE_BARS = 2;
const EXIT_FADE_BARS = 2;
const FADE_ROLES: Record<string, number> = { pad: 1, lead: 1, arp: 1 };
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
  /** a lead's cadence note: where it lands is decided by its place in the 8-bar period (see leadNote) */
  cad?: number;
};
/** A pattern: one entry per row, null for a rest. */
export type Rows = (PatNote[] | null)[];
/** A theme's harmony: its progression, pad voicings and chord scales. */
export type Harmony = { prog: Progression; voicing: number[][]; cs: number[][]; scale: number[] };
/** A score event: a voice to start at sample `start`. */
export type ScoreEvent = { start: number; order: number; spec: VoiceSpec; kick: boolean };
/** A compiled score (see compileScore). */
export type Score = ReturnType<typeof compileScore>;

export function compileScore(params: ParamsInput) {
  type Chan = ReturnType<typeof makeChan> & { responds?: boolean };
  type Ctx = ReturnType<typeof context>;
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
  const fx = studio && !!p.fx;
  const dense = studio && !!p.dense;
  // a patch layer per part: the part wearing that patch, at the patch's own
  // (role-calibrated) level
  const layerChans = chans.map(c => (c.layer !== 'auto' && c.layer !== 'off' && c.layer !== 'octave'
    ? makeChan(setPatch(p, c.index, c.layer).channels[c.index], c.index) : null));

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

  // ---- the Artist -----------------------------------------------------------
  // Every decision about what plays when (the Planner's tracks, the
  // Conductor's arc plans, the Arranger's sections, the Performer's drift
  // field) comes from the Artist (src/artist/). The score renders it.
  const conduct = p.conduct > 0 && full;
  const drift = p.drift;
  // Phrase grammar (`phrase`): material repeats exactly inside a phrase of
  // PHRASE_BARS bars; variation is placed (turnarounds on the 4th and 8th
  // bar), and every change of the drift field lands on a phrase line.
  const phrase = !!p.phrase;
  const artist = createArtist<Chan>({ p, seed, chans, leadCh, arcLen, tailRows, A, full, conduct, planned, phrase, drift, makeChan });
  const { arcPlanOf, soundAt, swapRelease, layered, arrangement, presentIn, macrosAt, thrown, jamMuted, shiftOf, thinned, foreground } = artist;

  const lookback = Math.max(spsMax, ...chans.map(c => Math.ceil(c.maxRows * spsMax) + Math.round(swapRelease(c) * SR)),
    full ? tailRows * spsMax + Math.round(0.05 * SR) : 0, duckLen + DUCK_ATTACK) + 2 * spsMax;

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
    // the theme's scale: the station's, or the nearest one its progression fits
    h = harmonyFor(prog, themeScale(prog, scale));
    if (harmCache.size >= CACHE_LIMIT) harmCache.clear();
    harmCache.set(theme, h);
    return h;
  }

  function harmonyFor(prog: Progression, ts: number[]): Harmony {
    return { prog, voicing: voiceLead(prog.chords, PAD_CENTER, 4), cs: prog.chords.map(ch => chordScale(ts, ch.tones)), scale: ts };
  }

  /** A progression from chords, each `stretch` times as long. */
  function progOf(chords: Chord[], stretch: number, pedal = false): Progression {
    let t = 0;
    const out = chords.map(ch => { const c = { ...ch, dur: ch.dur * stretch, at: t }; t += c.dur; return c; });
    return { chords: out, units: t, pedal };
  }

  // The harmonic arc of a track (with the arrangement): the theme's
  // progression changes its shape by section kind, so the sections lead
  // somewhere instead of looping the same chords under every one of them.
  //   breakdown  away from home: the progression without its tonic chords,
  //              from its bVI or iv on, at half the harmonic rhythm
  //   build      the last bars before a drop hold the dominant (V, else the
  //              progression's own bVII), the bass on its root
  //   drop       starts on the tonic chord, in root position
  const BUILD = 3; // a section-harmony kind next to GROOVE, BREAK, DROP
  const SECTION_HARM = new Map<number, Harmony | null>();
  function sectionHarmony(theme: number, kind: number): Harmony | null {
    const key = theme * 4 + kind;
    if (SECTION_HARM.has(key)) return SECTION_HARM.get(key)!;
    const h = harmonyOf(theme), chords = h.prog.chords;
    let out: Harmony | null = null;
    if (kind === BREAK) {
      const away = chords.filter(ch => ch.root !== 0);
      if (away.length) {
        const from = Math.max(0, away.findIndex(ch => ch.root === 8 || ch.root === 5));
        out = harmonyFor(progOf([...away.slice(from), ...away.slice(0, from)], 2), h.scale);
      }
    } else if (kind === BUILD) {
      const dom = chords.find(ch => ch.root === 7) || chords.find(ch => ch.root === 10) || parseChord('V');
      out = harmonyFor(progOf([{ ...dom, bass: dom.root, dur: 1 }], 1), h.scale);
    } else if (kind === DROP) {
      const home = chords.findIndex(ch => ch.root === 0);
      if (home > 0) out = harmonyFor(progOf([...chords.slice(home), ...chords.slice(0, home)].map(ch => ({ ...ch })), 1, h.prog.pedal), h.scale);
      if (out) out.prog.chords[0].bass = 0;
      else if (home === 0 && chords[0].bass !== 0) out = harmonyFor(progOf([{ ...chords[0], bass: 0 }, ...chords.slice(1)], 1, h.prog.pedal), h.scale);
    }
    if (SECTION_HARM.size >= CACHE_LIMIT) SECTION_HARM.clear();
    SECTION_HARM.set(key, out);
    return out;
  }

  // Chord at a bar of a section: index, and rows left until the next chord.
  // A progression no longer than a section restarts with every section. A
  // longer one (always a whole number of sections) runs on across the
  // sections of its theme, so it is heard to its end instead of being cut
  // off at the section line (which left some themes on their first chord).
  function chordAt(h: Harmony, barInSection: number, barInTheme: number, i: number) {
    const prog = h.prog, len = prog.units * p.chordBars;
    const barPos = len > p.sectionBars && len % p.sectionBars === 0 ? mod(barInTheme, len) : barInSection % len;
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

  /** Semitones above the tonic of a scale degree (any integer), in the station's scale or a theme's. */
  function semis(deg: number, sc: number[] = scale) {
    const o = floorDiv(deg, L);
    return sc[deg - o * L] + 12 * o;
  }

  function context(step: number) {
    const bar = floorDiv(step, STEPS_PER_BAR);
    const section = floorDiv(bar, p.sectionBars);
    const barInSection = bar - section * p.sectionBars;
    const perTheme = conduct ? (planned ? arcLen * TRACK_ARCS : arcLen) : p.evolve || 0;
    const theme = perTheme ? floorDiv(section, perTheme) : 0;
    const barInTheme = bar - theme * perTheme * p.sectionBars;
    const slot = floorDiv(barInSection, p.patternBars);
    let h: Harmony | null = null, chord: number, left = 0;
    const i = step - bar * STEPS_PER_BAR;
    const arr = arrangement(section, barInSection, i);
    if (theory) {
      h = harmonyOf(theme);
      // the harmonic arc (see sectionHarmony)
      let hs: Harmony | null = null;
      if (full && phrase) {
        const buildBars = Math.min(2, tailBars);
        if (arr.q >= 0 && arr.kind !== DROP && barInSection >= p.sectionBars - buildBars) hs = sectionHarmony(theme, BUILD);
        else if (arr.kind === BREAK || arr.kind === DROP) hs = sectionHarmony(theme, arr.kind);
      }
      if (hs) {
        h = hs;
        ({ chord, left } = chordAt(h, barInSection, barInSection, i));
        if (hs.prog.chords.length === 1) left = (p.sectionBars - barInSection) * STEPS_PER_BAR - i;
      } else ({ chord, left } = chordAt(h, barInSection, barInTheme, i));
    } else {
      const prog = p.progression >= 0
        ? PROGRESSIONS[p.progression]
        : PROGRESSIONS[floorDiv(hash(seed, -1, theme) * PROGRESSIONS.length, 4294967296)];
      chord = prog[floorDiv(barInSection, p.chordBars) % prog.length];
    }
    return {
      step,
      bar,
      i,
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
      ...arr,
      shift: conduct ? arcPlanOf(floorDiv(section, arcLen)).shift[mod(section, arcLen)] : 0,
    };
  }


  // One pattern variant: an array of rows, each null or an array of notes
  // {d: degree rel. to chord root | m: MIDI note, v: velocity, len: rows}.
  // With `motif`, bass, lead and chord stabs are built from cells instead.
  // Groove library (`groove`): the line a drum or bass channel plays in a
  // pattern, or null. A theme picks a groove; later pattern letters take the
  // next ones. Like the hook, the groove changes by halves: kick, snare and
  // clap on even theme lines, hats, percussion and bass on odd ones, so a
  // new theme keeps half the groove it follows. A busy bass (density >= 0.5)
  // keeps its own line.
  const grooves = p.groove !== 'off' ? GROOVES[p.groove] : null;
  function lineFor(c: Chan, key: number) {
    if (!grooves || (c.melodic && (c.role !== 'bass' || c.density >= 0.5))) return null;
    const n = grooves.length;
    let g: Record<string, string>;
    if (key < 0) g = grooves[floorDiv(rand(seed, -5, key) * n, 1)];
    else {
      const theme = floorDiv(key, 16);
      const group = BACKBONE[c.role] ? floorDiv(theme, 2) : 0x10000 + floorDiv(theme + 1, 2);
      g = grooves[(floorDiv(rand(seed, -4, group) * n, 1) + key - theme * 16) % n];
    }
    return grooveLine(g, c.role);
  }

  function rawPattern(c: Chan, key: number) {
    // a motif part answers its hook on the hook's own groove line
    const line = lineFor(c, key >= 0 && p.motif > 0 && hasMotif(c) ? key - mod(key, 16) : key);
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
  function generate(c: Chan, key: number, patRows: number, cell: boolean, line: string | null = null, pkey = key): Rows {
    const rows = new Array(patRows).fill(null);
    const ch = c.index * 16;
    const dens = c.density * p.density;
    const mode = floorDiv(hash(seed, ch + 7, pkey) * 3, 4294967296);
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
      const rnd = (k: number) => rand(seed, ch + k, pkey, r);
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
  // cells end open, on the fifth; the last cell answers on the root.
  // Every pattern of a theme is built on the theme's hook (hookKeys): A
  // states it, later letters answer it, moved by ANSWER_MOVES, and end open
  // so the form leads back to A. Variation rows (key < 0) get their own cells.
  function motifPattern(c: Chan, key: number, line: string | null = null): Rows {
    if (theory && c.role === 'lead') return phrasePattern(c, key);
    const cellRows = patRows <= 32 ? patRows / 2 : 16;
    const n = patRows / cellRows;
    const letter = key >= 0 ? mod(key, 16) : 0;
    const [rk, pk] = key >= 0 ? hookKeys(floorDiv(key, 16)) : [key, key];
    const motif = generate(c, rk, cellRows, true, line, pk);
    const mkey = key >= 0 ? answerKey(pk, letter) : key;
    const ch = c.index * 16;
    const lead = c.role === 'lead', bass = c.role === 'bass';
    const hi = c.range - floorDiv(c.range, 3);
    const rows = new Array(patRows).fill(null);
    const change = 0.2 + 0.6 * (1 - p.motif);
    // an answer: the whole pattern moved. A bass answers by playing its
    // hook as it is: its notes are the chord's ground and stay there.
    const move = !letter || bass ? 0 : ANSWER_MOVES[floorDiv(rand(seed, ch + 15, mkey, 0) * (lead ? 4 : 3), 1)];
    const mirror = letter > 0 && lead && move === 0;
    for (let k = 0; k < n; k++) {
      let shift = move, flip = mirror, rot = 0;
      // a varied cell; with less `motif` a cell may vary twice
      const vr = k > 0 ? rand(seed, ch + 12, mkey, k) : 1;
      for (let j = 0; j < (vr < change ? 1 : 0) + (vr < change * change ? 1 : 0); j++) {
        const t = floorDiv(rand(seed, ch + 13, mkey, k + 64 * j) * 4, 1);
        if (bass) { /* bass lines repeat their cell as it is */ } else if (t === 3) rot += 2;
        else if (t === 2 && lead) flip = !flip;
        else shift += t === 0 ? 2 : t === 1 ? -1 : 1;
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
        if (k === n - 1 && !letter) nt.d = nt.d > L / 2 ? L : 0; // A comes home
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
  // Like motifPattern, every letter is built on the theme's hook: its rhythm
  // cell from one hook key, contour and start from the other; an answer moves
  // or mirrors it and ends on a half cadence.
  function phrasePattern(c: Chan, key: number) {
    const cellRows = patRows <= 32 ? patRows / 2 : 16;
    const n = patRows / cellRows;
    const letter = key >= 0 ? mod(key, 16) : 0;
    const [rk, pk] = key >= 0 ? hookKeys(floorDiv(key, 16)) : [key, key];
    const mkey = key >= 0 ? answerKey(pk, letter) : key;
    const ch = c.index * 16;
    const pick = (k: number, len: number) => floorDiv(rand(seed, ch + k, k === 1 ? rk : pk, 0) * len, 1);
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
    const move = letter ? ANSWER_MOVES[floorDiv(rand(seed, ch + 15, mkey, 0) * 4, 1)] : 0;
    for (let k = 0; k < n; k++) {
      let shift = move, flip = letter > 0 && move === 0, rot = 0;
      const vr = k > 0 ? rand(seed, ch + 12, mkey, k) : 1;
      for (let j = 0; j < (vr < change ? 1 : 0) + (vr < change * change ? 1 : 0); j++) {
        const t = floorDiv(rand(seed, ch + 13, mkey, k + 64 * j) * 4, 1);
        if (t === 3) rot += 2;
        else if (t === 2) flip = !flip;
        else shift += t === 0 ? 2 : -1;
      }
      // assigned in the forEach below, which TypeScript does not track
      let last = null as { r: number; nt: PatNote & { kd: number } } | null;
      rhythm.forEach((o, j) => {
        const r = mod(o.r + rot + c.rotate, cellRows);
        const strong = r % 4 === 0 || o.len >= 4 ? 1 : 0;
        // with less `motif`, weak notes of later cells wander a step (ornaments)
        const orn = k > 0 && !strong && rand(seed, ch + 14, mkey, k * cellRows + r) < 0.25 * (1 - p.motif) ? (rand(seed, ch + 11, mkey, k * cellRows + r) < 0.5 ? 1 : -1) : 0;
        const kd = fold((flip ? 2 * line[0] - line[j] : line[j]) + shift + orn);
        const nt = { d: 0, kd, s: strong, v: r % 4 === 0 ? 0.9 : 0.75, len: Math.max(o.len, Math.min(c.gate, 2)) };
        rows[k * cellRows + r] = [nt];
        if (!last || r > last.r) last = { r, nt };
      });
      if (last && (k === n - 1 || k % 2 === 1)) {
        const nt = last.nt, L7 = L;
        // A comes home on the tonic; an answer stays open for A to follow
        nt.kd = k === n - 1 && !letter ? nearest(nt.kd, [-L7, 0, L7]) : nearest(nt.kd, [1, 4, L7 + 1, 4 - L7]);
        nt.s = 0; // a cadence note keeps its degree unless it clashes
        if (phrase) nt.cad = 1; // where it lands follows the 8-bar period (leadNote)
      }
    }
    return rows;
  }

  // A key-space melody note (`kd`), in semitones above the part's key note:
  // strong notes on chord tones, others on the chord scale. With the phrase
  // grammar the lead is an 8-bar period with goal tones:
  //   - its cadence notes (the end of a cell) close on the tonic only at the
  //     end of the period and only over the tonic chord; anywhere else they
  //     land on a chord tone other than the tonic, so the line stays open
  //     and the ear waits for the close
  //   - bars 5 and 6 carry the period's peak, a third higher, where the hook
  //     is revealed: in a drop, or always without an arrangement. Grooves
  //     hold the peak back.
  function leadNote(c: Chan, note: PatNote, ctx: Ctx) {
    const h = ctx.h!, ch = h.prog.chords[ctx.chord];
    const tones = ch.tones.map(t => t % 12);
    let kd = note.kd!;
    if (phrase && c === leadCh) {
      const pos = mod(ctx.bar, PHRASE_BARS);
      if ((pos === 4 || pos === 5) && (!full || ctx.kind === DROP)) kd += 2;
      if (note.cad) {
        if (pos === PHRASE_BARS - 1 && ctx.i >= STEPS_PER_BAR / 2 && ch.root === 0) return snap(semis(kd, h.scale), [0]);
        const open = tones.filter(t => t !== 0);
        return snap(semis(kd, h.scale), open.length ? open : tones);
      }
    }
    return snap(semis(kd, h.scale), note.s ? tones : h.cs[ctx.chord]);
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
      const px = base + leadNote(c, n[0], pctx);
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

  // A turnaround: the bar at row r0 of `rows`, varied from itself. The 4th
  // bar of a phrase moves its last melodic note a step or turns an arp
  // around; the 8th also leads into the next bar: a pickup note a step below
  // the coming downbeat, a snare or clap pickup, a hat run, a kick that
  // leaves room. Drum hits are only added or dropped in the last beat.
  function turnaround(c: Chan, rows: Rows, r0: number, end: boolean, k: number) {
    const rnd = (x: number) => rand(seed, c.index * 16 + 6, k, x);
    const at = (r: number) => r0 + r;
    const copy = (r: number) => (rows[at(r)] = rows[at(r)]!.map(nt => ({ ...nt })));
    let last = -1;
    for (let r = STEPS_PER_BAR - 1; r >= 0 && last < 0; r--) if (rows[at(r)]) last = r;
    if (c.melodic) {
      const first = rows[(r0 + STEPS_PER_BAR) % rows.length]?.[0];
      if (c.role === 'arp') {
        // the second half runs the chord the other way
        for (let r = STEPS_PER_BAR / 2; r < STEPS_PER_BAR; r++) {
          if (!rows[at(r)]) continue;
          for (const nt of copy(r)) if (nt.ct !== undefined) nt.ct = 3 - nt.ct; else if (nt.d !== undefined) nt.d = [L, 4, 2, 0][[0, 2, 4, L].indexOf(nt.d)] ?? nt.d;
        }
        return;
      }
      if (last >= STEPS_PER_BAR / 2) {
        const nt = copy(last)[0];
        const step = rnd(0) < 0.5 ? 1 : -1;
        if (nt.vx !== undefined) for (const v of rows[at(last)]!) v.sh = v.sh! + step;
        else if (nt.kd !== undefined) { nt.kd += step; nt.cad = 0; } // a strong note still lands on the chord; a varied cadence is a passing turn
        else if (c.role === 'bass') { /* the bass keeps its ground */ }
        else if (nt.d !== undefined) nt.d += 2 * step; // chord tone to chord tone
      }
      // a pickup into the next bar: a step below its first note, or the
      // note itself a 16th early where the line has no chord to snap to
      if (end && first && c.role !== 'pad' && !rows[at(14)] && !rows[at(15)] && rnd(2) < 0.7) {
        const r = rnd(3) < 0.5 ? 14 : 15;
        const v = 0.7, len = STEPS_PER_BAR - r;
        if (first.kd !== undefined) rows[at(r)] = [{ d: 0, kd: first.kd - 1, s: 0, v, len }];
        else if (first.d !== undefined && r === 15) rows[at(r)] = [{ d: first.d, v, len }];
      }
      return;
    }
    if (!end) return;
    const hit = (r: number, v: number) => { if (!rows[at(r)]) rows[at(r)] = [{ m: c.drumNote, v, len: c.gate }]; };
    switch (c.role) {
      case 'snare': case 'clap':
        if (rnd(0) < 0.5) { hit(14, 0.55); hit(15, 0.7); } else { hit(13, 0.5); hit(15, 0.7); }
        break;
      case 'hat':
        for (let r = 12; r < STEPS_PER_BAR; r++) hit(r, 0.4 + 0.08 * (r - 12));
        break;
      case 'perc':
        if (rnd(0) < 0.6) { hit(13, 0.5); hit(14, 0.6); }
        break;
      case 'kick':
        // room before the downbeat
        if (rnd(0) < 0.35) for (let r = 12; r < STEPS_PER_BAR; r++) rows[at(r)] = null;
        break;
    }
  }

  // The hook as a breakdown quotes it: its first note every half bar, a
  // lead's held until the next (a stab stays a stab), so the breakdown
  // announces what the drop will play.
  function quoteOf(c: Chan, rows: Rows): Rows {
    const out: Rows = new Array(rows.length).fill(null);
    let prev = -1;
    for (let r0 = 0; r0 < rows.length; r0 += STEPS_PER_BAR / 2) {
      let r = r0;
      while (r < r0 + 4 && !rows[r]) r++;
      if (r === r0 + 4) continue;
      out[r] = rows[r]!.map(nt => ({ ...nt, v: 0.8, ...(nt.kd !== undefined ? { s: 1 } : {}) }));
      if (prev >= 0 && c.role === 'lead') for (const nt of out[prev]!) nt.len = r - prev;
      prev = r;
    }
    if (prev >= 0 && c.role === 'lead') for (const nt of out[prev]!) nt.len = rows.length - prev;
    return out;
  }

  // A written figure (`figure`), bar by bar: chords as voices of the
  // voice-led chord without any inversion move, a bass as chord members.
  function figureRows(c: Chan): Rows {
    const bars = FIGURES[c.figure];
    const rows: Rows = new Array(patRows).fill(null);
    for (let r = 0; r < patRows; r++) {
      const line = bars[floorDiv(r, STEPS_PER_BAR) % bars.length];
      const g = line[r % STEPS_PER_BAR];
      if (g === '.' || g === '-') continue;
      let len = 1;
      while (len < STEPS_PER_BAR - (r % STEPS_PER_BAR) && line[(r % STEPS_PER_BAR) + len] === '-') len++;
      if (c.role === 'bass') rows[r] = [{ d: g === '8' ? L : BASS_STEP[g] ?? 0, v: r % STEPS_PER_BAR === 0 ? 1 : 0.85, len: len > 1 ? len : c.gate }];
      else rows[r] = [0, 1, 2, 3].map(vx => ({ d: 0, vx, sh: 0, v: g === 'X' ? 1 : 0.8, len: len * c.gate }));
    }
    return rows;
  }

  function pattern(c: Chan, ctx: Ctx) {
    if (FIGURES[c.figure] && (c.role === 'bass' || c.role === 'pad')) {
      const fk = `${c.index}:figure`;
      let rows = cache.get(fk);
      if (!rows) cache.set(fk, rows = link(c, figureRows(c), 0));
      return rows;
    }
    // the hook's arc: a breakdown quotes pattern A, a drop plays it in full
    const hooked = A > 0 && p.motif > 0 && hasMotif(c) && c.role !== 'bass' && ctx.kind !== GROOVE;
    const quote = hooked && ctx.kind === BREAK;
    const base = ctx.theme * 16 + (hooked ? 0 : ctx.letter);
    const inst = ctx.section * 64 + ctx.slot;
    // bar of the phrase this pattern starts on (phrases run on the absolute bar grid)
    const at = mod(ctx.section * p.sectionBars + ctx.slot * p.patternBars, PHRASE_BARS);
    const ck = quote ? `${c.index}:${base}:quote` : p.variation > 0 ? phrase ? `${c.index}:${base}:p${at}` : `${c.index}:${base}:${inst}` : `${c.index}:${base}`;
    let rows = cache.get(ck);
    if (rows) return rows;
    rows = rawPattern(c, base);
    if (quote) rows = quoteOf(c, rows);
    else if (p.variation > 0 && phrase) {
      // placed variation: only the 4th and 8th bar of a phrase turn around,
      // the same way every time the phrase comes back. A turnaround varies
      // the bar it replaces, so it sounds like the part, not a stranger.
      for (let b = 0; b < p.patternBars; b++) {
        const bar = at + b;
        if (bar % 4 !== 3) continue;
        const end = bar % PHRASE_BARS === PHRASE_BARS - 1;
        const k = 0x200000 + base * 2 + (end ? 1 : 0);
        if (!(rand(seed, c.index * 16 + 8, k, b) < Math.min(1, (end ? 3 : 2) * p.variation))) continue;
        // with more variation the 4th bar leads on like the 8th more often
        turnaround(c, rows, b * STEPS_PER_BAR, end || rand(seed, c.index * 16 + 7, k, b) < p.variation, k);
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
      if (conduct && !layered(c, ctx.section)) return false;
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
      // mutation: the Performer may shift the line by a step or three
      const sh = shiftOf(c, ctx.step);
      const pat = pattern(c, ctx);
      notes = pat[mod(ctx.row - sh, pat.length)];
    } else notes = pattern(c, ctx)[ctx.row];
    if (notes && drift > 0 && ctx.i % 4 !== 0 && (c.role === 'hat' || c.role === 'ohat' || c.role === 'perc' || c.role === 'arp')) {
      // mutation: thinning, waxing and waning, never on the beat
      if (thinned(c, ctx.step, ctx.i)) return null;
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
      const x = base + leadNote(c, note, ctx);
      if (!note.s || c !== leadCh || !bassCh) return x;
      return base + counterpoint(c, ctx, x - base, note.s ? ch.tones.map(t => t % 12) : h.cs[k], base);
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

  /**
   * Gate and release of a melodic note. In the studio mix a note that would
   * still sound into the next chord, on a pitch that chord does not have,
   * ends at the chord change with a short release; common tones ring on, as
   * held voices do in voice leading. (A pedal bass keeps its tonic.)
   */
  function chokeOf(c: Chan, note: PatNote, ctx: Ctx, echoIdx: number, midi: number) {
    const row = spsAt(ctx.step);
    const gate = Math.max(1, Math.round(note.len * row)), release = c.release;
    if (!studio || !theory || !c.melodic || note.m !== undefined || !ctx.h) return { gate, release };
    if (c.role === 'bass' && ctx.h.prog.pedal) return { gate, release };
    const left = ctx.left - echoIdx * c.echoSteps; // rows from this voice's start to the chord change
    if (left <= 0 || gate + release * SR <= left * row) return { gate, release };
    const next = context(ctx.step + ctx.left);
    if (!next.h) return { gate, release };
    const pc = mod(midi - p.key - next.shift, 12);
    if (next.h.prog.chords[next.chord].tones.some(t => t % 12 === pc)) return { gate, release };
    return { gate: Math.min(gate, left * row), release: Math.min(release, CHOKE) };
  }

  function voiceSpec(c: Chan, note: PatNote, ctx: Ctx, echoIdx: number, sound?: Chan): VoiceSpec {
    c = sound || soundAt(c, floorDiv(ctx.section, arcLen)); // the conductor's sound swap
    const m = macrosAt(c, ctx.step);
    // where the hands are when the note ends (within the phrase and section):
    // a held chord moves with them instead of stepping from note to note
    let m1 = m;
    if (p.drift > 0 && c.melodic && note.len >= 2 && c.filterId !== FILTER.FORMANT) {
      const into = mod(ctx.step, PHRASE_BARS * STEPS_PER_BAR), row = ctx.barInSection * STEPS_PER_BAR + ctx.i;
      m1 = macrosAt(c, ctx.step + Math.min(Math.round(note.len), PHRASE_BARS * STEPS_PER_BAR - 1 - into, p.sectionBars * STEPS_PER_BAR - 1 - row));
    }
    // an unfiltered sound gets a low-pass for the ride
    const lent = c.filterId === FILTER.OFF && (m.sweep < 0 || m1.sweep < 0);
    const midi = midiOf(c, note, ctx);
    let slide = 0;
    if (note.from !== undefined && c.glideTime > 0) {
      const pctx = context(ctx.step - (ctx.row - note.from));
      slide = midiOf(c, pattern(c, pctx)[note.from]![0], pctx) - midi;
    }
    let pan = c.pan;
    if (studio && note.vx !== undefined && note.vx > 0) pan = clamp(pan + (polish ? POLISH_PAD_SPREAD : PAD_SPREAD) * (note.vx - 2), 0, 1); // upper chord voices across the stereo field; the lowest stays put
    if (polish && WIDTH[c.role]) pan = clamp(pan + WIDTH[c.role] * (2 * rand(seed, c.index * 16 + 13, ctx.step & 15) - 1), 0, 1); // a fixed pan per row of the bar
    if (echoIdx > 0 && echoIdx <= c.echo) pan = echoIdx % 2 ? 0.5 + c.echoSpread / 2 : 0.5 - c.echoSpread / 2; // a throw repeats where the hit was
    const a = PI * 0.5 * clamp(pan, 0, 1);
    let damp = 1, fb = 1;
    for (let e = 0; e < echoIdx; e++) { damp *= c.echoDamp * ECHO_DARK; fb *= c.echoFeedback * (e < ECHO_MAX ? ECHO_GAIN : ECHO_FADE); }
    if (echoIdx > c.echo) { fb = 1; damp = 1; for (let e = 0; e < echoIdx; e++) { fb *= THROW_FALL; damp *= THROW_DARK; } } // a throw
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
      if (c.melodic) {
        // the part drifts as one instrument: every note of it shares the offset
        drift = (rand(seed, c.index * 16 + 6, floorDiv(ctx.step, 4 * STEPS_PER_BAR)) - 0.5) * 2 * DRIFT;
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
      if (c.waveId >= WAVE.PLUCK) tone = clamp(tone + VEL_TONE * v, 0, 1);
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
    const choke = chokeOf(c, note, ctx, echoIdx, midi);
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
      release: choke.release,
      gate: choke.gate,
      filter: lent ? FILTER.LP : c.filterId,
      cutoff: lent ? RIDE_TOP * dexp2(RIDE_OCT * m.sweep) : c.cutoff * damp * bright * cut * (m.bright ? dexp2(2 * m.bright) : 1),
      reso: lent ? 0.2 : c.reso,
      envMod: lent ? 0 : envMod,
      ride: lent ? RIDE_OCT * (m1.sweep - m.sweep) : 2 * (m1.bright - m.bright),
      fDecay,
      fSus,
      wander,
      warm,
      scatter: expr && !c.melodic ? 1 : 0,
      chorus: fx && c.waveId !== WAVE.PLUCK && c.waveId !== WAVE.MODAL && c.sustain >= CHORUS_SUSTAIN && c.unison <= 1 ? CHORUS[c.role] || 0 : 0,
      phaser: fx && c.waveId <= WAVE.TRI ? PHASER[c.role] || 0 : 0,
      wow: fx && c.melodic && (c.crush > 0 || c.hold > 1) ? TAPE_WOW : 0,
      room: fx && !c.melodic ? 1 : 0,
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
      filter: FILTER.BP, cutoff: 300, reso: 0.6, envMod: 0, ride: 0, fDecay: 0, fSus: 0, wander: 0, warm: 0, scatter: 0, chorus: 0, phaser: 0, wow: 0, room: 0, crush: 0, hold: 1, velocity: 1, gainL: g, gainR: g,
      noiseSeed: hash(seed, -3, step), model: 0, tone: 0.5, unison: 1, spread: 0, sub: 0, noise: 0, drive: 0, fmRatio: 1, fmAmt: 0,
      bursts: 0, wobble: 5.5, wobblePeriod: 2 * gate, duck: 0, send: studio ? 0.4 * p.space : 0, phase: 0, click: 0, eqHp: polish ? 200 : 0, eqPres: 0, eqMud: 0, haas: 0,
    };
  }

  /**
   * Whether a melodic part's echo of the note at ctx sounds at `step`. An
   * echo is a delay, not a second player: it stays inside the chord it was
   * played on, and a part that steps back for the foreground part plays dry.
   */
  function echoes(c: Chan, ctx: Ctx, step: number) {
    if (!c.melodic) return true;
    if (theory && ctx.h) {
      const now = context(step);
      if (now.theme !== ctx.theme || now.chord !== ctx.chord || now.shift !== ctx.shift) return false;
    }
    if (phrase && FORE[c.role]) {
      const f = foreground(ctx.section);
      if (f >= 0 && f !== c.index) return false;
    }
    return true;
  }

  /** Push all events that start in `step` into `out`, in canonical order. */
  function events(step: number, out: ScoreEvent[]) {
    const start = stepStart(step) + (step & 1 ? Math.round(p.swing * spsAt(step)) : 0);
    const from = out.length;
    let order = 0;
    for (const c of chans) {
      if (!c.on) continue;
      const throws = c.role === 'clap' || c.role === 'snare';
      for (let e = 0; e <= (throws ? Math.max(c.echo, THROW_ECHOES) : c.echo); e++) {
        const src = step - e * (e > c.echo ? THROW_STEPS : c.echoSteps);
        if (e > c.echo && !thrown(c, src)) continue;
        const ctx = context(src);
        if (!active(c, ctx)) continue;
        if (e > 0 && !echoes(c, ctx, step)) continue;
        const notes = notesAt(c, ctx);
        if (!notes) continue;
        // a melodic part that changed its sound at this arc crossfades from the
        // old one over the first bars, equal power
        let prev = null, x = 1;
        if (conduct && c.melodic && (drift <= 0 || SWAP_ROLES[c.role])) {
          const bars = drift > 0 ? XFADE_BARS : SWAP_FADE_BARS;
          const arc = floorDiv(ctx.section, arcLen);
          const into = ((ctx.section - arc * arcLen) * p.sectionBars + ctx.barInSection) * STEPS_PER_BAR + ctx.i;
          if (into < bars * STEPS_PER_BAR) {
            const was = soundAt(c, arc - 1);
            if (was !== soundAt(c, arc)) { prev = was; x = (into + 0.5) / (bars * STEPS_PER_BAR); }
          }
        }
        const fader = trackGain(c, ctx);
        for (let n = 0; n < notes.length; n++) {
          const spec = voiceSpec(c, notes[n], ctx, e);
          spec.noiseSeed = hash(seed, c.index, src, n, 9);
          if (fader < 1) { spec.gainL *= fader; spec.gainR *= fader; }
          if (e > 0) spec.gate = Math.min(spec.gate, c.echoSteps * spsAt(src)); // a repeat ends where the next one starts
          const at = start + lateOf(c, src);
          if (prev) {
            const old = voiceSpec(c, notes[n], ctx, e, prev);
            old.noiseSeed = spec.noiseSeed;
            const go = dcos(0.5 * PI * x), gi = dsin(0.5 * PI * x);
            old.gainL *= go; old.gainR *= go; spec.gainL *= gi; spec.gainR *= gi;
            out.push({ start: at, order: order++, spec: old, kick: false });
          }
          out.push({ start: at, order: order++, spec, kick: duckLen > 0 && e === 0 && c.role === 'kick' });
          if (e === 0 && c.melodic && (dense || c.layer !== 'auto')) order = layer(c, notes[n], ctx, e, spec, at, out, order);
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

  /**
   * The layers under a note (see AUTO_LAYER): copies of its spec moved by
   * octaves, or the note on the layer patch. The note and its layers share
   * the note's level (power sum), so a layered part stays as loud as before.
   */
  function layer(c: Chan, note: PatNote, ctx: Ctx, e: number, spec: VoiceSpec, at: number, out: ScoreEvent[], order: number) {
    const add: [number, number][] = []; // [semitones, level]
    let patch: VoiceSpec | null = null;
    if (c.layer === 'off') return order;
    if (c.layer === 'octave') add.push([12, OCTAVE_LEVEL]);
    else if (c.layer !== 'auto') {
      patch = voiceSpec(layerChans[c.index]!, note, ctx, e, layerChans[c.index]!);
      add.push([0, PATCH_LEVEL]);
    } else if (AUTO_LAYER[c.role]) {
      const [semi, l] = AUTO_LAYER[c.role];
      // a sine bass's octave is all it has above the sub: keep it faint
      add.push([semi, c.waveId === WAVE.SINE ? SINE_OCTAVE : l]);
    }
    if (!add.length) return order;
    let pow = 1;
    for (const [, l] of add) pow += l * l;
    const g = 1 / Math.sqrt(pow);
    const base = patch || spec;
    const bl = base.gainL * g, br = base.gainR * g;
    spec.gainL *= g; spec.gainR *= g;
    for (let k = 0; k < add.length; k++) {
      const [semi, l] = add[k];
      const ls = { ...base };
      ls.freq = base.freq * dexp2((semi + LAYER_DETUNE / 100) / 12);
      // fewer unison voices in a layer: an octave down stays narrow (as low
      // parts should), and the part itself carries the width
      ls.unison = Math.min(base.unison, semi < 0 ? 1 : 2);
      ls.gainL = bl * l; ls.gainR = br * l;
      ls.noiseSeed = hash(spec.noiseSeed, 11, k);
      ls.phase = (spec.phase + 0.381966) % 1;
      ls.haas = polish && e === 0 && c.role !== 'bass' ? Math.round(LAYER_HAAS * SR) * (spec.haas > 0 ? -1 : 1) : 0;
      out.push({ start: at, order: order++, spec: ls, kick: false });
    }
    return order;
  }

  /**
   * A part's fader at ctx (1 = its own level): melodic parts the conductor
   * layers in fade in over their first bars, and a pad that sits out the
   * next groove section fades out over its last bars, equal power.
   */
  function trackGain(c: Chan, ctx: Ctx) {
    if (!conduct || !full || !FADE_ROLES[c.role] || ctx.kind !== GROOVE || ctx.q >= 0) return 1;
    const s = ctx.section, arc = floorDiv(s, arcLen), k = s - arc * arcLen;
    const at = ctx.barInSection * STEPS_PER_BAR + ctx.i;
    if (k > 0 && !layered(c, s - 1) && arcPlanOf(arc).kinds[k - 1] === GROOVE && at < ENTRY_FADE_BARS * STEPS_PER_BAR) {
      return dsin(0.5 * PI * (at + 0.5) / (ENTRY_FADE_BARS * STEPS_PER_BAR));
    }
    const left = p.sectionBars * STEPS_PER_BAR - at;
    if (c.role === 'pad' && k + 1 < arcLen && !layered(c, s + 1) && arcPlanOf(arc).kinds[k + 1] === GROOVE && left <= EXIT_FADE_BARS * STEPS_PER_BAR) {
      return dsin(0.5 * PI * (left - 0.5) / (EXIT_FADE_BARS * STEPS_PER_BAR));
    }
    return 1;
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
    hall: studio && p.space > 0 ? p.hall : 0, // the long reverb's level (0 = the small reverb)
    spaces: fx, // the reverb's drum room and pre-delay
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
    /** The band and the Artist that plays it, read-only, for views of the plan (src/plan.ts). */
    chans,
    artist,
    conduct,
    planned,
    drift,
  };
}
