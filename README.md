# flowcast

Procedural electronic music, generated live in the listener's browser and
synced to the wall clock like a radio station: everyone who tunes in at the
same moment hears the same thing, bit for bit. No samples, no streaming, no
server-side audio. The whole player is a few kilobytes.

The design goal is an old-school sound engine in the spirit of the C64 SID and
the Amiga: a small set of voices with lots of knobs, where every knob has a
deterministic effect. Moods and styles are just presets on top.

> Status: **playground**. Synthesis, determinism and radio sync work. The
> composition layer is a tracker with generated patterns, song form,
> euclidean rhythms, arpeggios, portamento and vibrato; every setting fits in
> a short shareable string. Six presets, a Shuffle button, and size and CPU
> readouts in the demo.

## Try it

Live demo: https://mimimimichael.github.io/flowcast/ (docs: https://mimimimichael.github.io/flowcast/docs/)

Locally:

```sh
npm install
npm run serve        # http://localhost:8080/demo/
```

Open the demo in two browsers (or on two machines) and press *Tune in*. The
fingerprint panel shows a checksum for every second of audio; matching
checksums mean bit-identical output.

Render what the station is playing right now to a WAV file:

```sh
npm run render -- now.wav 60
```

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
[docs/KNOBS.md](docs/KNOBS.md).

## How it works

See [docs/ENGINE.md](docs/ENGINE.md). In short:

- **Tracker structure.** Themes, sections, an AABA-style form, and per-channel
  patterns generated from hashes. Patterns repeat and transpose with the
  chords; `variation` decides how much they change on each repeat.

- **Stateless score.** Every musical decision is a hash of
  `(seed, channel, position)`, so any moment of the song can be computed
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
| `npm test` | unit and determinism tests, including a cross-engine check in QuickJS |
| `npm run test:browser` | Node vs. Chromium main thread vs. Chromium AudioWorklet, bit-exact |
| `npm run test:live` | two browser instances tune in to the demo and compare fingerprints |
| `npm run build` | minified single-file bundle in `dist/`, with a size report |
| `npm run serve` | dev server with a `/time` endpoint |
| `npm run render` | offline render to WAV (optionally of a parameter string) |
| `npm run site` | assemble the GitHub Pages site in `_site/` (after `build`) |

Browser tests need Playwright with Chromium available.

## Size budget

Hard limit: everything must fit on a 3.5" HD floppy (1,474,560 bytes).
Smaller is better. `npm run build` reports the current size.
