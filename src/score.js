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
// Everything is a pure function of (params, step): no state is carried from
// one step to the next, so any moment of the song can be computed directly.
// Patterns are cached, but the cache only saves work.

import { SR, STEPS_PER_BAR, WAVE_NAMES, FILTER_NAMES } from './constants.js';
import { hash, rand, seedOf } from './prng.js';
import { mtof, dsin, dcos, clamp, PI } from './math.js';
import { SCALES, PROGRESSIONS, ARPS, RHYTHMS, resolveParams } from './schema.js';

export { SCALES, PROGRESSIONS, FORMS, ARPS, ROLES, RHYTHMS, DEFAULT_PARAMS, resolveParams } from './schema.js';

const DRUM_NOTES = { kick: 33, snare: 96, hat: 120, clap: 110, ohat: 118, perc: 76 };
const MELODIC = { bass: 1, lead: 1, arp: 1, pad: 1 };
const MAX_TIE = 16; // rows: longest legato connection for a glide
const CACHE_LIMIT = 512;

function floorDiv(a, b) {
  return Math.floor(a / b);
}

function mod(a, b) {
  return ((a % b) + b) % b;
}

function arpOrder(offs, dir) {
  if (dir === 'down') return offs.slice().reverse();
  if (dir === 'updown' && offs.length > 2) return offs.concat(offs.slice(1, -1).reverse());
  return offs;
}

/**
 * Compile params into a score object with `events(step, out)`.
 * Events are pushed in a canonical order; the engine relies on that order.
 */
