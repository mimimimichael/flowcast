// The sound library's catalogue: what every patch is and what it suits.
//
// Drum patches are filed under the pad they play in a drum kit; pitched
// patches under an instrument category, like a synth browser. Tags describe
// character, envelope and era, so genres, shuffle and the conductor can ask
// for "warm keys" or "bright plucks" instead of naming a patch.
//
// Each entry: 'category tag tag ...'. Every patch must have an entry (a test
// checks), so this file grows with patches.ts.

import { PATCHES } from './patches.ts';

/** Pads of a drum kit, in the order a drum track lists them. */
export const PADS = ['kick', 'snare', 'clap', 'hat', 'ohat', 'ride', 'crash', 'tom', 'perc'];

/** Instrument categories, like a synth browser. */
export const CATEGORIES = ['bass', 'keys', 'mallets', 'plucks', 'leads', 'pads', 'ensembles', 'stabs', 'fx'];

/** Tags a patch can carry. */
export const TAGS = [
  // character
  'warm', 'bright', 'dark', 'clean', 'gritty', 'organic', 'digital', 'lofi', 'chip',
  // envelope
  'percussive', 'short', 'sustained', 'swelling',
  // era
  '70s', '80s', '90s', 'modern',
];

const C = {
  // ---- drum pads ----
  'boom kick': 'kick warm 80s', 'punch kick': 'kick gritty 80s', 'chip kick': 'kick chip', 'tracker kick': 'kick lofi 90s',
  'hard kick': 'kick gritty modern', 'soft kick': 'kick warm clean', 'deep kick': 'kick dark warm', 'tight kick': 'kick clean modern',
  'lofi kick': 'kick lofi', 'tone kick': 'kick chip',
  'analog snare': 'snare warm 80s', 'crack snare': 'snare bright 80s', 'chip snare': 'snare chip', 'tracker snare': 'snare lofi 90s',
  'gated snare': 'snare bright 80s', 'break snare': 'snare gritty 90s', 'lofi snare': 'snare lofi', 'white snare': 'snare bright 90s',
  'rim shot': 'perc clean short', 'tone snare': 'snare chip',
  'hand clap': 'clap warm 80s', 'big clap': 'clap bright 90s', 'chip clap': 'clap chip', 'snap': 'clap clean short',
  'metal hat': 'hat 80s', 'metal open': 'ohat 80s', 'bright hat': 'hat bright', 'bright open': 'ohat bright',
  'noise hat': 'hat clean', 'chip hat': 'hat chip', 'tracker hat': 'hat lofi', 'tracker open': 'ohat lofi',
  'shaker': 'perc organic short', 'ride': 'ride bright', 'soft hat': 'hat warm lofi',
  'cowbell': 'perc 80s', 'conga': 'perc organic', 'tom': 'tom warm 80s', 'clave': 'perc organic short', 'zap': 'perc digital',
  'blip': 'perc chip', 'metal perc': 'perc gritty',
  // ---- basses ----
  'acid bass': 'bass gritty 80s', 'acid square': 'bass gritty 80s', 'boom bass': 'bass warm 80s', 'ladder bass': 'bass warm 70s',
  'reese bass': 'bass dark 90s', 'wobble bass': 'bass gritty modern', 'pulse bass': 'bass chip', 'tracker bass': 'bass lofi 90s',
  'fm bass': 'bass digital 80s', 'sub bass': 'bass dark clean', 'poly bass': 'bass warm 80s', 'ebm bass': 'bass gritty 80s',
  'chip bass': 'bass chip', 'wave bass': 'bass chip', 'disco bass': 'bass bright 70s', 'dub bass': 'bass dark warm', 'psy bass': 'bass gritty modern',
  // ---- leads ----
  'sid lead': 'leads chip', 'mono lead': 'leads warm 70s', 'supersaw': 'leads bright 90s', 'square lead': 'leads chip',
  'duty lead': 'leads chip', 'tracker lead': 'leads lofi 90s', 'fm bell': 'mallets digital 80s percussive',
  'e-piano': 'keys warm 80s', 'hoover': 'leads gritty 90s', 'rave stab': 'stabs bright 90s', 'synth brass': 'ensembles bright 80s',
  'whistle': 'leads clean', 'acid lead': 'leads gritty', 'poly lead': 'leads warm 80s',
  // ---- arps and plucks ----
  'pluck': 'plucks bright modern percussive', 'chip arp': 'plucks chip short', 'bell arp': 'mallets digital percussive',
  'glass arp': 'mallets digital clean', 'poly arp': 'plucks warm 80s', 'tracker arp': 'plucks lofi 90s', 'marimba': 'mallets digital percussive',
  // ---- pads ----
  'string machine': 'ensembles warm 70s swelling', 'poly pad': 'pads warm 80s', 'warm pad': 'pads warm swelling',
  'glass pad': 'pads digital clean', 'dub chord': 'stabs dark short', 'organ': 'keys digital 90s', 'choir': 'ensembles 90s',
  'chip pad': 'pads chip', 'tracker pad': 'pads lofi 90s', 'drone': 'fx dark swelling',
  // ===== format 9 =====
  'nylon guitar': 'plucks warm organic', 'steel guitar': 'plucks bright organic', 'muted guitar': 'plucks organic short',
  'harp': 'plucks clean organic', 'koto': 'plucks bright organic', 'pizzicato': 'plucks organic short',
  'banjo': 'plucks bright organic', 'clav': 'keys gritty 70s percussive', 'sitar': 'plucks gritty organic',
  'dulcimer': 'plucks bright organic', 'upright bass': 'bass warm organic', 'pluck bass': 'bass gritty percussive',
  'fretless bass': 'bass warm organic',
  'marimba bar': 'mallets warm organic percussive', 'vibraphone': 'mallets clean organic', 'glockenspiel': 'mallets bright percussive',
  'xylophone': 'mallets bright short', 'church bell': 'mallets dark sustained', 'tubular bell': 'mallets bright sustained',
  'kalimba': 'mallets warm organic', 'steel drum': 'mallets bright organic', 'music box': 'mallets bright lofi',
  'glass harp': 'mallets clean swelling', 'gamelan': 'mallets organic sustained', 'toy piano': 'mallets lofi percussive',
  'low tom': 'tom organic', 'mid tom': 'tom organic', 'high tom': 'tom organic', 'conga hi': 'perc organic', 'conga low': 'perc organic',
  'bongo': 'perc organic short', 'timpani': 'tom dark organic', 'tabla': 'perc organic', 'wood block': 'perc organic short',
  'agogo': 'perc organic', 'ride bell': 'ride bright', 'crash': 'crash bright', 'tambourine': 'perc bright short',
  'tonewheel jazz': 'keys warm 70s', 'tonewheel full': 'keys gritty 70s', 'gospel organ': 'keys warm 70s',
  'ballad organ': 'keys warm 70s sustained', 'church organ': 'keys clean sustained', 'combo organ': 'keys bright 70s',
  'flute organ': 'keys clean', 'wurli': 'keys warm 70s', 'dx tine': 'keys digital 80s', 'bell piano': 'keys digital bright',
  'string ensemble': 'ensembles warm swelling', 'synth strings': 'ensembles 80s swelling', 'brass section': 'ensembles bright 70s',
  'horn stab': 'stabs bright 70s', 'choir aah': 'ensembles warm swelling', 'choir ooh': 'ensembles dark swelling',
  'vox lead': 'leads organic modern', 'talk bass': 'bass gritty modern',
  'flute': 'leads organic clean', 'ocarina': 'leads organic clean', 'reed lead': 'leads organic gritty',
  'slap bass': 'bass bright 80s percussive', 'organ bass': 'bass warm 70s',
  'wind': 'fx organic swelling', 'crystal pad': 'pads bright swelling', 'sweep pad': 'fx dark swelling',
  'clarinet': 'leads organic warm', 'pan pipe': 'leads organic clean', 'stage piano': 'keys warm 70s',
  'violin': 'leads organic warm', 'cello': 'leads organic dark', 'low strings': 'ensembles warm dark swelling',
  'trumpet': 'leads bright organic', 'trombone': 'leads warm organic', 'muted trumpet': 'leads dark organic',
  'solo voice': 'leads warm organic', 'breathy vox': 'leads airy organic', 'low choir': 'ensembles dark swelling',
  'grand piano': 'keys warm organic', 'upright piano': 'keys warm vintage', 'honky tonk': 'keys bright vintage', 'felt piano': 'keys dark organic',
};

