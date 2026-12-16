// Render the app icons from demo/icons/icon.svg (needs Playwright's Chromium).
// The PNGs are committed; run this after changing the SVG.
//
//   node scripts/icons.js

import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const { chromium } = createRequire(import.meta.url)('playwright');
const dir = new URL('../demo/icons/', import.meta.url).pathname;
const svg = readFileSync(dir + 'icon.svg', 'utf8');
const browser = await chromium.launch();
try {
  for (const [file, size] of [['apple-touch-icon.png', 180], ['icon-192.png', 192], ['icon-512.png', 512]]) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    await page.setContent(`<style>html,body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
    await page.screenshot({ path: dir + file });
    await page.close();
    console.log(`demo/icons/${file} ${size}x${size}`);
  }
} finally {
  await browser.close();
}
