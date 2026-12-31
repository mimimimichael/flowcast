# Knobs

Every knob is a register with a fixed range and step (see `src/schema.ts`).
Values are snapped onto that grid, so each knob has a finite number of
positions, each with a fixed, deterministic effect. A test checks that moving
any knob changes the sound.

## Parameter strings

`encodeParams(params)` turns a full setting into a short URL-safe string,
`decodeParams(str)` turns it back. The string stores a preset index, the seed
and only the knobs that differ from the preset, so the default station is
`AgAACA` and a tweaked one is a few characters more. The demo keeps the
current string in the URL (`#p=...`), so a link is a station.

```js
const s = encodeParams({ ...DEFAULT_PARAMS, seed: 'night shift', bpm: 118 });
createPlayer({ params: s });
```

## Presets and selection

| # | preset | string | character |
| --- | --- | --- | --- |
| 0 | station | `AgAACA` | the default station: A minor, 124 bpm, house-ish groove with chip lead |
| 1 | c64 chase | `AgEABg` | 150 bpm harmonic minor, pulse bass, chord arpeggios at frame rate, vibrato lead |
| 2 | amiga drift | `AgIABw` | 96 bpm dorian, swung, sample-and-hold grit, echoing saw lead, slow pads |
| 3 | acid line | `AgMABQ` | 128 bpm phrygian, resonant sliding saw bass over four-on-the-floor |
| 4 | night drive | `AgQABw` | 112 bpm minor, gliding detuned lead, 16th pulse arp, long pads |
| 5 | sunday | `AgUABQ` | 80 bpm lydian, no drums: sine bass, triangle melody, chord7 arpeggio pad |

Presets 6 to 54 are the 49 genres (deep house to uplifting house), each a kit plus
a style. They are listed with their strings in [SOUNDS.md](SOUNDS.md),
together with all kits and patches.

`selectStation(n, { genre, mood, energy })` (`src/artist/selection.ts`)
lets the Artist select a station from a number and a few start parameters:
the genre (an index into `PRESETS`), a mood from -1 (dark) to 1 (bright)
and an energy from -1 (calm) to 1 (driving). Whatever is left out, the
Artist picks from `n`, leaning to the middle. Nothing is rolled knob by
knob; the start parameters decide the rest:

| from | decides |
| --- | --- |
| energy | tempo inside the genre's range (never its outer tenth), every part's density together (±15 %), variation, how far the lead leaps |
| mood | the scale: the genre's own scales ranked dark to bright (phrygian, harmonic minor, minor, minor pentatonic, dorian, mixolydian, major pentatonic, major, lydian) |
| mood, energy | how the kit leans: warmth by mood, grit by energy |
| the genre | swing, form, progression, groove, harmony palette, arrangement: as written |

Only the taste comes from `n`: the key, the composition seed and the kit,
and for those the Artist auditions drafts. First up to 8 compositions (key
and seed), read from the score: it keeps the first whose first drop clashes
in at most 3 % of its steps (a semitone between two parts on a note outside
the chord), or the least clashing. Then the kit: it renders one bar of that
drop with the genre's own kit, then with up to 5 kits from the Curator, and
keeps the first that holds the genre's kick/bass balance within 2.5 dB and
adds at most 5 points of low-mid share (200-500 Hz); if none does, the
closest, and the genre's own kit when none comes closer. Selection renders
audio, which the stream itself never does: it runs once, before the station
exists, measures with basic arithmetic only (`src/math.ts`) and its result
is plain params, so the same `n` selects the same station in every browser.

`shuffleParams(n, genre, start)` is the short form the demo and the embed
use. The demo's select button uses a random `n` and puts the result in the
URL; *in style* keeps the genre `genreOf(params)` finds for the current
station. Mood and energy are set under *start* (any leaves them to the
Artist).