/** { category, tags } of a patch. */
export const CATALOGUE: Record<string, { category: string; tags: string[] }> = {};
for (const [name, s] of Object.entries(C)) {
  const [category, ...tags] = s.split(' ');
  CATALOGUE[name] = { category, tags };
}

/** Patch names in a category (or a drum pad), optionally with a tag, sorted. */
export function patchesIn(category: string, tag?: string): string[] {
  return Object.keys(CATALOGUE)
    .filter(n => CATALOGUE[n].category === category && (!tag || CATALOGUE[n].tags.includes(tag)) && PATCHES[n])
    .sort();
}

/**
 * Which categories (or pads) suit a channel role. Parts ask for these, so a
 * swap or a shuffle keeps the musical job: a bass stays a bass, chords come
 * from keys, plucks, mallets or ensembles.
 */
export const ROLE_CATEGORIES: Record<string, string[]> = {
  kick: ['kick'], snare: ['snare', 'clap'], clap: ['clap', 'snare'], hat: ['hat'], ohat: ['ohat', 'ride'],
  perc: ['perc', 'tom'],
  bass: ['bass'],
  lead: ['leads', 'plucks', 'mallets', 'keys'],
  arp: ['plucks', 'mallets', 'keys', 'stabs'],
  pad: ['pads', 'ensembles', 'keys', 'stabs'],
};
