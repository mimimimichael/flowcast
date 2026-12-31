// The Artist's plan, as a view can draw it: tracks, sections and what every
// part plays, bar by bar, for any stretch of the stream, past or future.
//
// Every Artist decision is a pure function of (seed, knobs, grid index), so
// the future is already decided and the same for every Listener. This reads
// those decisions from a compiled score; it never renders audio and never
// changes what the stream plays.

import type { compileScore } from './score.ts';
import { GROOVE, DROP, BREAK, SWAP_ROLES, TRACK_ARCS, PHRASE_BARS, floorDiv, type Ride } from './artist/index.ts';
import { kitPatch } from './patches.ts';
import { SR, STEPS_PER_BAR } from './constants.ts';

type Score = ReturnType<typeof compileScore>;

/** A section phase: the section's kind, or the build-up at its end. */
export type Phase = 'groove' | 'breakdown' | 'drop' | 'build';

export type PlanTrack = { from: number; to: number; index: number; key: number; bpm: number };
export type PlanSection = { from: number; to: number; phase: Phase; energy: number; section: number; foreground: number };
/** A stretch of bars where a part plays one patch; `level` holds one point per bar edge (0..1). */
export type PlanClip = { from: number; to: number; patch: string; level: [number, number][] };
export type PlanSwap = { bar: number; from: string; to: string; fade: number; faculty: string; why: string };
/** A filter ride on the part; `sweep` holds the hand per bar edge, -1 closed .. 0 home .. 1 open. */
export type PlanRide = { from: number; to: number; kind: Ride['kind']; sweep: [number, number][] };
export type PlanPart = { part: number; role: string; clips: PlanClip[]; swaps: PlanSwap[]; rides: PlanRide[] };
export type Plan = { from: number; to: number; tracks: PlanTrack[]; sections: PlanSection[]; parts: PlanPart[] };

/** Bars a melodic part crossfades into a new patch (see score.ts). */
export const XFADE_BARS = 16;
const KINDS: Phase[] = [];
KINDS[GROOVE] = 'groove';
KINDS[BREAK] = 'breakdown';
KINDS[DROP] = 'drop';

type Bar = { plays: boolean[]; patch: string[]; level: number[] };
const barCache = new WeakMap<Score, Map<number, Bar>>();

/** What every part does in one bar: plays or not, its patch, its level (drift field). */
function barOf(score: Score, bar: number): Bar {
  let cache = barCache.get(score);
  if (!cache) barCache.set(score, cache = new Map());
  let b = cache.get(bar);
  if (b) return b;
  const step = bar * STEPS_PER_BAR, arc = floorDiv(score.context(step).section, score.arcLen);
  const plays = score.chans.map(() => false);
  // a part plays in a bar if any beat of it is not resting by decision ('off')
  for (let k = 0; k < STEPS_PER_BAR; k += 4) score.cells(step + k).forEach((c, i) => { if (c !== 'off') plays[i] = true; });
  const p = score.params;
  b = {
    plays,
    patch: score.chans.map(c => {
      const s = score.conduct ? score.artist.soundAt(c, arc) : c;
      return s.patch === 'kit' ? kitPatch(p.kit, s.role) : s.patch;
    }),
    level: score.chans.map(c => score.artist.macrosAt(c, step).level),
  };
  if (cache.size > 4096) cache.clear();
  cache.set(bar, b);
  return b;
}

const phaseAt = (score: Score, step: number): Phase => {
  const ctx = score.context(step);
  return ctx.q >= 0 ? 'build' : KINDS[ctx.kind];
};

/** Tempo at a step, in beats per minute (a row is a 16th note). */
export const bpmAt = (score: Score, step: number) => SR * 15 / score.spsAt(step);

