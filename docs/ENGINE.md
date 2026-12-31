# Engine

Terms (Artist, Machine, part, patch, row, phrase, arc, track, ...) follow
[CONCEPTS.md](https://github.com/mimimimichael/flowcast/blob/main/docs/CONCEPTS.md).

## Determinism contract

For given params, the sample at absolute song position `n` is identical
regardless of

- when the listener started listening,
- the audio block sizes used,
- the JavaScript engine (V8, SpiderMonkey, JavaScriptCore, QuickJS, ...),
- the output device sample rate.

Song position `n` counts samples at 48 kHz since the station epoch
(default 2026-01-01T00:00:00Z).

What makes it hold:

1. **Stateless randomness** (`src/prng.ts`). `hash(seed, a, b, c, d)` mixes
   integers with 32-bit `Math.imul` arithmetic. There is no PRNG stream to
   replay.
2. **Pure score** (`src/score.ts`). `events(step)` returns the notes that start
   at a 16th-note step, computed only from params and the step index. Patterns
   are generated as a whole from hashes and cached, but the cache only saves
   work: a pattern is a pure function of (seed, part, theme, letter).
   Portamento needs the previous note's pitch, which is looked up in the same
   pattern. Echoes are generated as extra notes (a note at step
   `s - k * echoSteps` replayed quieter and darker), so even the delay effect
   has no state. A melodic echo stays inside its chord (none sounds after a
   chord change), ends where the next repeat starts, and fades fast after
   the second repeat. In the studio mix a melodic note that would ring into
   the next chord on a pitch that chord lacks is released at the change.
3. **Self-contained voices** (`src/voice.ts`). A voice starts from a fixed
   state; all modulation (envelopes, PWM, arpeggio, portamento, vibrato) is
   clocked from the note start (control rate: every 16 samples since
   note-on); its lifetime (gate + release) is known up front. Monophonic
   parts cut a note where the next one starts, which the score also knows
   up front.
4. **Quantized knobs** (`src/schema.ts`). Every knob snaps onto a fixed grid,
   so params and their shareable string render identically.
5. **Canonical mixing** (`src/engine.ts`). Floating-point addition is not
   associative, so voices are always summed in the same order: by start
   sample, then by event order within the step.
6. **No bus state.** The master stage is a memoryless soft clipper (with
   `polish`, a compressor and limiter whose gains depend on a finite window;
   see *Master bus* below). Effects
   with feedback (reverb, filtered delay on the bus) are deliberately absent;
   they would make the output depend on when listening started. The
   sidechain is not such an effect: its gain at sample `n` is a pure function
   of the time since the last kick that started before `n`, and kicks are
   score events. The engine sums melodic voices into a second bus, scales it
   by that gain and adds it to the first. Tuning in looks back far enough
   (`lookback` covers `duckTime`) to find the last kick.
   The studio mix adds a reverb, which has feedback; see *Reverb* below for
   how it stays deterministic.
7. **Deterministic math** (`src/math.ts`). ECMAScript only guarantees correct
   rounding for basic arithmetic and `Math.sqrt`. `sin`, `cos`, `tan`, `exp2`
   and `mtof` are implemented with polynomials. A test fails if the audio path
   uses any other `Math` function or the `**` operator.

### Master bus (polish)

With `polish` on (studio mix), the master stage is a glue compressor and a
peak limiter in `src/bus.ts` before a clipper that is exactly linear up to
0.9 and rounds off only what slips past the limiter (`masterClip`; the old
soft clipper bent the whole mix). A compressor's gain
depends on what it heard, so every gain here is a pure function of a finite
window of the mix. The engine mixes in chunks of 128 samples on the song
grid, one chunk ahead of what it plays, and the bus keeps each chunk's mean
square and peak. The gain of chunk k comes from chunks k+1 back to
k+1-`HISTORY` (about 1.3 s): an RMS detector averaged over 21 ms (so
transients pass) with a 2:1 ratio, and a limiter that keeps this chunk's and
the next chunk's peaks under -1 dBFS. The gain ramps across each chunk from
the previous chunk's value; both ends are safe for the chunk's peaks, so the
ramp is too. Tuning in mixes `HISTORY` chunks silently first, so a late
joiner computes exactly the gains a long-time listener hears; this adds
about 30 ms to a tune-in.

Inside each voice (voice-local state, so tuning in stays exact), polish adds
a 12 dB/oct high-pass per role (only kick and bass keep the low end), a cut
at 320 Hz on pads, bass, leads and arps, a presence lift from 3 kHz on the
parts that carry the tune and on hats, and width: hats, percussion and arps
move a little in the stereo field per row, pads spread wider, and pads,
arps, open hats and percussion reach one side 6 to 11 ms later (the side
alternates per row).

### Reverb

A reverb's output depends on everything it heard, so `src/reverb.ts`
restarts it from silence on a fixed grid of 32768 samples (0.68 s) and
crossfades two overlapping instances (gains sin² and cos², which sum to 1:
both instances heard the same recent input, so they are correlated and add
in amplitude; an equal-power fade swelled the wet level by about 3 dB every
segment): the one started at the last grid line fades in while the
one started a segment earlier fades out. The output at `n` then depends
only on the send signal since the grid line before the previous one. Its
tail (RT60 about 0.8 s) is 50 dB down by the time an instance is at full
weight, so the restarts are inaudible. Tuning in rebuilds at that earlier
grid line and renders forward silently, at most two segments.

### The hall

The small reverb's grid caps its tail at a small room's. With `hall` above
0, `src/hall.ts` takes the sends instead: the same two crossfaded
instances, restarted on a grid of 131072 samples (2.73 s), around a
feedback delay network (pre-delay of 30 ms, two allpass diffusers, eight
delay lines mixed by a Householder matrix, damped in the loop, RT60 about
2 s, the wet signal high-passed at 260 Hz and decorrelated between the
sides). A note that sounds just before a grid line is held only by the
instance that fades out over the next segment, so its tail is shortened by
that fade, never cut. The output is still a pure function of the song
position; tuning in mixes up to two segments (5.5 s) silently, about twice
the work of the small reverb's rebuild with the master bus.

`uplifting house` is the first genre mixed in the hall. Its levels were set
against rough targets for a produced house record, measured on its drop:
the wet signal 12 to 18 dB under the mix (the other genres: 32 dB), no gap
between hits deeper than 20 dB, the chords within 8 dB of the kick (RMS,
solo renders).

### Figures

A generated line is a rhythm and a contour drawn by hash. It knows neither
the instrument that plays it nor its register: three independent draws
(patch, octave, line) made a part, and nothing checked them together. A
part with a `figure` (`src/figures.ts`) plays a written line instead, taken
from how the style is documented to be played: no motif cells, no answers
moved up or down, no turnarounds, no variation rows. A chord figure plays
the voice-led chord in close position at the part's octave without
inversion moves, so it never leaves its register; a bass figure uses the
groove library's notation. Chords and key still come from the harmony, and
the arrangement still decides when the part plays.

`uplifting house` plays two: `piano house` (Chicago spread chords: eight
16th-note stabs over two bars pushed off the beat, triads around middle C)
and `piano house bass` (the root under every stab, an octave and more
below). It has no lead part: the piano figure is the hook.

### The Artist

Every decision about what plays when is made by the Artist (`src/artist/`):
the Arranger (section kinds and build-ups), the Conductor (arc plans), the
Performer (drift field, phrase grammar moves, the foreground part) and the
Planner (tracks and the change budget). The next sections describe each.
All of them are pure functions of the seed, the knobs and a grid index, so
they hold the determinism contract like the score does.

Because of that the future is known: `planAhead(score, fromBar, bars)`
(`src/plan.ts`) reads the Artist's decisions for any stretch of bars, past
or future, without rendering audio: tracks with key and tempo, sections
with their phase (groove, breakdown, drop, build) and energy, the
foreground part, and per part the clips where it plays, its patch, its
level (the drift field, and the crossfade of a melodic swap as two
overlapping clips) and every new sound with the faculty that chose it.
The demo draws it as the arrangement view.

### Arrangement

Sections are grouped into arcs of at least 64 bars (or one theme, if that is
longer). The last section of an arc is a drop, the one before it a
breakdown, the first a groove; sections in between are grooves or drops by
hash. The tail of a section before a drop (up to 4 bars) is a build-up: a
snare roll (quarters, eighths, sixteenths, getting louder), a noise riser
(one long voice whose band-pass sweeps up through its `wobble`), filters
opening, the bass out, and two silent rows before the drop. Every section
has an energy (groove 0.7, breakdown 0.45, drop 1, rising to 1 through a
build-up) that scales melodic cutoffs and accents. All of it is a function
of the section index, so it changes nothing about statelessness.

Loudness follows the shape: a drop is never quieter than the build before
it. What is left in a breakdown plays louder (`BREAK_LIFT`), but that lift
fades out over the build-up and never applies to the parts that come back
for it; each roll hit gets softer as the roll gets denser (1/sqrt of hits
per beat), so the roll ends about as loud as the drop's backbeat; in a drop
every part that plays at all is in, a touch louder than in a groove
(`DROP_LIFT`, +1 dB). Measured with BS.1770 loudness per bar over all
genres, the first bars of every drop are at least as loud as the build.

### Conductor

With `conduct` on, each arc gets an arc plan instead of the fixed shape above.
The conductor draws 8 candidate arc plans from `hash(seed, arc, candidate)`:
where the breakdown sits, whether an early drop comes first, and the order
in which non-core parts (everything but kick and bass) join. It scores
each against a tension curve (rising from 0.4 to 0.9 through the grooves,
0.35 in the breakdown, 1 in the drops), with penalties for grooves that
change nothing and for grooves that change too much at once, and keeps
the cheapest. On top of that the arc may move to a related key (a fourth,
fifth or step away, every other arc), lift the last drop by a semitone or
two in genres that like it, and give one lead, arp or pad a different patch
from the station's kit family for the whole arc. Such a swap only goes to a
patch that fits (`src/match.ts`, the same rules as shuffle) and is
level-matched to the patch it replaces. An arc plan is a pure function
of the seed and the arc index, cached per arc, so late joiners compute the
same arc plan without having heard the arcs before.

### Drift field

`drift` keeps the music moving without rigid rules, the way live acts
work: nothing is swapped all at once, everything wanders a little. Every
moving value is a function of the step alone, so late joiners hear the
same thing:

- **Random walks**: smooth seeded value noise (smoothstep between hashed
  points), summed over cycles of 8, 21 and 55 bars that never line up, on
  each part's macros and level. `driftRate` scales the pace.
- **Mute jams**: in grooves, parts other than kick and bass sit out a few
  bars when their own 13-bar walk dips low (bar-aligned).
- **Mutations**: hats, percussion and arps thin out off the beat as an
  11-bar walk rises; arps and percussion shift by one to three steps for
  four bars at a time.
- **Rides**: planned moves big enough to hear, one hand on one part. In
  most phrases a melodic part's filter opens over six bars and comes back in
  two (`open`), or closes and opens again so that it lands home on the next
  phrase (`reveal`, every other phrase at most). The parts of a section take turns; the first phrase of a
  drop is left alone. A breakdown starts with the filters closed and opens
  towards the build (`rise`), and a build brings every hand home, so the drop
  has the parts' own sound. Synths move their own low-pass by up to one
  octave; a sound without a filter (piano, organ, strings) gets a low-pass
  for the ride, 16 kHz down to about 1.6 kHz. A bass only opens. A held note
  carries the slope of the ride (`ride` in the voice spec), so long chords
  move while they sound.
- **Throws**: the last backbeat of some phrases (the clap or snare) goes into
  a dotted-eighth delay and the reverb.
- **Patch swaps per arc** (with the conductor): each part may wear another
  patch from its role's categories for the arc (`swapRate`). Melodic parts
  crossfade from the previous arc's patch over 16 bars (equal power, both
  voices play); bass and drum pads swap on the arc's first beat, like a
  DJ's EQ swap.
