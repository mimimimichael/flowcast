// Compact, shareable parameter strings.
//
// A string is base64url of:
//   version (1 byte, currently 8)
//   preset index                       varint
//   seed: length + 1, then UTF-8 bytes varint (0 = the preset's seed)
//   channel count                      varint
//   changed knobs: (id, register)      varint pairs, until the end
// where id = global knob index, or GLOBAL_KNOBS.length + channel *
// CHANNEL_KNOBS.length + channel knob index. Only knobs that differ from the
// preset are stored, so a station that tweaks a preset is a few bytes.
//
// Instruments load like in a tracker: setting `kit`, or a channel's `role`,
// `patch` or `patchSeed`, reloads the sound knobs of the channels it affects
// from their patch (see reloadChannel in src/schema.ts). The decoder does
// that as it reads, and the encoder writes those knobs first, so switching a
// channel to another instrument costs one pair, and only tweaks on top of
// the patch are stored.
//
// Strings of older versions still decode: their knob ids use the shorter
// knob lists of their format, and knobs added later are switched off
// (arrange and duck before version 3, motif and groove before version 4,
// the theory composer before version 5, the groove library before version
// 6, the studio mix before version 7, the conductor before version 8), so
// they sound exactly as when they were shared.
//
//   encodeParams(params) -> 'AgAAB...'
//   decodeParams(str)    -> resolved params, bit-identical sound

import { GLOBAL_KNOBS, CHANNEL_KNOBS, MAX_CHANNELS, resolveParams, reloadChannel, toRegister, fromRegister, registerCount } from './schema.ts';
import { PRESETS } from './presets.ts';
import type { Params, ParamsInput, KnobValue } from './schema.ts';

/** Params seen as plain knob name -> value maps, for the generic encoder. */
type Knobs = Record<string, KnobValue>;

const VERSION = 20;
// [global knobs, channel knobs] per format; knobs are append-only
const C8 = CHANNEL_KNOBS.length - 9; // channel knobs up to format 8
const C9 = CHANNEL_KNOBS.length - 7; // format 9
const C17 = CHANNEL_KNOBS.length - 3; // formats 10 to 17
const C18 = CHANNEL_KNOBS.length - 2; // format 18
const C19 = CHANNEL_KNOBS.length - 1; // format 19
const LAYOUT: Record<number, [globals: number, channels: number]> = { 1: [14, 46], 2: [15, C8], 3: [18, C8], 4: [20, C8], 5: [22, C8], 6: [23, C8], 7: [25, C8], 8: [26, C8], 9: [26, C9], 10: [26, C17], 11: [29, C17], 12: [30, C17], 13: [31, C17], 14: [32, C17], 15: [33, C17], 16: [34, C17], 17: [35, C17], 18: [36, C18], 19: [36, C19], 20: [GLOBAL_KNOBS.length, CHANNEL_KNOBS.length] };
const G = GLOBAL_KNOBS.length;
const C = CHANNEL_KNOBS.length;
const BLANK = resolveParams({ channels: [{}] }).channels[0];
const KIT = GLOBAL_KNOBS.findIndex(d => d[0] === 'kit');
const LOADS = ['role', 'patch', 'patchSeed'];
const LOAD_IDX = LOADS.map(k => CHANNEL_KNOBS.findIndex(d => d[0] === k));

const resolved: string[] = [];
const base = (i: number): Params => {
  if (!resolved[i]) resolved[i] = JSON.stringify(resolveParams(PRESETS[i]));
  return JSON.parse(resolved[i]);
};

// Apply one (id, register) pair to p, the way the decoder does.
function apply(p: Params, g: number, c: number, id: number, r: number) {
  if (id < g) {
    const def = GLOBAL_KNOBS[id];
    (p as unknown as Knobs)[def[0]] = fromRegister(def, r);
    if (id === KIT) p.channels = p.channels.map(ch => reloadChannel(ch, p.kit));
    return;
  }
  const ch = Math.floor((id - g) / c), k = (id - g) % c;
  const def = CHANNEL_KNOBS[k];
  (p.channels[ch] as unknown as Knobs)[def[0]] = fromRegister(def, r);
  if (LOAD_IDX.includes(k)) p.channels[ch] = reloadChannel(p.channels[ch], p.kit);
}

