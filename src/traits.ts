// What every sound in the library is, written by hand: its lineage, era,
// character, texture, the genre families it suits and, for pitched sounds,
// the jobs it can do in a band. The Curator reads these to assemble kits
// from a brief (docs/CONCEPTS.md); what can be measured (decay, pitch,
// brightness, loudness) comes from the Ear instead, as baked tables.
//
// Each entry: 'lineage era | character... | texture | families... | uses...'.
//   families  the first one is the sound's home (weight 1), the rest suit it
//             (weight 0.5); '-' for none
//   uses      what a pitched sound can play; '-' for drums
//
// Every patch must have an entry (a test checks), so this file grows with
// patches.ts. Traits never change the sound: only which sound gets picked.

import { CATALOGUE, PADS } from './library.ts';

/** The family of machines or instruments a sound comes from: the strongest glue in a kit. */
export const LINEAGES = [
  'analog-box',   // 1980 analog drum machine and its kin
  'hybrid-box',   // 1984 hybrid drum machine (analog body, sampled metal)
  'chip',         // home computer and console sound chips
  'tracker',      // 8-bit samples in a tracker
  'sampler',      // dusty tape and samplers
  'fm',           // digital FM synths
  'polysynth',    // analog polysynths, string machines
  'monosynth',    // analog mono synths and bass line boxes
  'modern-synth', // supersaws, wobbles, formant tricks
  'tonewheel',    // drawbar and combo organs
  'acoustic',     // hand drums, plucked strings, mallets, winds
  'orchestral',   // strings, brass, choir, timpani
] as const;

export const ERAS = ['70s', '80s', '90s', '00s', 'modern', 'timeless'] as const;

export const CHARACTERS = ['warm', 'bright', 'dark', 'clean', 'gritty', 'airy', 'hollow', 'metallic', 'woody', 'glassy'] as const;

/** How processed a sound is; lofi and crushed only enter kits that ask for them. */
export const TEXTURES = ['pristine', 'saturated', 'lofi', 'crushed'] as const;

/** Genre families (the `family` of a genre preset), by short key. */
export const FAMILIES: Record<string, string> = {
  house: 'house', techno: 'techno', bass: 'breaks & bass', rave: 'trance & rave', downtempo: 'downtempo',
  synth: 'synth', retro: 'retro', electronica: 'electronica', organic: 'organic',
};

/** Jobs a pitched sound can do in a band. */
export const USES = ['bassline', 'chords', 'melody', 'arpeggio', 'texture'] as const;

export type Lineage = (typeof LINEAGES)[number];
export type Era = (typeof ERAS)[number];
export type Character = (typeof CHARACTERS)[number];
export type Texture = (typeof TEXTURES)[number];
export type Use = (typeof USES)[number];

/** A sound's hand-written traits. `slot` is its drum pad or instrument category. */
export type Traits = {
  slot: string;
  drum: boolean;
  lineage: Lineage;
  era: Era;
  character: Character[];
  texture: Texture;
  /** Genre family -> weight (1 home, 0.5 suits). */
  affinity: Record<string, number>;
  uses: Use[];
};

