# Concepts and vocabulary

One word per thing. This file is the reference for names in code, docs and
the demo; when they disagree, this file wins and the others get fixed.

## Artist, Machine, Operator, Listener

flowcast is built from two parts that talk through knobs and notes:

- **The Machine** turns knob values and notes into samples: voices, filters,
  the studio mix, the bus, the reverb, the clock. It knows nothing about
  music over time. Same input, same output, bit for bit.
- **The Artist** is the part of the software that plays the Machine, the way
  a musician sits in front of a synth. It sees the whole stream at once and
  decides what to play and which knobs to turn, when. Every decision the
  stream makes belongs to the Artist.

Two kinds of people stand outside:

- **The Operator** sets up the station (preset, seed, knobs) and the Artist
  knobs, which say how much the Artist intervenes. The Operator does not
  play; the Artist does.
- **The Listener** tunes in at any moment and hears exactly what every other
  Listener hears.

### The Artist's rule

A human musician reacts to what just happened. The Artist may not, because
a late joiner never heard it. In return it knows the future. So:

> Every Artist decision is a pure function of (seed, knobs, the index of a
> grid line). It may read decisions on coarser grids, and decisions on its
> own grid at other indices, past or future, as long as there is no cycle.
> It never reads audio or state.

- **Decisions live on grid lines**: set, track, arc, section, phrase, bar,
  row. An *intervention* is a decision that overrides the default on a grid
  line (a part sitting out a phrase, a key change on a track).
- **Top-down only.** A phrase may ask whether a drop is coming; a track may
  not ask how the last phrase sounded.
- **Planning backwards is allowed.** The Artist may choose a build-up from
  the drop it leads into.
- **Taste by audition.** The Artist may draw N seeded candidates and keep
  the best by a cost computed from the score (the conductor does this with 8
  arc plans). Audio-based measurements stay offline (the Ear) and reach the
  stream only as baked data, such as the fit table. The one exception is
  selection, which runs once before a station exists: it may render a bar
  of a draft to audition it, measured with basic arithmetic only, and its
  result is plain params.
- **Cheap to recompute.** A late joiner recomputes every decision that
  touches its first second, so decisions are cached per grid index and
  anything with history needs a closed form or a bounded lookback.

### Faculties of the Artist

| Faculty | Horizon | Decides | Code today | Knobs |
| --- | --- | --- | --- | --- |
| **Curator** | station | genre, kit, scale, tempo, which patches fit together; assembles a kit part by part from the genre's brief; selects a station from start parameters (genre, mood, energy) by auditioning drafts | `artist/selection.ts`, `artist/curator.ts`, `shuffle.ts`, `presets.ts`, `match.ts`, `fit.ts`, `traits.ts`, `descriptors.ts`, `variants.ts` | `seed`, preset, `kit`, `patch` |
| **Planner** | set, track | tracks of two arcs; key, tempo and patch swaps per track; the change budget | `artist/planner.ts` (`trackKey`, `phraseMove`; the tempo map in `score.ts`) | `plan`, `tempoDrift`, `swapRate` |
| **Conductor** | arc | the arc plan: where breakdown and drops sit, which parts join in which order, key lift | `artist/conductor.ts` (`arcPlanOf`, `soundAt`) | `conduct` |
| **Arranger** | section | section kinds, energy, build-up devices | `artist/arranger.ts` (`kind`, `arrangement`, `presentIn`); build-up sounds in `score.ts` | `arrange`, `sectionBars` |
| **Composer** | theme | progression, chord scales, voicings, melody, cells and hook, grooves | `harmony.ts`, `melody.ts`, `grooves.ts`, `score.ts` | `composer`, `harmony`, `groove`, `motif`, `feel`, `evolve`, `form`, `patternBars` |
| **Performer** | phrase, bar | turnarounds, mute jams, mutations, the foreground part, wandering macros, filter rides and delay throws | `artist/performer.ts` (`wander`, `macrosAt`, `rideAt`, `thrown`, `jamMuted`, `shiftOf`, `thinned`, `foreground`) | `drift`, `driftRate`, `phrase`, `variation` |
| **Ear** (offline) | corpus | how produced and how balanced the stream is, what every patch does; never runs in the stream | `scripts/critic.js`, `scripts/fit.js`, `scripts/ear.js` | none |

