// Embed check in Chromium: <flowcast-player> from the classic script and the
// ES module build. The engine must load lazily, playback must start from a
// click, and volume, mute, live switching, exclusivity and teardown must work.
//
//   npm run build && npm run test:embed

import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const { chromium } = createRequire(import.meta.url)('playwright');
const PORT = 8767;
const server = spawn(process.execPath, ['scripts/serve.js', String(PORT)], { stdio: 'pipe' });
await new Promise(r => server.stdout.once('data', r));

const browser = await chromium.launch();
let failed = false;
const step = async (name, fn) => {
  try { await fn(); console.log('ok  ', name); } catch (e) { failed = true; console.log('FAIL', name, '\n', e.message); }
};
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const engineRequests = [];
  page.on('request', r => { if (r.url().endsWith('/dist/flowcast.js')) engineRequests.push(r.url()); });
  await page.goto(`http://localhost:${PORT}/test/embed.html`);
  await page.waitForFunction(() => customElements.get('flowcast-player') && document.getElementById('a').shadowRoot);

  await step('engine is not loaded before interaction', async () => {
    await page.waitForTimeout(300);
    assert.equal(engineRequests.length, 0);
  });

  await step('hover preloads the engine', async () => {
    await page.hover('#a');
    await page.waitForTimeout(300);
    assert.equal(engineRequests.length, 1);
  });

  const state = id => page.$eval(id, el => ({
    state: el.state, ctx: el.player && el.player.context && el.player.context.state,
    gain: el._gain && el._gain.gain.value, label: el.shadowRoot.querySelector('.label').textContent,
    seed: el.player && el.player.params.seed, kit: el.player && el.player.params.kit,
  }));

  await step('click starts playback', async () => {
    await page.click('#a >> .play');
    await page.waitForFunction(() => document.getElementById('a').state === 'playing', null, { timeout: 5000 });
    const s = await state('#a');
    assert.equal(s.ctx, 'running');
    assert.equal(s.label, 'jungle');
    assert.ok(Math.abs(s.gain - 0.25) < 1e-6, `gain ${s.gain}`);
  });

  await step('audio is actually produced', async () => {
    const peak = await page.$eval('#a', el => new Promise(res => {
      const ctx = el.player.context, an = ctx.createAnalyser();
      el._gain.connect(an);
      const buf = new Float32Array(an.fftSize);
      let max = 0, n = 0;
      const t = setInterval(() => {
        an.getFloatTimeDomainData(buf);
        for (const v of buf) max = Math.max(max, Math.abs(v));
        if (++n === 20) { clearInterval(t); res(max); }
      }, 50);
    }));
    assert.ok(peak > 0.01, `peak ${peak}`);
  });

  await step('mute and volume', async () => {
    await page.click('#a >> .mute');
    await page.waitForTimeout(200);
    assert.ok((await state('#a')).gain < 0.01);
    assert.equal(await page.$eval('#a', el => el.muted), true);
    await page.$eval('#a', el => { el.muted = false; el.volume = 1; });
    await page.waitForTimeout(200);
    assert.ok((await state('#a')).gain > 0.95);
  });

  await step('changing attributes switches live', async () => {
    await page.$eval('#a', el => { el.setAttribute('seed', 'other'); el.setAttribute('kit', 'sid chip'); });
    await page.waitForTimeout(200);
    const s = await state('#a');
    assert.equal(s.seed, 'other');
    assert.equal(s.kit, 'sid chip');
  });

  await step('starting another player stops the first', async () => {
    const ctxA = await page.$eval('#a', el => { window.ctxA = el.player.context; return true; });
    await page.click('#b >> .play');
    await page.waitForFunction(() => document.getElementById('b').state === 'playing', null, { timeout: 5000 });
    assert.equal((await state('#a')).state, 'idle');
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.ctxA.state), 'closed');
    assert.equal(engineRequests.length, 1, 'engine fetched once');
  });

  await step('removing the element tears it down', async () => {
    await page.evaluate(() => { window.ctxB = document.getElementById('b').player.context; document.getElementById('b').remove(); });
    await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.ctxB.state), 'closed');
  });

  await step('stop during loading never starts audio', async () => {
    await page.$eval('#a', el => { el.play(); el.stop(); });
    await page.waitForTimeout(500);
    assert.equal((await state('#a')).state, 'idle');
  });

  await step('ES module mount, headless, with a station string', async () => {
    const r = await page.evaluate(async () => {
      const { encodeParams, PRESETS } = await import('/dist/flowcast.js');
      const { mount } = await import('/dist/embed.esm.js');
      const station = encodeParams(PRESETS.find(p => p.name === 'acid line'));
      const el = mount('#host', { station, ui: 'none', volume: 0.3 });
      await el.play();
      const out = { state: el.state, seed: el.player.params.seed, hidden: getComputedStyle(el).display };
      el.destroy();
      return { ...out, after: el.state, attached: el.isConnected };
    });
    assert.equal(r.state, 'playing');
    assert.equal(r.hidden, 'none');
    assert.equal(r.after, 'idle');
    assert.equal(r.attached, false);
  });

  await step('unknown genre fires an error event', async () => {
    const msg = await page.evaluate(() => new Promise(res => {
      const el = document.createElement('flowcast-player');
      el.setAttribute('genre', 'polka');
      el.addEventListener('error', e => res(e.detail.error.message));
      document.body.append(el);
      el.play();
    }));
    assert.match(msg, /unknown genre/);
  });

  await step('no page errors', async () => assert.deepEqual(errors, []));
} finally {
  await browser.close();
  server.kill();
}
process.exit(failed ? 1 : 0);
