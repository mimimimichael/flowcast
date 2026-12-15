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
   at a 16th-note step, computed only from params and the step index. Echoes
   are generated as extra notes (a note at step `s - k * echoSteps` replayed
   quieter and darker), so even the delay effect has no state.
3. **Self-contained voices** (`src/voice.js`). A voice starts from a fixed
   state; all modulation is clocked from the note start (control rate: every
   16 samples since note-on); its lifetime (gate + release) is known up front.
4. **Canonical mixing** (`src/engine.js`). Floating-point addition is not
   associative, so voices are always summed in the same order: by start
   sample, then by event order within the step.
5. **No bus state.** The master stage is a memoryless soft clipper. Effects
   with feedback (reverb, filtered delay on the bus) are deliberately absent;
   they would make the output depend on when listening started.
6. **Deterministic math** (`src/math.js`). ECMAScript only guarantees correct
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

## Voices

| knob | range | effect |
| --- | --- | --- |
| `wave` | pulse, saw, tri, noise, sine | oscillator. Pulse and saw are PolyBLEP band-limited, noise is a 23-bit LFSR with SID taps, clocked at the note frequency |
| `pw`, `pwmDepth`, `pwmRate` | 0.05..0.95, 0..0.5, Hz | pulse width and its sine LFO |
| `attack`, `decay`, `sustain`, `release` | s, s, 0..1, s | linear attack, exponential decay/release (80 dB over the given time) |
| `filter` | lp, bp, hp, off | 12 dB state variable filter (Simper/Cytomic topology) |
| `cutoff`, `reso`, `envMod` | Hz, 0..1, octaves | filter cutoff, resonance, sweep by the amp envelope |
| `pitchAmt`, `pitchDecay` | semitones, s | exponential pitch envelope (kicks, zaps) |
| `detune` | cents | fixed pitch offset |
| `crush` | bits (0 = off) | bit depth reduction |
| `hold` | samples (1 = off) | sample-and-hold, lo-fi aliasing |
| `level`, `pan` | 0..1 | equal-power panning |
| `echo`, `echoSteps`, `echoFeedback`, `echoSpread`, `echoDamp` | | stateless ping-pong echo as repeated notes |

Channel-level knobs: `role` (kick, snare, hat, bass, lead, arp, pad), `octave`,
`note` (fixed pitch for drums), `density`, `presence` (chance the channel plays
in a section), `gate` (note length in steps). Global: `seed`, `bpm`, `key`,
`scale`, `swing`, `sectionBars`, `master`.

## Performance

A minute of the default station renders in about 1.2 s on one core in Node
(~50x realtime), with 10-30 voices sounding. Tuning in costs one extra
fast-forward of the sounding voices.