The faculties live in `src/artist/`, one module per faculty, wired by
`createArtist` in `src/artist/index.ts`. The score builds one Artist per
station and asks it for every decision; the `Artist` interface in
`src/artist/shared.ts` lists them. The Composer still lives in `score.ts`
and the theory modules; the Curator works on params before the score
exists (`artist/selection.ts` and `artist/curator.ts`, called by `shuffle.ts`).

### Units of the Machine

| Unit | Does | Code | Knobs |
| --- | --- | --- | --- |
| **Voice** | one sounding note: generator, envelope, filter, effects | `voice.ts` | the part's sound knobs |
| **Studio** | role trims, reverb, width, analog tolerance, mastering | `engine.ts`, `reverb.ts`, `bus.ts` | `mix`, `space`, `polish`, `master`, `duck` |
| **Transport** | clock sync, render-ahead, crossfades, tuning in | `clock.ts`, `flowcast.ts`, `worklet.ts`, `session.ts` | `timeUrl`, `stream` |

### Artist knobs and Artist profiles

The **Artist knobs** set how much the Artist intervenes: `arrange`,
`conduct`, `plan`, `drift`, `driftRate`, `swapRate`, `tempoDrift`,
`phrase`, `variation`.

An **Artist profile** is a named preset of the Artist knobs (for example
restrained, live, wild), stored apart from presets and genres: a genre says
what is played, a profile how it is played. Any genre combines with any
profile. Profiles are append-only, like presets, because a share string
refers to them by index. (Planned for the schema. Until then the demo
offers three, steady, live and restless, that only set `drift`,
`driftRate`, `swapRate` and `tempoDrift`; the share string stores those
knobs, not a profile.)

## Glossary

### Time, fine to coarse

| Term | Meaning |
| --- | --- |
| **sample** | one frame at 48 kHz; song position `n` counts samples since the station epoch |
| **tick** | a fraction of a row, the clock for arpeggios (`ticks` per row) |
| **row** | a 16th note, the tracker's unit. A row's index is called `step` in code (`events(step)`); in prose it is a row |
| **beat** | four rows |
| **bar** | 16 rows |
| **pattern** | `patternBars` bars of rows for one part, named by a letter (A, B, ...) |
| **slot** | the place of a pattern in a section; `form` assigns letters to slots |
| **phrase** | 8 bars on the absolute bar grid; the Performer's unit and the only place changes land |
| **section** | `sectionBars` bars of one kind: groove, breakdown or drop. A **build-up** is the tail of the section before a drop, not a section of its own |
| **theme** | material, not a time span: a progression with its patterns and hook. Changes every `evolve` sections, or once per track with the Planner |
| **arc** | at least 64 bars, groove to breakdown to drop; the Conductor's unit |
| **track** | two arcs with one theme, key, tempo and set of patches; the Planner's unit, like a record in a DJ set |
| **set** | the endless sequence of tracks |

### Material

| Term | Meaning |
| --- | --- |
| **progression** | chords as roman numerals |
| **palette** | a named group of progressions, grooves or melodies (`harmony`, `groove`). Replaces the loose use of "style" |
| **chord scale** | the scale a line moves on under one chord |
| **voicing** | the notes of a chord as pads and stabs play it |
| **line** | the notes one part plays across a pattern |
| **cell** | a motif unit: half a pattern, at most a bar |
| **hook** | pattern A's cell. Every letter of a theme answers it; a new theme keeps its rhythm or its pitches; a breakdown quotes it and a drop plays it |
| **groove** | a one-bar drum or bass line from the groove library; the `groove` knob picks its palette |
| **feel** | accents, ghost notes and micro-timing (the `feel` knob) |
| **turnaround** | the varied 4th and 8th bar of a phrase |
| **riser**, **roll** | build-up devices |
| **ride** | a planned move of one part's filter over a phrase or a breakdown |
| **throw** | the last backbeat of a phrase sent into the delay and the reverb |

