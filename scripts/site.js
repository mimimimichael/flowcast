// Assemble the static site for GitHub Pages into _site/:
//   index.html    the demo, running on the built single-file bundle
//   flowcast.js   dist bundle
//   docs/         README + docs/ENGINE.md rendered to HTML
//
//   npm run build && npm run site

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { marked } from 'marked';

const root = new URL('..', import.meta.url).pathname;
const out = root + '_site/';
const REPO = 'https://github.com/mimimimichael/flowcast';
rmSync(out, { recursive: true, force: true });
mkdirSync(out + 'docs', { recursive: true });

copyFileSync(root + 'dist/flowcast.js', out + 'flowcast.js');

let demo = readFileSync(root + 'demo/index.html', 'utf8');
const replace = (from, to) => {
  if (!demo.includes(from)) throw new Error(`site: "${from}" not found in demo/index.html`);
  demo = demo.replace(from, to);
};
replace("from '../src/flowcast.js'", "from './flowcast.js'");
replace('href="../docs/ENGINE.md"', 'href="docs/"');
writeFileSync(out + 'index.html', demo);

const readme = readFileSync(root + 'README.md', 'utf8')
  .replace('[docs/ENGINE.md](docs/ENGINE.md)', '[the engine notes below](#engine)')
  .replace(/^# flowcast\n/, '');
const engine = readFileSync(root + 'docs/ENGINE.md', 'utf8');
const body = marked.parse(readme) + '<hr>' + marked.parse(engine)
  .replace('<h1>Engine</h1>', '<h1 id="engine">Engine</h1>');

writeFileSync(out + 'docs/index.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>flowcast docs</title>
<style>
  body { margin: 0; background: #0d0f14; color: #d7dce5; font: 15px/1.6 system-ui, sans-serif; }
  main { max-width: 820px; margin: 0 auto; padding: 32px 24px 80px; }
  a { color: #7cf0b0; }
  h1, h2, h3 { line-height: 1.25; } h1 span { color: #7cf0b0; }
  code, pre { font: 13px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  code { background: #151923; padding: 1px 4px; border-radius: 3px; }
  pre { background: #151923; padding: 12px 14px; border-radius: 6px; overflow-x: auto; }
  pre code { background: none; padding: 0; }
  table { border-collapse: collapse; width: 100%; font-size: 14px; display: block; overflow-x: auto; }
  th, td { border-bottom: 1px solid #222836; padding: 6px 8px; text-align: left; vertical-align: top; }
  blockquote { margin: 0; padding: 4px 16px; border-left: 3px solid #7cf0b0; color: #9aa3b5; }
  hr { border: 0; border-top: 1px solid #222836; margin: 40px 0; }
</style></head>
<body><main>
<h1><span>flowcast</span></h1>
<p><a href="../">▶ Live demo</a> · <a href="${REPO}">Source on GitHub</a></p>
${body}
</main></body></html>
`);
console.log('site written to _site/');