- **Track faders** (with the conductor): a part's level moves like a fader
  on a mixer, never jumps. Without the drift field, every melodic sound
  change (bass included) is the old sound's track fading out while the new
  one fades in over 4 bars, equal power. Pads, leads and arps the conductor
  layers into a groove fade in over their first 2 bars, and a pad that sits
  out the next groove section fades out over its last 2. Drums still cut on
  the beat.

### Phrase grammar

`phrase` (on by default) makes the stream behave like produced music, where
loops repeat bar-exact and every change waits for a phrase line. Phrases are
8 bars on the absolute bar grid.

- **Placed variation**: `variation` no longer re-rolls rows each time a
  pattern plays. Only the 4th and 8th bar of a phrase turn around, and a
  turnaround varies the bar it replaces instead of pasting in rows from
  elsewhere: the 4th bar moves the last melodic note a step (a third for
  lines without chord snapping) or runs an arp the other way; the 8th also
  leads into the next bar with a pickup note, a snare or clap pickup, a hat
  run, or a kick that leaves out the last beat. The bass keeps its notes and
  only anticipates the next downbeat. Keyed by the theme, the pattern
  letter and the bar's place in the phrase, so a turnaround is the same each
  time the phrase comes back. The chance per bar is twice `variation` in
  the 4th bar and three times in the 8th; with more `variation` the 4th bar
  also leads on like the 8th.