// Pairs that turn base b into p. Mutates b along the way.
function diffs(p: Params, b: Params): number[] {
  const out: number[] = [];
  const put = (id: number, r: number) => { out.push(id, r); apply(b, G, C, id, r); };
  b.channels = p.channels.map((_c, ch) => ({ ...(b.channels[ch] || BLANK) }));
  if (p.kit !== b.kit) put(KIT, toRegister(GLOBAL_KNOBS[KIT], p.kit));
  GLOBAL_KNOBS.forEach((def, k) => {
    if (p[def[0]] !== b[def[0]]) put(k, toRegister(def, p[def[0]]));
  });
  p.channels.forEach((c, ch) => {
    const bc = () => b.channels[ch];
    LOAD_IDX.forEach(k => {
      const def = CHANNEL_KNOBS[k];
      if (c[def[0]] !== bc()[def[0]]) put(G + ch * C + k, toRegister(def, c[def[0]]));
    });
    CHANNEL_KNOBS.forEach((def, k) => {
      if (c[def[0]] !== bc()[def[0]]) put(G + ch * C + k, toRegister(def, c[def[0]]));
    });
  });
  return out;
}

function putVarint(out: number[], v: number) {
  while (v > 127) { out.push((v & 127) | 128); v >>>= 7; }
  out.push(v);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toB64(bytes: number[]): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    const chars = Math.min(4, Math.ceil((bytes.length - i) * 4 / 3));
    for (let k = 0; k < chars; k++) s += B64[(n >> (18 - 6 * k)) & 63];
  }
  return s;
}

function fromB64(s: string): number[] {
  const out: number[] = [];
  let acc = 0, bits = 0;
  for (const ch of s) {
    const v = B64.indexOf(ch);
    if (v < 0) throw new Error(`flowcast: invalid character "${ch}" in parameter string`);
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) { bits -= 8; out.push((acc >> bits) & 255); }
  }
  return out;
}

/** Encode params as a compact URL-safe string. */
export function encodeParams(params: ParamsInput): string {
  const p = resolveParams(params);
  // Pick the preset that needs the fewest changes.
  let best = 0, bestDiff: number[] | null = null;
  PRESETS.forEach((_, i) => {
    const d = diffs(p, base(i));
    if (!bestDiff || d.length < bestDiff.length) { best = i; bestDiff = d; }
  });
  const bytes = [VERSION];
  putVarint(bytes, best);
  if (p.seed === PRESETS[best].seed) putVarint(bytes, 0);
  else {
    const seed = new TextEncoder().encode(p.seed);
    putVarint(bytes, seed.length + 1);
    bytes.push(...seed);
  }
  putVarint(bytes, p.channels.length);
  for (const v of bestDiff!) putVarint(bytes, v);
  return toB64(bytes);
}

/** Decode a string from encodeParams into resolved params. Throws on bad input. */
export function decodeParams(str: string): Params {
  const bytes = fromB64(String(str).trim());
  let pos = 0;
  const varint = () => {
    let v = 0, mul = 1, b: number;
    do {
      if (pos >= bytes.length || mul > 2 ** 28) throw new Error('flowcast: truncated parameter string');
      b = bytes[pos++];
      v += (b & 127) * mul;
      mul *= 128;
    } while (b & 128);
    return v;
  };
  const version = bytes[pos++];
  if (!LAYOUT[version]) throw new Error('flowcast: unsupported parameter string version');
  const [g, c] = LAYOUT[version];
  const preset = varint();
  if (!PRESETS[preset]) throw new Error(`flowcast: unknown preset ${preset}`);
  const p = base(preset);
  // Knobs a string from an older format does not carry take today's
  // defaults: an old link plays with the current engine (arrangement,
  // composer, studio mix, conductor), not as it sounded back then.
  const seedLen = varint();
  if (seedLen > 0) {
    if (pos + seedLen - 1 > bytes.length) throw new Error('flowcast: truncated parameter string');
    p.seed = new TextDecoder().decode(new Uint8Array(bytes.slice(pos, pos + seedLen - 1)));
    pos += seedLen - 1;
  }
  const n = varint();
  if (n > MAX_CHANNELS) throw new Error('flowcast: too many channels');
  p.channels = Array.from({ length: n }, (_, i) => ({ ...(p.channels[i] || BLANK) }));
  while (pos < bytes.length) {
    const id = varint(), r = varint();
    const ch = id < g ? -1 : Math.floor((id - g) / c);
    const def = id < g ? GLOBAL_KNOBS[id] : CHANNEL_KNOBS[(id - g) % c];
    if (ch >= n || r >= registerCount(def)) throw new Error('flowcast: corrupt parameter string');
    apply(p, g, c, id, r);
  }
  return resolveParams(p);
}
