// The critic: measures how produced the stream sounds, over a fixed set of
// shuffled stations, so a change to the engine can be judged by numbers
// before anyone listens.
//
//   node scripts/critic.js [--stations 40] [--audio] [--json] [knob=value ...]
//
// Score metrics (from the score, fast):
//   rep8       share of melodic bars equal to the bar 8 (or 16, where a
//              16-bar progression plays to its end) bars earlier, in the
//              same section kind (a breakdown quotes the hook and a drop
//              plays it, so they differ from the groove on purpose)
//   offGrid4   share of change points (a part entering or leaving, a key or
//              tempo move) that are not on a 4-bar line
//   offGrid8   the same for 8-bar lines (build-ups of 2 or 4 bars count here)
//   clash      share of steps with a minor second between two parts where
//              one of the notes is not a chord tone
//   keyMovesPerHour, tempoMovesPerHour, themesPerHour, swapsPerHour
//              how often the key, the tempo, the theme (progression and
//              patterns) and a part's sound change, over 24 arcs
// Audio metrics (--audio, renders 90 s per station):
//   lufs       integrated loudness (BS.1770 K-weighting, gated); lufsSpread
//              is the 10th to 90th percentile range over the stations
//   crest      peak over RMS in dB
//   mud        share of energy at 200-500 Hz
//   presence   share of energy at 2-8 kHz
//   corrHigh   left/right correlation above 300 Hz (1 = mono)
//   kickBass   kick RMS minus bass RMS in dB (solo renders, without polish)
//
// knob=value pairs override every station's knobs, e.g. phrase=0 to hear
// the engine without the phrase grammar.

import { compileScore } from '../src/score.ts';
import { shuffleParams } from '../src/shuffle.ts';
import { Engine } from '../src/engine.ts';
import { SR, STEPS_PER_BAR } from '../src/constants.ts';

const MELODIC = { bass: 1, lead: 1, arp: 1, pad: 1 };
const ARCS_LONG = 24;

/** The fixed set of stations the critic listens to. */
export function stations(count = 40, overrides = {}) {
  return Array.from({ length: count }, (_, k) => ({ ...shuffleParams((k + 1) * 7919), ...overrides }));
}

