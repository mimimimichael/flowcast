// Cross-runtime determinism check in real browsers (via Playwright).
//
// Renders the same song window three ways and requires bit-identical output:
//   1. Node (reference)
//   2. the engine on the page's main thread
//   3. the AudioWorklet inside an OfflineAudioContext (the real audio path),
//      once from src/ and once from the built single-file bundle in dist/
//
// Runs in every browser engine listed in BROWSERS (default: chromium).
// WebKit is the engine behind Safari on iPhone and iPad.
//
//   npm run build && npm run test:browser
//   BROWSERS=chromium,webkit,firefox npm run test:browser

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { renderRange, sha256, firstDiff } from './helpers.js';
import { DEFAULT_PARAMS, resolveParams } from '../src/schema.ts';
import { PRESETS } from '../src/presets.ts';
import { SYNTH } from './fixtures.js';
import { SR } from '../src/constants.ts';

const playwright = createRequire(import.meta.url)('playwright');
const BROWSERS = (process.env.BROWSERS || 'chromium').split(',').map(s => s.trim()).filter(Boolean);
const PORT = 8765;
const N0 = 1_234_567_891 * 1000 + 12345;
const FRAMES = 3 * SR;
// Render every case this many times (to hunt flakes): REPEAT=20 npm run test:browser
const REPEAT = Number(process.env.REPEAT || 1);
// The worklet starts this many frames early and the pre-roll is cut off.
// WebKit sometimes skips process() for an AudioWorkletNode's first render
// quantum in an OfflineAudioContext (about 1 render in 200: the processor
// exists, but its first call comes at frame 128), so the first 128 samples
// came out silent while everything after them was bit-exact. That is the
// browser, not the engine: samples are addressed by song position, so the
// window after the pre-roll is exact either way.
const PREROLL = 1024;

const server = spawn(process.execPath, ['scripts/serve.js', String(PORT)], { stdio: 'pipe' });
await new Promise(r => server.stdout.once('data', r));

let failed = false;
const dist = existsSync('dist/flowcast-worklet.js');
if (!dist) console.log('dist/ not built, skipping bundle check (run npm run build)');

// Node is the reference: render each case once.
// The worklet gets resolved params, as createPlayer sends them.
const cases = [['default', DEFAULT_PARAMS], ['synth', resolveParams(SYNTH)], ['trance', resolveParams(PRESETS.find(p => p.name === 'trance'))]]
  .map(([name, params]) => { const ref = renderRange(params, N0, FRAMES); return { name, params, ref, want: sha256(ref.L, ref.R) }; });

try {
  for (const engine of BROWSERS) {
    const type = playwright[engine];
    if (!type) throw new Error(`unknown browser engine "${engine}"`);
    const browser = await type.launch(engine === 'chromium' ? { args: ['--autoplay-policy=no-user-gesture-required'] } : {});
    try {
      failed = (await checkBrowser(engine, browser)) || failed;
    } finally {
      await browser.close();
    }
  }
} finally {
  server.kill();
}
process.exit(failed ? 1 : 0);