const T: Record<string, string> = {
  // ---- kicks ----
  'boom kick': 'analog-box 80s | warm dark | saturated | house synth techno electronica organic | -',
  'punch kick': 'hybrid-box 80s | gritty | saturated | techno house bass rave synth electronica organic | -',
  'chip kick': 'chip 80s | hollow | crushed | retro | -',
  'tracker kick': 'tracker 90s | warm | lofi | retro bass | -',
  'hard kick': 'modern-synth modern | gritty dark | saturated | rave techno synth | -',
  'soft kick': 'acoustic timeless | warm clean | pristine | downtempo organic house | -',
  'deep kick': 'analog-box 80s | dark warm | pristine | techno house downtempo synth | -',
  'tight kick': 'modern-synth modern | clean | saturated | bass electronica rave | -',
  'lofi kick': 'sampler 90s | warm dark | lofi | downtempo | -',
  'tone kick': 'chip 80s | hollow | crushed | retro | -',
  // ---- snares ----
  'analog snare': 'analog-box 80s | warm | pristine | house synth techno organic | -',
  'crack snare': 'hybrid-box 80s | bright | saturated | house techno electronica organic | -',
  'chip snare': 'chip 80s | bright | crushed | retro | -',
  'tracker snare': 'tracker 90s | bright | lofi | retro | -',
  'gated snare': 'polysynth 80s | bright | saturated | synth house | -',
  'break snare': 'sampler 90s | gritty bright | saturated | bass downtempo techno | -',
  'lofi snare': 'sampler 90s | warm dark | lofi | downtempo | -',
  'white snare': 'modern-synth 90s | bright | saturated | rave bass electronica | -',
  'rim shot': 'analog-box 80s | clean woody | pristine | house techno downtempo organic rave | -',
  'tone snare': 'chip 80s | bright | crushed | retro | -',
  // ---- claps ----
  'hand clap': 'analog-box 80s | warm | pristine | house techno synth rave organic | -',
  'big clap': 'hybrid-box 90s | bright | saturated | rave bass techno | -',
  'chip clap': 'chip 80s | bright | crushed | retro | -',
  'snap': 'acoustic timeless | clean bright | pristine | downtempo organic house | -',
  // ---- hats and cymbals ----
  'metal hat': 'analog-box 80s | metallic | pristine | house techno synth organic electronica | -',
  'metal open': 'analog-box 80s | metallic | pristine | house techno synth bass rave downtempo electronica retro | -',
  'bright hat': 'hybrid-box 80s | bright metallic | pristine | techno house rave bass synth downtempo organic electronica | -',
  'bright open': 'hybrid-box 80s | bright metallic | pristine | techno house rave bass downtempo synth electronica | -',
  'noise hat': 'modern-synth 90s | clean bright | pristine | bass electronica house rave downtempo synth | -',
  'chip hat': 'chip 80s | bright | crushed | retro | -',
  'tracker hat': 'tracker 90s | bright | lofi | retro | -',
  'tracker open': 'tracker 90s | bright | lofi | retro | -',
  'shaker': 'acoustic timeless | airy | pristine | organic downtempo house | -',
  'ride': 'hybrid-box 80s | bright metallic | pristine | techno organic downtempo | -',
  'soft hat': 'sampler 90s | warm airy | lofi | downtempo techno organic | -',
  // ---- percussion ----
  'cowbell': 'analog-box 80s | hollow metallic | pristine | house synth | -',
  'conga': 'analog-box 80s | warm hollow | pristine | house techno electronica bass | -',
  'tom': 'analog-box 80s | warm | pristine | synth house retro | -',
  'clave': 'analog-box 80s | woody clean | pristine | techno downtempo house | -',
  'zap': 'modern-synth 90s | bright | pristine | rave synth | -',
  'blip': 'chip 80s | hollow | crushed | retro electronica | -',
  'metal perc': 'modern-synth 90s | gritty metallic | saturated | techno bass rave | -',
  // ---- basses ----
  'acid bass': 'monosynth 80s | gritty | saturated | house electronica rave | bassline melody',
  'acid square': 'monosynth 80s | gritty hollow | saturated | house rave electronica | bassline arpeggio melody',
  'boom bass': 'analog-box 80s | warm dark | saturated | synth house | bassline',
  'ladder bass': 'monosynth 70s | warm | saturated | house synth | bassline',
  'reese bass': 'modern-synth 90s | dark gritty | saturated | bass | bassline',
  'wobble bass': 'modern-synth modern | gritty | saturated | bass | bassline',
  'pulse bass': 'chip 80s | hollow | pristine | retro | bassline',
  'tracker bass': 'tracker 90s | warm | lofi | retro | bassline',
  'fm bass': 'fm 80s | bright | pristine | electronica bass synth | bassline',
  'sub bass': 'modern-synth timeless | dark clean | pristine | bass rave downtempo techno | bassline',
  'poly bass': 'polysynth 80s | warm | pristine | house techno synth | bassline',
  'ebm bass': 'monosynth 80s | gritty | saturated | synth techno | bassline',
  'chip bass': 'chip 80s | hollow | crushed | retro | bassline',
  'wave bass': 'chip 80s | bright | crushed | retro | bassline',
  'disco bass': 'monosynth 70s | bright warm | pristine | house synth | bassline',
  'dub bass': 'monosynth 70s | dark warm | saturated | techno downtempo | bassline',
  'psy bass': 'modern-synth modern | gritty | saturated | rave | bassline',
  // ---- leads ----
  'sid lead': 'chip 80s | hollow bright | pristine | retro | melody',
  'mono lead': 'monosynth 70s | warm | saturated | bass synth techno | melody',
  'supersaw': 'modern-synth 90s | bright | pristine | rave | melody chords',
  'square lead': 'chip 80s | hollow | crushed | retro synth | melody',
  'duty lead': 'chip 80s | hollow bright | crushed | retro | melody',
  'tracker lead': 'tracker 90s | bright | lofi | retro | melody',
  'fm bell': 'fm 80s | glassy bright | pristine | electronica downtempo | melody arpeggio',
  'e-piano': 'acoustic 70s | warm glassy | pristine | downtempo house electronica | chords melody',
  'hoover': 'modern-synth 90s | gritty | saturated | rave electronica | melody',
  'rave stab': 'modern-synth 90s | bright | pristine | rave house techno | chords',
  'synth brass': 'polysynth 80s | bright | pristine | synth | chords melody',
  'whistle': 'modern-synth timeless | clean airy | pristine | downtempo techno | melody',
  'acid lead': 'monosynth 80s | gritty | saturated | techno rave house bass | melody',
  'poly lead': 'polysynth 80s | warm | pristine | synth house | melody',
  // ---- arps and plucks ----
  'pluck': 'modern-synth modern | bright | pristine | house techno rave bass | arpeggio melody',
  'chip arp': 'chip 80s | hollow bright | crushed | retro | arpeggio',
  'bell arp': 'fm 80s | glassy bright | pristine | electronica rave | arpeggio melody',
  'glass arp': 'fm 80s | glassy clean | pristine | downtempo electronica | arpeggio',
  'poly arp': 'polysynth 80s | warm | pristine | synth house techno bass rave | arpeggio',
  'tracker arp': 'tracker 90s | hollow | lofi | retro | arpeggio',
  'marimba': 'fm 80s | woody | pristine | downtempo electronica | arpeggio melody',
  // ---- pads ----
  'string machine': 'polysynth 70s | warm | pristine | house synth techno bass rave | chords texture',
  'poly pad': 'polysynth 80s | warm | pristine | synth house bass rave | chords texture',
  'warm pad': 'polysynth timeless | warm airy | pristine | downtempo techno bass rave | chords texture',
  'glass pad': 'fm 80s | glassy clean | pristine | downtempo electronica | chords texture',
  'dub chord': 'polysynth 90s | dark | saturated | techno house | chords',
  'organ': 'fm 90s | bright hollow | pristine | house bass | chords',
  'choir': 'polysynth 90s | airy | pristine | rave | chords texture',
  'chip pad': 'chip 80s | hollow | crushed | retro | chords',
  'tracker pad': 'tracker 90s | warm | lofi | retro | chords',
  'drone': 'modern-synth timeless | dark | saturated | techno downtempo bass | texture',
  // ---- plucked strings ----
  'nylon guitar': 'acoustic timeless | warm woody | pristine | organic downtempo | arpeggio chords melody',
  'steel guitar': 'acoustic timeless | bright metallic | pristine | organic | arpeggio chords',
  'muted guitar': 'acoustic 70s | woody | pristine | organic house | arpeggio',
  'harp': 'orchestral timeless | clean glassy | pristine | downtempo | arpeggio',
  'koto': 'acoustic timeless | bright woody | pristine | organic house | melody arpeggio',
  'pizzicato': 'orchestral timeless | woody | pristine | downtempo | arpeggio bassline',
  'banjo': 'acoustic timeless | bright metallic | pristine | organic | arpeggio',
  'clav': 'acoustic 70s | gritty bright | saturated | organic house | chords arpeggio',
  'sitar': 'acoustic timeless | gritty metallic | saturated | organic | melody',
  'dulcimer': 'acoustic timeless | bright metallic | pristine | organic electronica | arpeggio melody',
  'upright bass': 'acoustic timeless | warm woody | pristine | organic downtempo house | bassline',
  'pluck bass': 'acoustic timeless | gritty | saturated | electronica organic | bassline',
  'fretless bass': 'acoustic 80s | warm | pristine | organic house | bassline',
  // ---- mallets ----
  'marimba bar': 'acoustic timeless | warm woody | pristine | organic electronica house | arpeggio melody',
  'vibraphone': 'acoustic timeless | clean metallic | pristine | organic downtempo | melody chords',
  'glockenspiel': 'orchestral timeless | bright glassy | pristine | electronica | melody',
  'xylophone': 'orchestral timeless | bright woody | pristine | electronica | melody arpeggio',
  'church bell': 'orchestral timeless | dark metallic | pristine | downtempo | texture',
  'tubular bell': 'orchestral timeless | bright metallic | pristine | downtempo | arpeggio melody',
  'kalimba': 'acoustic timeless | warm woody | pristine | organic house | arpeggio',
  'steel drum': 'acoustic timeless | bright hollow | pristine | organic house | melody',
  'music box': 'acoustic timeless | bright glassy | lofi | downtempo electronica | melody arpeggio',
  'glass harp': 'acoustic timeless | clean glassy | pristine | electronica downtempo | chords texture',
  'gamelan': 'acoustic timeless | metallic | pristine | organic electronica | arpeggio texture',
  'toy piano': 'acoustic timeless | bright glassy | lofi | electronica downtempo | melody',
  // ---- toms and hand drums ----
  'low tom': 'acoustic timeless | warm hollow | pristine | organic | -',
  'mid tom': 'acoustic timeless | warm hollow | pristine | organic | -',
  'high tom': 'acoustic timeless | warm hollow | pristine | organic downtempo | -',
  'conga hi': 'acoustic timeless | warm hollow | pristine | organic house | -',
  'conga low': 'acoustic timeless | warm hollow | pristine | organic house | -',
  'bongo': 'acoustic timeless | bright hollow | pristine | organic house downtempo | -',
  'timpani': 'orchestral timeless | dark | pristine | downtempo | -',
  'tabla': 'acoustic timeless | warm hollow | pristine | organic house | -',
  'wood block': 'acoustic timeless | woody bright | pristine | electronica organic | -',
  'agogo': 'acoustic timeless | metallic bright | pristine | organic house | -',
  'ride bell': 'acoustic timeless | bright metallic | pristine | organic house downtempo | -',
  'crash': 'acoustic timeless | bright metallic | pristine | downtempo organic | -',
  'tambourine': 'acoustic timeless | bright metallic | pristine | organic house | -',
  // ---- organs ----
  'tonewheel jazz': 'tonewheel 70s | warm | pristine | organic | chords',
  'tonewheel full': 'tonewheel 70s | gritty bright | saturated | house organic | chords melody',
  'gospel organ': 'tonewheel 70s | warm | pristine | house organic | chords',
  'ballad organ': 'tonewheel 70s | warm airy | pristine | downtempo organic | chords texture',
  'church organ': 'tonewheel timeless | clean airy | pristine | downtempo | chords texture',
  'combo organ': 'tonewheel 70s | bright hollow | pristine | synth organic | chords melody',
  'flute organ': 'tonewheel 70s | clean hollow | pristine | downtempo organic | chords melody',
  // ---- electric pianos ----
  'wurli': 'acoustic 70s | warm gritty | saturated | house downtempo organic | chords',
  'dx tine': 'fm 80s | glassy bright | pristine | synth downtempo | chords',
  'bell piano': 'fm 80s | glassy bright | pristine | house electronica | chords melody',
  // ---- ensembles ----
  'string ensemble': 'orchestral timeless | warm airy | pristine | downtempo house | chords texture',
  'synth strings': 'polysynth 80s | warm | pristine | synth | chords texture',
  'brass section': 'orchestral 70s | bright | pristine | organic house | chords melody',
  'horn stab': 'orchestral 70s | bright | pristine | house organic | chords',
  'choir aah': 'orchestral timeless | warm airy | pristine | house downtempo | chords texture',
  'choir ooh': 'orchestral timeless | dark airy | pristine | house downtempo | chords texture',
  // ---- voices and winds ----
  'vox lead': 'modern-synth modern | airy | pristine | downtempo house | melody',
  'talk bass': 'modern-synth modern | gritty | saturated | bass synth | bassline',
  'flute': 'acoustic timeless | airy clean | pristine | downtempo organic | melody',
  'ocarina': 'acoustic timeless | hollow clean | pristine | organic downtempo | melody',
  'reed lead': 'acoustic timeless | gritty hollow | saturated | organic | melody',
  'slap bass': 'fm 80s | bright | saturated | organic synth | bassline',
  'organ bass': 'tonewheel 70s | warm | pristine | house organic | bassline',
  // ---- fx ----
  'wind': 'acoustic timeless | airy | pristine | downtempo | texture',
  'crystal pad': 'acoustic timeless | bright glassy | pristine | downtempo electronica | chords texture',
  'sweep pad': 'modern-synth timeless | dark | saturated | techno downtempo | texture',
  'clarinet': 'acoustic timeless | warm woody | pristine | organic downtempo | melody',
  'pan pipe': 'acoustic timeless | airy hollow | pristine | organic downtempo | melody',
  'violin': 'orchestral timeless | warm bright | pristine | organic downtempo | melody',
  'cello': 'orchestral timeless | warm dark | pristine | organic downtempo | melody',
  'low strings': 'orchestral timeless | warm dark | pristine | downtempo organic | chords texture',
  'trumpet': 'orchestral timeless | bright metallic | pristine | organic house | melody',
  'trombone': 'orchestral timeless | warm | pristine | organic house | melody',
  'muted trumpet': 'orchestral timeless | dark hollow | pristine | downtempo organic | melody',
  'solo voice': 'orchestral timeless | warm airy | pristine | downtempo house | melody',
  'breathy vox': 'modern-synth modern | airy | pristine | downtempo house | melody',
  'low choir': 'orchestral timeless | dark warm | pristine | house downtempo | chords texture',
  'grand piano': 'acoustic timeless | warm bright | pristine | downtempo house organic electronica | chords melody',
  'upright piano': 'acoustic timeless | warm woody | pristine | downtempo house organic | chords melody',
  'honky tonk': 'acoustic timeless | bright gritty | saturated | organic house | chords',
  'felt piano': 'acoustic timeless | dark warm | pristine | downtempo electronica | chords melody',
  'stage piano': 'acoustic 70s | warm bright | saturated | downtempo house organic | chords melody',
};

/** Traits of every sound with an entry, by name. */
export const TRAITS: Record<string, Traits> = {};
for (const [name, s] of Object.entries(T)) {
  const [head, character, texture, families, uses] = s.split('|').map(x => x.trim().split(/\s+/));
  const slot = CATALOGUE[name]?.category;
  const affinity: Record<string, number> = {};
  if (families[0] !== '-') families.forEach((f, i) => { affinity[FAMILIES[f] ?? f] = i ? 0.5 : 1; });
  TRAITS[name] = {
    slot,
    drum: PADS.includes(slot),
    lineage: head[0] as Lineage,
    era: head[1] as Era,
    character: character as Character[],
    texture: texture[0] as Texture,
    affinity,
    uses: uses[0] === '-' ? [] : uses as Use[],
  };
}

/** Traits of a sound, or null if it has none. */
export function traitsOf(name: string): Traits | null {
  return TRAITS[name] ?? null;
}
