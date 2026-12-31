// A single synthesized note.
//
// A voice is a pure function of its spec and of the number of samples since
// its start: it starts from a fixed state, every modulation is clocked
// relative to the note start, and its lifetime is known up front. That is what
// lets the engine rebuild the exact same voice when a listener tunes in
// halfway through a note.

import { SR, WAVE, FILTER } from './constants.ts';
import { PI, TAU, dsin, tsin, tsin01, dcos, dtan, dexp2, decayCoef, clamp, softclip } from './math.ts';

/**
 * Everything a voice needs to play one note, resolved by the score: a pure
 * description, so the voice's output depends on this and its age only.
 */
export type VoiceSpec = {
  wave: number; freq: number; pitchAmt: number; pitchDecay: number;
  /** semitone offsets the note cycles through, or null */
  arp: number[] | null; arpLen: number;
  slide: number; slideLen: number;
  vibDepth: number; vibRate: number; vibDelay: number;
  pw: number; pwmDepth: number; pwmRate: number;
  attack: number; decay: number; sustain: number; release: number;
  /** samples the note is held */
  gate: number;
  filter: number; cutoff: number; reso: number; envMod: number;
  /** a hand on the filter while the note is held: octaves the cutoff moves by over the gate */
  ride: number;
  /** expression: filter envelope decay (s, 0 = follow the amp envelope) and sustain, pitch drift (semitones), saturation, per-hit metal phases */
  fDecay: number; fSus: number; wander: number; warm: number; scatter: number;
  /** colour: chorus and phaser mix (0..1), tape wow (semitones), drum room send (0/1) */
  chorus: number; phaser: number; wow: number; room: number;
  crush: number; hold: number;
  velocity: number; gainL: number; gainR: number;
  noiseSeed: number; phase: number; click: number;
  unison: number; spread: number; sub: number; noise: number; drive: number;
  fmRatio: number; fmAmt: number; bursts: number;
  wobble: number; wobblePeriod: number;
  model: number; tone: number;
  duck: number; send: number;
  eqHp: number; eqPres: number; eqMud: number; haas: number;
};

const CONTROL_RATE = 16; // samples between modulation updates
const VIB_FADE = 0.15 * SR; // vibrato fade-in after its delay
const BURST = Math.round(0.011 * SR); // clap burst spacing
const SQRT2 = 1.4142135623730951;
const CLICK = 144; // samples (3 ms) of transient
const PRESENCE = 3000; // Hz, corner of the presence lift
const MUD = 320; // Hz, centre of the mud cut
// Analog drift inside a note (`wander`): two slow sines per oscillator at
// unrelated rates, from a phase fixed by the note's noise seed.
const WANDER_HZ = [0.23 / SR, 0.61 / SR];
const UNI_HZ = 0.17 / SR; // unison voices: one slow sine each, rate rising per voice
const WANDER_RATE = 8 * CONTROL_RATE;
const SEMI = 0.057762265046662105; // ln(2) / 12: d(ratio)/d(semitone) at unison
// Colour: LFOs run on the song position (periods in whole samples), so all
// voices of a part share one chorus, phaser and tape transport.
const CH_PERIOD = 106667; // chorus, 0.45 Hz
const CH_BASE = 336; // 7 ms
const CH_DEPTH = 120; // +-2.5 ms
const CH_LEN = 512; // delay line (a power of two)
const CH_ROT_C = dcos(TAU * CONTROL_RATE / CH_PERIOD), CH_ROT_S = dsin(TAU * CONTROL_RATE / CH_PERIOD);
const PH_PERIOD = 160000; // phaser, 0.3 Hz
const PH_LO = 250; // Hz, bottom of the phaser sweep
const PH_OCT = 3.3; // octaves of sweep
const WOW_PERIOD = 87273; // tape wow, 0.55 Hz
const FLUTTER_PERIOD = 7385; // tape flutter, 6.5 Hz
const CUT_WANDER = 3; // octaves of cutoff drift per semitone of pitch drift
// Partials of the metal oscillator: six square waves at the inharmonic
// ratios of a classic analog drum machine's cymbal and hi-hat circuit.
const METAL = [1, 1.4826, 1.8003, 2.5459, 2.6303, 3.8968];

// Modal models (`wave: 'modal'`, picked by `model`): partial frequency ratios,
// amplitudes and decay times relative to the fundamental's. Ratios from
// measurements of bars, bells, plates and membranes.
export const MODAL_MODELS: [name: string, ratios: number[], amps: number[], decays: number[]][] = [
  ['marimba', [1, 3.99, 10.65], [1, 0.35, 0.12], [1, 0.3, 0.12]],
  ['vibraphone', [1, 3.98, 9.99], [1, 0.45, 0.15], [1, 0.5, 0.25]],
  ['glockenspiel', [1, 2.76, 5.4, 8.93], [1, 0.55, 0.35, 0.2], [1, 0.6, 0.4, 0.3]],
  ['xylophone', [1, 3.93, 9.7], [1, 0.5, 0.25], [1, 0.25, 0.1]],
  ['bell', [0.5, 1, 1.19, 1.56, 2, 2.51, 3.01], [0.6, 1, 0.55, 0.35, 0.45, 0.25, 0.15], [1.6, 1, 0.8, 0.6, 0.5, 0.4, 0.3]],
  ['tubular', [1, 2.76, 5.4, 8.93, 13.34], [1, 0.6, 0.45, 0.3, 0.15], [1, 0.8, 0.6, 0.45, 0.3]],
  ['kalimba', [1, 5.4, 8.9], [1, 0.25, 0.08], [1, 0.25, 0.15]],
  ['steel drum', [1, 2, 3, 4.17, 5.3], [1, 0.7, 0.4, 0.25, 0.12], [1, 0.8, 0.6, 0.4, 0.3]],
  ['membrane', [1, 1.59, 2.14, 2.3, 2.65, 2.92], [1, 0.55, 0.4, 0.3, 0.22, 0.15], [1, 0.55, 0.45, 0.4, 0.35, 0.3]],
  ['wood', [1, 2.57, 4.21], [1, 0.5, 0.2], [1, 0.4, 0.2]],
  ['glass', [1, 2.32, 4.25, 6.63], [1, 0.5, 0.3, 0.15], [1, 0.85, 0.7, 0.5]],
  ['plate', [1, 1.59, 2.31, 2.97, 3.61, 4.37], [1, 0.8, 0.6, 0.5, 0.4, 0.3], [1, 0.9, 0.8, 0.7, 0.6, 0.5]],
];

// Drawbar registrations (`wave: 'organ'`, picked by `model`): nine digits for
// the 16', 5 1/3', 8', 4', 2 2/3', 2', 1 3/5', 1 1/3' and 1' bars.
export const ORGAN_MODELS = [
  ['jazz', '888000000'], ['full', '888888888'], ['gospel', '888800000'], ['ballad', '683200000'],
  ['flute', '008000000'], ['bright', '800000888'], ['church', '868868446'], ['combo', '006876000'],
];
// harmonic of the 16' bar each drawbar sounds
const DRAWBAR = [1, 3, 2, 4, 6, 8, 10, 12, 16];

// Electric pianos (`wave: 'tine'`, picked by `model`): a sine phase-modulated
// at `ratio` by an index that falls from a velocity-dependent peak to a
// floor, a short metallic partial at `tine` times the pitch, and the
// pickup's nonlinearity: [name, ratio, tine, pickup] (pickup > 0: even
// harmonics of a magnetic pickup; < 0: odd harmonics of a reed's).
export const TINE_MODELS: [string, number, number, number][] = [
  ['tine', 1, 5.8, 0.25], ['reed', 1, 3.1, -0.35], ['digital', 1, 14, 0.05],
];
const TINE_FALL = 0.35; // seconds for the index to fall to its floor
const TINE_RING = 0.025; // seconds of the metallic partial

