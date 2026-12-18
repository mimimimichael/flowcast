import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderRange, sha256, SLOW } from './helpers.js';
import { SR } from '../src/constants.ts';
import { PRESETS } from '../src/presets.ts';
import { resolveParams } from '../src/schema.ts';
import { SEGMENT } from '../src/reverb.ts';
import { lufs, spectrum } from '../scripts/critic.js';

const preset = name => resolveParams(PRESETS.find(x => x.name === name));
const solo = (p, role) => ({ ...p, channels: p.channels.map(c => ({ ...c, on: c.on && c.role === role })) });
// a few samples after a reverb grid line, so the room and pre-delay rings
// must have been rebuilt from before it
const N0 = 40_000 * SEGMENT + 37;

test('colour: a late joiner hears exactly the same chorus, phaser, room and pre-delay', () => {
  for (const name of ['chillwave', 'deep house']) {
    const p = preset(name);
    const total = 2 * SR;
    const ref = renderRange(p, N0 - SR, total + SR);
    for (const after of [0, 5, 16 * 31 + 3, SR + 1]) {
      const late = renderRange(p, N0 + after, total - after, [after % 2 ? 61 : 128]);
      assert.equal(sha256(ref.L.subarray(SR + after), ref.R.subarray(SR + after)), sha256(late.L, late.R), `${name} join +${after}`);
    }
  }
});

test('colour: the chorus widens the pads, the phaser the arps', SLOW, () => {
  for (const [name, role] of [['night drive', 'pad'], ['chillwave', 'arp']]) {
    // conduct 0: the home patch (an arc may swap the pad to a unison patch, which gets no chorus)
    const p = solo({ ...preset(name), polish: false, space: 0, conduct: 0 }, role);
    const on = renderRange(p, N0, 4 * SR), off = renderRange({ ...p, fx: false }, N0, 4 * SR);
    assert.ok(spectrum(on.L, on.R).corrHigh < spectrum(off.L, off.R).corrHigh - 0.05, `${name} ${role} wider`);
  }
});

test('colour: every part keeps its level (within 2.5 dB)', SLOW, () => {
  for (const [name, role] of [['night drive', 'pad'], ['chillwave', 'arp'], ['lo-fi hip hop', 'pad'], ['deep house', 'hat']]) {
    const p = solo({ ...preset(name), polish: false }, role);
    const on = renderRange(p, N0, 4 * SR), off = renderRange({ ...p, fx: false }, N0, 4 * SR);
    const d = lufs(on.L, on.R) - lufs(off.L, off.R);
    assert.ok(Math.abs(d) < 2.5, `${name} ${role}: ${d.toFixed(2)} dB`);
  }
});
