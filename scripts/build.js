// Build minified bundles into dist/ and report sizes against the budget:
// everything has to fit on a 3.5" HD floppy (1,474,560 bytes).
//
//   dist/flowcast.js         ES module, worklet inlined (single file)
//   dist/flowcast-worklet.js the worklet on its own

import { build } from 'esbuild';
import { writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { gzipSync, brotliCompressSync } from 'node:zlib';

const FLOPPY = 1_474_560;
const root = new URL('..', import.meta.url).pathname;
mkdirSync(root + 'dist', { recursive: true });

const common = { bundle: true, minify: true, format: 'esm', target: 'es2020', write: false, legalComments: 'none' };

const worklet = await build({ ...common, entryPoints: [root + 'src/worklet.js'] });
const workletCode = worklet.outputFiles[0].text;
writeFileSync(root + 'dist/flowcast-worklet.js', workletCode);

const main = await build({
  ...common,
  entryPoints: [root + 'src/flowcast.js'],
  define: { __FLOWCAST_WORKLET__: JSON.stringify(workletCode) },
});
writeFileSync(root + 'dist/flowcast.js', main.outputFiles[0].text);

const rows = ['dist/flowcast.js', 'dist/flowcast-worklet.js'].map(f => {
  const buf = readFileSync(root + f);
  return { file: f, bytes: buf.length, gzip: gzipSync(buf, { level: 9 }).length, brotli: brotliCompressSync(buf).length };
});
console.table(rows);
const total = rows[0].bytes;
console.log(`flowcast.js is ${(total / FLOPPY * 100).toFixed(2)}% of a 1.44 MB floppy (${total} / ${FLOPPY} bytes).`);
if (total > FLOPPY) { console.error('Over the floppy budget!'); process.exit(1); }
