// Build minified bundles into dist/ and report sizes against the budget:
// everything has to fit on a 3.5" HD floppy (1,474,560 bytes).
//
//   dist/flowcast.js         ES module, worklet inlined (single file)
//   dist/flowcast-worklet.js the worklet on its own
//   dist/embed.js            <flowcast-player> element, classic <script>
//   dist/embed.esm.js        the same as an ES module
// The embeds load flowcast.js from their own directory on demand.

import { build } from 'esbuild';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync } from 'node:zlib';

const FLOPPY = 1_474_560;
const root = new URL('..', import.meta.url).pathname;
mkdirSync(root + 'dist', { recursive: true });

const common = { bundle: true, minify: true, format: 'esm', target: 'es2020', write: false, legalComments: 'none' };

// The worklet only ever receives resolved params (createPlayer resolves them
// on the main thread), so it needs the knob schema but not the preset and
// patch data. Those modules are replaced by stubs that keep only the names
// the knob enums are built from. test:browser checks the built worklet
// bit for bit against Node, with kits and generated patches.
const patches = await import(root + 'src/patches.js');
const STUBS = {
  'presets.js': 'export const PRESETS = [{ channels: [] }];',
  'patches.js': `export const PATCHES = {};
export const PATCH_NAMES = ${JSON.stringify(patches.PATCH_NAMES)};
export const KIT_NAMES = ${JSON.stringify(patches.KIT_NAMES)};
export const SOUND_KNOBS = ${JSON.stringify(patches.SOUND_KNOBS)};
export const kitPatch = () => '';
export const genPatch = () => ({});`,
};
const stubData = {
  name: 'stub-data',
  setup(b) {
    b.onResolve({ filter: /\/(presets|patches)\.js$/ }, a => ({ path: a.path.split('/').pop(), namespace: 'stub' }));
    b.onLoad({ filter: /.*/, namespace: 'stub' }, a => ({ contents: STUBS[a.path], loader: 'js' }));
  },
};

const worklet = await build({ ...common, entryPoints: [root + 'src/worklet.js'], plugins: [stubData] });
const workletCode = worklet.outputFiles[0].text;
writeFileSync(root + 'dist/flowcast-worklet.js', workletCode);

const main = await build({
  ...common,
  entryPoints: [root + 'src/flowcast.js'],
  define: { __FLOWCAST_WORKLET__: JSON.stringify(workletCode) },
});
writeFileSync(root + 'dist/flowcast.js', main.outputFiles[0].text);

// The classic build has no import.meta; embed.js falls back to document.currentScript.
const quiet = { logOverride: { 'empty-import-meta': 'silent' } };
for (const [file, format] of [['embed.js', 'iife'], ['embed.esm.js', 'esm']]) {
  const r = await build({ ...common, ...quiet, format, globalName: format === 'iife' ? 'flowcast' : undefined, entryPoints: [root + 'src/embed.js'] });
  writeFileSync(root + 'dist/' + file, r.outputFiles[0].text);
}

const rows = ['dist/flowcast.js', 'dist/flowcast-worklet.js', 'dist/embed.js', 'dist/embed.esm.js'].map(f => {
  const buf = readFileSync(root + f);
  return { file: f, bytes: buf.length, gzip: gzipSync(buf, { level: 9 }).length, brotli: brotliCompressSync(buf).length };
});
console.table(rows);
const total = rows[0].bytes;
console.log(`flowcast.js is ${(total / FLOPPY * 100).toFixed(2)}% of a 1.44 MB floppy (${total} / ${FLOPPY} bytes).`);
if (total > FLOPPY) { console.error('Over the floppy budget!'); process.exit(1); }
