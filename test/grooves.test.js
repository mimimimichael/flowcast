import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GROOVES, GROOVE_PALETTES } from '../src/grooves.ts';
import { resolveParams } from '../src/schema.ts';
import { compileScore } from '../src/score.ts';
import { PRESETS } from '../src/presets.ts';

test('the groove library is well formed', () => {
  let n = 0;
  for (const [style, list] of Object.entries(GROOVES)) {
    assert.ok(list.length >= 3, style);
    for (const g of list) {
      n++;
      for (const [role, line] of Object.entries(g)) {
        assert.equal(line.length, 16, `${style} ${role}`);
        assert.match(line, role === 'bass' ? /^[0-8.][0-8.-]{15}$/ : /^[Xxo.]{16}$/, `${style} ${role} ${line}`);
      }
    }
  }
  assert.ok(n >= 45, `${n} grooves`);
  assert.equal(GROOVE_PALETTES[0], 'off');
});

test('drums play the lines of a groove from the library', () => {
  const p = resolveParams({ ...PRESETS.find(x => x.name === 'drum and bass'), arrange: 0, variation: 0, density: 0 });
  p.channels = p.channels.map(c => ({ ...c, presence: 1, fill: 0 }));
  const score = compileScore(p);
  const kick = p.channels.findIndex(c => c.role === 'kick');
  for (let bar = 3000; bar < 3008; bar++) {
    const line = Array.from({ length: 16 }, (_, r) => (Array.isArray(score.cells(bar * 16 + r)[kick]) ? 'x' : '.')).join('');
    assert.ok(GROOVES.dnb.some(g => g.kick.replace(/[Xo]/g, 'x') === line), `bar ${bar}: ${line}`);
  }
});