async function checkBrowser(engine, browser) {
  let failed = false;
  const page = await browser.newPage();
  page.on('console', m => console.log('[page]', m.text()));
  await page.goto(`http://localhost:${PORT}/test/blank.html`);

  // Every render comes back as raw bytes (base64, so every bit survives) and
  // is hashed and compared here, so a mismatch reports the render that failed,
  // not a fresh one.
  const bytesInPage = `(L, R) => {
    const buf = new Uint8Array(L.byteLength * 2);
    buf.set(new Uint8Array(L.buffer, L.byteOffset, L.byteLength), 0);
    buf.set(new Uint8Array(R.buffer, R.byteOffset, R.byteLength), L.byteLength);
    let s = '';
    for (let i = 0; i < buf.length; i += 0x8000) s += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    return btoa(s);
  }`;
  const decode = b64 => {
    const b = Buffer.from(b64, 'base64');
    const all = new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4);
    return { L: all.slice(0, FRAMES), R: all.slice(FRAMES) };
  };

  const mainThread = async params => decode(await page.evaluate(async ({ N0, FRAMES, bytesInPage, params }) => {
    const { Engine } = await import('/src/flowcast.ts');
    const e = new Engine(params);
    const L = new Float32Array(FRAMES), R = new Float32Array(FRAMES);
    for (let i = 0; i < FRAMES; i += 128) e.render(L.subarray(i, i + 128), R.subarray(i, i + 128), N0 + i, 128);
    // biome-ignore lint/security/noGlobalEval: the helper is shipped into the page as source text
    return (0, eval)(bytesInPage)(L, R);
  }, { N0, FRAMES, bytesInPage, params }));

  const viaWorklet = async (moduleUrl, params) => {
    const r = await page.evaluate(async ({ N0, FRAMES, PREROLL, bytesInPage, moduleUrl, params }) => {
      const ctx = new OfflineAudioContext(2, PREROLL + FRAMES, 48000);
      await ctx.audioWorklet.addModule(moduleUrl);
      const node = new AudioWorkletNode(ctx, 'flowcast', {
        numberOfInputs: 0,
        outputChannelCount: [2],
        processorOptions: { params, frameOffset: N0 - PREROLL, fingerprint: false },
      });
      node.connect(ctx.destination);
      let error = null;
      node.onprocessorerror = e => { error = String(e && (e.message || e.type)); };
      const buf = await ctx.startRendering();
      // biome-ignore lint/security/noGlobalEval: the helper is shipped into the page as source text
      return { bytes: (0, eval)(bytesInPage)(buf.getChannelData(0).subarray(PREROLL), buf.getChannelData(1).subarray(PREROLL)), error };
    }, { N0, FRAMES, PREROLL, bytesInPage, moduleUrl, params });
    return { ...decode(r.bytes), error: r.error };
  };

  // Where a render starts to differ from the reference, and how: a crash
  // (processor error, silence), a late start, or different samples.
  const describe = (got, ref) => {
    const at = Math.min(...[firstDiff(got.L, ref.L), firstDiff(got.R, ref.R)].filter(i => i >= 0));
    let last = -1, count = 0;
    for (let i = 0; i < FRAMES; i++) {
      if (!Object.is(got.L[i], ref.L[i]) || !Object.is(got.R[i], ref.R[i])) { last = i; count++; }
    }
    const silent = (a, from, to) => a.subarray(from, to).every(x => x === 0);
    const tail = silent(got.L, at) && silent(got.R, at);
    const head = silent(got.L, at, last + 1) && silent(got.R, at, last + 1);
    return `first difference at sample ${at} (${(at / SR).toFixed(3)} s, block ${Math.floor(at / 128)}): got ${got.L[at]} want ${ref.L[at]}; ` +
      `${count} samples differ, the last at ${last} (block ${Math.floor(last / 128)})` +
      `${tail ? ', silent from there' : head ? ', silent where it differs' : ''}${got.error ? `, processor error: ${got.error}` : ''}`;
  };

  console.log(`== ${engine} ${browser.version()}`);
  for (let round = 1; round <= REPEAT; round++) {
    if (REPEAT > 1) console.log(`-- round ${round} of ${REPEAT}`);
    for (const { name, params, ref, want } of cases) {
      console.log(`${name}\n  node                      ${want}`);
      const results = [[`${engine} main thread`, await mainThread(params)], [`${engine} worklet (src)`, await viaWorklet('/src/worklet.ts', params)]];
      if (dist) results.push([`${engine} worklet (dist)`, await viaWorklet('/dist/flowcast-worklet.js', params)]);
      for (const [label, got] of results) {
        const hash = sha256(got.L, got.R);
        const ok = hash === want;
        failed ||= !ok;
        console.log(`  ${label.padEnd(25)} ${hash} ${ok ? 'OK' : 'MISMATCH'}`);
        if (!ok) console.log(`    ${describe(got, ref)}`);
      }
    }
  }
  return failed;
}