// Blown instruments (`wave: 'blown'`, picked by `model`): harmonic levels of
// the steady tone, and how much breath (noise ringing at the pitch) sounds.
export const BLOWN_MODELS: [string, number[], number][] = [
  ['flute', [1, 0.35, 0.12, 0.05, 0.03, 0.015], 0.12],
  ['clarinet', [1, 0.04, 0.55, 0.03, 0.32, 0.02, 0.16, 0.01], 0.04],
  ['pan pipe', [1, 0.12, 0.05, 0.02], 0.2],
];
const CHIFF = 1.2; // extra brightness and breath at the onset
const CHIFF_TIME = 0.04; // seconds
const BLOW_DIP = -0.15; // semitones the pitch starts below, rising in BLOW_RISE
const BLOW_RISE = 0.05;
const BREATH_LEN = 2048; // breath comb line (a power of two, > SR / 30 Hz)

// Bodies for plucked strings (`model` of a pluck, 0 = none): three
// resonances [Hz, gain] of a guitar top, a banjo head, a bass body.
const BODIES = [
  null,
  [[98, 0.9], [204, 0.7], [390, 0.4]],
  [[230, 0.6], [520, 0.6], [1150, 0.4]],
  [[58, 1], [112, 0.7], [230, 0.4]],
];
// Bowed strings (`wave: 'bowed'`, picked by `model`): players, their spread
// in cents, and the body's resonances [Hz, gain] (the main air and wood
// modes and the bridge hill of a violin, a cello, and a section on violin
// bodies).
export const BOWED_MODELS: [string, number, number, number[][]][] = [
  ['violin', 1, 0, [[280, 1], [460, 0.8], [1050, 0.6], [2700, 0.5]]],
  ['cello', 1, 0, [[100, 1], [205, 0.8], [440, 0.6], [1250, 0.4]]],
  ['section', 3, 9, [[280, 1], [460, 0.8], [1050, 0.6], [2700, 0.45]]],
  ['low section', 3, 7, [[100, 1], [205, 0.8], [440, 0.6], [1250, 0.4]]],
];
// Brass (`wave: 'brass'`, picked by `model`): players, spread in cents, the
// bell's resonances [Hz, gain], and the most FM index the lips reach.
export const BRASS_MODELS: [string, number, number, number[][], number][] = [
  ['trumpet', 1, 0, [[1250, 1], [2600, 0.6]], 5],
  ['trombone', 1, 0, [[550, 1], [1150, 0.6]], 4],
  ['section', 3, 7, [[900, 1], [2000, 0.6]], 4.5],
  ['muted', 1, 0, [[1500, 1.6], [3000, 0.4]], 3],
];
const INV_TAU_V = 0.15915494309189535; // 1 / (2 pi): the FM index in cycles
const LIP_TIME = 0.03; // seconds for the lips to follow the breath
const SCOOP = -0.6; // semitones the note starts below
const SCOOP_TIME = 0.035; // seconds
const BLAT = 0.25; // noise at the onset
const BRASS_BODY = 1.5;
// Voices (`wave: 'voice'`, picked by `model`): singers, their spread in
// cents, breath (aspiration noise while the glottis is open) and the open
// quotient (share of the cycle the folds are apart). The source is the
// derivative of a Rosenberg glottal pulse, shaped by the formant filter.
export const VOICE_MODELS: [string, number, number, number, number][] = [
  ['solo', 1, 0, 0.04, 0.6],
  ['ensemble', 4, 12, 0.06, 0.6],
  ['breathy', 1, 0, 0.3, 0.75],
  ['low ensemble', 4, 9, 0.05, 0.5],
];
// Acoustic pianos (`wave: 'piano'`, picked by `model`): the string's
// stiffness (inharmonicity B at middle C), the detune in cents between the
// strings of a note, where the hammer strikes (as a share of the string,
// which silences every partial at a multiple of its inverse), and the
// soundboard's resonances [Hz, gain].
export const PIANO_MODELS: [string, number, number, number, number[][]][] = [
  ['grand', 0.0004, 1.2, 1 / 8, [[110, 0.8], [240, 0.6], [560, 0.5], [1400, 0.3]]],
  ['upright', 0.0008, 2.5, 1 / 7, [[150, 0.9], [330, 0.7], [800, 0.4], [1900, 0.25]]],
  ['honky tonk', 0.0006, 14, 1 / 8, [[150, 0.9], [330, 0.7], [800, 0.4], [1900, 0.25]]],
  ['felt', 0.0004, 1, 1 / 9, [[110, 0.8], [240, 0.6], [560, 0.5], [1400, 0.3]]],
];
const PIANO_PARTIALS = 10; // per string
const PIANO_BODY = 1;
const VOICE_JITTER = 0.03; // semitones of pitch jitter per singer
const VOICE_SHIMMER = 0.12; // amplitude jitter per singer
const BOW_JITTER = 0.05; // semitones of bow-to-string pitch jitter (low-passed noise)
const BOW_NOISE = 0.06; // rosin noise
const BOWED_BODY = 2.5; // the body is most of a bowed string's colour
const BODY_Q = 0.12; // SVF damping of the resonances (Q about 8)
const BODY_MIX = 1.5; // the band-pass peaks at 1 / BODY_Q: about 1.4 times the string at the strongest resonance

// Formant filter vowels (a, e, i, o, u): three formant frequencies each.
const VOWELS = [[730, 1090, 2440], [530, 1840, 2480], [270, 2290, 3010], [570, 840, 2410], [300, 870, 2240]];
const FORMANT_GAIN = [1, 0.6, 0.3];

function blep(t: number, dt: number) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}

// One sample of a band-limited oscillator at phase p with increment dt.
function osc(wave: number, p: number, dt: number, pw: number) {
  switch (wave) {
    case WAVE.PULSE: {
      let q = p - pw; if (q < 0) q += 1;
      return (p < pw ? 1 : -1) + blep(p, dt) - blep(q, dt);
    }
    case WAVE.SAW: return 2 * p - 1 - blep(p, dt);
    case WAVE.TRI: return 4 * (p < 0.5 ? p : 1 - p) - 1;
    default: return dsin(TAU * p); // SINE
  }
}

/** Phase in [0, 1) of an LFO with a period of p samples at song position n. */
function lfo(n: number, p: number): number {
  const q = n % p;
  return (q < 0 ? q + p : q) / p;
}

