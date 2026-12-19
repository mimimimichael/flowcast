# Embed

Put a flowcast station on any web page with one script tag and one element.
Every visitor who presses play hears the same music at the same moment, like
a radio. The player is a custom element, `<flowcast-player>`, with play/stop,
mute and volume controls; it works with any framework or none.

```html
<script src="https://mimimimichael.github.io/flowcast/embed.js" async></script>

<flowcast-player genre="deep house"></flowcast-player>
```

Live examples: [embed demo](https://mimimimichael.github.io/flowcast/embed/).

## Files

| file | size (brotli) | what |
| --- | --- | --- |
| `embed.js` | ~3 KB | the element, as a classic script. Also defines `window.flowcast.mount`. |
| `embed.esm.js` | ~3 KB | the same as an ES module, exporting `mount` and `FlowcastPlayer`. |
| `flowcast.js` | ~20 KB | the engine. Loaded by the embed on demand from **the same directory**. |

`npm run build` writes all three to `dist/`. To self-host, copy them to one
directory on your server. Hosting them on another origin works too, as long
as that origin sends CORS headers (GitHub Pages does), because the engine is
loaded with a dynamic `import()`.

## Loading and autoplay

Browsers only allow audio after a user gesture, so nothing plays until the
listener presses play. Until then the page only carries the small embed
script: the engine is fetched when the pointer moves over the player, when it
gets keyboard focus or on the first touch, so it is usually ready by the time
of the click. On click the audio context is created right away inside the
gesture, so playback also starts reliably when the engine still has to load.
Set `loading="eager"` to fetch the engine as soon as the element is on the
page.

On iPhone the player claims the media playback audio session, so it plays
with the ring/silent switch on silent.

## Choosing the music

Pick one source; if several are set, the first in this list wins:

| attribute | example | what |
| --- | --- | --- |
| `station` | `station="AgMABQ"` | a parameter string from the demo's Share box (or `encodeParams`) |
| `genre` | `genre="jungle"` | a preset by name: any genre or preset from [Sounds](SOUNDS.md) |
| `shuffle` | `shuffle="1234"` | the station the Artist selects from that number (the demo's select button); with `genre`, a station in that genre |
| (none) | | the default station |

Then optionally:

| attribute | example | what |
| --- | --- | --- |
| `seed` | `seed="my site"` | another seed: same genre and patches, different song |
| `kit` | `kit="sid chip"` | swap the patches for another kit |

Changing any of these while playing switches the music live, and the result
is exactly what a fresh listener hears. In JavaScript, setting
`el.params = {...}` (a params object as in [Knobs](KNOBS.md)) overrides all
of the above; call `el.refresh()` after changing it while playing.

## Other attributes

| attribute | default | what |
| --- | --- | --- |
| `volume` | `0.8` | 0 to 1 |
| `muted` | off | boolean; muted players keep playing in sync |
| `label` | genre name | text shown next to the play button |
| `ui` | | `none` hides the controls; drive the player from your own UI |
| `loading` | | `eager` fetches the engine immediately |
| `engine` | `flowcast.js` next to the embed script | URL of the engine bundle |
| `time-url` | | endpoint returning server epoch milliseconds, for tighter sync between listeners |

## JavaScript

```js
import { mount } from 'https://mimimimichael.github.io/flowcast/embed.esm.js';

const el = mount('#radio', { genre: 'synthwave', volume: 0.5, ui: 'none' });
myButton.onclick = () => el.toggle(); // play() must run inside a user gesture
```

With the classic script, the same function is `window.flowcast.mount`. Option
names are the attribute names in camelCase (`timeUrl`), plus `params` and
`exclusive`.

| member | what |
| --- | --- |
| `play()` | start; returns a promise that settles when audio runs. Call from a user gesture. |
| `stop()` | stop and release the audio context. Playing again rejoins the live station. |
| `toggle()` | play or stop |
| `refresh()` | re-read the music attributes and `params` and switch live |
| `preload()` | fetch the engine now |
| `destroy()` | stop and remove the element |
| `state` | `"idle"`, `"loading"` or `"playing"` |
| `volume`, `muted` | read/write, mirror the attributes |
| `params` | params object that overrides the music attributes |
| `exclusive` | default `true`: starting this player stops the others on the page |
| `player` | the engine's player while playing (`createPlayer` in the main API) |

Events, dispatched on the element: `play`, `stop`, `volumechange`, and
`error` (with `event.detail.error`), e.g. for an unknown genre or a failed
engine download.

Removing the element from the page stops it and frees the audio context, so
it is safe to use in single-page apps and framework components.

## Styling

The controls live in a shadow root, so page styles don't leak in. Theme them
with CSS custom properties, or style the parts directly:

```css
flowcast-player {
  --flowcast-bg: #fff;
  --flowcast-fg: #222;
  --flowcast-accent: #e0457b;
  --flowcast-radius: 6px;
}
flowcast-player::part(label) { font-weight: 600; }
```

Parts: `root`, `play`, `label`, `mute`, `volume`.
