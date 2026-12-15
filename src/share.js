// Compact, shareable parameter strings.
//
// A string is base64url of:
//   version (1 byte)
//   preset index                       varint
//   seed: length + 1, then UTF-8 bytes varint (0 = the preset's seed)
//   channel count                      varint
//   changed knobs: (id, register)      varint pairs, until the end
// where id = global knob index, or GLOBAL_KNOBS.length + channel *
// CHANNEL_KNOBS.length + channel knob index. Only knobs that differ from the
// preset are stored, so a station that tweaks a preset is a few bytes.
//
//   encodeParams(params) -> 'AQAAB...'
//   decodeParams(str)    -> resolved params, bit-identical sound

import { GLOBAL_KNOBS, CHANNEL_KNOBS, MAX_CHANNELS, resolveParams, toRegister, fromRegister, registerCount } from './schema.js';
import { PRESETS } from './presets.js';

const VERSION = 1;
const G = GLOBAL_KNOBS.length;
const C = CHANNEL_KNOBS.length;
const BLANK = resolveParams({ channels: [{}] }).channels[0];

const base = i => resolveParams(PRESETS[i]);

function diffs(p, b) {
  const out = [];
  GLOBAL_KNOBS.forEach((def, k) => {
    if (p[def[0]] !== b[def[0]]) out.push(k, toRegister(def, p[def[0]]));
  });
  p.channels.forEach((c, ch) => {
    const bc = b.channels[ch] || BLANK;
    CHANNEL_KNOBS.forEach((def, k) => {
      if (c[def[0]] !== bc[def[0]]) out.push(G + ch * C + k, toRegister(def, c[def[0]]));
    });
  });
  return out;
}

function putVarint(out, v) {
  while (v > 127) { out.push((v & 127) | 128); v >>>= 7; }
  out.push(v);
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0);
    const chars = Math.min(4, Math.ceil((bytes.length - i) * 4 / 3));
    for (let k = 0; k < chars; k++) s += B64[(n >> (18 - 6 * k)) & 63];
  }
  return s;
}

function fromB64(s) {
  const out = [];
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
export function encodeParams(params) {
  const p = resolveParams(params);
  // Pick the preset that needs the fewest changes.
  let best = 0, bestDiff = null;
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
  for (const v of bestDiff) putVarint(bytes, v);
  return toB64(bytes);
}

/** Decode a string from encodeParams into resolved params. Throws on bad input. */
export function decodeParams(str) {
  const bytes = fromB64(String(str).trim());
  let pos = 0;
  const varint = () => {
    let v = 0, mul = 1, b;
    do {
      if (pos >= bytes.length || mul > 2 ** 28) throw new Error('flowcast: truncated parameter string');
      b = bytes[pos++];
      v += (b & 127) * mul;
      mul *= 128;
    } while (b & 128);
    return v;
  };
  if (bytes[pos++] !== VERSION) throw new Error('flowcast: unsupported parameter string version');
  const preset = varint();
  if (!PRESETS[preset]) throw new Error(`flowcast: unknown preset ${preset}`);
  const p = base(preset);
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
    const ch = id < G ? -1 : Math.floor((id - G) / C);
    const def = id < G ? GLOBAL_KNOBS[id] : CHANNEL_KNOBS[(id - G) % C];
    if (ch >= n || r >= registerCount(def)) throw new Error('flowcast: corrupt parameter string');
    (ch < 0 ? p : p.channels[ch])[def[0]] = fromRegister(def, r);
  }
  return resolveParams(p);
}
