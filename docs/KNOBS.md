# Knobs

Every knob is a register with a fixed range and step (see `src/schema.js`).
Values are snapped onto that grid, so each knob has a finite number of
positions, each with a fixed, deterministic effect. A test checks that moving
any knob changes the sound.

## Parameter strings

`encodeParams(params)` turns a full setting into a short URL-safe string,
`decodeParams(str)` turns it back. The string stores a preset index, the seed
and only the knobs that differ from the preset, so the default station is
`AQAACA` and a tweaked one is a few characters more. The demo keeps the
current string in the URL (`#p=...`), so a link is a station.

```js
const s = encodeParams({ ...DEFAULT_PARAMS, seed: 'night shift', bpm: 118 });
createPlayer({ params: s });
```

## Presets and shuffle

| # | preset | string | character |
| --- | --- | --- | --- |
| 0 | station | `AQAACA` | the default station: A minor, 124 bpm, house-ish groove with chip lead |
| 1 | c64 chase | `AQEABg` | 150 bpm harmonic minor, pulse bass, chord arpeggios at frame rate, vibrato lead |
| 2 | amiga drift | `AQIABw` | 96 bpm dorian, swung, sample-and-hold grit, echoing saw lead, slow pads |
| 3 | acid line | `AQMABQ` | 128 bpm phrygian, resonant sliding saw bass over four-on-the-floor |
| 4 | night drive | `AQQABw` | 112 bpm minor, gliding detuned lead, 16th pulse arp, long pads |
| 5 | sunday | `AQUABQ` | 80 bpm lydian, no drums: sine bass, triangle melody, chord7 arpeggio pad |

`shuffleParams(n)` rolls a random but musical station from a number: a
random preset as the mix, then tempo, key, scale, form and the timbre knobs
within musical ranges. The same `n` always gives the same station. The
demo's Shuffle button uses a random `n` and puts the result in the URL.

Presets (`src/presets.js`) are append-only: a string refers to its preset by
index. Until 1.0 the format may still change.

## Global

| knob | range | default | effect |
| --- | --- | --- | --- |
| `seed` | any text | flowcast | everything random is a hash of it |
| `bpm` | 40..240 | 124 | tempo; a row is a 16th note |
| `key` | 0..11 | 9 (A) | tonic pitch class |
| `scale` | major, minor, dorian, phrygian, lydian, mixolydian, harmonicMinor, pentaMinor, pentaMajor | minor | scale for all melodic roles |
| `swing` | 0..0.75 | 0 | delay of every odd row, in rows |
| `ticks` | 1..16 | 6 | ticks per row, the clock for `arpSpeed` (6 at 124 bpm is about 50 Hz, the C64 frame rate) |
| `patternBars` | 1..8 | 2 | pattern length |
| `form` | A, AB, AABA, AABB, ABAC, AAAB, ABCD, ABAB | AABA | pattern letter per slot in a section |
| `sectionBars` | 1..64 | 8 | section length |
| `evolve` | 0..64 | 4 | sections per theme (new progression and patterns); 0 = one theme forever |
| `variation` | 0..1 | 0.1 | chance per row to differ from the theme's pattern each time it plays |
| `progression` | -1..7 | -1 | chord progression; -1 = picked per theme |
| `chordBars` | 1..8 | 1 | bars per chord |
| `density` | 0..2 | 1 | multiplies every channel's `density` |
| `master` | 0..2 | 0.9 | output gain into the soft clipper |

## Channel

Up to 8 channels. Defaults below are for a channel the preset does not set.

### Pattern

| knob | range | default | effect |
| --- | --- | --- | --- |
| `role` | kick, snare, hat, bass, lead, arp, pad | lead | how pitches are chosen (see ENGINE.md, Composition) |
| `on` | bool | true | channel on/off |
| `pulses` | 0..16 | 0 | euclidean hits per `steps` rows |
| `steps` | 1..16 | 16 | euclidean cycle length (3 over 8 = tresillo) |
| `rotate` | 0..15 | 0 | shifts the euclidean pattern by rows |
| `density` | 0..1 | 0.5 | chance of extra hits, higher on beats |
| `presence` | 0..1 | 1 | chance the channel plays in a section |
| `fill` | 0..1 | 0 | extra hits in the last bar of a section, rising velocity |
| `gate` | 0.25..16 | 1 | note length in rows |
| `mono` | bool | false | a new note cuts the previous one |
| `range` | 1..15 | 7 | lead: span of the melody in scale degrees |
| `leap` | 0..1 | 0.3 | lead: chance of jumps instead of steps; bass: chance of leaving the root |

### Pitch

| knob | range | default | effect |
| --- | --- | --- | --- |
| `octave` | 0..8 | 4 | octave of melodic roles |
| `note` | 0..127 | 0 | MIDI note for drum roles (0 = role default) |
| `detune` | -100..100 | 0 | cents |
| `arp` | off, chord, chord7, oct, fifth, power, maj, min, sus4, maj7, min7, dim | off | arpeggio. `chord`/`chord7` stack scale thirds on the note, so they follow the harmony |
| `arpDir` | up, down, updown | up | arpeggio order |
| `arpSpeed` | 1..16 | 1 | ticks per arpeggio step |
| `glide` | 0..1 | 0 | chance a note slides from the previous one (legato portamento) |
| `glideTime` | 0..2 s | 0.08 | portamento time (linear in semitones) |
| `vibDepth` | 0..2 | 0 | vibrato depth in semitones |
| `vibRate` | 0..20 Hz | 5 | vibrato rate |
| `vibDelay` | 0..4 s | 0 | vibrato starts after this, fading in over 0.15 s |
| `pitchAmt` | -48..48 | 0 | pitch envelope start in semitones (kicks, zaps) |
| `pitchDecay` | 0.001..1 s | 0.05 | pitch envelope decay |

### Oscillator, envelope, filter

| knob | range | default | effect |
| --- | --- | --- | --- |
| `wave` | pulse, saw, tri, noise, sine | pulse | pulse and saw are PolyBLEP band-limited, noise is the SID's 23-bit LFSR clocked at the note frequency |
| `pw` | 0.05..0.95 | 0.5 | pulse width |
| `pwmDepth`, `pwmRate` | 0..0.5, 0..20 Hz | 0, 0.5 | pulse width LFO |
| `attack`, `decay`, `release` | seconds | 0.002, 0.2, 0.1 | linear attack, exponential decay and release (80 dB over the time) |
| `sustain` | 0..1 | 0.5 | sustain level |
| `filter` | lp, bp, hp, off | lp | 12 dB state variable filter |
| `cutoff` | 20..20000 Hz | 2000 | filter cutoff |
| `reso` | 0..1 | 0.2 | resonance |
| `envMod` | -6..6 | 0 | octaves of cutoff sweep by the amp envelope |

### Lo-fi, mix, echo

| knob | range | default | effect |
| --- | --- | --- | --- |
| `crush` | 0..16 | 0 | bit depth (0 = off) |
| `hold` | 1..64 | 1 | sample-and-hold in samples (1 = off) |
| `level`, `pan` | 0..1 | 0.5, 0.5 | equal-power panning |
| `echo` | 0..8 | 0 | echo repeats, rendered as extra notes (stateless) |
| `echoSteps` | 1..32 | 3 | rows between repeats |
| `echoFeedback` | 0..0.95 | 0.5 | gain per repeat |
| `echoSpread` | 0..1 | 0.6 | ping-pong width |
| `echoDamp` | 0..1 | 0.7 | cutoff factor per repeat |
