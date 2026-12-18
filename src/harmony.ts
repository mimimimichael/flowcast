// Harmony: a curated library of chord progressions, and the theory that
// turns a progression into pitches.
//
// Progressions are written in roman numerals relative to the key, counted on
// the major scale: I=0, II=2, III=4, IV=5, V=7, VI=9, VII=11 semitones, with
// b/# for borrowed chords (bVI, bVII in minor). Upper case is a major triad,
// lower case minor. Suffixes: 7 (dominant 7th on upper case, minor 7th on
// lower case), maj7, 9, maj9, add9, 6, sus2, sus4, 7sus4, 5 (power chord),
// ° (diminished), °7, ø7 (half diminished). `/3`, `/5`, `/7` puts that chord
// member in the bass. `:n` lasts n units (a unit is `chordBars` bars).
// A leading `!` holds the bass on the tonic (pedal point).
//
// Palettes are lists per style and mode. They are append-only: a station
// stores a palette and a progression index, so reordering would change it.
//
// Everything here is plain integer arithmetic on pitch classes; nothing
// touches audio, so it has no effect on determinism.

export const MINOR_SCALES: Record<string, number> = { minor: 1, dorian: 1, phrygian: 1, harmonicMinor: 1, pentaMinor: 1 };

// [minor-mode progressions, major-mode progressions]
export const PALETTES: Record<string, [major: string[], minor: string[]]> = {
  house: [[
    'i bVII bVI bVII', 'i iv bVII bIII', 'i bVI bIII bVII', 'i bVII iv i', 'i v bVI iv', 'i:2 bVI bVII',
    'i iv v i', 'i bIII bVII iv', 'bVI bVII i i', 'i7 iv7 v7 iv7', 'i bVI iv bVII', 'i i7/7 bVI V',
  ], [
    'I V vi IV', 'IV V iii vi', 'I IV vi V', 'vi IV I V', 'I iii IV V', 'IV I V vi', 'I:2 IV:2',
    'I vi ii V', 'IV V I vi', 'Imaj7 IV7 Imaj7 V7sus4',
  ]],
  deep: [[
    'i7 iv7 bVIImaj7 bIIImaj7', 'i9:2 iv9:2', 'i7 bVImaj7 iv7 v7', 'iiø7 V7 i7 bVImaj7', 'i7:2 IV7:2',
    'i9:2 bVIImaj7 bVImaj7', 'iv9 v7 i9:2', 'i7 bIIImaj7 bVImaj7 V7sus4', 'i9 bVII6 bVImaj7 v7',
    '!i7 bVImaj7 i7 bVIImaj7', 'iv7 bVII9 bIIImaj7 bVImaj7', 'i7 v7 iv7 bVIImaj7',
  ], [
    'IVmaj7 iii7 ii7 Imaj7', 'ii9 V9 Imaj9 vi7', 'Imaj7 vi9 ii7 V7sus4', 'Imaj9:2 IVmaj9:2',
    'ii7 iii7 IVmaj7 V7sus4', 'vi9 ii9 V9 Imaj9', 'IVmaj7 V6 iii7 vi9',
  ]],
  techno: [[
    '!i bII i bII', '!i:2 bVII:2', '!i5 i5 bVI5 bVII5', 'i:4', '!i iv', '!i7:2 iv7:2', 'i:2 bII:2',
    '!i bVI', '!i isus4 i isus2', 'i5 bIII5 bVII5 i5', '!i:3 bVII', '!i7 bIIImaj7',
  ], [
    '!I:2 bVII:2', 'I:4', '!I5 bVII5 IV5 I5', '!Isus4 I', '!I IV',
  ]],
  trance: [[
    'i bVI bIII bVII', 'bVI bVII i i', 'i bVII bVI V', 'i bIII bVII iv', 'bVI bIII bVII i',
    'i iv bVI bVII', 'i bVI iv V', 'iv bVI bVII i', 'i bVI bVII bVII', 'i bIII bVI bVII',
    'i bVII bIII bVI iv i bVI V', 'bVI bVII bIII i',
  ], [
    'vi IV I V', 'IV V vi vi', 'I V vi iii IV I IV V', 'vi V IV V', 'IV vi V V',
  ]],
  pop: [[
    'i bVI bIII bVII', 'i bVII bVI V', 'i iv bVII bIII', 'i bIII iv bVI', 'bVI bVII i:2',
  ], [
    'I V vi IV', 'vi IV I V', 'I vi IV V', 'I IV I V', 'IV I V vi', 'I iii vi IV', 'I V/3 vi IV',
    'I V vi iii IV I IV V', 'IV V I I', 'I IV vi V',
  ]],
  dark: [[
    'i iv V i', 'i bVI V V', 'i bII bVII i', 'i V bVI iv', 'i iv V7 i', 'i bVI ii° V', 'i bVI iv V7',
    '!i bII:2 i', 'i vii°7 i V', 'i iv bII V', 'i:2 bVI V', 'i v bVI V',
  ], [
    'I bVI bVII I', 'I iv I bVI', 'I bIII bVI V',
  ]],
  jazz: [[
    'iiø7 V7 i7:2', 'i7 iv7 bVII7 bIIImaj7', 'i7 bVI7 iiø7 V7', 'i9 iv9 bVII9 bIIImaj7', 'i7 i7/7 bVImaj7 V7',
    'iv7 bVII7 bIIImaj7 bVImaj7', 'i7 bII7 i7 V7',
  ], [
    'ii7 V7 Imaj7:2', 'Imaj7 vi7 ii7 V7', 'iii7 vi7 ii7 V7', 'Imaj7 IV7 iii7 vi7', 'Imaj9 II7 ii7 V7',
    'IVmaj7 iii7 vi7 II7', 'ii9 V7 iii7 VI7', 'Imaj7 bVII9 IVmaj7 iv6',
  ]],
  modal: [[
    'i7:2 IV7:2', 'i IV', 'i bVII IV i', 'i bII', 'i7 bVII6', 'i IV/3 bVII i', '!i9 IV9',
  ], [
    'I bVII IV I', 'I:2 bVII:2', 'I v bVII IV', 'I II', 'Imaj7 II7', 'I bVII v IV',
  ]],
  retro: [[
    'i bVI bVII i', 'i iv V i', 'i bVII bVI V', 'i bIII bVI V', 'i iv bVII bIII bVI iiø7 V V',
    'i iv i V', 'i bVI bIII V', 'i v bVI bIII iv i iv V',
  ], [
    'I IV V I', 'I vi IV V', 'I V vi iii IV I IV V', 'I IV vii° iii vi ii V I', 'I IV I V', 'I iii IV V',
  ]],
  ambient: [[
    'iadd9:2 bVImaj7:2', 'i9 bIIImaj7', 'bVImaj7 bVIImaj7', 'isus2:2 iv9:2', '!i9 bVImaj7 bIIImaj7 bVIImaj7',
    'i9:4', 'iv9 i9',
  ], [
    'Imaj7 IVmaj7', 'Iadd9:2 vi7:2', 'IVmaj7 Imaj7 vi7 V7sus4', 'Imaj9:4', 'Isus2 IVmaj9', 'vi9 IVmaj7',
  ]],
  rave: [[
    'i bVI bVII i', 'i bVII bVI bVII', 'i v bVI bVII', 'i bVI bIII bVII', 'i i bVI bVII', 'i5 bVII5 bVI5 bVII5',
  ], [
    'I V vi IV', 'vi IV V V', 'I bVII IV I',
  ]],
  funk: [[
    'i7:2 iv7:2', 'i7 bVII7 bVI7 V7', 'iv7 v7 i7:2', 'i9 IV7', 'i7 bIIImaj7 iv7 V7', 'i7 iv9 bVIImaj7 bIIImaj7',
  ], [
    'Imaj7 ii7 iii7 ii7', 'ii7 iii7 IVmaj7 V7', 'Imaj7 IV7', 'vi7 ii7 V7 Imaj7', 'IVmaj7 V7 iii7 vi7', 'I7:2 IV7:2',
  ]],  // melodic house and progressive: long, suspended, bittersweet minor
  melodic: [[
    'i:2 bVI:2', 'i bVI bIII bVII', 'i:2 iv:2', 'isus2 bVImaj7 bIIIadd9 bVII', 'i v bVI iv', 'bVI:2 bVII:2',
    'i bIII iv bVI', '!i bVI bVII i', 'iadd9 bVII bVImaj7 iv7', 'i:3 bVII', 'iv i bVI bVII', 'i bVImaj7 bIII bVIIsus4',
  ], [
    'Iadd9 V vi IV', 'IVmaj7 V vi:2', 'vi IV I V', 'I:2 vi:2', 'IVadd9 Iadd9 V vi', 'vi:2 IVmaj7 V',
  ]],
};