/** The plan for bars [from, from + bars). */
export function planAhead(score: Score, from: number, bars: number): Plan {
  const to = from + bars, p = score.params;
  const tracks: PlanTrack[] = [], sections: PlanSection[] = [];
  for (let bar = from; bar < to; bar++) {
    const step = bar * STEPS_PER_BAR, ctx = score.context(step);
    const t = tracks[tracks.length - 1];
    if (!t || t.index !== ctx.theme) {
      if (t) t.to = bar;
      tracks.push({ from: bar, to, index: ctx.theme, key: ((p.key + ctx.shift) % 12 + 12) % 12, bpm: bpmAt(score, step) });
    }
    // a build-up starts inside its bar: the bar's last row decides
    const phase = phaseAt(score, step + STEPS_PER_BAR - 1);
    const s = sections[sections.length - 1];
    if (!s || s.section !== ctx.section || s.phase !== phase) {
      if (s) s.to = bar;
      sections.push({ from: bar, to, phase, energy: ctx.energy, section: ctx.section, foreground: score.artist.foreground(ctx.section) });
    }
  }
  // the first track and section may have started before the view
  const first = (bar: number) => {
    while (bar > from - 1024 && score.context((bar - 1) * STEPS_PER_BAR).theme === score.context(bar * STEPS_PER_BAR).theme) bar--;
    return bar;
  };
  if (tracks.length) tracks[0].from = first(from);

  const xfade = score.drift > 0 && score.conduct;
  const parts: PlanPart[] = [];
  score.chans.forEach((c, i) => {
    if (!c.on) return;
    const clips: PlanClip[] = [], swaps: PlanSwap[] = [];
    let open: PlanClip | null = null;
    const close = (bar: number) => {
      if (!open) return;
      open.to = bar;
      open.level.push([bar, open.level[open.level.length - 1][1]]);
      clips.push(open);
      open = null;
    };
    const lvl = (l: number) => Math.max(0, Math.min(1, 0.7 + 1.2 * Math.log2(l)));
    for (let bar = from; bar < to; bar++) {
      const b = barOf(score, bar), prev = barOf(score, bar - 1);
      const patch = b.patch[i];
      if (patch !== prev.patch[i]) {
        const arc = floorDiv(score.context(bar * STEPS_PER_BAR).section, score.arcLen);
        const melodic = xfade && !!SWAP_ROLES[c.role];
        const faculty = melodic ? 'Conductor' : 'Performer';
        swaps.push({ bar, from: prev.patch[i], to: patch, fade: melodic ? XFADE_BARS : 0, faculty,
          why: `${faculty} · arc ${arc}: ${c.role} swaps ${prev.patch[i]} → ${patch}${melodic ? `, crossfade over ${XFADE_BARS} bars` : ', on the first beat'}` });
        if (melodic && open) {
          // the old patch plays on under the new one and fades out
          const old: PlanClip = open;
          open = null;
          let end = bar;
          for (; end < Math.min(to, bar + XFADE_BARS) && barOf(score, end).plays[i]; end++) {
            old.level.push([end, lvl(barOf(score, end).level[i]) * Math.cos(0.5 * Math.PI * (end - bar) / XFADE_BARS)]);
          }
          old.to = end;
          old.level.push([end, 0]);
          clips.push(old);
        } else close(bar);
      }
      if (!b.plays[i]) { close(bar); continue; }
      let v = lvl(b.level[i]);
      const sw = swaps[swaps.length - 1];
      if (sw?.fade && bar - sw.bar < sw.fade) v *= Math.sin(0.5 * Math.PI * (bar - sw.bar) / sw.fade);
      if (!open) open = { from: bar, to, patch, level: [] };
      (open as PlanClip).level.push([bar, v]);
    }
    close(to);
    clips.sort((a, b) => a.from - b.from);
    // rides, where the part plays: one per phrase, or a whole breakdown
    const rides: PlanRide[] = [];
    for (let bar = from; bar < to; bar++) {
      const step = bar * STEPS_PER_BAR, r = score.artist.ridden(c, step);
      if (!r || !barOf(score, bar).plays[i]) continue;
      const last = rides[rides.length - 1];
      const joined = last && last.to === bar && last.kind === r.kind && (r.kind === 'rise' || bar % PHRASE_BARS !== 0);
      const ride = joined ? last : { from: bar, to: bar, kind: r.kind, sweep: [] };
      if (!joined) rides.push(ride);
      else ride.sweep.pop(); // the bar line both bars share
      ride.sweep.push([bar, score.artist.macrosAt(c, step).sweep], [bar + 1, score.artist.macrosAt(c, step + STEPS_PER_BAR - 1).sweep]);
      ride.to = bar + 1;
    }
    parts.push({ part: i, role: c.role, clips, swaps, rides });
  });
  return { from, to, tracks, sections, parts };
}

/** Bars of a track, for zoom levels (with the Planner on; otherwise an arc). */
export function trackBars(score: Score) {
  return score.arcLen * score.params.sectionBars * (score.planned ? TRACK_ARCS : 1);
}
