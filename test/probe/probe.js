import { createRequire } from 'node:module';
import { spawn } from 'node:child_process';
const playwright = createRequire(import.meta.url)('playwright');
const server = spawn(process.execPath, ['scripts/serve.js', '8766'], { stdio: 'pipe' });
await new Promise(r => server.stdout.once('data', r));
const browser = await playwright.webkit.launch();
const page = await browser.newPage();
await page.goto('http://localhost:8766/test/blank.html');
const stats = {};
for (let i = 0; i < 400; i++) {
  const r = await page.evaluate(async () => {
    const ctx = new OfflineAudioContext(1, 4096, 48000);
    await ctx.audioWorklet.addModule('/test/probe/probe-worklet.js');
    const node = new AudioWorkletNode(ctx, 'probe', { numberOfInputs: 0, outputChannelCount: [1] });
    let info = null;
    node.port.onmessage = e => { info = e.data; };
    node.connect(ctx.destination);
    const buf = await ctx.startRendering();
    await new Promise(r => setTimeout(r, 20));
    const d = buf.getChannelData(0);
    let firstOne = d.findIndex(x => x === 1);
    return { firstOne, info };
  });
  const k = JSON.stringify(r);
  stats[k] = (stats[k] || 0) + 1;
}
console.log(stats);
await browser.close();
server.kill();