export class Voice {
  declare s: VoiceSpec;
  declare start: number;
  declare order: number;
  declare gate: number;
  declare end: number;
  declare t: number;
  declare atkInc: number;
  declare decK: number;
  declare relK: number;
  declare fe: number;
  declare fePeak: boolean;
  declare feK: number;
  declare feRelK: number;
  declare wPh: number[] | null;
  declare wob: number;
  declare warm: number;
  declare warmG: number;
  declare warmLim: number;
  declare env: number;
  declare stage: number;
  declare penv: number;
  declare penvK: number;
  declare phase: number;
  declare inc: number;
  declare pw: number;
  declare lfsr: number;
  declare noise: number;
  declare ic1: number;
  declare ic2: number;
  declare a1: number;
  declare a2: number;
  declare a3: number;
  declare k: number;
  declare crushQ: number;
  declare hold: number;
  declare held: number;
  declare uni: number;
  declare uPh: Float64Array | null;
  declare uMul: Float64Array | null;
  declare uDyn: Float64Array | null;
  declare uGain: number;
  declare mPh: Float64Array | null;
  declare fm: boolean;
  declare mp: number;
  declare sub: number;
  declare subPh: number;
  declare white: number;
  declare xs: number;
  declare drive: number;
  declare burstEnd: number;
  declare click: number;
  declare cs: number;
  declare lp24: boolean;
  declare ic3: number;
  declare ic4: number;
  declare b1: number;
  declare b2: number;
  declare b3: number;
  declare ks: Float64Array | null;
  declare ksN: number;
  declare ksW: number;
  declare ksF: number;
  declare ksG: number;
  declare ksD: number;
  declare ksPrev: number;
  declare mx: Float64Array | null;
  declare my: Float64Array | null;
  declare mc: Float64Array | null;
  declare ms: Float64Array | null;
  declare mk: Float64Array | null;
  declare mr: number[] | null;
  declare mn: number;
  declare oPh: number;
  declare oLev: Float64Array | null;
  declare tI: number;
  declare tFloor: number;
  declare tIK: number;
  declare tA: number;
  declare tAK: number;
  declare tP: number;
  declare tRatio: number;
  declare tTine: number;
  declare tPick: number;
  declare bLev: Float64Array | null;
  declare bMax: number;
  declare bBr: number;
  declare bCh: number;
  declare bChK: number;
  declare bComb: Float64Array | null;
  declare bBreath: number;
  declare bPer: number;
  declare body: Float64Array | null;
  declare bodyG: number[] | null;
  declare bodyMix: number;
  declare wPh2: Float64Array | null;
  declare wMul: Float64Array | null;
  declare wJit: Float64Array | null;
  declare vTp: number;
  declare vTe: number;
  declare vA: number;
  declare vB: number;
  declare vBreath: number;
  declare wLp: number;
  declare wA: number;
  declare rMp: Float64Array | null;
  declare rLip: number;
  declare rLipK: number;
  declare rIdx: number;
  declare rBlat: number;
  declare rBlatK: number;
  declare oMax: number;
  declare perc: number;
  declare percK: number;
  declare fmt: boolean;
  declare fs: Float64Array | null;
  declare fk: number;
  declare hp: boolean;
  declare h1: number;
  declare h2: number;
  declare h3: number;
  declare hs1: number;
  declare hs2: number;
  declare mud: number;
  declare m1: number;
  declare m2: number;
  declare m3: number;
  declare mus1: number;
  declare mus2: number;
  declare cb: Float64Array | null;
  declare cdL: number;
  declare cdR: number;
  declare cfL: number;
  declare lx: number;
  declare ly: number;
  declare cfR: number;
  declare apx: Float64Array | null;
  declare apA: number;
  declare pos0: number;
  declare haas: number;
  declare haasR: boolean;
  declare hb: Float64Array | null;
  declare pres: number;
  declare p1: number;
  declare p2: number;
  declare p3: number;
  declare ps1: number;
  declare ps2: number;

