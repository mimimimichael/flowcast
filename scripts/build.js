// Build minified bundles into dist/ and report sizes against the budgets:
// everything has to fit on a 3.5" HD floppy (1,474,560 bytes), and the
// gzip size of each bundle (what a listener downloads) must stay under its
// budget in GZIP_BUDGET, so size regressions fail CI.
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
// gzip bytes per bundle, about 6 % above the size when the budget was set (Dec 2026)
const GZIP_BUDGET = {
  'dist/flowcast.js': 84_000,
  'dist/flowcast-worklet.js': 38_000,
  'dist/embed.js': 4_000,
  'dist/embed.esm.js': 4_000,
};
const root = new URL('..', import.meta.url).pathname;
mkdirSync(root + 'dist', { recursive: true });

const common = { bundle: true, minify: true, format: 'esm', target: 'es2020', write: false, legalComments: 'none' };

// The worklet only ever receives resolved params (createPlayer resolves them
// on the main thread), so it does not need the preset list, which is
// replaced by a stub. It does need the patch library: the conductor loads
// other patches for an arc on the audio thread. test:browser checks the
// built worklet bit for bit against Node.
const STUBS = { 'presets.js': 'export const PRESETS = [{ channels: [] }];' };
const stubData = {
  name: 'stub-data',
  setup(b) {
    b.onResolve({ filter: /\/presets\.js$/ }, a => ({ path: a.path.split('/').pop(), namespace: 'stub' }));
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
  const gzip = gzipSync(buf, { level: 9 }).length;
  return { file: f, bytes: buf.length, gzip, 'gzip budget': GZIP_BUDGET[f], brotli: brotliCompressSync(buf).length };
});
console.table(rows);
const over = rows.filter(r => r.gzip > r['gzip budget']);
for (const r of over) console.error(`${r.file} is ${r.gzip} bytes gzipped, over its budget of ${r['gzip budget']}.`);
if (over.length) process.exit(1);
const total = rows[0].bytes;
console.log(`flowcast.js is ${(total / FLOPPY * 100).toFixed(2)}% of a 1.44 MB floppy (${total} / ${FLOPPY} bytes).`);
if (total > FLOPPY) { console.error('Over the floppy budget!'); process.exit(1); }
