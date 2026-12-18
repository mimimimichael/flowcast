// Groove library: one-bar drum and bass patterns, grouped by style.
//
// A groove gives a line per role. Drums: 'X' accent, 'x' hit, 'o' ghost,
// '.' rest. Bass: a digit is a chord member to play, counted in the chord
// scale from the root ('0' root, '3' third, '5' fifth, '7' seventh, '8'
// octave, '2' '4' '6' the steps between), '-' holds it, '.' rests.
//
// With the `beat` knob set to a style, drum channels (and a bass that is
// not busy with its own generated line) play their role's line from one of
// that style's grooves. Each theme picks a groove; pattern letters after A
// take the next ones, so a B part has a different but related beat.
// Channels whose role has no line in the groove keep their own rhythm.
//
// Append-only: the order decides which groove a theme gets.

export const GROOVES: Record<string, Record<string, string>[]> = {
  house: [
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xoXoxoXoxoXoxoXo', ohat: '..X...X...X...X.', perc: '...x.....x..x...', bass: '..0-..0-..0-..0-' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: '..X...X...X...X.', perc: 'x..x..x...x..x..', bass: '0..0..0.0..0..5.' },
    { kick: 'X...X...X...X..x', snare: '....X.......X...', hat: '..X...X.o.X...Xo', ohat: '..x...x...x.....', perc: '..x..x....x..x..', bass: '..0..0..0..0.0.5' },
    { kick: 'X...X...X...X...', snare: '....X..o....X...', hat: 'x.xxx.xxx.xxx.xx', bass: '0.0...0.0.5...0.' },
    { kick: 'X...X...X...X...', snare: '....X.......X..o', hat: '..X..xX...X..xX.', bass: '0-..0-.5..0-..3.' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xoXoxoXoxoXoxoXo', ohat: '..X...X...X...X.', bass: '0.8.0.8.0.8.0.8.' },
  ],
  techno: [
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: '..X...X...X...X.', perc: 'x..x..x..x..x...', bass: '..0...0...0...0.' },
    { kick: 'X...X...X...X...', hat: 'xxXxxxXxxxXxxxXx', ohat: '..x...x...x...x.', perc: '...x..x....x..x.', bass: '.0.0.0.0.0.0.0.0' },
    { kick: 'X..xX...X..xX...', snare: '........X.......', hat: '..X...X...X...X.', perc: 'x.x..x.x..x.x..x', bass: '.000.000.000.000' },
    { kick: 'X.....x...X..x..', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', perc: '..x..x..x..x..x.', bass: '0..0..0...0..0..' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'oXoXoXoXoXoXoXoX', ohat: '..X...X...X...X.', bass: '.0..0..0.0..0..0' },
    { kick: 'X...X...X...X...', hat: '..X...X...X...X.', perc: 'x..x..x..x..x..x', bass: '0-..............' },
  ],
  breaks: [
    { kick: 'X.X.......XX....', snare: '....X..x.x..X..x', hat: 'x.x.x.x.x.x.x.x.', bass: '0-....0-..0-....' },
    { kick: 'X.X...X...X..x..', snare: '....X..o.o..X..o', hat: 'x.x.x.x.x.x.x.x.', bass: '0..0..0...3.5...' },
    { kick: 'X......XX.X.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', ohat: '......X.......X.', bass: '0-.0-.0-..0-.5-.' },
    { kick: 'X..X......X.....', snare: '....X..X.X..X...', hat: 'x.xxx.xxx.xxx.xx', bass: '0..0......0..5..' },
    { kick: 'X.X...X..X......', snare: '....X.......X.o.', hat: 'xoxoxoxoxoxoxoxo', bass: '0-..0-.....3-5-.' },
  ],
  dnb: [
    { kick: 'X.........X.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', bass: '0-------....5---' },
    { kick: 'X.........XX....', snare: '....X..o....X..o', hat: 'x.xxx.x.x.xxx.x.', bass: '0---..0-......3-' },
    { kick: 'X......X..X.....', snare: '....X.......X...', hat: 'xxXxxxXxxxXxxxXx', bass: '0.....0...0.....' },
    { kick: 'X.X.......XX....', snare: '....X..x.x..X..x', hat: 'x.x.x.x.x.x.x.x.', bass: '0-------0---5---' },
    { kick: 'X.........X..x..', snare: '....X.o.....X...', hat: 'x.x.xxx.x.x.xxx.', ohat: '..............x.', bass: '0---------..7-5-' },
  ],
  garage: [
    { kick: 'X......X..X.....', snare: '....X.......X...', hat: '..X...X...X...X.', perc: 'x..x..x...x..x..', bass: '0-.0..0-..0..5-.' },
    { kick: 'X.....X...X..X..', snare: '....X..o....X...', hat: 'x.xxx.xxx.xxx.xx', bass: '0..0-..0..0-.5..' },
    { kick: 'X.......X.X.....', snare: '....X.......X..o', hat: '.xX..xX..xX..xX.', bass: '0-..0...0-..3-..' },
    { kick: 'X......X.X......', snare: '....X.......X...', hat: '..X.x.X...X.x.X.', ohat: '......x.......x.', bass: '0-..0-..0-.5-...' },
  ],
  hiphop: [
    { kick: 'X......X..X.....', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', bass: '0-----.0--..5---' },
    { kick: 'X.x.......X..x..', snare: '....X.......X...', hat: 'x.xxx.x.x.xxx.x.', bass: '0-..0-....3-5-..' },
    { kick: 'X.....x...X.....', snare: '....X..o....X.o.', hat: 'xoxoxoxoxoxoxoxo', bass: '0-------..3-5-0-' },
    { kick: 'X.......X.X.....', snare: '....X.......X...', hat: '..x...x...x...x.', bass: '0-------0---7---' },
    { kick: 'X..x......X.....', snare: '....X.......X..o', hat: 'x.x.x.xox.x.x.xo', bass: '0--.....0--.3-..' },
  ],
  trance: [
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: '..X...X...X...X.', ohat: '..X...X...X...X.', bass: '.000.000.000.000' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xxXxxxXxxxXxxxXx', bass: '..0...0...0...0.' },
    { kick: 'X...X...X...X...', hat: '..X...X...X...X.', perc: '.x.x.x.x.x.x.x.x', bass: '.00.00.00.00.00.' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'x.X.x.X.x.X.x.X.', perc: '...x...x...x..x.', bass: '..0...0...8...0.' },
  ],
  electro: [
    { kick: 'X.....X..X......', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', perc: '..x.....x.x.....', bass: '0..0..0...0..0..' },
    { kick: 'X......X..X.....', snare: '....X.......X..x', hat: 'xxx.xxx.xxx.xxx.', bass: '0-.0-.0-.0-.0-.5' },
    { kick: 'X..X..X.....X...', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', bass: '0.0.0.0.5.5.3.3.' },
    { kick: 'X.........X.X...', snare: '....X.......X...', hat: 'xxxxxxxxxxxxxxxx', perc: '.......x.......x', bass: '0-..0-..0.0.0-..' },
  ],
  disco: [
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'x.X.x.X.x.X.x.X.', ohat: '..X...X...X...X.', bass: '0.8.0.8.0.8.0.8.' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xXxXxXxXxXxXxXxX', bass: '0..8..0.0..8..5.' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: '..X...X...X...X.', bass: '0808080808080808' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'x.xxx.xxx.xxx.xx', ohat: '......X.......X.', bass: '..0.8.0.8.0.8.0.' },
    { kick: 'X...X...X...X...', snare: '....X..o....X...', hat: 'xoXoxoXoxoXoxoXo', bass: '0-.0.8.0-.0.8.5.' },
  ],
  dubstep: [
    { kick: 'X.........X.....', snare: '........X.......', hat: 'x.x.x.x.x.x.x.x.', bass: '0-------0---5---' },
    { kick: 'X......X........', snare: '........X.......', hat: 'x..x..x.x..x..x.', perc: '...x......x..x..', bass: '0---0-..0---..3-' },
    { kick: 'X.....X...X.....', snare: '........X.......', hat: 'xxx.x.x.xxx.x.x.', bass: '0-------........' },
  ],
  chip: [
    { kick: 'X.......X.......', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', bass: '0.8.0.8.5.8.0.8.' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xxxxxxxxxxxxxxxx', bass: '0.0.0.0.5.5.3.3.' },
    { kick: 'X..X..X...X..X..', snare: '....X.......X...', hat: 'x.x.x.x.x.x.x.x.', bass: '0..0..0.0..0..5.' },
    { kick: 'X.X...X.X...X.X.', snare: '....X.......X...', hat: 'x.xxx.xxx.xxx.xx', bass: '0.00.00.0.00.00.' },
  ],  // afro house: four-on-the-floor under shaker sixteenths and interlocking hand drums
  afro: [
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xoxXxoxXxoxXxoxX', ohat: '..x...x...x...x.', perc: 'x..x..x...x.x...', bass: '0-.0..0-..0..5..' },
    { kick: 'X...X...X...X...', hat: 'xoxoxoxoxoxoxoxo', ohat: '......X.......X.', perc: '..x.x..x..x.x..x', bass: '0..0..0.0..0..3.' },
    { kick: 'X...X...X...X..x', snare: '.......x....X...', hat: 'x.xxx.xxx.xxx.xx', perc: 'x.x..x.x.x..x.x.', bass: '..0..0..0..0.5..' },
    { kick: 'X...X...X...X...', snare: '....X.......X...', hat: 'xoXoxoXoxoXoxoXo', ohat: '..X...X...X...X.', perc: '...x..x...x..x..', bass: '0...0-..0...3-5-' },
  ],
};

// Append-only (enum register).
/** Values of the `groove` knob: off or a palette of the groove library. */
export const GROOVE_PALETTES = ['off', ...Object.keys(GROOVES)];

// Which line a role plays when its own is missing.
const ALIAS: Record<string, string> = { clap: 'snare', snare: 'clap' };

/** The line for a role in a groove, or null. */
export function grooveLine(groove: Record<string, string>, role: string): string | null {
  return groove[role] || groove[ALIAS[role]] || null;
}

// Bass digits: chord-scale steps above the root (the octave is added by the caller).
export const BASS_STEP: Record<string, number> = { 0: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 6 };