  /**
   * @param {object} s resolved voice spec (see score.ts `voiceSpec`)
   * @param {number} start absolute start sample
   * @param {number} order tie breaker for voices that start on the same sample
   */
  constructor(s: VoiceSpec, start: number, order: number) {
    this.s = s;
    this.start = start;
    this.order = order;
    const rel = Math.max(1, Math.round(s.release * SR));
    this.gate = Math.max(1, s.gate);
    this.end = start + this.gate + rel; // exclusive
    this.t = 0;

    this.atkInc = 1 / Math.max(1, s.attack * SR);
    this.decK = decayCoef(s.decay * SR);
    this.relK = decayCoef(rel);
    this.env = 0;
    this.stage = 0; // 0 attack, 1 decay/sustain, 2 release

    // a filter envelope of its own (`fDecay` > 0), clocked at control rate;
    // otherwise the filter follows the amp envelope
    this.fe = 0;
    this.fePeak = false;
    this.feK = s.fDecay > 0 ? decayCoef(s.fDecay * SR / CONTROL_RATE) : 0;
    this.feRelK = decayCoef(rel / CONTROL_RATE);
    // analog drift: phases from the noise seed
    this.wPh = s.wander > 0 ? [((s.noiseSeed >>> 4) & 1023) / 1024, ((s.noiseSeed >>> 14) & 1023) / 1024] : null;
    this.wob = 0;
    this.warm = s.warm;
    // cubic saturation y (1 - w y^2), flat beyond its peak at 1/sqrt(3 w);
    // scaled so a full-scale wave stays full scale
    this.warmG = s.warm > 0 ? 1 / (1 - s.warm) : 0;
    this.warmLim = s.warm > 0 ? 1 / Math.sqrt(3 * s.warm) : 0;

    this.penv = 1;
    this.penvK = decayCoef(s.pitchDecay * SR);
    this.phase = s.phase; // 0 for drums; a per-note start phase for synths (studio mix)
    this.inc = 0;
    this.pw = s.pw;

    this.lfsr = (s.noiseSeed & 0x7fffff) | 1;
    this.noise = 0;

    // Simper/Cytomic state variable filter
    this.ic1 = 0; this.ic2 = 0;
    this.a1 = 0; this.a2 = 0; this.a3 = 0;
    this.k = 2 - 1.96 * clamp(s.reso, 0, 1);

    this.crushQ = s.crush > 0 ? dexp2(s.crush - 1) : 0;
    this.hold = Math.max(1, s.hold | 0);
    this.held = 0;

    // Optional generators. All start from fixed states.
    const tonal = s.wave !== WAVE.NOISE && s.wave !== WAVE.METAL && s.wave < WAVE.PLUCK;
    // (every field is always set, so all voices share one hidden class)
    this.uni = tonal && s.unison > 1 ? s.unison : 1;
    this.uPh = null; this.uMul = null; this.uGain = 1;
    this.mPh = null;
    if (this.uni > 1) {
      const n = this.uni;
      this.uPh = new Float64Array(n);
      this.uMul = new Float64Array(n);
      for (let u = 0; u < n; u++) {
        this.uPh[u] = (u * 0.6180339887498949 + s.phase) % 1;
        this.uMul[u] = dexp2(s.spread * (2 * u / (n - 1) - 1) / 1200);
      }
      this.uGain = 1 / Math.sqrt(n);
    }
    this.uDyn = this.uni > 1 && s.wander > 0 ? new Float64Array(this.uni) : this.uMul;
    if (s.wave === WAVE.METAL) {
      this.mPh = new Float64Array(METAL.length);
      // with expression, each hit starts its six oscillators at their own phases
      if (s.scatter) for (let k = 0; k < 6; k++) this.mPh[k] = ((s.noiseSeed >>> (3 * k)) & 255) / 256;
    }
    this.fm = s.wave === WAVE.SINE && s.fmAmt > 0;
    this.mp = 0; // FM modulator phase
    this.sub = tonal ? s.sub : 0;
    this.subPh = 0;
    this.white = s.noise;
    this.xs = (s.noiseSeed ^ 0x5bd1e995) | 1; // xorshift32 state for white noise
    this.drive = s.drive > 0 ? 1 + 9 * s.drive : 0;
    this.burstEnd = s.bursts * BURST;
    this.click = s.click; // transient: a short noise tick at the start (studio mix)
    this.cs = (s.noiseSeed ^ 0x2545f491) | 1;
    this.lp24 = s.filter === FILTER.LP24;
    this.ic3 = 0; this.ic4 = 0;
    this.b1 = 0; this.b2 = 0; this.b3 = 0;

    // plucked string (Karplus-Strong): a noise burst in a damped delay loop
    this.ks = null; this.ksN = 0; this.ksW = 0; this.ksF = 0; this.ksG = 0; this.ksD = 0; this.ksPrev = 0;
    if (s.wave === WAVE.PLUCK) this.initPluck();
    // modal resonators: decaying partials as rotating phasors
    this.mx = null; this.my = null; this.mc = null; this.ms = null; this.mk = null; this.mr = null; this.mn = 0;
    if (s.wave === WAVE.MODAL) this.initModal();
    if (s.wave === WAVE.PIANO) this.initPiano();
    // drawbar organ: harmonics of the 16' pitch by Chebyshev recursion
    this.oPh = 0; this.oLev = null; this.oMax = 0; this.perc = 0; this.percK = 0;
    if (s.wave === WAVE.ORGAN) this.initOrgan();
    // electric piano and blown instruments
    this.tI = 0; this.tFloor = 0; this.tIK = 0; this.tA = 0; this.tAK = 0; this.tP = 0; this.tRatio = 1; this.tTine = 1; this.tPick = 0;
    if (s.wave === WAVE.TINE) this.initTine();
    this.bLev = null; this.bMax = 0; this.bBr = 0; this.bCh = 0; this.bChK = 0; this.bComb = null; this.bBreath = 0; this.bPer = 0;
    if (s.wave === WAVE.BLOWN) this.initBlown();
    // a body under a plucked string: three resonances (ic1, ic2, a1, a2, a3 each)
    const bowed = s.wave === WAVE.BOWED ? BOWED_MODELS[s.model % BOWED_MODELS.length] : null;
    const brass = s.wave === WAVE.BRASS ? BRASS_MODELS[s.model % BRASS_MODELS.length] : null;
    const piano = s.wave === WAVE.PIANO ? PIANO_MODELS[s.model % PIANO_MODELS.length] : null;
    const bm = bowed ? bowed[3] : brass ? brass[3] : piano ? piano[4] : s.wave === WAVE.PLUCK ? BODIES[s.model % BODIES.length] : null;
    this.bodyG = bm ? bm.map(r => r[1]) : null;
    this.bodyMix = bowed ? BOWED_BODY : brass ? BRASS_BODY : piano ? PIANO_BODY : BODY_MIX;
    this.body = null;
    if (bm) {
      this.body = new Float64Array(5 * bm.length);
      for (let r = 0; r < bm.length; r++) {
        const g = dtan(PI * bm[r][0] / SR), a1 = 1 / (1 + g * (g + BODY_Q));
        this.body[5 * r + 2] = a1; this.body[5 * r + 3] = g * a1; this.body[5 * r + 4] = g * g * a1;
      }
    }
    // bowed: players with their own phase, spread and jitter
    this.wPh2 = null; this.wMul = null; this.wJit = null; this.wLp = 0; this.wA = 1;
    this.rMp = null; this.rLip = 0; this.rLipK = 0; this.rIdx = 0; this.rBlat = 0; this.rBlatK = 0;
    if (brass) {
      this.rMp = new Float64Array(brass[1]);
      this.rLipK = 1 - decayCoef(LIP_TIME * SR);
      this.rIdx = brass[4] * (0.3 + 0.7 * clamp(s.tone, 0, 1));
      this.rBlat = BLAT * clamp(s.tone, 0, 1);
      this.rBlatK = decayCoef(SCOOP_TIME * SR);
    }
    const voice = s.wave === WAVE.VOICE ? VOICE_MODELS[s.model % VOICE_MODELS.length] : null;
    this.vTp = 0; this.vTe = 0; this.vA = 0; this.vB = 0; this.vBreath = 0;
    if (voice) {
      // opening takes 65 % of the open phase, closing (the sharp part) 35 %
      const oq = voice[4], tp = 0.65 * oq, tn = 0.35 * oq;
      this.vTp = tp; this.vTe = tp + tn; this.vA = PI / tp; this.vB = PI / (2 * tn);
      this.vBreath = voice[3] * (0.5 + clamp(s.tone, 0, 1));
    }
    const players = bowed || brass || voice;
    if (players) {
      const n = players[1];
      this.wPh2 = new Float64Array(n); this.wMul = new Float64Array(n); this.wJit = new Float64Array(n);
      for (let u = 0; u < n; u++) {
        this.wPh2[u] = (u * 0.6180339887498949 + s.phase) % 1;
        this.wMul[u] = n > 1 ? dexp2(players[2] * (2 * u / (n - 1) - 1) / 1200) : 1;
      }
    }
    // formant filter: three band-passes at a vowel's formants
    this.fmt = s.filter === FILTER.FORMANT;
    this.fs = this.fmt ? new Float64Array(15) : null; // per formant: ic1, ic2, a1, a2, a3
    this.fk = 0.2 - 0.15 * clamp(s.reso, 0, 1);

    // studio EQ (polish): a fixed 12 dB/oct high-pass that clears the low
    // end for the parts that own it, and a presence lift (the high band of a
    // second filter at PRESENCE Hz added back). Both start from silence.
    this.hp = s.eqHp > 0;
    this.h1 = 0; this.h2 = 0; this.h3 = 0; this.hs1 = 0; this.hs2 = 0;
    if (this.hp) {
      const g = dtan(PI * clamp(s.eqHp, 10, SR * 0.45) / SR);
      this.h1 = 1 / (1 + g * (g + SQRT2)); this.h2 = g * this.h1; this.h3 = g * this.h2;
    }
    // a bell cut at MUD Hz (Q 1): y minus `eqMud` times its band
    this.mud = s.eqMud;
    this.m1 = 0; this.m2 = 0; this.m3 = 0; this.mus1 = 0; this.mus2 = 0;
    if (this.mud > 0) {
      const g = dtan(PI * MUD / SR);
      this.m1 = 1 / (1 + g * (g + 1)); this.m2 = g * this.m1; this.m3 = g * this.m2;
    }
    // width: one side hears the voice `haas` samples later (negative: the
    // left side), from a short line that starts silent
    this.haas = Math.abs(s.haas | 0);
    this.haasR = s.haas > 0;
    // colour: a chorus replaces the one-sided delay as the voice's width
    this.cb = s.chorus > 0 ? new Float64Array(CH_LEN) : null;
    if (this.cb || s.phaser > 0) this.haas = 0;
    this.cdL = CH_BASE; this.cdR = CH_BASE; this.cfL = 0; this.cfR = 0;
    const ch0 = this.cb ? TAU * lfo(start, CH_PERIOD) : 0;
    this.lx = this.cb ? dcos(ch0) : 1; this.ly = this.cb ? dsin(ch0) : 0;
    this.apx = s.phaser > 0 ? new Float64Array(8) : null; // four allpasses: x1, y1 each
    this.apA = 0;
    this.pos0 = start;
    this.hb = this.haas ? new Float64Array(this.haas) : null;
    this.pres = s.eqPres;
    this.p1 = 0; this.p2 = 0; this.p3 = 0; this.ps1 = 0; this.ps2 = 0;
    if (this.pres > 0) {
      const g = dtan(PI * PRESENCE / SR);
      this.p1 = 1 / (1 + g * (g + 1)); this.p2 = g * this.p1; this.p3 = g * this.p2;
    }
  }