Genres come in families (house, techno, breaks & bass, ...), and each genre
preset is a style within its family. `genreTree()` (`src/genres.ts`) lists
the families and their styles in preset order, each style with its
`PRESETS` index, a display label, its tempo range and a one-line blurb, for
genre pickers. `styleOf(params)` is the style a station is closest to and
`familyOf(params)` its family. `shuffleFamily(n, family, start)` selects a
station in any style of a family, so a picker can offer both "in style"
and "in family".

The kit is then assembled part by part by the Curator
(`src/artist/curator.ts`). The genre's reference kit becomes a brief: the
lineages, eras, characters and textures its sounds have (`src/traits.ts`)
and its home family. For each part the Curator shortlists sounds from the
library, drum variants included (`src/variants.ts`), that

- belong: they suit the genre's family or come from a lineage the kit has,
- bring no texture the kit lacks (lofi and crushed only where the genre has
  them) and no style it lacks (chip, lofi or organic patches),
- can do the part's job (a lead plays melody, a pad chords or texture),
- and fit by the measurements in `src/fit.ts`: no sound that chokes where
  the old one sounded, adds low-end mud or gets much harsher.

It ranks the shortlist by the brief and by how close each sound stays to
the one it replaces (brightness and length, from `src/descriptors.ts`),
draws 16 candidate kits from the seed and keeps the one with the lowest
cost: brief fit, a seeded taste of the station's own, and how the parts go
together (drums from one or two machines, one or two eras, no sound twice,
hats above the snare, no swelling arp). Kicks in club families are tuned to
the key when that is a move of two semitones or less. Every new sound is
level-matched to the one it replaces. Parts a genre tuned by hand keep their
sound.

`npm run fit` (scripts/fit.js) measures every swappable patch solo in each
role and rewrites the fit table; `npm run ear` (scripts/ear.js) measures one
note of every patch and variant and rewrites the descriptors. Run both after
adding or changing patches. The conductor's patch swaps (`src/match.ts`)
follow the fit rules too, and draw only from sounds that belong with the
station's own kit (`src/brief.ts`: its lineages, textures and the family
its sounds suit best), the six best by that brief. With the
Planner on, a new track changes at most two drum parts and one melodic part.
By hand, every combination stays possible.

For the UI the Curator offers three pure functions (exported from
`src/flowcast.ts`). `newKit(params, genre, n, { pins, bias })` assembles a
fresh kit for seed `n`, keeps every pinned part exactly as it is and resets
the rest to the genre before choosing. `bias` leans the choice by character,
each from -1 to 1: `era` (older to newer), `warmth` (cold to warm) and
`grit` (clean to lo-fi and crushed). `nextSound(params, genre, part, bias)`
steps one part to the next sound on its shortlist, level-matched (to the
role's median where the genre's sound hardly speaks at the part's note
length), marks it `keep`, and
`soundLabel(params, part)` names the sound and drum variant a part plays.
Pins and bias are UI state and never go into a parameter string: the
string holds the kit they produced.

Presets (`src/presets.ts`), patch names and kit names are append-only: a
string refers to them by index. Until 1.0 the format may still change.

### Patches in the string