// Append-only (enum register). 'auto' draws from the palettes it had when
// it was introduced, so stations on 'auto' keep their progressions when a
// palette is added; newer palettes (melodic) are only played by name.
export const HARMONIES = ['auto', ...Object.keys(PALETTES)];
const AUTO = HARMONIES.slice(1, HARMONIES.indexOf('melodic'));

const NUMERALS: Record<string, number> = { I: 0, II: 2, III: 4, IV: 5, V: 7, VI: 9, VII: 11 };
// Intervals above the root, by suffix; minor triads swap the third.
const QUALITY: Record<string, number[]> = {
  '': [0, 4, 7], 7: [0, 4, 7, 10], maj7: [0, 4, 7, 11], 9: [0, 4, 7, 10, 14], maj9: [0, 4, 7, 11, 14],
  add9: [0, 4, 7, 14], 6: [0, 4, 7, 9], sus2: [0, 2, 7], sus4: [0, 5, 7], '7sus4': [0, 5, 7, 10], 5: [0, 7],
};

/** Parse one chord symbol: {root, tones (semitones above the key), bass, dur}. */
/** A parsed chord: root and tones in semitones above the key, the bass pitch class, length in chord slots. */
export type Chord = { root: number; tones: number[]; bass: number; dur: number; at?: number };
/** A parsed progression: its chords with start slots, length in slots, and whether the bass pedals. */
export type Progression = { chords: Chord[]; units: number; pedal: boolean };