  initPluck() {
    const s = this.s;
    const d = 0.5 - 0.45 * clamp(s.tone, 0, 1); // loop low-pass: brighter strings lose less
    const L = Math.max(2, SR / s.freq - d);
    const n = Math.floor(L);
    this.ksF = L - n;
    this.ksD = d;
    this.ksN = n + 2;
    this.ks = new Float64Array(this.ksN);
    // excitation: white noise through a one-pole low-pass (pick hardness),
    // minus its mean so the string carries no DC
    let x = (s.noiseSeed ^ Math.floor(s.freq * 1024) ^ 0x68e31da4) | 1;
    const a = 0.08 + 0.92 * clamp(s.tone, 0, 1);
    let lp = 0, sum = 0;
    for (let i = 0; i < n; i++) {
      x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
      lp += a * (((x >>> 8) & 0xffffff) / 8388608 - 1 - lp);
      this.ks[i] = lp;
      sum += lp;
    }
    const mean = sum / n;
    let sq = 0;
    for (let i = 0; i < n; i++) { this.ks![i] -= mean; sq += this.ks![i] * this.ks![i]; }
    // the same loudness for every pick hardness
    const g = 0.6 / Math.sqrt(sq / n + 1e-12);
    for (let i = 0; i < n; i++) this.ks[i] *= g;
    // loop gain: -80 dB after `decay` seconds
    this.ksG = dexp2(-13.287712379549449 * L / Math.max(1, s.decay * SR));
  }

  initModal() {
    const s = this.s;
    const m = MODAL_MODELS[s.model % MODAL_MODELS.length];
    const n = m[1].length;
    this.mn = n;
    this.mx = new Float64Array(n); this.my = new Float64Array(n);
    this.mc = new Float64Array(n); this.ms = new Float64Array(n);
    this.mk = new Float64Array(n); this.mr = m[1];
    const hard = clamp(s.tone, 0, 1); // mallet hardness: soft mallets excite fewer partials
    let norm = 0;
    for (let i = 0; i < n; i++) {
      const amp = m[2][i] * (i === 0 ? 1 : dexp2(-(1 - hard) * 4 * i));
      this.mx![i] = amp;
      norm += amp;
      this.mk![i] = decayCoef(s.decay * SR * m[3][i]);
    }
    const g = 1 / Math.max(1, 0.6 * norm);
    for (let i = 0; i < n; i++) this.mx[i] *= g;
  }

  /**
   * A piano note as two strings of stiff-string partials (f_n = n f sqrt(1 +
   * B n^2), so the upper partials run sharp), played by the modal
   * resonators: the hammer's hardness (`tone`, which velocity drives) sets
   * how fast the partials fall off with n, the strike point notches some
   * out, upper partials die sooner, and the two strings beat against each
   * other, which gives the piano's two-stage decay.
   */
  initPiano() {
    const s = this.s;
    const m = PIANO_MODELS[s.model % PIANO_MODELS.length];
    const felt = m[0] === 'felt';
    const hard = clamp(s.tone, 0, 1) * (felt ? 0.4 : 1);
    // stiffer strings up the keyboard (a straight line through middle C)
    const B = m[1] * clamp(0.3 + 0.7 * s.freq / 261.63, 0.3, 6);
    const P = PIANO_PARTIALS, n = 2 * P;
    this.mn = n;
    this.mx = new Float64Array(n); this.my = new Float64Array(n);
    this.mc = new Float64Array(n); this.ms = new Float64Array(n);
    this.mk = new Float64Array(n);
    const r: number[] = [];
    const roll = 0.6 + 2.2 * (1 - hard); // dB per octave-ish slope, as an exponent of 2 per partial
    let norm = 0;
    for (let k = 0; k < P; k++) {
      const h = k + 1;
      const ratio = h * Math.sqrt((1 + B * h * h) / (1 + B)); // the fundamental stays in tune
      const strike = Math.abs(dsin(PI * h * m[3]));
      const amp = (h === 1 ? 1 : dexp2(-roll * (h - 1) * 0.5)) * (0.15 + 0.85 * strike);
      const decay = decayCoef(s.decay * SR / (1 + 0.35 * k));
      for (let st = 0; st < 2; st++) {
        const i = 2 * k + st;
        r.push(ratio * dexp2((st ? 0.5 : -0.5) * m[2] / 1200));
        this.mx[i] = amp * (st ? 0.6 : 0.4); // the strings are struck a little unevenly
        this.mk[i] = decay;
      }
      norm += amp;
    }
    this.mr = r;
    const g = 1 / Math.max(1, 0.6 * norm);
    for (let i = 0; i < n; i++) this.mx[i] *= g;
  }

  initTine() {
    const s = this.s;
    const m = TINE_MODELS[s.model % TINE_MODELS.length];
    const hard = clamp(s.tone, 0, 1);
    this.tRatio = m[1]; this.tTine = m[2]; this.tPick = m[3];
    this.tI = 0.6 + 3 * hard; // a harder hit barks
    this.tFloor = 0.25 + 0.5 * hard;
    this.tIK = decayCoef(TINE_FALL * SR);
    this.tA = 0.3 * hard;
    this.tAK = decayCoef(TINE_RING * SR);
  }

  initBlown() {
    const s = this.s;
    const m = BLOWN_MODELS[s.model % BLOWN_MODELS.length];
    this.bLev = new Float64Array(9);
    let norm = 0;
    for (let h = 0; h < m[1].length; h++) { this.bLev[h + 1] = m[1][h]; norm += m[1][h]; }
    for (let h = 1; h <= 8; h++) this.bLev[h] /= Math.max(1, 0.7 * norm);
    this.bBr = 0.5 + clamp(s.tone, 0, 1); // breath pressure: brighter upper harmonics
    this.bCh = CHIFF;
    this.bChK = decayCoef(CHIFF_TIME * SR);
    this.bBreath = m[2];
    this.bComb = new Float64Array(BREATH_LEN);
  }

  initOrgan() {
    const s = this.s;
    const reg = ORGAN_MODELS[s.model % ORGAN_MODELS.length][1];
    this.oLev = new Float64Array(17);
    let norm = 0;
    for (let b = 0; b < 9; b++) {
      const d = reg.charCodeAt(b) - 48;
      if (d > 0) {
        const a = dexp2(-(8 - d) / 2); // 3 dB per drawbar step
        this.oLev[DRAWBAR[b]] += a;
        norm += a;
      }
    }
    const g = 1 / Math.max(1, 0.5 * norm);
    for (let h = 1; h <= 16; h++) this.oLev[h] *= g;
    this.perc = 0.6 * clamp(s.tone, 0, 1) * g; // percussion: decaying third harmonic of 8'
    this.percK = decayCoef(0.25 * SR);
  }

