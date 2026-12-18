// Determinism across JavaScript engines: run the engine inside QuickJS
// (compiled to WebAssembly), a completely independent JS implementation with
// its own Math library, and compare against V8 bit for bit.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { getQuickJS } from 'quickjs-emscripten';
import { SLOW } from './helpers.js';
import { DEFAULT_PARAMS, resolveParams } from '../src/schema.js';
import { SR } from '../src/constants.js';
import { Engine } from '../src/engine.js';
import { TORTURE, SYNTH } from './fixtures.js';

const N0 = 1_234_567_891 * 1000 + 12345;
const FRAMES = SR;

const program = `
function run(params, n0, frames) {
  const e = new Engine(params);
  const L = new Float32Array(frames), R = new Float32Array(frames);
  for (let i = 0; i < frames; i += 128) {
    const n = Math.min(128, frames - i);
    e.render(L.subarray(i, i + n), R.subarray(i, i + n), n0 + i, n);
  }
  const u = new Uint32Array(L.buffer), v = new Uint32Array(R.buffer);
  let h = 0x811c9dc5;
  for (let i = 0; i < frames; i++) {
    h = Math.imul(h ^ u[i], 0x01000193);
    h = Math.imul(h ^ v[i], 0x01000193);
  }
  return (h >>> 0).toString(16);
}`;

test('QuickJS renders bit-identical samples to V8', { ...SLOW, timeout: 300_000 }, async () => {
  const bundle = await build({
    stdin: { contents: "export { Engine } from './src/engine.js';", resolveDir: new URL('..', import.meta.url).pathname },
    bundle: true, format: 'iife', globalName: 'FC', write: false,
  });
  const run = new Function('Engine', `${program}; return run;`)(Engine);
  const qjs = await getQuickJS();
  for (const [name, params] of [['default', DEFAULT_PARAMS], ['torture', TORTURE], ['synth', resolveParams(SYNTH)]]) {
    const v8 = run(params, N0, FRAMES);
    const vm = qjs.newContext();
    vm.runtime.setMemoryLimit(512 * 1024 * 1024);
    const code = `${bundle.outputFiles[0].text}; const Engine = FC.Engine; ${program};
      run(${JSON.stringify(params)}, ${N0}, ${FRAMES});`;
    const r = vm.evalCode(code);
    if (r.error) {
      const err = vm.dump(r.error);
      r.error.dispose();
      vm.dispose();
      throw new Error(JSON.stringify(err));
    }
    const got = vm.dump(r.value);
    r.value.dispose();
    vm.dispose();
    assert.match(got, /^[0-9a-f]+$/);
    assert.equal(got, v8, name);
  }
});