- **Changes on phrase lines**: mute jams sit out whole phrases, arp and
  percussion shifts hold for a phrase, and the thinning of hats, percussion
  and arps keeps one shape per phrase.
- **One foreground part**: per section one of the lead, the arps and the
  stab riffs leads (the lead in about 60% of sections); the others play
  softer (velocity times 0.6), darker (cutoff times 0.7) and dry (no
  echoes). In drops and breakdowns every part that plays may lead.

With `phrase` off the engine behaves as before. `npm run critic`
(`scripts/critic.js`) measures the effect over 40 shuffled stations: the
share of melodic bars that equal the bar 8 bars earlier went from 0.39 to
0.78, and changes off the 4-bar grid from 20% to none outside build-ups.

### Planner

`plan` (on by default, needs the conductor and the full arrangement) groups
arcs into tracks of two, like records in a DJ set, and gives the stream a
budget for change:

- **Tracks**: a track keeps one theme (progression, patterns and hook), one
  tempo and one set of patches. Patch swaps happen only on a track's first
  arc (the second arc shares its swap map), and the tempo map evaluates its
  curve per track, so tempo moves only between tracks.
- **Keys**: a track's key is home or a fifth away either way, from a smooth
  seeded walk over tracks, so neighbouring tracks are at most a fifth apart
  and the set keeps returning home. Without the planner the conductor moved
  every other arc and back. The lift (a semitone or two up for the last
  drop) is kept only for the last drop of a track.