  control() {
    const s = this.s;
    const t = this.t;
    let semis = s.pitchAmt * this.penv;
    // tracker effects, all clocked from the note start
    if (s.arp) semis += s.arp[Math.floor(t / s.arpLen) % s.arp.length];
    if (t < s.slideLen) semis += s.slide * (1 - t / s.slideLen);
    if (s.vibDepth > 0 && t >= s.vibDelay) {
      const v = t - s.vibDelay;
      const fade = v < VIB_FADE ? v / VIB_FADE : 1;
      semis += s.vibDepth * fade * dsin(TAU * s.vibRate * v / SR);
    }
    if (this.wPh) {
      // the drift is slow: recomputed every WANDER_RATE samples and held
      if (t % WANDER_RATE === 0) {
        this.wob = s.wander * (0.6 * dsin(TAU * (this.wPh[0] + t * WANDER_HZ[0])) + 0.4 * dsin(TAU * (this.wPh[1] + t * WANDER_HZ[1])));
        if (this.uDyn !== this.uMul) {
          for (let u = 0; u < this.uni; u++) {
            const c = 1.2 * s.wander * dsin(TAU * (this.wPh[u & 1] + 0.37 * u + t * UNI_HZ * (1 + 0.31 * u)));
            this.uDyn![u] = this.uMul![u] * (1 + SEMI * c); // a few cents: linear is exact enough
          }
        }
      }
      semis += this.wob;
    }
    if (s.wow > 0) {
      const n = this.pos0 + t;
      semis += s.wow * (0.8 * dsin(TAU * lfo(n, WOW_PERIOD)) + 0.2 * dsin(TAU * lfo(n, FLUTTER_PERIOD)));
    }
    if (this.cb) {
      // the LFO as a rotating phasor, started from the song position
      const x = this.lx, z = this.ly;
      this.lx = CH_ROT_C * x - CH_ROT_S * z;
      this.ly = CH_ROT_S * x + CH_ROT_C * z;
      const w = CH_DEPTH * z;
      // delays split into whole samples and a fraction, held for the block
      const dl = CH_BASE + w, dr = CH_BASE - w;
      this.cdL = Math.floor(dl); this.cfL = dl - this.cdL;
      this.cdR = Math.floor(dr); this.cfR = dr - this.cdR;
    }
    if (this.apx) {
      const fc = PH_LO * dexp2(PH_OCT * (0.5 + 0.5 * dsin(TAU * lfo(this.pos0 + t, PH_PERIOD))));
      const g = dtan(PI * fc / SR);
      this.apA = (g - 1) / (g + 1);
    }
    if (this.rMp) semis += SCOOP * dexp2(-t / (SCOOP_TIME * SR) * 6.643856189774724);
    if (this.bLev) semis += BLOW_DIP * dexp2(-t / (BLOW_RISE * SR) * 6.643856189774724); // -40 dB after BLOW_RISE
    const inc = s.freq * dexp2(semis / 12) / SR;
    this.inc = s.wave === WAVE.NOISE ? clamp(inc, 0, 1) : clamp(inc, 0, 0.5);

    if (s.pwmDepth > 0) {
      const lfo = dsin(TAU * s.pwmRate * t / SR);
      this.pw = clamp(s.pw + s.pwmDepth * lfo, 0.02, 0.98);
    }

    if (this.mn > 0) {
      for (let i = 0; i < this.mn; i++) {
        const f = this.inc * this.mr![i];
        const k = f < 0.49 ? this.mk![i] : 0;
        this.mc![i] = k * dcos(TAU * f);
        this.ms![i] = k * dsin(TAU * f);
      }
    }
    if (this.wJit) {
      // each player's pitch wanders with the bow (low-passed noise), and
      // bow pressure (`tone`, following the envelope) sets the brightness
      const j = this.wJit;
      for (let u = 0; u < j.length; u++) {
        let x = this.xs;
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        this.xs = x;
        j[u] += 0.15 * (((x >>> 8) & 0xffffff) / 8388608 - 1 - j[u]);
      }
      const fc = s.freq * (2 + 14 * clamp(s.tone, 0, 1) * (0.4 + 0.6 * this.env));
      this.wA = clamp(TAU * fc / SR, 0, 1);
    }
    if (this.bLev) {
      this.bMax = Math.min(8, Math.floor(0.9 / Math.max(this.inc, 1e-9)));
      this.bPer = Math.min(BREATH_LEN - 2, 1 / Math.max(this.inc, 1e-9));
    }
    if (this.oLev) {
      // highest harmonic of the 16' pitch below 0.45 * SR
      this.oMax = Math.min(16, Math.floor(0.9 / Math.max(this.inc, 1e-9)));
    }
    if (this.fmt) {
      let v = clamp(s.tone, 0, 1);
      if (s.wobble > 0) v += s.wobble / 8 * (0.5 - 0.5 * dcos(TAU * t / s.wobblePeriod));
      v = clamp(v, 0, 1) * 4;
      const j = Math.min(3, Math.floor(v)), w = v - j;
      const shift = dexp2(0.25 * s.envMod * this.env);
      const fs = this.fs!, k = this.fk;
      for (let f = 0; f < 3; f++) {
        const fc = clamp((VOWELS[j][f] * (1 - w) + VOWELS[j + 1][f] * w) * shift, 50, SR * 0.45);
        const g = dtan(PI * fc / SR);
        const a1 = 1 / (1 + g * (g + k));
        fs[5 * f + 2] = a1; fs[5 * f + 3] = g * a1; fs[5 * f + 4] = g * g * a1;
      }
    } else if (s.filter !== FILTER.OFF) {
      let fe = this.env;
      if (this.feK > 0) {
        if (this.stage === 0) this.fe = this.env;
        else if (this.stage === 1) {
          if (!this.fePeak) { this.fe = 1; this.fePeak = true; } // the attack peaked between two ticks
          this.fe = s.fSus + (this.fe - s.fSus) * this.feK;
        }
        else this.fe *= this.feRelK;
        fe = this.fe;
      }
      let oct = s.envMod * fe + CUT_WANDER * this.wob;
      if (s.wobble > 0) oct += s.wobble * (0.5 - 0.5 * dcos(TAU * t / s.wobblePeriod));
      if (s.ride !== 0) oct += s.ride * Math.min(1, t / s.gate);
      const fc = clamp(s.cutoff * dexp2(oct), 20, SR * 0.45);
      const g = dtan(PI * fc / SR);
      this.a1 = 1 / (1 + g * (g + this.k));
      this.a2 = g * this.a1;
      this.a3 = g * this.a2;
      if (this.lp24) {
        // second, non-resonant (Butterworth) stage
        this.b1 = 1 / (1 + g * (g + SQRT2));
        this.b2 = g * this.b1;
        this.b3 = g * this.b2;
      }
    }
  }

  /** One sample of the electric piano: the index falls towards its floor, the tine rings briefly. */
  tineSample(p: number, dt: number): number {
    let y = dsin(TAU * p + this.tI * dsin(TAU * this.mp));
    this.tI = this.tFloor + (this.tI - this.tFloor) * this.tIK;
    let q = this.mp + dt * this.tRatio;
    while (q >= 1) q -= 1;
    this.mp = q;
    if (this.tA > 1e-5) {
      y += this.tA * dsin(TAU * this.tP);
      this.tA *= this.tAK;
      let r = this.tP + dt * this.tTine;
      while (r >= 1) r -= 1;
      this.tP = r;
    }
    // pickup: even (magnetic) or odd (reed) harmonics, both zero-mean on a sine
    const k = this.tPick;
    return k >= 0 ? y + k * (y * y - 0.5) : y * (1 - k) + k * y * y * y * 1.3333333333333333;
  }

  /**
   * One sample of a blown instrument: the steady tone (harmonics by
   * Chebyshev recursion), brighter at the onset, plus breath: noise ringing
   * in a comb tuned to the pitch.
   */
  blownSample(p: number, t: number): number {
    const th = TAU * p;
    const s1 = dsin(th), c2 = 2 * dcos(th), lev = this.bLev!;
    const br = this.bBr * (1 + this.bCh);
    let a = 0, b = s1;
    let y = lev[1] * s1;
    let up = 1;
    for (let h = 2; h <= this.bMax; h++) {
      const sh = c2 * b - a;
      up *= br;
      y += lev[h] * (up < 2 ? up : 2) * sh;
      a = b; b = sh;
    }
    let x = this.xs;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.xs = x;
    const nz = ((x >>> 8) & 0xffffff) / 8388608 - 1;
    const cb = this.bComb!, M = BREATH_LEN - 1, d = this.bPer;
    const di = Math.floor(d), f = d - di;
    const c0 = cb[(t - di) & M];
    const ring = nz + 0.85 * (c0 + f * (cb[(t - di - 1) & M] - c0));
    cb[t & M] = ring;
    y += this.bBreath * (1 + 2 * this.bCh) * 0.25 * ring;
    this.bCh *= this.bChK;
    return y;
  }

