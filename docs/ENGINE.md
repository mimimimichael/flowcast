# Engine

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

1. **Stateless randomness** (`src/prng.js`). `hash(seed, a, b, c, d)` mixes
   integers with 32-bit `Math.imul` arithmetic. There is no PRNG stream to
   replay.
2. **Pure score** (`src/score.js`). `events(step)` returns the notes that start
   at a 16th-note step, computed only from params and the step index. Patterns
   are generated as a whole from hashes and cached, but the cache only saves
   work: a pattern is a pure function of (seed, channel, theme, letter).
   Portamento needs the previous note's pitch, which is looked up in the same
   pattern. Echoes are generated as extra notes (a note at step
   `s - k * echoSteps` replayed quieter and darker), so even the delay effect
   has no state.
3. **Self-contained voices** (`src/voice.js`). A voice starts from a fixed
   state; all modulation (envelopes, PWM, arpeggio, portamento, vibrato) is
   clocked from the note start (control rate: every 16 samples since
   note-on); its lifetime (gate + release) is known up front. Monophonic
   channels cut a note where the next one starts, which the score also knows
   up front.
4. **Quantized knobs** (`src/schema.js`). Every knob snaps onto a fixed grid,
   so params and their shareable string render identically.
5. **Canonical mixing** (`src/engine.js`). Floating-point addition is not
   associative, so voices are always summed in the same order: by start
   sample, then by event order within the step.
6. **No bus state.** The master stage is a memoryless soft clipper. Effects
   with feedback (reverb, filtered delay on the bus) are deliberately absent;
   they would make the output depend on when listening started.
7. **Deterministic math** (`src/math.js`). ECMAScript only guarantees correct
   rounding for basic arithmetic and `Math.sqrt`. `sin`, `cos`, `tan`, `exp2`
   and `mtof` are implemented with polynomials. A test fails if the audio path
   uses any other `Math` function or the `**` operator.

### Tuning in

`Engine.render(L, R, n0, frames)` detects a discontinuity (`n0` is not where
the last block ended) and rebuilds: it regenerates all events from
`n0 - lookback` (longest note plus release), creates the voices still sounding
at `n0`, and fast-forwards each one from its start. Resyncs after clock drift
use the same path.

### Proof

- `test/determinism.test.js`: late joiners at arbitrary offsets match a
  continuous render bit for bit; block sizes 1..4096 give identical output.
- `test/tracker.test.js`: the same with every tracker effect switched on;
  parameter strings round-trip; every knob changes the sound.
- `test/quickjs.test.js`: the engine running in QuickJS (a different JS
  engine compiled to WebAssembly) matches V8 bit for bit.
- `test/browser.js`: Node, Chromium main thread, and the real AudioWorklet in
  an `OfflineAudioContext` (from source and from the built bundle) match.
- `test/live.js`: two separate Chromium instances tune in to the demo page
  2.3 s apart and report identical per-second fingerprints.

Firefox and Safari have not been checked automatically yet; the demo's
fingerprint panel makes that a manual side-by-side check.

## Radio sync

`src/flowcast.js` maps the AudioContext's frame counter onto song position:

```
frameOffset = round((trueWallMs(outputPerfTime) - epochMs) * 48 - contextTime * 48000)
```

using `AudioContext.getOutputTimestamp()` so output latency is accounted for.
The worklet renders block `currentFrame + frameOffset`. The anchor is
re-measured every 2 s; corrections under 5 ms are ignored, larger ones cause a
rebuild (a jump, not a glitch-free resample, for now).

`trueWallMs` comes from `Clock` (`src/clock.js`): `performance.timeOrigin +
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
section  `sectionBars` bars; channels rest or play per section (`presence`)
slot     `patternBars` bars; `form` (e.g. AABA) picks the pattern letter
pattern  `patternBars * 16` rows per channel, generated as a whole
row      a 16th step: notes plus effects (arpeggio, portamento, vibrato)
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

## Performance

A minute of the default station renders in about 1.6 s on one core in Node
(~38x realtime), with 20-50 voices sounding. Tuning in costs one extra
fast-forward of the sounding voices.