Loading a patch works like in a tracker. Setting the station's `kit`,
or a part's `role`, `patch` or `patchSeed`, loads the patch's sound knobs
into the part; only knobs you turn after that are stored on top. So a
genre with another kit is its preset string plus one knob (about 2
characters), and a part with another patch is about 4 more. Format 1
strings (from before patches existed, starting with `AQ`) still load and
sound exactly as they did.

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
| `variation` | 0..1 | 0.1 | chance per row to differ from the theme's pattern each time it plays; with `phrase` on, only in the 4th and 8th bar of a phrase (three times as likely there) |
| `progression` | -1..7 | -1 | chord progression; -1 = picked per theme. With the theory composer an index into the `harmony` palette (wrapping) |
| `chordBars` | 1..8 | 1 | bars per chord (theory composer: per unit; a chord written `:2` lasts two) |
| `density` | 0..2 | 1 | multiplies every part's `density` |
| `master` | 0..2 | 0.9 | output gain into the soft clipper |
| `kit` | boom box, punch box, acid box, ... (see SOUNDS.md) | boom box | patches for every part whose `patch` is `kit` |
| `arrange` | 0..1 | 1 | depth of the arrangement: grooves, breakdowns, build-ups and drops. Below 0.5 it only darkens filters and softens accents in calmer sections; from 0.5 up breakdowns drop the drums and bass, build-ups add a snare roll, a noise riser and a short silence, and drops bring in every part |
| `duck` | 0..1 | 0 | sidechain: how far each kick pulls down the melodic parts (bass, lead, arp, pad) |
| `duckTime` | 0.05..1 | 0.25 | seconds the sidechain takes to recover after a kick |
| `motif` | 0..1 | 1 | bass, lead and chord stabs build their patterns from short motif cells: a cell, then repeats and variations of it (sequenced, inverted, shifted), with open endings and an answer on the root; pattern A carries a hook that later letters answer, the next theme keeps half of, a breakdown quotes and a drop plays. Higher = more literal repetition; 0 = free random lines |
| `feel` | 0..1 | 1 | (was `groove`) accent patterns per role (offbeat hats, backbeat, downbeats), ghost notes on the snare, and micro-timing: laid-back snares and claps, pushed percussion, hat jitter |
| `composer` | tracker, theory | theory | `tracker`: chord roots are scale degrees and every line moves in parallel with them. `theory`: chords come from a curated progression library (see `harmony`), with chord scales (leading tones, borrowed chords), voice-led pad voicings, stab riffs through inversions, slash and pedal basses and bass approach notes, and lead phrases from a melody library in key space that snap to the chords |
| `harmony` | auto, house, deep, techno, trance, pop, dark, jazz, modal, retro, ambient, rave, funk | auto | progression palette of the theory composer; auto draws from all. Each palette has minor and major progressions, chosen by `scale` |
| `groove` | off, house, techno, breaks, dnb, garage, hiphop, trance, electro, disco, dubstep, chip | off | (was `beat`) groove library: drum parts play their role's line from one of the palette's one-bar grooves (accents and ghosts included), and so does a bass that is not busy with its own line (density below 0.5). A theme picks a groove, later pattern letters take related ones |
| `mix` | raw, studio | studio | `studio`: level trims per role (measured over all genres; hats, claps and snares were far too quiet), a reverb send per role, chord voices spread across the stereo field, transient clicks on drums, per-note phase and pitch tolerance on synths (analog tolerance), velocity to brightness, and a hotter master into the soft clipper. `raw`: the plain mix |
| `space` | 0..1 | 0.4 | reverb amount (studio mix) |
| `conduct` | 0..1 | 1 | the conductor (needs `arrange`): per arc it picks one of 8 seeded arc plans that best follows a tension curve (build up, breakdown, drop, sometimes an early peak), brings non-core parts in layer by layer, moves some arcs to a related key (fourth, fifth, step) with an optional lift for the last drop, and gives one lead, arp or pad a new patch for the arc. Lower values make it gentler: more of the band plays from the start, fewer key moves and swaps. 0: the plain arrangement |
| `drift` | 0..1 | 0.6 | the drift field: change as a constant while the station keeps its identity. Every part's macros (Tone, Motion, Grit, Space) and level wander on smooth seeded random walks over overlapping cycles of 8, 21 and 55 bars; the Artist rides a part's filter in most phrases, opens the breakdowns up from closed filters and throws a backbeat into the delay (from 0.6 up the rides go all the way); parts sit out a few bars now and then in grooves (mute jams); hats, percussion and arps thin out and come back, arps and percussion shift by a step or three for four bars at a time. With the conductor on, parts swap their patch per arc: melodic parts crossfade over 16 bars, bass and drum pads swap on the arc's first beat. 0: off |
| `driftRate` | 0.25..4 | 1 | pace of the drift: 2 moves twice as fast, 0.5 half as fast |
| `swapRate` | 0..1 | 0.5 | how often parts swap their patch per arc (with `drift` and the conductor) |
| `tempoDrift` | 0..1 | 0.4 | the tempo moves between arcs: each arc sits up to 8 BPM (times this) off `bpm`, on a smooth seeded walk that repeats every 16 arcs. Changes land on the first beat of an arc. 0: fixed tempo |
| `phrase` | off, on | on | the phrase grammar: loops repeat bar-exact inside 8-bar phrases; `variation` only turns the 4th and 8th bar of a phrase around (the same way every time); mute jams, arp and percussion shifts and thinning change only on phrase lines; one of lead, arps and stab riffs leads per section while the others step back; the lead is an 8-bar period (it closes on the tonic only at the end of the period over the tonic chord and peaks in bars 5 and 6 of a drop), and with the arrangement the harmony follows the arc (breakdowns leave the tonic chord, builds hold the dominant, drops start on the tonic). Off: every pass rolls its own variation and the drift field changes on any bar |
| `polish` | off, on | on | mastering for the studio mix: per-role high-pass, a mud cut at 320 Hz, a presence lift, stereo width (pan moves per row, wider pads, short one-sided delays), and a glue compressor and peak limiter on the bus (about -11 LUFS). Deterministic: tuning in mixes 1.3 s of history silently. Off: the plain studio mix into the soft clipper |
| `plan` | off, on | on | the planner (needs the conductor): two arcs form a track with one theme, key, tempo and set of patches; keys move between tracks by a fifth at most; grooves warm up towards the breakdown; per phrase at most one part sits out and one line shifts. Off: the conductor plans each arc on its own |
| `expr` | off, on | on | expression (studio mix): drum hits each a little different in pitch, decay and colour; velocity shapes tone, transient, FM and filter depth; bass, arps and leads get a filter envelope of their own; slow analog drift inside notes and unison copies; gentle saturation before the filter. Levels per part stay as without it. Off: every hit of the same note and velocity sounds the same |
| `fx` | off, on | on | colour (studio mix): chorus on pads, a stereo phaser on arps, tape wow and flutter on lo-fi patches; drums get a room of their own (early reflections) and the rest of the reverb a 24 ms pre-delay. Levels per part stay as without it. Off: one shared reverb, no part effects |
| `dense` | off, on | on | density (studio mix): bass and lead doubled an octave up, the pad's lowest voice an octave down, each at a level that keeps the part as loud as alone (see a part's `layer`) |
| `hall` | 0 to 1 | 0 | the hall (studio mix): above 0, the sends feed a long reverb (2 s tail, eight-line feedback delay network) at this level instead of the small one; `space` still scales the sends. Tuning in mixes up to 5.5 s silently (see ENGINE.md, *The hall*) |