  /**
   * One sample of bowed strings: a band-limited saw per player (the
   * Helmholtz motion of a bowed string), each with its own jitter, plus
   * rosin noise, through a one-pole low-pass set by the bow pressure. The
   * body resonances follow in render.
   */
  bowedSample(dt: number): number {
    const ph = this.wPh2!, mul = this.wMul!, jit = this.wJit!, n = ph.length;
    let y = 0;
    for (let u = 0; u < n; u++) {
      const d = dt * mul[u] * (1 + SEMI * BOW_JITTER * jit[u]);
      const q = ph[u];
      y += osc(WAVE.SAW, q, d, 0.5);
      ph[u] = q + d >= 1 ? q + d - 1 : q + d;
    }
    let x = this.xs;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.xs = x;
    y = y / (n > 1 ? 1.7320508075688772 : 1) + BOW_NOISE * (((x >>> 8) & 0xffffff) / 8388608 - 1);
    this.wLp += this.wA * (y - this.wLp);
    return this.wLp;
  }

  /**
   * One sample of brass: per player a sine phase-modulated by its own pitch
   * (1:1, the classic FM brass) with an index that follows the breath
   * through the lips, so louder is brighter; a blat of noise at the onset.
   * The bell's resonances follow in render.
   */
  brassSample(dt: number): number {
    this.rLip += this.rLipK * (this.env - this.rLip);
    const idx = this.rIdx * this.rLip * INV_TAU_V;
    const ph = this.wPh2!, mp = this.rMp!, mul = this.wMul!, jit = this.wJit!, n = ph.length;
    let y = 0;
    for (let u = 0; u < n; u++) {
      const d = dt * mul[u] * (1 + SEMI * BOW_JITTER * jit[u]);
      y += tsin(ph[u] + idx * tsin01(mp[u]));
      let q = ph[u] + d;
      if (q >= 1) q -= 1;
      ph[u] = q;
      let r = mp[u] + d;
      if (r >= 1) r -= 1;
      mp[u] = r;
    }
    y /= n > 1 ? 1.7320508075688772 : 1;
    if (this.rBlat > 1e-4) {
      let x = this.xs;
      x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
      this.xs = x;
      y += this.rBlat * (((x >>> 8) & 0xffffff) / 8388608 - 1);
      this.rBlat *= this.rBlatK;
    }
    return y;
  }

  /**
   * One sample of voice: per singer the derivative of a glottal pulse (a
   * smooth opening, a sharp closing that carries the brightness, then
   * closed), with its pitch and loudness jittering a little, and breath
   * while the folds are open. The formant filter makes the vowel.
   */
  voiceSample(dt: number): number {
    const ph = this.wPh2!, mul = this.wMul!, jit = this.wJit!, n = ph.length;
    const tp = this.vTp, te = this.vTe, a = this.vA, b = this.vB, nb = 1 / b;
    let y = 0, open = 0;
    for (let u = 0; u < n; u++) {
      const d = dt * mul[u] * (1 + SEMI * VOICE_JITTER * jit[u]);
      const q = ph[u];
      let g: number;
      if (q < tp) { g = 0.5 * a * nb * tsin(a * INV_TAU_V * q); open++; } else if (q < te) { g = -tsin(b * INV_TAU_V * (q - tp)); open++; } else g = 0;
      // the closing ends in a jump back to 0: band-limit it
      let c = q - te;
      if (c < 0) c += 1;
      g += 0.5 * blep(c, d);
      y += g * (1 + VOICE_SHIMMER * jit[u]);
      ph[u] = q + d >= 1 ? q + d - 1 : q + d;
    }
    let x = this.xs;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.xs = x;
    y += this.vBreath * (open / n) * (((x >>> 8) & 0xffffff) / 8388608 - 1);
    return y * (n > 1 ? 0.9 : 2.5); // about as loud as a saw through the formants
  }

  /** The body under a plucked or bowed string, or a brass bell: its resonances added. */
  bodySample(y: number): number {
    const bd = this.body!, g = this.bodyG!;
    let o = 0;
    for (let r = 0; r < g.length; r++) {
      const j = 5 * r;
      const v3 = y - bd[j + 1];
      const v1 = bd[j + 2] * bd[j] + bd[j + 3] * v3;
      const v2 = bd[j + 1] + bd[j + 3] * bd[j] + bd[j + 4] * v3;
      bd[j] = 2 * v1 - bd[j];
      bd[j + 1] = 2 * v2 - bd[j + 1];
      o += g[r] * v1;
    }
    return y + this.bodyMix * BODY_Q * o;
  }