- **Tension**: grooves warm up across an arc, from energy 0.5 to 0.85 at the
  breakdown, which opens melodic filters and raises accents bit by bit.
- **Change budget** (with `phrase`): per 8-bar phrase at most one part sits
  out (never the section's foreground part, and only in a band of four or
  more) and at most one arp or percussion line shifts.

The critic counts the long view over 24 arcs. Median over 40 stations,
without and with the planner: key moves 16 and 4 per hour, theme changes
29 and 14, patch swaps 69 and 29.

### Tempo map

With `tempoDrift` each arc may run a few BPM off the home tempo. Rows stay
a whole number of samples, so an arc's row length is `round(SR * 15 /
bpm)`. The per-arc tempos repeat every 16 arcs, which makes the step to
sample mapping a closed form: whole cycles times the cycle's length plus a
prefix sum of the arcs before it in the cycle. `stepStart` and `stepAt` are
exact inverses, so late joiners and the engine's rebuild find the same step
for every sample. With `tempoDrift` 0 the map is exactly `step * sps`.

### Harmony (theory composer)

`src/harmony.ts` holds the progression library: palettes per genre family, each
with minor and major progressions written as roman numerals relative to the
key (`i7 bVImaj7 iv7 v7`, `iiø7 V7 i7:2`, `!i bII i bII` with a tonic pedal).
A theme picks one from its palette by hash. For every chord the engine
derives

- a **chord scale**: the station's scale with chord tones that are not in
  it taking the place of a semitone neighbour (the leading tone of a minor
  V, the major third of a dorian IV). Melodic lines move on it, so nothing
  clashes with the chord;
- a **voicing** for pads, chosen across the whole progression so that common
  tones stay and other voices move by the smallest steps (`voiceLead`).
  Stab riffs move through inversions of that voicing instead of shifting
  the chord.

The bass plays the chord's bass note (slash chords, pedal points) and, in
the last two rows before a chord change, may approach the next bass note a
semitone below or a scale step above. All of this is computed per theme
and cached; it is still a pure function of (seed, theme, step).

### Melody (theory composer)

`src/melody.ts` holds a library of one-bar rhythm cells (`x` note, `-`
hold, `.` rest) and short contours in scale steps. A lead phrase picks a
rhythm close to the part's density (or keeps the part's fixed
`rhythm` grid), a contour whose largest leap fits `leap`, and a starting
degree, and writes the contour onto the onsets in **key space**: degrees of
the key, not of the chord. Cells repeat and vary like other motifs; odd
cells end on the 2nd or 5th (half cadence), the last on the tonic. When a
note plays, it snaps to the current chord: notes on a beat (or long ones)
to the nearest chord tone, the others to the chord scale. So a line keeps
its shape over the progression instead of moving in parallel with the
chord root. Arps play the chord's own tones (7ths and 9ths included).

### Grooves

`src/grooves.ts` holds one-bar grooves per palette: a line per role (`X`
accent, `x` hit, `o` ghost for drums; chord members `0` `3` `5` `7` `8`
with `-` holds for the bass). With `groove` set, a theme picks a groove by
hash and pattern letters after A take the next ones. A part's density still
adds a few extra hits on top (at 30 %).

### Voices that listen (theory composer)

- **Outer-voice counterpoint.** A strong lead note that would form parallel
  fifths or octaves with the bass (the same perfect interval as the
  previous strong lead note over its bass, with both voices moving) moves to
  another chord tone. The bass is looked up from its own pattern, so this
  stays a pure function of the step.
- **Call and response.** Arps and chord stabs mostly rest on rows where the
  lead starts a note, so their rhythms interlock with the melody instead of
  doubling it.

### Motifs and groove

With `motif`, a pattern of a bass, lead or chord-stab part is a phrase of
motif cells (half the pattern, at most one bar). The cell is generated like
a pattern, from hashes; later cells repeat it or vary it (up a third, down a
step, inverted, two rows later). A lead's odd cells end on the fifth, its
last cell on the root. With less `motif`, a cell may vary twice and the
weak notes of later cells wander a step (ornaments).

The material builds on what came before:

- **Answers.** Every letter of a theme is built on the theme's hook cell.
  Pattern A states it; B, C, ... restate it moved up or down a third, up a
  fifth or (a lead) mirrored, and end open, so the form reads as question
  and answer and leads back to A. A bass plays its hook cell as it is in
  every letter, on A's groove line: its notes are the chord's ground.
- **Themes keep half.** The hook cell has two keys: its rhythm changes on
  even theme lines, its pitches (contour and start, or the walk of a
  non-theory cell) on odd ones (`hookKeys`). The groove library splits the
  same way: kick, snare and clap change on even theme lines, hats,
  percussion and bass on odd ones. A new theme (a new track with the
  Planner) always keeps half of what it follows, like a DJ mixing the next
  record in over the last one's groove.
- **The hook's arc.** In a breakdown the lead and chord stabs quote pattern
  A: its first note every half bar, a lead holding it until the next (a
  stab stays short). In a drop they
  play A in every slot, whatever the form says, so the drop delivers the
  hook the breakdown announced. Grooves keep the form.

All of it is still a pure function of (seed, part, theme, letter, section
kind).

With `feel`, velocities get a per-role accent table, snare patterns get
ghost notes, and some roles are delayed by a few milliseconds. Delays are
never negative and are shorter than the shortest row minus the largest
swing, so steps stay in order; within a step, events are sorted by start
sample (event order breaks ties), which keeps mixing canonical.

### Tuning in

`Engine.render(L, R, n0, frames)` detects a discontinuity (`n0` is not where
the last block ended) and rebuilds: it regenerates all events from
`n0 - lookback` (longest note plus release), creates the voices still sounding
at `n0`, and fast-forwards each one from its start. Resyncs after clock skew
use the same path.

### Proof

- `test/determinism.test.js`: late joiners at arbitrary offsets match a
  continuous render bit for bit; block sizes 1..4096 give identical output.
- `test/tracker.test.js`: the same with every tracker effect switched on;
  parameter strings round-trip; every knob changes the sound.
- `test/instruments.test.js`: the same with every synthesis feature switched
  on (unison, FM, metal, lp24, wobble, clap bursts, generated patches);
  format 1 strings still render as before; golden renders of all genres.
- `test/quickjs.test.js`: the engine running in QuickJS (a different JS
  engine compiled to WebAssembly) matches V8 bit for bit, including all
  synthesis features.
- `test/browser.js`: Node, Chromium main thread, and the real AudioWorklet in
  an `OfflineAudioContext` (from source and from the built bundle) match,
  for the default station, the synthesis fixture and a genre.
- `test/live.js`: two separate Chromium instances tune in to the demo page
  2.3 s apart and report identical per-second fingerprints.

Firefox and Safari have not been checked automatically yet; the demo's
fingerprint panel makes that a manual side-by-side check.

## Playback path

The audio thread only plays. `createPlayer` starts a module Worker running
the same core module (`src/worklet.ts`) as the AudioWorklet: the worker
keeps the engine about 340 ms ahead of the playhead and sends 1024-sample
chunks, addressed by song position, straight to the worklet over a
MessageChannel. Heavy moments (a new arc plan, pattern generation, a
rebuild of 100 ms or more after a jump or a new station) happen in the
worker and never block the real-time thread. The worklet copies samples by
position, so the output is bit-identical to rendering in place.

- **Start and jumps**: when the worklet has nothing at or ahead of the
  playhead it asks the worker to seek; the worker renders the jump at once,
  landing far enough ahead that its rebuild (timed on the device) finishes
  before the playhead arrives. A jump that still lands behind the playhead
  (a throttled device) doubles a floor under that lead, up to 4 s, so it
  cannot keep jumping forever.
- **Station changes** (shuffle, genre, kit, a pasted station): the old
  station keeps playing while the worker builds the new one in slices of a
  few milliseconds (`Engine.prepare`, the same rebuild `render` does on a
  jump, as a generator). The new station takes over at a position chosen
  from how far the playhead moved during the last build; if the playhead
  gets there first, the build starts again further ahead. The old station
  is rendered a little past that position and the worklet crossfades into
  the new one over 2048 samples (43 ms). Chunks carry a generation number,
  so only the first chunk of a new station splices; the rest continue it.
  A newer change replaces a build in progress; a knob moved meanwhile
  reaches the old station at once and the new one when it takes over.
- **Cost**: the worker times its steady rendering and reports it to the page
  (`cost` events, `msPerSecond`); the demo's cost meter uses that instead
  of rendering the station a second time on the main thread.
- **Clock corrections**: the player takes the median of the last five
  anchors and corrects only past 25 ms; the worklet crossfades from the old
  position to the new one.
- **Fingerprints** skip any second with a gap or a crossfade, so they still
  compare exact audio.

`stream: false`, or a browser without module workers, renders inside the
worklet as before (the browser test checks that path bit for bit).

## Radio sync

`src/flowcast.ts` maps the AudioContext's frame counter onto song position:

```
frameOffset = round((trueWallMs(outputPerfTime) - epochMs) * 48 - contextTime * 48000)
```

using `AudioContext.getOutputTimestamp()` so output latency is accounted for.
The worklet renders block `currentFrame + frameOffset`. The anchor is
re-measured every 2 s; corrections under 5 ms are ignored, larger ones cause a
rebuild (a jump, not a glitch-free resample, for now).

`trueWallMs` comes from `Clock` (`src/clock.ts`): `performance.timeOrigin +
performance.now()` (monotonic, immune to system clock jumps) plus an offset.
Without a time server the offset is 0 and accuracy is that of the device's
NTP sync, usually within a few tens of milliseconds. With `timeUrl`, the offset
is estimated NTP-style from five round trips, keeping the lowest-RTT sample.
The endpoint returns epoch ms as a bare number or `{"now": ms}`; as a last
resort the HTTP `Date` header is used (1 s resolution).

## Composition

The score is a tracker whose patterns are generated instead of typed in:

```
theme    every `evolve` sections: new chord progression, new patterns
section  `sectionBars` bars; parts rest or play per section (`presence`)
slot     `patternBars` bars; `form` (e.g. AABA) picks the pattern letter
pattern  `patternBars * 16` rows per part, generated as a whole
row      a 16th note: notes plus effects (arpeggio, portamento, vibrato)
```

Rhythm is the same for every role: a euclidean pattern (`pulses` spread
over `steps`, shifted by `rotate`) plus random extra hits (`density`, more
likely on beats). The role decides the pitches: drums play a fixed `note`,
bass mostly the chord root with occasional `leap`s, lead a stepwise random
walk within `range` that lands on chord tones on beats, arp walks the chord
tones, pad plays the triad (or the root with the `arp` effect). Melodic
notes are scale degrees relative to the chord root, so patterns transpose
with the chord progression.

`variation` re-rolls single rows each time a pattern plays (0 = exact loop).
`fill` adds hits in the last bar of a section.

All knobs, their ranges and their effects: [KNOBS.md](KNOBS.md).

## Patches and voices

A voice has one generator (pulse, saw, tri, sine, noise, metal, plucked
string, modal body, drawbar organ, electric piano, blown, bowed string,
brass, voice or acoustic piano) with
optional extras, all started from fixed states and clocked from the note
start like everything else:

- **unison**: up to 7 copies detuned symmetrically by `spread` cents, with
  fixed start phases (golden-ratio spaced), mixed at 1/sqrt(n).
- **sub**: a square one octave down. **noise**: white noise from a xorshift32
  seeded per note, crossfaded into the oscillator.
- **FM**: sine carrier phase-modulated by a sine at `fmRatio`, index
  `fmAmt` times the amp envelope.
- **plucked string** (`pluck`): Karplus-Strong. A noise burst, low-passed by
  `tone` and normalized to a fixed loudness, circulates in a delay line of
  one period (linear interpolation for the fraction) with a one-pole loop
  low-pass; the loop gain makes it ring for `decay` seconds. The noise comes
  from a xorshift seeded by the note, so a late joiner rebuilds the same
  string.
- **modal** (`modal`): up to seven partials of a struck body (bars, bells,
  plates, membranes) as rotating phasors, each with its own decay; `model`
  picks the body, `tone` how hard the mallet excites the upper partials.
  The rotations are updated at control rate, so pitch envelopes (toms)
  and vibrato work.
- **drawbar organ** (`organ`): nine drawbars summed as harmonics of the 16'
  pitch, computed with the Chebyshev recursion from one sine and cosine per
  sample; `tone` adds a decaying percussion on the third harmonic.
- **electric piano** (`tine`): a sine phase-modulated by its own pitch with
  an index that falls from a velocity-dependent peak (`tone`: a hard hit
  barks) to a floor over about 0.35 s, a metallic partial that rings for
  25 ms, and the pickup's nonlinearity (even harmonics of a magnetic pickup,
  or odd ones of a reed). `model` picks tine, reed or digital.
- **blown** (`blown`): the steady tone of a flute, clarinet or pan pipe
  (`model`) as harmonics by Chebyshev recursion, brighter at the onset
  (a 40 ms chiff) and with `tone` as breath pressure, plus breath: white noise
  ringing in a comb tuned to the pitch. The pitch starts 0.15 semitones low
  and rises within 50 ms. A full waveguide (bore plus jet or reed) was tried
  and drifted up to 35 cents with the register, so this hybrid keeps exact
  pitch and the organic parts.
- **bodies** for plucked strings (`model` of `pluck`: 1 guitar top, 2 banjo
  head, 3 bass body): three band-pass resonances added to the string.
- **bowed** (`bowed`): per player a band-limited saw (the stick-slip of the
  bow) whose pitch wanders with low-passed noise, plus rosin noise, through
  a low-pass that opens with bow pressure (`tone` times the envelope), then
  four body resonances (air, wood and bridge modes). `model` picks violin,
  cello, a section of three players 9 cents apart, or a low section.
- **brass** (`brass`): per player a sine phase-modulated 1:1 by its own pitch
  (the classic FM brass) with an index that follows the breath through the
  lips (30 ms behind the envelope, so louder is brighter and the attack
  blooms), a scoop from 0.6 semitones below, a blat of noise at the onset and
  two bell resonances. `model` picks trumpet, trombone, a section of three,
  or muted; `tone` is how hard the player blows.
- **voice** (`voice`): per singer the derivative of a Rosenberg glottal pulse
  (smooth opening, sharp band-limited closing, closed phase) with its own
  pitch and loudness jitter, plus breath while the folds are open, meant for
  the formant filter, which makes the vowel. `model` picks solo, ensemble of
  four, breathy, or low ensemble.
- **acoustic piano** (`piano`): two strings per note, ten stiff-string
  partials each (f_n = n f sqrt(1 + B n^2), normalized so the fundamental is
  in tune; B grows up the keyboard), on the modal resonators. The hammer
  (`tone`, driven by velocity) sets how fast the partials fall off, the strike
  point notches some out, upper partials die sooner, and the strings, a few
  cents apart, beat into the piano's two-stage decay; a soundboard of four
  resonances follows. `model` picks grand, upright, honky tonk or felt.
- **formant filter** (`filter: 'formant'`): three parallel band-passes at
  the formants of a vowel, morphing a-e-i-o-u by `tone` and `wobble`.
- **metal**: six naive square waves at the inharmonic ratios of the classic
  analog cymbal circuit; meant to go through the high-pass filter.
- **lp24**: the state variable filter plus a second Butterworth stage, so
  resonance stays controllable.
- **wobble**: a raised-cosine LFO on the cutoff with a period in rows.
- **drive** after the filter (the same rational soft clipper as the
  master), and **bursts**: a sawtooth gate over the first 11 ms periods for
  hand claps.

### Expression

With `expr` on (studio mix), the score shapes each note the way a player
would, and every voice stays a pure function of its spec:

- **No two hits alike.** Drum and percussion hits get a little pitch
  (about 6 cents), decay (6 %) and cutoff (8 %) scatter from the stateless
  hash of their step, and the metal oscillator starts its six squares at
  phases taken from the note's noise seed instead of all at zero.
- **Velocity shapes the sound**, not only the level: harder hits are a
  little higher and longer, the transient click grows with velocity, plucks,
  mallets and organ percussion get harder (`tone`), and FM and filter
  envelope depths grow.
- **A filter envelope of its own.** Bass, arp and lead patches without one
  get a short pluck on the cutoff (they settle a little below the patch's
  cutoff, so the average brightness and level stay the same); patches with
  one get it a quarter faster than the amp envelope. It runs at control rate
  from the note start and restarts its decay from the peak if the attack
  ended between two ticks.
- **Analog drift inside the note.** Melodic voices wander about 1.5 cents in
  pitch (two slow sines at unrelated rates, phases from the note's noise
  seed), the cutoff follows, and each unison copy drifts on its own sine.
- **Warmth**: oscillator synths pass a gentle soft clipper before the
  filter, scaled so a full-scale wave stays full scale.

Each part keeps its level in the mix within about 1.5 dB (median 0 dB over
all genres), so the studio trims still hold.

### Colour

With `fx` on (studio mix), some parts get an effect of their own, and the
reverb gives the drums a different space from the rest:

- **Chorus on held pads** (sustain 0.4 or more, single-oscillator patches: unison already moves; short chord stabs keep their one-sided delay; wet 0.35): each voice writes into a 512-sample line and reads it
  back at two delays (7 ms, swept +-2.5 ms in opposite directions at 0.45
  Hz), one per side, mixed with the dry voice. It replaces the pads'
  one-sided delay as their width.
- **Stereo phaser on arps**: four first-order allpasses swept from 250 Hz
  over 3.3 octaves at 0.3 Hz, added on one side and subtracted on the
  other, so the notches move across the stereo field while the mono sum
  and the loudness stay as they were.
- **Tape wow and flutter** (0.55 Hz and 6.5 Hz, 10 cents together) on
  melodic parts with lo-fi patches (bit crush or sample-and-hold).
- **A room for the drums**: drums send into a second bus; the reverb adds
  four early reflections per side (5 to 40 ms, different per side) and
  feeds a little of it into the tail. Everything else reaches the tail
  24 ms later (pre-delay), so leads and pads sit in a bigger space than the
  drums.

All LFOs run on the song position (whole-sample periods), so all voices of
a part share one chorus, phaser and tape transport, and a late joiner
rebuilds them exactly. The chorus phasor starts from the voice's start
position and rotates at control rate. The room and pre-delay read a ring of
the last 2048 samples of the sends; a rebuild starts a whole reverb segment
earlier, so the ring is full by the first sample heard. Each part keeps its
level within about 2 dB (median 0 dB over all genres); CPU cost about 6 %.

### Density

One sound per part is what makes a synth track sound thin. With `dense` on
(studio mix), melodic parts are layered the way a producer stacks them:

- **bass**: the part an octave up at 0.3 of its level, which carries the
  line on small speakers (0.12 for a sine bass, whose octave is all it has
  above the sub);
- **lead**: doubled an octave up at 0.4;
- **pad**: no layer. (An octave-down copy of the lowest chord voice was
  tried: it is often the third or seventh, and it landed in the bass's
  octave, so it was taken out.)

Echoes get no layer: a layered echo doubles the smear it adds.

A part's `layer` knob overrides this: `auto` (the above), `off`, `octave`
(an octave up at 0.45 on any part), or a patch name, played along at 0.8
from the same notes, with that patch's own calibrated level. A layer is a
copy of the note's voice spec, exactly in tune (a detuned octave beats), at
another start phase and, with polish, on the other Haas side (not for the
bass, which stays centred), so it widens instead of phase-locking.
The note and its layers are scaled to the note's power alone, so a part
keeps its level (measured per part over all genres: within 1 dB, median
0 dB) and the fit table stays valid. Cost: about 30 % more CPU, one extra
voice per layered note.

Patches, kits and genres live in `src/patches.ts` and `src/presets.ts`.
They only supply knob values, which `resolveParams` layers under the knobs a
part sets itself. The AudioWorklet always receives resolved params, so
`npm run build` replaces that data with name-only stubs in the worklet
bundle; `test:browser` checks the result bit for bit.

## Performance

A minute of the default station renders in about 1.6 s on one core in Node
(~38x realtime), with 20-50 voices sounding. The genres render at 8x to
several hundred x realtime; pads with unison and long releases are the
expensive part. All voices share one hidden class (every field is set in
the constructor), which keeps V8's inline caches monomorphic: optional
fields set conditionally made mixed stations several times slower. Tuning in costs one extra
fast-forward of the sounding voices.