## Part

Up to 8 parts, stored in `params.channels`. Defaults below are for a part the preset does not set.

### Pattern

| knob | range | default | effect |
| --- | --- | --- | --- |
| `role` | kick, snare, hat, bass, lead, arp, pad, clap, ohat, perc | lead | how pitches are chosen (see ENGINE.md, Composition); clap, ohat (open hat) and perc are drum roles. Also picks the kit's patch for the part |
| `on` | bool | true | part on/off |
| `rhythm` | euclid, four, backbeat, offbeat, eighths, sixteenths, rolling, skip, gallop, twostep, amenKick, amenSnare, breakKick, garageKick, electroKick, halftime, clave, tresillo, syncopated, push | euclid | fixed 16-row grid of hits; `euclid` uses `pulses` over `steps`. `rotate` shifts either |
| `pulses` | 0..16 | 0 | euclidean hits per `steps` rows |
| `steps` | 1..16 | 16 | euclidean cycle length (3 over 8 = tresillo) |
| `rotate` | 0..15 | 0 | shifts the euclidean pattern by rows |
| `density` | 0..1 | 0.5 | chance of extra hits, higher on beats |
| `presence` | 0..1 | 1 | chance the part plays in a section |
| `fill` | 0..1 | 0 | extra hits in the last bar of a section, rising velocity |
| `gate` | 0.25..16 | 1 | note length in rows |
| `mono` | bool | false | a new note cuts the previous one |
| `range` | 1..15 | 7 | lead: span of the melody in scale degrees |
| `leap` | 0..1 | 0.3 | lead: chance of jumps instead of steps; bass: chance of leaving the root |