  /**
   * Add this voice into L/R between block indices [from, to).
   * `out` false: advance state only (used to fast-forward). `S`, if given,
   * receives the voice's reverb send (mono).
   * Returns false once the voice has ended.
   */
  render(L: Float64Array | null, R: Float64Array | null, from: number, to: number, out = true, S0: Float64Array | null = null, S2: Float64Array | null = null): boolean {
    const S = this.s.room && S2 ? S2 : S0; // drums send to the room
    const phNorm = 1 / Math.sqrt(1 + this.s.phaser * this.s.phaser);
    const chNorm = 1 / Math.sqrt(1 + this.s.chorus * this.s.chorus);
    const s = this.s;
    const wave = s.wave;
    const filter = s.filter;
    const gl = s.gainL * s.velocity;
    const gr = s.gainR * s.velocity;
    const gs = S && s.send > 0 ? s.send * 0.5 * (gl + gr) : 0;
    const life = this.end - this.start;
    // optional stages, read once per block
    const phaser = this.apx !== null, chorus = this.cb !== null, warm = this.warm > 0;

    for (let i = from; i < to; i++) {
      const t = this.t;
      if (t >= life) return false;

      // envelopes
      if (t === this.gate) this.stage = 2;
      if (this.stage === 0) {
        this.env += this.atkInc;
        if (this.env >= 1) { this.env = 1; this.stage = 1; }
      } else if (this.stage === 1) {
        this.env = s.sustain + (this.env - s.sustain) * this.decK;
      } else {
        this.env *= this.relK;
      }
      this.penv *= this.penvK;

      if (t % CONTROL_RATE === 0) this.control();

      // oscillator
      const p = this.phase;
      const dt = this.inc;
      let y: number;
      if (wave === WAVE.NOISE) y = this.noise;
      else if (wave === WAVE.PLUCK) {
        const b = this.ks!, N = this.ksN, w = this.ksW;
        const a0 = b[(w + 2) % N], a1 = b[(w + 1) % N];
        y = a0 + this.ksF * (a1 - a0);
        b[w] = this.ksG * ((1 - this.ksD) * y + this.ksD * this.ksPrev);
        this.ksPrev = y;
        this.ksW = w + 1 === N ? 0 : w + 1;
      } else if (wave === WAVE.MODAL || wave === WAVE.PIANO) {
        const x = this.mx!, z = this.my!, c = this.mc!, sn = this.ms!;
        y = 0;
        for (let i = 0; i < this.mn; i++) {
          const xi = x[i], zi = z[i];
          y += xi;
          x[i] = c[i] * xi - sn[i] * zi;
          z[i] = sn[i] * xi + c[i] * zi;
        }
      } else if (wave === WAVE.ORGAN) {
        const th = TAU * this.oPh;
        const s1 = dsin(th), c2 = 2 * dcos(th), lev = this.oLev!;
        let a = 0, b = s1;
        y = lev[1] * s1;
        for (let h = 2; h <= this.oMax; h++) {
          const sh = c2 * b - a;
          y += lev[h] * sh;
          if (h === 6 && this.perc > 0) { y += this.perc * sh; this.perc *= this.percK; }
          a = b; b = sh;
        }
        let q = this.oPh + 0.5 * dt;
        if (q >= 1) q -= 1;
        this.oPh = q;
      } else if (wave === WAVE.TINE) {
        y = this.tineSample(p, dt);
      } else if (wave === WAVE.BLOWN) {
        y = this.blownSample(p, t);
      } else if (wave === WAVE.BOWED) {
        y = this.bowedSample(dt);
      } else if (wave === WAVE.VOICE) {
        y = this.voiceSample(dt);
      } else if (wave === WAVE.BRASS) {
        y = this.brassSample(dt);
      } else if (wave === WAVE.METAL) {
        const ph = this.mPh!;
        y = 0;
        for (let k = 0; k < 6; k++) {
          y += ph[k] < 0.5 ? 0.25 : -0.25;
          let q = ph[k] + dt * METAL[k];
          if (q >= 1) q -= 1;
          ph[k] = q;
        }
      } else if (this.fm) {
        y = dsin(TAU * p + s.fmAmt * this.env * dsin(TAU * this.mp));
        let q = this.mp + dt * s.fmRatio;
        while (q >= 1) q -= 1;
        this.mp = q;
      } else if (this.uni > 1) {
        const ph = this.uPh!, mul = this.uDyn!;
        y = 0;
        for (let u = 0; u < this.uni; u++) {
          const d = dt * mul[u];
          const q = ph[u];
          y += osc(wave, q, d, this.pw);
          ph[u] = q + d >= 1 ? q + d - 1 : q + d;
        }
        y *= this.uGain;
      } else y = osc(wave, p, dt, this.pw);
      let np = p + dt;
      if (np >= 1) {
        np -= 1;
        if (wave === WAVE.NOISE) {
          // 23-bit LFSR, taps 22 and 17 (same polynomial as the C64 SID)
          const r = this.lfsr;
          this.lfsr = ((r << 1) | (((r >>> 22) ^ (r >>> 17)) & 1)) & 0x7fffff;
          this.noise = ((this.lfsr >>> 11) & 0xff) / 127.5 - 1;
        }
      }
      this.phase = np;

      if (this.sub > 0) {
        y += this.sub * (this.subPh < 0.5 ? 1 : -1);
        const q = this.subPh + dt * 0.5;
        this.subPh = q >= 1 ? q - 1 : q;
      }
      if (this.white > 0) {
        let x = this.xs;
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        this.xs = x;
        y += this.white * (((x >>> 8) & 0xffffff) / 8388608 - 1 - y);
      }

      if (this.body) y = this.bodySample(y);

      // a little saturation before the filter
      if (warm) {
        const lim = this.warmLim;
        const x = y > lim ? lim : y < -lim ? -lim : y;
        y = this.warmG * x * (1 - this.warm * x * x);
      }

      // filter
      if (this.fmt) {
        const fs = this.fs!, k = this.fk;
        let o = 0;
        for (let f = 0; f < 3; f++) {
          const j = 5 * f;
          const v3 = y - fs[j + 1];
          const v1 = fs[j + 2] * fs[j] + fs[j + 3] * v3;
          const v2 = fs[j + 1] + fs[j + 3] * fs[j] + fs[j + 4] * v3;
          fs[j] = 2 * v1 - fs[j];
          fs[j + 1] = 2 * v2 - fs[j + 1];
          o += FORMANT_GAIN[f] * v1;
        }
        y = o * k * 1.5;
      } else if (filter !== FILTER.OFF) {
        const v3 = y - this.ic2;
        const v1 = this.a1 * this.ic1 + this.a2 * v3;
        const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
        this.ic1 = 2 * v1 - this.ic1;
        this.ic2 = 2 * v2 - this.ic2;
        y = filter === FILTER.LP ? v2 : filter === FILTER.BP ? v1 : filter === FILTER.HP ? y - this.k * v1 - v2 : v2;
        if (this.lp24) {
          const w3 = v2 - this.ic4;
          const w1 = this.b1 * this.ic3 + this.b2 * w3;
          const w2 = this.ic4 + this.b2 * this.ic3 + this.b3 * w3;
          this.ic3 = 2 * w1 - this.ic3;
          this.ic4 = 2 * w2 - this.ic4;
          y = w2;
        }
      }
      if (this.drive > 0) y = softclip(y * this.drive);
      if (t < this.burstEnd) y *= 1 - (t % BURST) / BURST;
      if (t < CLICK && this.click > 0) {
        let x = this.cs;
        x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
        this.cs = x;
        const k = 1 - t / CLICK;
        y += this.click * k * k * (((x >>> 8) & 0xffffff) / 8388608 - 1);
      }

      // lo-fi: sample-and-hold and bit reduction
      if (this.hold > 1) {
        if (t % this.hold === 0) this.held = y;
        y = this.held;
      }
      if (this.crushQ > 0) y = Math.round(y * this.crushQ) / this.crushQ;

      if (this.hp) {
        const v3 = y - this.hs2;
        const v1 = this.h1 * this.hs1 + this.h2 * v3;
        const v2 = this.hs2 + this.h2 * this.hs1 + this.h3 * v3;
        this.hs1 = 2 * v1 - this.hs1;
        this.hs2 = 2 * v2 - this.hs2;
        y = y - SQRT2 * v1 - v2;
      }
      if (this.mud > 0) {
        const v3 = y - this.mus2;
        const v1 = this.m1 * this.mus1 + this.m2 * v3;
        const v2 = this.mus2 + this.m2 * this.mus1 + this.m3 * v3;
        this.mus1 = 2 * v1 - this.mus1;
        this.mus2 = 2 * v2 - this.mus2;
        y -= this.mud * v1;
      }
      if (this.pres > 0) {
        const v3 = y - this.ps2;
        const v1 = this.p1 * this.ps1 + this.p2 * v3;
        const v2 = this.ps2 + this.p2 * this.ps1 + this.p3 * v3;
        this.ps1 = 2 * v1 - this.ps1;
        this.ps2 = 2 * v2 - this.ps2;
        y += this.pres * (y - v1 - v2);
      }

      let wet = 0;
      if (phaser) {
        // four first-order allpasses; added on one side and subtracted on
        // the other, so the moving notches of the two sides fill each other
        // in and the voice keeps its loudness (and its mono sum)
        const ap = this.apx!, a = this.apA;
        let x = y;
        for (let k = 0; k < 8; k += 2) {
          const o = a * x + ap[k] - a * ap[k + 1];
          ap[k] = x; ap[k + 1] = o;
          x = o;
        }
        wet = s.phaser * x;
      }

      y *= this.env;
      let yl = y, yr = y;
      if (phaser) {
        const w = wet * this.env, norm = phNorm;
        yl = (y + w) * norm;
        yr = (y - w) * norm;
      }
      if (chorus) {
        // two taps swept against each other, one per side (a stereo chorus)
        // (before the line has filled, the taps read its silent end)
        const b = this.cb!, M = CH_LEN - 1;
        b[t & M] = y;
        const c = s.chorus * chNorm;
        const a0 = b[(t - this.cdL) & M], b0 = b[(t - this.cdR) & M];
        yl = y * chNorm + c * (a0 + this.cfL * (b[(t - this.cdL - 1) & M] - a0));
        yr = y * chNorm + c * (b0 + this.cfR * (b[(t - this.cdR - 1) & M] - b0));
      }
      if (this.hb) {
        const k = t % this.haas, d = this.hb[k];
        this.hb[k] = y;
        if (this.haasR) yr = d; else yl = d;
      }
      if (out) {
        L![i] += yl * gl;
        R![i] += yr * gr;
        if (gs) S![i] += y * gs;
      }
      this.t = t + 1;
    }
    return this.t < life;
  }
}
