// Assemble the static site for GitHub Pages into _site/:
//   index.html    the demo, running on the built single-file bundle
//   flowcast.js   dist bundle
//   embed.js, embed.esm.js   the <flowcast-player> embed (loads flowcast.js)
//   embed/        embed examples
//   manifest.webmanifest, icons/, sw.js   the home screen app (PWA)
//   docs/         README + docs/ENGINE.md + docs/KNOBS.md rendered to HTML
//
//   npm run build && npm run site

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, rmSync } from 'node:fs';
import { marked } from 'marked';
import { createHash } from 'node:crypto';
import { execSync } from 'node:child_process';

const root = new URL('..', import.meta.url).pathname;
const out = root + '_site/';
const REPO = 'https://github.com/mimimimichael/flowcast';
rmSync(out, { recursive: true, force: true });
mkdirSync(out + 'docs', { recursive: true });
mkdirSync(out + 'embed', { recursive: true });

for (const f of ['flowcast.js', 'embed.js', 'embed.esm.js']) copyFileSync(root + 'dist/' + f, out + f);

let demo = readFileSync(root + 'demo/index.html', 'utf8');
const replace = (from, to) => {
  if (!demo.includes(from)) throw new Error(`site: "${from}" not found in demo/index.html`);
  demo = demo.replace(from, to);
};
// A content hash in the module URL: a phone that still holds yesterday's
// page in its cache can never pair it with today's engine, or vice versa.
const build = createHash('sha256').update(readFileSync(out + 'flowcast.js')).digest('hex').slice(0, 10);
replace("from '../src/flowcast.js'", `from './flowcast.js?v=${build}'`);
// The version on screen: commit and its date (UTC), so a reload shows at a
// glance whether the new deploy arrived.
const git = cmd => { try { return execSync(`git ${cmd}`, { cwd: root, encoding: 'utf8' }).trim(); } catch { return ''; } };
const commit = (process.env.GITHUB_SHA || git('rev-parse HEAD') || 'unknown').slice(0, 7);
const when = (git('log -1 --format=%cI') || new Date().toISOString());
const stamp = new Date(when).toISOString().slice(0, 16).replace('T', ' ');
const version = `${commit} · ${stamp} UTC`;
replace('<span id="build"></span>', `<span id="build">${version}</span>`);
replace('<span id="version">dev (local)</span>', `<span id="version">${version}</span>`);
replace('href="../docs/ENGINE.md"', 'href="docs/"');
replace('href="embed.html"', 'href="embed/"');
writeFileSync(out + 'index.html', demo);
// The service worker's cache is named after everything the app serves, so a
// change to the page alone also counts as a new version.
const release = createHash('sha256').update(demo).update(readFileSync(out + 'flowcast.js')).digest('hex').slice(0, 10);

// Home screen app: manifest, icons and a service worker whose cache is named
// after the build, so a new deploy replaces the offline copy.
mkdirSync(out + 'icons', { recursive: true });
for (const f of ['manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png']) copyFileSync(root + 'demo/' + f, out + f);
let sw = readFileSync(root + 'demo/sw.js', 'utf8');
for (const [from, to] of [["const VERSION = 'dev';", `const VERSION = '${release}';`], ["const SHELL = ['./',", `const SHELL = ['./', './flowcast.js?v=${build}',`]]) {
  if (!sw.includes(from)) throw new Error(`site: "${from}" not found in demo/sw.js`);
  sw = sw.replace(from, to);
}
writeFileSync(out + 'sw.js', sw);

const embedPage = readFileSync(root + 'demo/embed.html', 'utf8');
if (!embedPage.includes('src="../dist/embed.js"')) throw new Error('site: embed script tag not found in demo/embed.html');
writeFileSync(out + 'embed/index.html', embedPage.replace('src="../dist/embed.js"', 'src="../embed.js"'));

const readme = readFileSync(root + 'README.md', 'utf8')
  .replace('[docs/ENGINE.md](docs/ENGINE.md)', '[the engine notes below](#engine)')
  .replace('[docs/KNOBS.md](docs/KNOBS.md)', '[Knobs](#knobs)')
  .replace('[docs/SOUNDS.md](docs/SOUNDS.md)', '[Sounds](#sounds)')
  .replace('[docs/EMBED.md](docs/EMBED.md)', '[Embed](#embed)')
  .replace(/^# flowcast\n/, '');
const engine = readFileSync(root + 'docs/ENGINE.md', 'utf8').replace('[KNOBS.md](KNOBS.md)', '[Knobs](#knobs)');
const knobs = readFileSync(root + 'docs/KNOBS.md', 'utf8').replace(/\[SOUNDS\.md\]\(SOUNDS\.md\)/g, '[Sounds](#sounds)');
const sounds = readFileSync(root + 'docs/SOUNDS.md', 'utf8');
const embed = readFileSync(root + 'docs/EMBED.md', 'utf8')
  .replace('[Sounds](SOUNDS.md)', '[Sounds](#sounds)').replace('[Knobs](KNOBS.md)', '[Knobs](#knobs)')
  .replace('[embed demo](https://mimimimichael.github.io/flowcast/embed/)', '[embed demo](../embed/)');
const body = marked.parse(readme) + '<hr>' + marked.parse(embed)
  .replace('<h1>Embed</h1>', '<h1 id="embed">Embed</h1>') + '<hr>' + marked.parse(engine)
  .replace('<h1>Engine</h1>', '<h1 id="engine">Engine</h1>') + '<hr>' + marked.parse(knobs)
  .replace('<h1>Knobs</h1>', '<h1 id="knobs">Knobs</h1>') + '<hr>' + marked.parse(sounds)
  .replace('<h1>Sounds</h1>', '<h1 id="sounds">Sounds</h1>');

writeFileSync(out + 'docs/index.html', `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>flowcast docs</title>
<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 16 16%22%3E%3Crect width=%2216%22 height=%2216%22 rx=%223%22 fill=%22%230d0f14%22/%3E%3Cpath d=%22M2 8h3l2-5 2 10 2-5h3%22 stroke=%22%237cf0b0%22 stroke-width=%221.6%22 fill=%22none%22/%3E%3C/svg%3E">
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
<p><a href="../">▶ Live demo</a> · <a href="../embed/">Embed examples</a> · <a href="${REPO}">Source on GitHub</a></p>
${body}
</main></body></html>
`);
console.log('site written to _site/');