### Patch and macros

| knob | range | default | effect |
| --- | --- | --- | --- |
| `patch` | custom, kit, gen, or a patch name | custom | where the sound knobs come from: the part's own values (`custom`), the station kit's patch for the role (`kit`), a patch generated from `patchSeed` (`gen`), or a named patch. Knobs set explicitly win over the patch |
| `patchSeed` | 0..4095 | 0 | number a `gen` patch is generated from |
| `gain` | 0..4 | 1 | loudness trim of the patch (patches are calibrated so a swap keeps the mix) |
| `model` | 0..15 | 0 | body of `modal`, registration of `organ`, body under a `pluck` (0 none, 1 guitar, 2 banjo, 3 bass), kind of `tine`, `blown`, `bowed`, `brass`, `voice` and `piano` (see `wave`) |
| `tone` | 0..1 | 0.5 | pick hardness (`pluck`), mallet hardness (`modal`), percussion (`organ`), hammer hardness (`tine`, `piano`), breath pressure (`blown`), bow pressure (`bowed`), how hard the player blows (`brass`), breath (`voice`), vowel (`formant` filter) |
| `bright` | -1..1 | 0 | macro **Tone**: shifts the filter cutoff by up to two octaves and the `tone` knob by 0.4. Macros sit on top of the patch, so a patch swap keeps them |
| `motion` | 0..1 | 0 | macro **Motion**: adds vibrato (up to a quarter semitone) and a slow filter sweep (two bars, or speeds up the patch's own `wobble`) |
| `grit` | 0..1 | 0 | macro **Grit**: adds drive into the soft clipper |
| `wet` | 0..1 | 0 | macro **Space**: more reverb send for this part (studio mix, scaled by `space`) |
| `layer` | auto, off, octave, or a patch name | auto | a second sound under the part: `auto` follows `dense`, `octave` doubles the part an octave up, a patch name plays that patch along from the same notes; the part keeps its level |
| `keep` | off, on | off | the Operator chose this part's sound: the Artist never swaps it for another. `nextSound` and the demo's patch menu set it, a new kit clears it on parts that are not pinned |
| `figure` | off, or a figure name | off | a written line the part plays as written, in place of a generated one (chords and bass; see `src/figures.ts` and ENGINE.md, *Figures*): `piano house`, `piano house bass`, `offbeat bass` |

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
| `wave` | pulse, saw, tri, noise, sine, metal, pluck, modal, organ, tine, blown, bowed, brass, voice, piano | pulse | pulse and saw are PolyBLEP band-limited, noise is the SID's 23-bit LFSR clocked at the note frequency, metal is six square waves at inharmonic ratios (analog drum machine cymbals and hats; `note` 56 gives the classic frequencies). pluck is a plucked string (Karplus-Strong: a noise burst in a damped delay loop; `decay` is the ring time, `tone` the pick hardness). modal is a bank of decaying partials at the ratios of a struck body picked by `model`: 0 marimba, 1 vibraphone, 2 glockenspiel, 3 xylophone, 4 bell, 5 tubular bell, 6 kalimba, 7 steel drum, 8 membrane (toms, congas), 9 wood, 10 glass, 11 plate; `tone` is mallet hardness. organ is a drawbar organ, nine bars as harmonics of the 16' pitch, registration by `model`: 0 jazz, 1 full, 2 gospel, 3 ballad, 4 flute, 5 bright, 6 church, 7 combo; `tone` is the percussion (decaying third harmonic). tine is an electric piano (FM with a falling index, a short metallic partial and pickup colour), `model` 0 tine, 1 reed, 2 digital; `tone` is how hard the hammer hits. blown is a wind (harmonics plus breath ringing at the pitch, a bright chiff and a small pitch rise at the onset), `model` 0 flute, 1 clarinet, 2 pan pipe; `tone` is breath pressure. bowed is a bowed string (a jittering saw per player through a pressure-driven low-pass and four body resonances), `model` 0 violin, 1 cello, 2 section, 3 low section; `tone` is bow pressure. brass is lip-driven FM (the index follows the breath) with a scoop, a blat and bell resonances, `model` 0 trumpet, 1 trombone, 2 section, 3 muted. voice is a glottal pulse per singer with jitter and breath, for the `formant` filter, `model` 0 solo, 1 ensemble, 2 breathy, 3 low ensemble. piano is two stiff strings of ten partials per note with a soundboard, `model` 0 grand, 1 upright, 2 honky tonk, 3 felt; `tone` is hammer hardness |
| `unison` | 1..7 | 1 | stacked oscillators (pulse, saw, tri, sine), for chorus, string machines and supersaws |
| `spread` | 0..100 | 0 | detune between the outer unison oscillators, in cents |
| `sub` | 0..1 | 0 | square wave one octave below |
| `noise` | 0..1 | 0 | white noise mixed into the oscillator (snares: tone plus noise) |
| `fmRatio` | 0.5..16 | 1 | sine only: modulator frequency ratio (two-operator FM) |
| `fmAmt` | 0..10 | 0 | sine only: FM index, follows the amp envelope (bright attack, mellow tail) |
| `pw` | 0.05..0.95 | 0.5 | pulse width |
| `pwmDepth`, `pwmRate` | 0..0.5, 0..20 Hz | 0, 0.5 | pulse width LFO |
| `attack`, `decay`, `release` | seconds | 0.002, 0.2, 0.1 | linear attack, exponential decay and release (80 dB over the time) |
| `sustain` | 0..1 | 0.5 | sustain level |
| `bursts` | 0..4 | 0 | hand clap: this many 11 ms noise bursts before the envelope's tail |
| `filter` | lp, bp, hp, off, lp24, formant | lp | 12 dB state variable filter; lp24 adds a second, non-resonant stage (ladder-like 24 dB); formant is three band-passes at the formants of a vowel (choir, vox): `tone` morphs a, e, i, o, u, `wobble` moves through the vowels, `envMod` shifts the formants, `reso` narrows them |
| `cutoff` | 20..20000 Hz | 2000 | filter cutoff |
| `reso` | 0..1 | 0.2 | resonance |
| `envMod` | -6..6 | 0 | octaves of cutoff sweep by the amp envelope |
| `wobble` | 0..8 | 0 | octaves of cutoff sweep by a tempo-synced LFO (restarts with every note) |
| `wobbleSteps` | 1..64 | 4 | LFO period in rows |

### Lo-fi, mix, echo

| knob | range | default | effect |
| --- | --- | --- | --- |
| `drive` | 0..1 | 0 | overdrive after the filter (soft clipper, up to 10x gain) |
| `crush` | 0..16 | 0 | bit depth (0 = off) |
| `hold` | 1..64 | 1 | sample-and-hold in samples (1 = off) |
| `level`, `pan` | 0..1 | 0.5, 0.5 | equal-power panning |
| `echo` | 0..8 | 0 | echo repeats, rendered as extra notes (stateless) |
| `echoSteps` | 1..32 | 3 | rows between repeats |
| `echoFeedback` | 0..0.95 | 0.5 | gain per repeat |
| `echoSpread` | 0..1 | 0.6 | ping-pong width |
| `echoDamp` | 0..1 | 0.7 | cutoff factor per repeat |
