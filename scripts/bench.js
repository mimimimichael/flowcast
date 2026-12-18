// CPU benchmark: how many times faster than realtime each preset renders.
//
//   node scripts/bench.js                     report every preset
//   node scripts/bench.js --seconds 5         shorter renders (default 10)
//   node scripts/bench.js --json bench.json   also write the numbers as JSON
//   node scripts/bench.js --base ../main      compare against another checkout
//
// Each side is the engine as it ships: src/ bundled by esbuild (what the
// browser runs), not the sources Node would load, so a .js base and a .ts
// head compare like for like.
//
// With --base, both engines render every preset in alternating rounds on the
// same machine (the fastest of the rounds counts), so runner speed cancels
// out. The run fails when the total render time is more than --budget
// percent slower than the base (default 10), or any single preset more than
// twice that. A preset over its budget is measured again (CONFIRM more
// alternating rounds, fastest counts) before it fails the run: on a shared CI
// runner one round of one preset can be off by 25 % either way. The confirming
// rounds run each side in a fresh Node process: with both engines loaded in
// one process, where V8 happens to place one side's compiled code can make
// a preset 20 to 80 % slower that is as fast as the base on its own.

import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i < 0 ? dflt : args[i + 1]; };
const SECONDS = Number(opt('--seconds', 10));
const ROUNDS = Number(opt('--rounds', 3));
const BUDGET = Number(opt('--budget', 10));
const JSON_OUT = opt('--json', null);
const BASE = opt('--base', null);
const CONFIRM = 6;
const ONE = opt('--one', null); // internal: time one preset of one checkout (--dir) in this process

const tmp = mkdtempSync(join(tmpdir(), 'flowcast-bench-'));
let bundles = 0;
async function load(dir) {
  // extensionless imports: a base checkout may predate the .ts sources
  const out = join(tmp, `engine-${bundles++}.mjs`);
  await build({
    stdin: {
      contents: `export { Engine } from './src/engine';\nexport { SR, EPOCH_MS } from './src/constants';\n`
        + `export { PRESETS } from './src/presets';\nexport { resolveParams } from './src/schema';\n`,
      resolveDir: resolve(dir),
    },
    bundle: true, format: 'esm', target: 'es2020', outfile: out, logLevel: 'error',
  });
  return import(pathToFileURL(out).href);
}

// One fixed moment, so every run renders the same music. The conductor is
// off (conduct 0): its patch swaps draw from the whole sound pool, so any
// new or refitted patch would change which sounds a preset plays here and
// the comparison would measure that draw instead of the engine. With it off
// every part plays its home patch and the whole band is in.
const AT = Date.parse('2026-06-01T12:00:00Z');

function time(lib, preset) {
  const { Engine, SR, EPOCH_MS, resolveParams } = lib;
  const n0 = Math.round((AT - EPOCH_MS) * SR / 1000), frames = SECONDS * SR;
  const L = new Float32Array(128), R = new Float32Array(128);
  const engine = new Engine(resolveParams({ ...preset, conduct: 0 }));
  const t = performance.now();
  for (let i = 0; i < frames; i += 128) engine.render(L, R, n0 + i, 128);
  return performance.now() - t;
}

const root = resolve(new URL('..', import.meta.url).pathname);
if (ONE) {
  const lib = await load(opt('--dir', root));
  const preset = lib.PRESETS.find(q => q.name === ONE);
  let ms = Infinity;
  for (let r = 0; r < ROUNDS; r++) ms = Math.min(ms, time(lib, preset));
  console.log(ms);
  process.exit(0);
}
// one preset of one checkout, timed in a fresh process
const fresh = (dir, name) => Number(execFileSync(process.execPath,
  [new URL(import.meta.url).pathname, '--one', name, '--dir', dir, '--seconds', String(SECONDS), '--rounds', '2'], { encoding: 'utf8' }).trim());
const head = await load(root);
const base = BASE ? await load(BASE) : null;
const libs = base ? [['head', head], ['base', base]] : [['head', head]];

const best = {}; // name -> { head, base } in ms
for (let r = 0; r < ROUNDS; r++) {
  for (const preset of head.PRESETS) {
    const b = (best[preset.name] ||= {});
    // alternate the order each round so neither side always runs warm
    for (const [side, lib] of r % 2 ? [...libs].reverse() : libs) {
      const p = lib.PRESETS.find(q => q.name === preset.name);
      if (!p) continue;
      const ms = time(lib, p);
      b[side] = Math.min(b[side] ?? Infinity, ms);
    }
  }
}

const rows = Object.entries(best).map(([name, b]) => {
  const row = { preset: name, 'x realtime': +(SECONDS * 1000 / b.head).toFixed(1) };
  if (b.base !== undefined) {
    row['base x realtime'] = +(SECONDS * 1000 / b.base).toFixed(1);
    row['change %'] = +((b.head / b.base - 1) * 100).toFixed(1);
  }
  return row;
}).sort((a, b) => a['x realtime'] - b['x realtime']);

console.table(rows);
const worst = rows[0];
console.log(`worst preset: ${worst.preset} at ${worst['x realtime']}x realtime; ${rows.length} presets, ${SECONDS} s each, best of ${ROUNDS}`);
if (JSON_OUT) writeFileSync(JSON_OUT, JSON.stringify({ seconds: SECONDS, rounds: ROUNDS, presets: rows }, null, 2) + '\n');

if (base) {
  const both = Object.values(best).filter(b => b.base !== undefined);
  const total = (both.reduce((s, b) => s + b.head, 0) / both.reduce((s, b) => s + b.base, 0) - 1) * 100;
  console.log(`total render time vs base: ${total >= 0 ? '+' : ''}${total.toFixed(1)} % (budget +${BUDGET} %, +${2 * BUDGET} % per preset)`);
  const slow = [];
  for (const r of rows.filter(r => r['change %'] > 2 * BUDGET)) {
    const b = best[r.preset];
    const dirs = [['head', root], ['base', resolve(BASE)]];
    b.head = Infinity; b.base = Infinity; // the shared process's numbers are what is in doubt
    for (let k = 0; k < CONFIRM / 2; k++) {
      for (const [side, dir] of k % 2 ? [...dirs].reverse() : dirs) b[side] = Math.min(b[side], fresh(dir, r.preset));
    }
    const change = +((b.head / b.base - 1) * 100).toFixed(1);
    console.log(`${r.preset}: ${r['change %']} % slower in the first rounds, ${change} % in fresh processes`);
    if (change > 2 * BUDGET) { slow.push(r.preset); console.error(`${r.preset} is ${change} % slower than base`); }
  }
  if (total > BUDGET || slow.length) process.exit(1);
}
