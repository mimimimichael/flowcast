// End-to-end radio check: two separate browser instances tune in to the demo
// page a couple of seconds apart and must report identical fingerprints for
// every second of audio they both played.
//
//   npm run test:live

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';

const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 8766;
const server = spawn(process.execPath, ['scripts/serve.js', String(PORT)], { stdio: 'pipe' });
await new Promise(r => server.stdout.once('data', r));

async function listener(name, delayMs) {
  await new Promise(r => setTimeout(r, delayMs));
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const page = await browser.newPage();
  page.on('pageerror', e => console.log(`[${name}] error`, e.message));
  await page.goto(`http://localhost:${PORT}/demo/`);
  await page.click('#play');
  return { name, browser, page };
}

const prints = async ({ page }) => Object.fromEntries(
  (await page.$$eval('#prints li', lis => lis.map(li => li.textContent.trim().split(/\s+/).slice(0, 2))))
    .map(([s, h]) => [s, h]),
);

let ok = false;
try {
  const [a, b] = await Promise.all([listener('A', 0), listener('B', 2300)]);
  await new Promise(r => setTimeout(r, 7000));
  const pa = await prints(a), pb = await prints(b);
  const common = Object.keys(pa).filter(s => s in pb).sort();
  for (const s of common) console.log(`${s}  A ${pa[s]}  B ${pb[s]}  ${pa[s] === pb[s] ? 'same' : 'DIFFERENT'}`);
  console.log('A sync:', await a.page.textContent('#sync'));
  ok = common.length >= 3 && common.every(s => pa[s] === pb[s]);
  console.log(ok ? `OK: ${common.length} seconds bit-identical` : 'FAIL');
  await Promise.all([a.browser.close(), b.browser.close()]);
} finally {
  server.kill();
}
process.exit(ok ? 0 : 1);