export function compileScore(params) {
  const p = resolveParams(params);
  const seed = seedOf(p.seed);
  const sps = Math.round(SR * 15 / p.bpm); // samples per row (16th), integer
  const swingSamples = Math.round(p.swing * sps);
  const tick = sps / p.ticks;
  const scale = SCALES[p.scale];
  const L = scale.length;
  const formIdx = [...p.form].map(ch => ch.charCodeAt(0) - 65);
  const patRows = p.patternBars * STEPS_PER_BAR;
  const cache = new Map();

  const chans = p.channels.map((c, i) => {
    const fixedArp = Array.isArray(ARPS[c.arp]) ? arpOrder(ARPS[c.arp], c.arpDir) : null;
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
      grid: RHYTHMS[c.rhythm] ? [...RHYTHMS[c.rhythm]].map(ch => ch === 'x') : null,
      wobblePeriod: Math.max(1, Math.round(c.wobbleSteps * sps)),
    };
  });

  const lookback = Math.max(sps, ...chans.map(c => Math.ceil(c.maxRows * sps) + Math.round(c.release * SR))) + 2 * sps;

  /** Semitones above the tonic of a scale degree (any integer). */
  function semis(deg) {
    const o = floorDiv(deg, L);
    return scale[deg - o * L] + 12 * o;
  }

  function context(step) {
    const bar = floorDiv(step, STEPS_PER_BAR);
    const section = floorDiv(bar, p.sectionBars);
    const barInSection = bar - section * p.sectionBars;
    const theme = p.evolve ? floorDiv(section, p.evolve) : 0;
    const slot = floorDiv(barInSection, p.patternBars);
    const prog = p.progression >= 0
      ? PROGRESSIONS[p.progression]
      : PROGRESSIONS[floorDiv(hash(seed, -1, theme) * PROGRESSIONS.length, 4294967296)];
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
      chord: prog[floorDiv(barInSection, p.chordBars) % prog.length],
    };
  }

  // One pattern variant: an array of rows, each null or an array of notes
  // {d: degree rel. to chord root | m: MIDI note, v: velocity, len: rows}.
  function rawPattern(c, key) {
    const rows = new Array(patRows).fill(null);
    const ch = c.index * 16;
    const dens = c.density * p.density;
    const mode = floorDiv(hash(seed, ch + 7, key) * 3, 4294967296);
    const lo = -floorDiv(c.range, 3), hi = c.range - floorDiv(c.range, 3);
    let walk = 0, hits = 0;
    for (let r = 0; r < patRows; r++) {
      const j = mod(r - c.rotate, c.steps);
      const euclid = c.grid ? c.grid[j % 16] : c.pulses > 0 && (j * c.pulses) % c.steps < c.pulses;
      const weight = r % 4 === 0 ? 1 : r % 2 === 0 ? 0.75 : 0.5;
      if (!euclid && !(rand(seed, ch + 1, key, r) < dens * weight)) continue;
      const v = euclid ? (r % 16 === 0 ? 1 : 0.85) : 0.45 + 0.3 * rand(seed, ch + 2, key, r);
      const rnd = k => rand(seed, ch + k, key, r);
      let notes;
      switch (c.role) {
        case 'bass': {
          let d = 0;
          if (r % 16 !== 0 && rnd(3) < c.leap) d = [4, L, 2, L - 1, -3][floorDiv(rnd(4) * 5, 1)];
          notes = [{ d, v, len: c.gate }];
          break;
        }
        case 'lead': {
          let s = rnd(3) < c.leap ? 2 + floorDiv(rnd(4) * 3, 1) : floorDiv(rnd(4) * 2, 1);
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
          let idx;
          if (mode === 0) idx = hits % n;
          else if (mode === 1) idx = n - 1 - (hits % n);
          else { const m = hits % (2 * n - 2); idx = m < n ? m : 2 * n - 2 - m; }
          notes = [{ d: tones[idx], v, len: c.gate }];
          break;
        }
        case 'pad':
          notes = c.arp !== 'off' ? [{ d: 0, v, len: c.gate }] : [0, 2, 4].map(d => ({ d, v, len: c.gate }));
          break;
        default:
          notes = [{ m: c.drumNote, v, len: c.gate }];
      }
      hits++;
      rows[r] = notes;
    }
    return rows;
  }

  // Glide links and monophonic note cutting, applied after variation.
  function link(c, rows, key) {
    let prev = -1;
    for (let r = 0; r < rows.length; r++) {
      const notes = rows[r];
      if (!notes) continue;
      if (prev >= 0) {
        const gap = r - prev;
        if (c.melodic && c.glide > 0 && gap <= MAX_TIE && notes.length === 1 && rows[prev].length === 1 &&
            rand(seed, c.index * 16 + 9, key, r) < c.glide) {
          notes[0].from = prev;
          rows[prev][0].len = gap; // legato into the slide
        }
        if (c.mono) for (const n of rows[prev]) n.len = Math.min(n.len, gap);
      }
      prev = r;
    }
    if (c.mono && prev >= 0) for (const n of rows[prev]) n.len = Math.min(n.len, rows.length - prev);
    return rows;
  }

  function pattern(c, ctx) {
    const base = ctx.theme * 16 + ctx.letter;
    const inst = ctx.section * 64 + ctx.slot;
    const ck = p.variation > 0 ? `${c.index}:${base}:${inst}` : `${c.index}:${base}`;
    let rows = cache.get(ck);
    if (rows) return rows;
    rows = rawPattern(c, base);
    if (p.variation > 0) {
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

  function presentIn(c, section) {
    return c.presence >= 1 || rand(seed, c.index, section, 0, 7) < c.presence;
  }

  /** Notes a channel plays in the row at ctx (pattern plus fills). */
  function notesAt(c, ctx) {
    const notes = pattern(c, ctx)[ctx.row];
    if (notes || !ctx.last || c.fill <= 0) return notes;
    if (rand(seed, c.index * 16 + 10, ctx.section, ctx.i) >= c.fill * (ctx.i >= 8 ? 1 : 0.3)) return null;
    const v = 0.4 + 0.035 * ctx.i;
    if (!c.melodic) return [{ m: c.drumNote, v, len: c.gate }];
    return [{ d: [0, 2, 4][floorDiv(rand(seed, c.index * 16 + 11, ctx.section, ctx.i) * 3, 1)], v, len: c.gate }];
  }

  function midiOf(c, note, ctx) {
    return note.m !== undefined ? note.m : 12 * (c.octave + 1) + p.key + semis(ctx.chord + note.d);
  }

  function arpFor(c, note, ctx) {
    if (c.arp === 'off') return null;
    if (c.fixedArp) return c.fixedArp;
    const ks = c.arp === 'chord' ? [0, 2, 4] : [0, 2, 4, 6];
    let offs;
    if (note.m !== undefined) offs = c.arp === 'chord' ? [0, 4, 7] : [0, 4, 7, 10];
    else {
      const b = ctx.chord + note.d;
      offs = ks.map(k => semis(b + k) - semis(b));
    }
    return arpOrder(offs, c.arpDir);
  }

  function voiceSpec(c, note, ctx, echoIdx) {
    const midi = midiOf(c, note, ctx);
    let slide = 0;
    if (note.from !== undefined && c.glideTime > 0) {
      const pctx = context(ctx.step - (ctx.row - note.from));
      slide = midiOf(c, pattern(c, pctx)[note.from][0], pctx) - midi;
    }
    let pan = c.pan;
    if (echoIdx > 0) pan = echoIdx % 2 ? 0.5 + c.echoSpread / 2 : 0.5 - c.echoSpread / 2;
    const a = PI * 0.5 * clamp(pan, 0, 1);
    let damp = 1, fb = 1;
    for (let e = 0; e < echoIdx; e++) { damp *= c.echoDamp; fb *= c.echoFeedback; }
    return {
      wave: c.waveId,
      freq: mtof(midi + c.detune / 100),
      pitchAmt: c.pitchAmt,
      pitchDecay: c.pitchDecay,
      arp: arpFor(c, note, ctx),
      arpLen: c.arpLen,
      slide,
      slideLen: slide ? Math.round(c.glideTime * SR) : 0,
      vibDepth: c.vibDepth,
      vibRate: c.vibRate,
      vibDelay: Math.round(c.vibDelay * SR),
      pw: c.pw,
      pwmDepth: c.pwmDepth,
      pwmRate: c.pwmRate,
      attack: c.attack,
      decay: c.decay,
      sustain: c.sustain,
      release: c.release,
      gate: Math.max(1, Math.round(note.len * sps)),
      filter: c.filterId,
      cutoff: c.cutoff * damp,
      reso: c.reso,
      envMod: c.envMod,
      crush: c.crush,
      hold: c.hold,
      velocity: note.v * fb,
      gainL: c.level * c.gain * dcos(a),
      gainR: c.level * c.gain * dsin(a),
      noiseSeed: 0,
      unison: c.unison,
      spread: c.spread,
      sub: c.sub,
      noise: c.noise,
      drive: c.drive,
      fmRatio: c.fmRatio,
      fmAmt: c.fmAmt,
      bursts: c.bursts,
      wobble: c.wobble,
      wobblePeriod: c.wobblePeriod,
    };
  }

  /** Push all events that start in `step` into `out`, in canonical order. */
  function events(step, out) {
    const start = step * sps + (step & 1 ? swingSamples : 0);
    let order = 0;
    for (const c of chans) {
      if (!c.on) continue;
      for (let e = 0; e <= c.echo; e++) {
        const src = step - e * c.echoSteps;
        const ctx = context(src);
        if (!presentIn(c, ctx.section)) continue;
        const notes = notesAt(c, ctx);
        if (!notes) continue;
        for (let n = 0; n < notes.length; n++) {
          const spec = voiceSpec(c, notes[n], ctx, e);
          spec.noiseSeed = hash(seed, c.index, src, n, 9);
          out.push({ start, order: order++, spec });
        }
      }
    }
  }

  /**
   * What each channel plays at a step, for display (tracker view). Returns
   * one entry per channel: null (rest), 'off' (channel off or resting this
   * section) or a list of {midi, vel, glide, arp}.
   */
  function cells(step) {
    const ctx = context(step);
    return chans.map(c => {
      if (!c.on || !presentIn(c, ctx.section)) return 'off';
      const notes = notesAt(c, ctx);
      return notes && notes.map(n => ({
        midi: midiOf(c, n, ctx), vel: n.v, glide: n.from !== undefined, arp: c.arp !== 'off',
      }));
    });
  }

  return {
    params: p,
    seed,
    sps,
    lookback,
    stepAt: n => floorDiv(n, sps),
    stepStart: s => s * sps,
    events,
    context,
    cells,
  };
}
