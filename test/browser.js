// Cross-runtime determinism check in a real browser (Chromium via Playwright).
//
// Renders the same song window three ways and requires bit-identical output:
//   1. Node (reference)
//   2. the engine on the page's main thread
//   3. the AudioWorklet inside an OfflineAudioContext (the real audio path),
//      once from src/ and once from the built single-file bundle in dist/
//
//   npm run build && npm run test:browser

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { renderRange, sha256 } from './helpers.js';
import { DEFAULT_PARAMS, resolveParams } from '../src/schema.js';
import { PRESETS } from '../src/presets.js';
import { SYNTH } from './fixtures.js';
import { SR } from '../src/constants.js';

const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 8765;
const N0 = 1_234_567_891 * 1000 + 12345;
const FRAMES = 3 * SR;

const server = spawn(process.execPath, ['scripts/serve.js', String(PORT)], { stdio: 'pipe' });
await new Promise(r => server.stdout.once('data', r));

let failed = false;
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
try {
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
    const { Engine } = await import('/src/flowcast.js');
    const e = new Engine(params);
    const L = new Float32Array(FRAMES), R = new Float32Array(FRAMES);
    for (let i = 0; i < FRAMES; i += 128) e.render(L.subarray(i, i + 128), R.subarray(i, i + 128), N0 + i, 128);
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
    return (0, eval)(hashInPage)(buf.getChannelData(0), buf.getChannelData(1));
  }, { N0, FRAMES, hashInPage, moduleUrl, params });

  // The worklet gets resolved params, as createPlayer sends them.
  const cases = [['default', DEFAULT_PARAMS], ['synth', resolveParams(SYNTH)], ['trance', resolveParams(PRESETS.find(p => p.name === 'trance'))]];
  const dist = existsSync('dist/flowcast-worklet.js');
  if (!dist) console.log('dist/ not built, skipping bundle check (run npm run build)');
  for (const [name, params] of cases) {
    const ref = renderRange(params, N0, FRAMES);
    const want = sha256(ref.L, ref.R);
    console.log(`${name}\n  node                      ${want}`);
    const results = [['chromium main thread', await mainThread(params)], ['chromium worklet (src)', await viaWorklet('/src/worklet.js', params)]];
    if (dist) results.push(['chromium worklet (dist)', await viaWorklet('/dist/flowcast-worklet.js', params)]);
    for (const [label, got] of results) {
      const ok = got === want;
      failed ||= !ok;
      console.log(`  ${label.padEnd(25)} ${got} ${ok ? 'OK' : 'MISMATCH'}`);
    }
  }
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