### The band

| Term | Meaning |
| --- | --- |
| **part** | one musician in the band: a role, a patch and its line. The word for docs, the demo and the Artist |
| **channel** | the params slot that holds a part (index 0..7); only in the schema, `params.channels` and share strings |
| **role** | what a part plays: kick, snare, hat, ohat, clap, perc, bass, lead, arp, pad |
| **core parts** | kick and bass |
| **foreground part** | the one part that leads a section |
| **voice** | one sounding note inside the Machine; never a part |

### Sound

| Term | Meaning |
| --- | --- |
| **patch** | a named set of sound knobs. The only word for it: not instrument, not sound |
| **kit** | one patch per role |
| **reference kit** | one of the hand-made, named kits (`KITS`); the `kit` knob picks one |
| **traits** | what a patch is, written by hand in `src/traits.ts`: lineage, era, character, texture, the genre families it suits, the jobs it can do |
| **lineage** | the family of machines or instruments a patch comes from (analog box, chip, FM, tonewheel, acoustic, ...); the strongest glue in a kit |
| **descriptors** | what a patch does, measured offline by the Ear: one note's attack, length, brightness (centroid), punch, noise and, for drums, pitch (`src/descriptors.ts`), and how it sits in each role (`src/fit.ts`: level, activity, low and high share) |
| **start parameters** | what the Artist selects a station from: genre, mood (dark to bright) and energy (calm to driving); the rest follows from them (`artist/selection.ts`) |
| **audition** | the Artist trying a draft before it keeps it: a composition read from the score, a kit rendered for one bar against the genre's own kit |
| **brief** | what a genre wants its kit to feel like, derived from its reference kit (lineage, era, character, texture, family); the Curator assembles a kit from it |
| **variant** | a drum patch with a small, named, deterministic offset on its sound knobs: short, long, soft, hard, or tuned to the key (`src/variants.ts`); written as the part's own knobs, measured by the Ear |
| **pin** | an Operator's choice of one part's patch that the Curator keeps (planned) |
| **genre** | a preset made of a kit plus a style of composition |
| **preset** | a numbered, append-only set of knob values: 6 classics and 32 genres |
| **station** | a full setting: seed, preset and changed knobs; what a share string encodes |
| **stream** | what a station plays over time, as the Listener hears it |
| **render-ahead** | the worker rendering chunks ahead of the playhead (not "stream") |
| **swap** | a part changing its patch |

### Controls

| Term | Meaning |
| --- | --- |
| **knob** | one quantized parameter in the schema; `params` is the object that holds them |
| **macro** | one of four per-part knobs on top of a patch: Tone, Motion, Grit, Space (code: `bright`, `motion`, `grit`, `wet`) |
| **Artist knobs** | see above |

### Energy and tension

- **tension** is a target: the curve the Conductor and Planner aim for.
- **energy** is a result: the value (0..1) a section gets, which scales
  filters and accents.

Plans have tension, sections have energy.

### Retired and narrowed words

| Word | Use instead |
| --- | --- |
| instrument, sound (for a patch) | **patch** |
| channel (in prose) | **part** |
| step (as a duration) | **row** |
| plan (for the Conductor's result) | **arc plan**; "the planner" and `plan` mean the Planner only |
| drift (anything but the drift field) | **tempo walk** (`tempoDrift`), **analog tolerance** (per-note pitch and phase drift in the studio mix), **clock skew** (clock sync) |
| style (for a library) | **palette**; **genre** for presets |
| arrangement (for the whole structure) | **arrangement** means section kinds only |
| stream (for the worker's chunks) | **render-ahead** |

## Renamed knobs

Share strings store knobs by position, so they never saw the old names.
`resolveParams` still accepts the old names in a params object: a number
under `groove` is the feel, and `beat` is the groove palette.

| Old | New |
| --- | --- |
| knob `groove` (0..1) | `feel` |
| knob `beat` | `groove` |
| `planOf(arc)` | `arcPlanOf(arc)` |