/** Score metrics of one station over `arcs` arcs, starting at arc `from`. */
export function scoreMetrics(params, arcs = 3, from = 2) {
  const sc = compileScore(params);
  const p = sc.params;
  const bar0 = from * sc.arcLen * p.sectionBars, bars = arcs * sc.arcLen * p.sectionBars;
  const chans = p.channels;
  let sounding = chans.map(() => []);
  let clashSteps = 0, melSteps = 0;
  const masks = [], keys = [], tempos = [], kinds = [], sig = chans.map(() => []);
  for (let b = 0; b < bars; b++) {
    const bar = bar0 + b;
    const off = chans.map(() => 0), line = chans.map(() => []);
    for (let i = 0; i < STEPS_PER_BAR; i++) {
      const s = bar * STEPS_PER_BAR + i;
      const ctx = sc.context(s);
      const ch = ctx.h ? ctx.h.prog.chords[ctx.chord] : null;
      const pcs = ch ? ch.tones.map(t => (t + p.key + ctx.shift) % 12) : null;
      sc.cells(s).forEach((cell, k) => {
        if (cell === 'off') { off[k]++; sounding[k] = []; return; }
        if (!cell) return;
        if (!MELODIC[chans[k].role]) { line[k].push(i); return; }
        sounding[k] = [];
        for (const n of cell) {
          sounding[k].push({ midi: n.midi, end: s + Math.max(1, n.len) });
          line[k].push(i * 1000 + n.midi);
        }
      });
      const now = [];
      sounding = sounding.map(list => list.filter(n => n.end > s));
      sounding.forEach((list, k) => { for (const n of list) now.push([k, n.midi]); });
      if (now.length) melSteps++;
      const out = m => pcs && !pcs.includes(((m % 12) + 12) % 12);
      let clash = false;
      for (let a = 0; a < now.length && !clash; a++) for (let z = a + 1; z < now.length; z++) {
        const iv = Math.abs(now[a][1] - now[z][1]) % 12;
        if (now[a][0] !== now[z][0] && (iv === 1 || iv === 11) && (out(now[a][1]) || out(now[z][1]))) { clash = true; break; }
      }
      if (clash) clashSteps++;
      if (i === 0) { keys.push(ctx.shift); tempos.push(sc.spsAt(s)); kinds.push(ctx.kind); }
    }
    masks.push(off.map(o => (o < STEPS_PER_BAR / 2 ? 1 : 0)).join(''));
    line.forEach((x, k) => { sig[k].push(x.join(',')); });
  }
  let points = 0, off4 = 0, off8 = 0;
  for (let b = 1; b < bars; b++) {
    if (masks[b] === masks[b - 1] && keys[b] === keys[b - 1] && tempos[b] === tempos[b - 1]) continue;
    points++;
    if ((bar0 + b) % 4) off4++;
    if ((bar0 + b) % 8) off8++;
  }
  let same = 0, total = 0;
  chans.forEach((c, k) => {
    if (!MELODIC[c.role]) return;
    for (let b = 8; b < bars; b++) {
      if (!sig[k][b] || !sig[k][b - 8] || kinds[b] !== kinds[b - 8]) continue;
      total++;
      // a 16-bar progression repeats its material a phrase of 16 bars later
      if (sig[k][b] === sig[k][b - 8] || (b >= 16 && sig[k][b] === sig[k][b - 16])) same++;
    }
  });
  const minutes = bars * 4 / p.bpm;
  // the long view: key, tempo, theme and sound changes over ARCS_LONG arcs
  let keyMoves = 0, tempoMoves = 0, themes = 0, swaps = 0, longMin = 0;
  let last = null;
  for (let a = 0; a < ARCS_LONG; a++) {
    for (let k = 0; k < sc.arcLen; k++) {
      const st = (a * sc.arcLen + k) * p.sectionBars * STEPS_PER_BAR;
      const ctx = sc.context(st), sps = sc.spsAt(st);
      if (last) {
        if (ctx.shift !== last.shift) keyMoves++;
        if (sps !== last.sps) tempoMoves++;
        if (ctx.theme !== last.theme) themes++;
      }
      last = { shift: ctx.shift, sps, theme: ctx.theme };
      longMin += p.sectionBars * STEPS_PER_BAR * sps / SR / 60;
    }
    if (sc.arcPlanOf && a > 0) {
      const now = sc.arcPlanOf(a).swap, was = sc.arcPlanOf(a - 1).swap;
      for (const c of chans.keys()) if ((now.get(c) || null) !== (was.get(c) || null)) swaps++;
    }
  }
  const perHour = x => x * 60 / longMin;
  return {
    keyMovesPerHour: perHour(keyMoves),
    tempoMovesPerHour: perHour(tempoMoves),
    themesPerHour: perHour(themes),
    swapsPerHour: perHour(swaps),
    rep8: total ? same / total : 1,
    offGrid4: points ? off4 / points : 0,
    offGrid8: points ? off8 / points : 0,
    changesPerMin: points / minutes,
    clash: melSteps ? clashSteps / melSteps : 0,
  };
}

/** Render `seconds` of a station from the start of arc `from`. */
export function render(params, seconds, from = 2) {
  const sc = compileScore(params);
  const n0 = sc.stepStart(from * sc.arcLen * sc.params.sectionBars * STEPS_PER_BAR);
  const frames = Math.round(seconds * SR);
  const e = new Engine(params);
  const L = new Float32Array(frames), R = new Float32Array(frames);
  for (let i = 0; i < frames; i += 128) {
    const k = Math.min(128, frames - i);
    e.render(L.subarray(i, i + k), R.subarray(i, i + k), n0 + i, k);
  }
  return { L, R };
}

// Biquad (RBJ) applied in place, for the K-weighting.
function biquad(x, b0, b1, b2, a1, a2) {
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const y = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x[i]; y2 = y1; y1 = y; x[i] = y;
  }
  return x;
}

function kweight(x) {
  // BS.1770 pre-filter and RLB high-pass, coefficients for 48 kHz
  const y = Float64Array.from(x);
  biquad(y, 1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585);
  biquad(y, 1, -2, 1, -1.99004745483398, 0.99007225036621);
  return y;
}

