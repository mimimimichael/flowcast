// Params that switch on every tracker effect at once, to stress determinism.
import { DEFAULT_PARAMS } from '../src/schema.js';

export const TORTURE = {
  ...DEFAULT_PARAMS,
  seed: 'torture ✓',
  bpm: 137,
  swing: 0.33,
  ticks: 5,
  patternBars: 1,
  form: 'ABAC',
  sectionBars: 2,
  evolve: 1,
  variation: 0.6,
  chordBars: 1,
  density: 1.4,
  channels: DEFAULT_PARAMS.channels.map((c, i) => ({
    ...c,
    presence: 1,
    fill: 0.8,
    mono: i % 2 === 0,
    glide: 0.6,
    glideTime: 0.05 + 0.01 * i,
    arp: ['oct', 'chord', 'maj7', 'chord7', 'off', 'power', 'chord', 'dim'][i],
    arpDir: ['up', 'down', 'updown'][i % 3],
    arpSpeed: 1 + i,
    vibDepth: 0.3,
    vibRate: 4 + i,
    vibDelay: 0.03 * i,
    echo: i % 3,
  })),
};
