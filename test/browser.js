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
import { renderRange, sha256 } from './helpers.js';
import { DEFAULT_PARAMS, resolveParams } from '../src/schema.ts';
import { PRESETS } from '../src/presets.ts';
import { SYNTH } from './fixtures.js';
import { SR } from '../src/constants.ts';

const playwright = createRequire(import.meta.url)('playwright');
const BROWSERS = (process.env.BROWSERS || 'chromium').split(',').map(s => s.trim()).filter(Boolean);
const PORT = 8765;
const N0 = 1_234_567_891 * 1000 + 12345;
const FRAMES = 3 * SR;

const server = spawn(process.execPath, ['scripts/serve.js', String(PORT)], { stdio: 'pipe' });
await new Promise(r => server.stdout.once('data', r));

let failed = false;
const dist = existsSync('dist/flowcast-worklet.js');
if (!dist) console.log('dist/ not built, skipping bundle check (run npm run build)');

// Node is the reference: render each case once.
// The worklet gets resolved params, as createPlayer sends them.
const cases = [['default', DEFAULT_PARAMS], ['synth', resolveParams(SYNTH)], ['trance', resolveParams(PRESETS.find(p => p.name === 'trance'))]]
  .map(([name, params]) => { const ref = renderRange(params, N0, FRAMES); return { name, params, want: sha256(ref.L, ref.R) }; });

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

  const hashInPage = `async (L, R) => {
    const buf = new Uint8Array(L.byteLength * 2);
    buf.set(new Uint8Array(L.buffer, L.byteOffset, L.byteLength), 0);
    buf.set(new Uint8Array(R.buffer, R.byteOffset, R.byteLength), L.byteLength);
    const d = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, '0')).join('');
  }`;

  const mainThread = params => page.evaluate(async ({ N0, FRAMES, hashInPage, params }) => {
    const { Engine } = await import('/src/flowcast.ts');
    const e = new Engine(params);
    const L = new Float32Array(FRAMES), R = new Float32Array(FRAMES);
    for (let i = 0; i < FRAMES; i += 128) e.render(L.subarray(i, i + 128), R.subarray(i, i + 128), N0 + i, 128);
    // biome-ignore lint/security/noGlobalEval: the hash helper is shipped into the page as source text
    return (0, eval)(hashInPage)(L, R);
  }, { N0, FRAMES, hashInPage, params });

  const viaWorklet = (moduleUrl, params) => page.evaluate(async ({ N0, FRAMES, hashInPage, moduleUrl, params }) => {
    const ctx = new OfflineAudioContext(2, FRAMES, 48000);
    await ctx.audioWorklet.addModule(moduleUrl);
    const node = new AudioWorkletNode(ctx, 'flowcast', {
      numberOfInputs: 0,
      outputChannelCount: [2],
      processorOptions: { params, frameOffset: N0, fingerprint: false },
    });
    node.connect(ctx.destination);
    const buf = await ctx.startRendering();
    // biome-ignore lint/security/noGlobalEval: the hash helper is shipped into the page as source text
    return (0, eval)(hashInPage)(buf.getChannelData(0), buf.getChannelData(1));
  }, { N0, FRAMES, hashInPage, moduleUrl, params });

  console.log(`== ${engine} ${browser.version()}`);
  for (const { name, params, want } of cases) {
    console.log(`${name}\n  node                      ${want}`);
    const results = [[`${engine} main thread`, await mainThread(params)], [`${engine} worklet (src)`, await viaWorklet('/src/worklet.ts', params)]];
    if (dist) results.push([`${engine} worklet (dist)`, await viaWorklet('/dist/flowcast-worklet.js', params)]);
    for (const [label, got] of results) {
      const ok = got === want;
      failed ||= !ok;
      console.log(`  ${label.padEnd(25)} ${got} ${ok ? 'OK' : 'MISMATCH'}`);
    }
  }
  return failed;
}