/** Integrated loudness in LUFS (absolute and relative gate). */
export function lufs(L, R) {
  const a = kweight(L), b = kweight(R);
  const blk = Math.round(0.4 * SR), hop = Math.round(0.1 * SR);
  const z = [];
  for (let i = 0; i + blk <= a.length; i += hop) {
    let s = 0;
    for (let j = i; j < i + blk; j++) s += a[j] * a[j] + b[j] * b[j];
    z.push(s / blk);
  }
  const loud = v => -0.691 + 10 * Math.log10(v + 1e-20);
  let g = z.filter(v => loud(v) > -70);
  const rel = loud(g.reduce((s, v) => s + v, 0) / g.length) - 10;
  g = g.filter(v => loud(v) > rel);
  return loud(g.reduce((s, v) => s + v, 0) / g.length);
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const ar = re[i + k], ai = im[i + k];
        const br = re[i + k + len / 2] * cr - im[i + k + len / 2] * ci;
        const bi = re[i + k + len / 2] * ci + im[i + k + len / 2] * cr;
        re[i + k] = ar + br; im[i + k] = ai + bi;
        re[i + k + len / 2] = ar - br; im[i + k + len / 2] = ai - bi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

/**
 * Spectrum summary of a stereo signal: share of energy per band [sub <60,
 * low 60-200, mud 200-500, mid 500-2k, presence 2-8k, air >8k], and the
 * left/right correlation above 300 Hz (the low end is mono on purpose).
 */
export function spectrum(L, R) {
  const N = 8192, edges = [60, 200, 500, 2000, 8000];
  const e = [0, 0, 0, 0, 0, 0];
  let lr = 0, ll = 0, rr = 0;
  for (let i = 0; i + N <= L.length; i += 2 * N) {
    const lre = new Float64Array(N), lim = new Float64Array(N), rre = new Float64Array(N), rim = new Float64Array(N);
    for (let j = 0; j < N; j++) {
      const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * j / N);
      lre[j] = L[i + j] * w; rre[j] = R[i + j] * w;
    }
    fft(lre, lim); fft(rre, rim);
    for (let k = 1; k < N / 2; k++) {
      const f = k * SR / N;
      let band = 0;
      while (band < 5 && f >= edges[band]) band++;
      const pl = lre[k] * lre[k] + lim[k] * lim[k], pr = rre[k] * rre[k] + rim[k] * rim[k];
      e[band] += 0.5 * (pl + pr);
      if (f >= 300) { lr += lre[k] * rre[k] + lim[k] * rim[k]; ll += pl; rr += pr; }
    }
  }
  const total = e.reduce((s, v) => s + v, 0) || 1;
  return { bands: e.map(v => v / total), corrHigh: lr / Math.sqrt(ll * rr + 1e-20) };
}

function rmsDb(L, R) {
  let s = 0;
  for (let i = 0; i < L.length; i++) s += L[i] * L[i] + R[i] * R[i];
  return 10 * Math.log10(s / (2 * L.length) + 1e-20);
}

/** Audio metrics of one station. */
export function audioMetrics(params, seconds = 90) {
  const { L, R } = render(params, seconds);
  let peak = 0, sq = 0;
  for (let i = 0; i < L.length; i++) {
    peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
    sq += L[i] * L[i] + R[i] * R[i];
  }
  const { bands: b, corrHigh } = spectrum(L, R);
  const solo = role => {
    const k = params.channels.findIndex(c => c.on && c.role === role);
    if (k < 0) return null;
    const s = render({ ...params, polish: false, channels: params.channels.map((c, j) => ({ ...c, on: j === k })) }, Math.min(seconds, 30));
    return rmsDb(s.L, s.R);
  };
  const kick = solo('kick'), bass = solo('bass');
  return {
    lufs: lufs(L, R),
    crest: 20 * Math.log10(peak / Math.sqrt(sq / (2 * L.length))),
    mud: b[2],
    presence: b[4],
    corrHigh,
    kickBass: kick !== null && bass !== null ? kick - bass : null,
  };
}

function median(list) {
  const s = list.filter(x => x !== null && !Number.isNaN(x)).sort((a, b) => a - b);
  return s.length ? s[s.length >> 1] : null;
}

/** Medians (and the spread of loudness) over a set of stations. */
export function critique(list, { audio = false } = {}) {
  const rows = list.map(p => ({ ...scoreMetrics(p), ...(audio ? audioMetrics(p) : {}) }));
  const out = {};
  for (const k of Object.keys(rows[0])) out[k] = median(rows.map(r => r[k]));
  if (audio) {
    const l = rows.map(r => r.lufs).sort((a, b) => a - b);
    out.lufsSpread = l[Math.floor(l.length * 0.9)] - l[Math.floor(l.length * 0.1)];
  }
  return { median: out, rows };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
  const overrides = {};
  for (const a of args) {
    const m = /^(\w+)=(.+)$/.exec(a);
    if (m) overrides[m[1]] = m[2] === "true" ? true : m[2] === "false" ? false : Number.isNaN(Number(m[2])) ? m[2] : Number(m[2]);
  }
  const { median: med } = critique(stations(Number(opt('--stations') || 40), overrides), { audio: args.includes('--audio') });
  if (args.includes('--json')) console.log(JSON.stringify(med, null, 2));
  else for (const [k, v] of Object.entries(med)) console.log(k.padEnd(14), typeof v === 'number' ? v.toFixed(3) : v);
}
