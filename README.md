# flowcast

Procedural electronic music, generated live in the listener's browser and
synced to the wall clock like a radio station: everyone who tunes in at the
same moment hears the same thing, bit for bit. No samples, no streaming, no
server-side audio. The whole player is a few kilobytes.

The design goal is an old-school sound engine in the spirit of the C64 SID and
the Amiga: a small set of voices with lots of knobs, where every knob has a
deterministic effect. Patches, kits and genres are just presets on top.

> Status: **playground**. Synthesis, determinism and radio sync work. The
> composition layer is a tracker with generated patterns, song form,
> euclidean rhythms and fixed rhythm grids, arpeggios, portamento and
> vibrato; every setting fits in a short shareable string. 32 genres from
> deep house to jungle to C64, 21 kits and 82 patches modeled on
> classic drum machines and synths, plus patches generated from a number. A
> select button (the Artist picks a station from genre, mood and energy and
> auditions its drafts), and size and CPU readouts in the demo. Songs arrange
> themselves into grooves, breakdowns, build-ups and drops, and the kick can
> pump the rest of the mix through a sidechain. Melodies are built from
> motifs with a recurring hook, and drums groove with accents, ghost notes
> and micro-timing. Harmony comes from a curated library of progressions
> (house, deep, trance, jazz, retro, ...) with chord scales, voice leading,
> slash chords and pedal points (a progression that leaves the station's scale plays in the nearest scale of its mode that it fits, so a dorian station does not flip its sixth on every borrowed chord); lead phrases come from a melody library and
> avoid parallels with the bass; drums and bass lines come from a groove
> library per style. A studio mix balances the roles, adds a deterministic
> reverb, stereo width, drum transients and per-note analog tolerance.

## Try it

Live demo: https://mimimimichael.github.io/flowcast/ (docs: https://mimimimichael.github.io/flowcast/docs/)

Locally:

```sh
npm install
npm run serve        # http://localhost:8080/demo/
```

Open the demo in two browsers (or on two machines) and press *Play*. The
fingerprint panel (under *expert*) shows a checksum for every second of
audio; matching checksums mean bit-identical output.

The main view is built around the Artist: the display leads with the genre
(the arrows step through the styles, a tap opens the picker: one column per
genre family, each style with its tempo and a line on how it sounds; *in style*
and *in family* roll a new station inside either),
then says what the Artist plays now, what comes next and when the next track starts; below sit the station
(seed, home key and tempo), how much the Artist moves (steady, live,
restless), the kit (a new kit for the genre, leaned by era, warmth and
grit), the mix, and one strip per part with its sound, a pin that keeps it
and a *next* key for the next sound that fits. Every other knob, the sequencer
and the engine readout live in the *expert* drawer.
Under the display, the arrangement view draws the Artist's plan: one lane
per part, sections, tracks, levels and new sounds, a third behind and two
thirds ahead of the playhead. The *live* key and the scrub rail (or a drag
on the plan) look up to an hour back or ahead; only the view moves, the
sound stays on the clock.

The demo is styled as an 80s hi-fi unit (brushed graphite and polished chrome,
smoked glass, blue-green dot-matrix displays, linear faders) and is tuned for
iPad in portrait and landscape. Tap a display to pick a genre, kit or
instrument. It is also a home screen app: on iPad or iPhone open
the live demo in Safari, tap Share, then *Add to Home Screen*. It starts
full screen, resumes the last station you played and works offline once
loaded (a service worker keeps the last build; see `demo/sw.js`). The display shows the running version (commit and date); when a new deploy arrives while the app is open, a "New version available" button offers a reload.

Render what the station is playing right now to a WAV file:

```sh
npm run render -- now.wav 60
```

## Embed it

One script tag and one element put a station on any page, with play/stop,
mute and volume. The engine is fetched only when the listener is about to
press play.

```html
<script src="https://mimimimichael.github.io/flowcast/embed.js" async></script>
<flowcast-player genre="deep house"></flowcast-player>
```

Stations by genre, seed, kit, shuffle number or share string, an ES module
with `mount()`, your own controls, theming and events:
[docs/EMBED.md](docs/EMBED.md). Examples: https://mimimimichael.github.io/flowcast/embed/

## Use it

```js
import { createPlayer, encodeParams } from './dist/flowcast.js';

const player = createPlayer({
  params: { seed: 'night shift', bpm: 118, scale: 'dorian' }, // or a string from encodeParams
  timeUrl: '/time', // optional: endpoint returning server epoch ms
});
button.onclick = () => player.start(); // needs a user gesture
```

Params left out take the station defaults. All knobs:
[docs/KNOBS.md](docs/KNOBS.md). Kits, patches and genres:
[docs/SOUNDS.md](docs/SOUNDS.md).

```js
import { PRESETS, setKit, setPatch } from './dist/flowcast.js';

const jungle = PRESETS.find(p => p.name === 'jungle');
let station = setKit(jungle, 'sid chip');      // same groove, C64 patches
station = setPatch(station, 5, 'reese bass');   // mix and match per part
station = setPatch(station, 6, 'gen', { patchSeed: 1234 }); // a generated patch
player.setParams(station);
```

## How it works

See [docs/ENGINE.md](docs/ENGINE.md). Names and concepts (the Artist that
plays the Machine, parts, patches, arcs, tracks):
[docs/CONCEPTS.md](https://github.com/mimimimichael/flowcast/blob/main/docs/CONCEPTS.md).
In short:

- **Artist and Machine.** The Machine turns knobs and notes into samples. The
  Artist, also part of the software, plays it: it plans tracks and arcs,
  arranges, composes and performs, and every decision it makes is a pure
  function of the seed and a position on the bar grid.
- **Tracker structure.** Themes, sections, an AABA-style form, and per-part
  patterns generated from hashes. Patterns repeat and transpose with the
  chords; `variation` decides how much they change on each repeat.

- **Patches.** A patch is a set of sound knobs; a kit is one patch per
  role; a genre is a kit plus palettes for harmony and grooves. Patches only
  fill in knob values, so the voices stay as simple and deterministic as before.
- **Stateless score.** Every musical decision is a hash of
  `(seed, part, position)`, so any moment of the song can be computed
  directly, without replaying from the start.
- **Self-contained voices.** Each note is rendered by its own voice (oscillator,
  envelopes, filter) whose output depends only on its spec and its age. A
  listener who tunes in mid-note rebuilds that voice by fast-forwarding it.
- **Deterministic math.** JavaScript's `Math.sin`, `Math.exp`, `Math.pow` etc.
  differ between engines. The audio path uses only `+ - * /`, `Math.sqrt` and
  integer ops, with its own polynomial `sin`/`tan`/`exp2`.
- **Fixed sample rate.** The engine always renders at 48 kHz; the browser
  resamples to the device.
- **Radio sync.** Song position = samples since a fixed epoch, derived from
  the wall clock (optionally corrected against a time server) and the audio
  output timestamp.

## Scripts

| command | what it does |
| --- | --- |
| `npm test` | fast unit and determinism tests (about 15 s); skips the slow render checks |
| `npm run test:full` | every test, including the QuickJS cross-engine check and per-preset renders (CI runs this) |
| `npm run lint` | Biome lint (lint only, no formatter) |
| `npm run typecheck` | TypeScript, strict, no emit (Node runs `src/*.ts` directly, esbuild bundles it) |
| `npm run test:browser` | Node vs. browser main thread vs. AudioWorklet, bit-exact; `BROWSERS=chromium,webkit,firefox` picks the engines (CI runs all three) |
| `npm run test:live` | two browser instances tune in to the demo and compare fingerprints |
| `npm run test:embed` | the `<flowcast-player>` embed in Chromium: lazy loading, playback, controls, teardown |
| `npm run build` | minified bundles in `dist/` (engine and embed), with a size report; fails over the gzip budget |
| `npm run serve` | dev server with a `/time` endpoint |
| `npm run render` | offline render to WAV (optionally of a parameter string) |
| `npm run bench` | CPU benchmark: realtime factor per preset; `-- --base ../other-checkout` compares (CI fails on a +10 % regression) |
| `npm run site` | assemble the GitHub Pages site in `_site/` (after `build`) |
| `npm run docs:sounds` | regenerate docs/SOUNDS.md from the library |
| `node scripts/icons.js` | render the app icons in `demo/icons/` from `icon.svg` |

Browser tests need Playwright with Chromium available.

## Size budget

Hard limit: everything must fit on a 3.5" HD floppy (1,474,560 bytes).
Smaller is better. `npm run build` reports the current size.