export function parseChord(sym: string): Chord {
  const m = /^(b|#)?(VII|VI|IV|V|III|II|I|vii|vi|iv|v|iii|ii|i)(°7|°|ø7|maj9|maj7|7sus4|add9|sus2|sus4|9|7|6|5)?(?:\/(3|5|7))?(?::(\d))?$/.exec(sym);
  if (!m) throw new Error(`flowcast: bad chord symbol ${sym}`);
  const [, acc, num, suf = '', slash, dur] = m;
  const minor = num === num.toLowerCase();
  const root = (NUMERALS[num.toUpperCase()] + (acc === 'b' ? 11 : acc === '#' ? 1 : 0)) % 12;
  let iv: number[];
  if (suf === '°') iv = [0, 3, 6];
  else if (suf === '°7') iv = [0, 3, 6, 9];
  else if (suf === 'ø7') iv = [0, 3, 6, 10];
  else {
    iv = QUALITY[suf].slice();
    if (minor && iv[1] === 4) iv[1] = 3;
  }
  const tones = iv.map(x => root + x);
  const member = ({ 3: 1, 5: 2, 7: 3 } as Record<string, number>)[slash];
  const bass = member !== undefined && member < tones.length ? tones[member] % 12 : root;
  return { root, tones, bass, dur: dur ? +dur : 1 };
}

/** Parse a progression string. */
export function parseProgression(str: string): Progression {
  const pedal = str[0] === '!';
  const chords = (pedal ? str.slice(1) : str).trim().split(/\s+/).map(parseChord);
  let t = 0;
  for (const c of chords) { c.at = t; t += c.dur; }
  return { chords, units: t, pedal };
}

/** Progressions a station can draw from, parsed: by harmony knob and scale. */
export function paletteFor(harmony: string, scaleName: string): Progression[] {
  const mode = MINOR_SCALES[scaleName] ? 0 : 1;
  const names = harmony === 'auto' ? AUTO : [harmony];
  const out: Progression[] = [];
  for (const n of names) for (const s of PALETTES[n][mode]) out.push(parseProgression(s));
  return out;
}

/**
 * Seven-note scales by mode, for themeScale. A progression that leaves the
 * station's scale is played in the nearest one of these it fits.
 */
const MODE_SCALES: Record<string, number[]> = {
  minor: [0, 2, 3, 5, 7, 8, 10], dorian: [0, 2, 3, 5, 7, 9, 10], phrygian: [0, 1, 3, 5, 7, 8, 10],
  harmonicMinor: [0, 2, 3, 5, 7, 8, 11],
  major: [0, 2, 4, 5, 7, 9, 11], mixolydian: [0, 2, 4, 5, 7, 9, 10], lydian: [0, 2, 4, 6, 7, 9, 11],
};

/**
 * Chord tones of a progression outside a scale. In a minor mode the leading
 * tone of a dominant (V, V7, vii°) is free: that is the harmonic minor's
 * borrowed dominant, which chordScale handles as a passing alteration.
 */
export function foreignTones(prog: Progression, scale: number[], minor: boolean): number {
  let n = 0;
  for (const ch of prog.chords) {
    for (const t of ch.tones) {
      const pc = t % 12;
      if (scale.includes(pc)) continue;
      if (minor && pc === 11 && (ch.root === 7 || ch.root === 11)) continue;
      n++;
    }
  }
  return n;
}

/**
 * The scale a theme plays its progression in. The station's own scale when
 * the progression stays in it; otherwise the seven-note scale of the same
 * mode that the progression fits best, the one nearest the station's scale
 * on a tie. Without this a dorian station playing a natural-minor
 * progression (bVI, bIII) flips its sixth on every chord, and every part
 * that follows the chord scale flips with it: cross relations all over the
 * stream, which is what makes a shuffle sound "off" though every note fits
 * its chord. Pentatonic stations keep their scale (their degrees count
 * differently).
 */
export function themeScale(prog: Progression, scale: number[]): number[] {
  if (scale.length !== 7) return scale;
  const minor = scale[2] === 3;
  const own = foreignTones(prog, scale, minor);
  if (own === 0) return scale;
  let best = scale, bestCost = own * 16;
  for (const cand of Object.values(MODE_SCALES)) {
    if ((cand[2] === 3) !== minor) continue;
    const dist = cand.filter(x => !scale.includes(x)).length;
    const cost = foreignTones(prog, cand, minor) * 16 + dist;
    if (cost < bestCost) { bestCost = cost; best = cand; }
  }
  return best;
}

/**
 * The scale to play over a chord: the station's scale, where every chord
 * tone that is not in it replaces a neighbour a semitone away (the leading
 * tone in a minor V, the major third of a dorian IV, the flat sixth of a
 * borrowed bVI). The tonic, the fifth and chord tones are never replaced;
 * of two candidates, the one that leaves the more diatonic scale goes
 * (fewest semitone steps and augmented seconds). Returns ascending
 * semitones within one octave, 0 = the key.
 */
export function chordScale(scale: number[], tones: number[]): number[] {
  let set = scale.slice().sort((a, b) => a - b);
  const keep = new Set([0, 7, ...tones.map(t => t % 12)]);
  for (const t0 of tones) {
    const t = t0 % 12;
    if (set.includes(t)) continue;
    let best: number[] | null = null, bestCost = Infinity;
    for (const x of [(t + 11) % 12, (t + 1) % 12]) {
      if (!set.includes(x) || keep.has(x)) continue;
      const cand = set.filter(y => y !== x).concat(t).sort((a, b) => a - b);
      const cost = roughness(cand);
      if (cost < bestCost) { bestCost = cost; best = cand; }
    }
    set = best || set.concat(t).sort((a, b) => a - b);
  }
  return set;
}

function roughness(set: number[]): number {
  let r = 0;
  for (let i = 0; i < set.length; i++) {
    const gap = (set[(i + 1) % set.length] - set[i] + 12) % 12;
    if (gap === 1 || gap === 3) r++;
  }
  return r;
}

/**
 * Voice a progression with smooth voice leading: the first chord in close
 * position nearest to `center`, every next chord in the inversion (close or
 * spread) that moves the voices least, with a pull back towards the center.
 * Returns one array of semitones above the key per chord.
 */
export function voiceLead(chords: Chord[], center: number, voices: number): number[][] {
  const out: number[][] = [];
  let prev: number[] | null = null;
  for (const ch of chords) {
    let pcs = ch.tones.map(t => t % 12);
    // keep the root, the third and the 7th/9th; drop the fifth first
    if (pcs.length > voices) pcs = pcs.filter((_, i) => i !== 2).slice(0, voices);
    let best: number[] | null = null, bestCost = Infinity;
    const n = pcs.length;
    for (let inv = 0; inv < n; inv++) {
      for (let base = center - 12; base <= center + 6; base++) {
        if ((base - pcs[inv] + 120) % 12) continue;
        // close position from this inversion upwards
        const v = [base];
        for (let k = 1; k < n; k++) {
          let x = pcs[(inv + k) % n];
          while (x <= v[k - 1]) x += 12;
          while (x - 12 > v[k - 1]) x -= 12;
          v.push(x);
        }
        let cost = 0;
        const mid = (v[0] + v[n - 1]) / 2;
        cost += 0.25 * Math.abs(mid - center);
        if (prev) {
          for (let k = 0; k < n; k++) {
            let d = 99;
            for (const q of prev) d = Math.min(d, Math.abs(v[k] - q));
            cost += d;
          }
        }
        if (cost < bestCost) { bestCost = cost; best = v; }
      }
    }
    // 19 bases cover every pitch class, so some voicing always wins
    out.push(best!);
    prev = best;
  }
  return out;
}
