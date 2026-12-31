// Figures: written lines for a part, played as written.
//
// A generated line is a rhythm and a contour drawn by hash; it knows
// neither the instrument that plays it nor what the genre's players do
// with that instrument. A figure is the opposite: a line taken from how a
// style is documented to be played, written down bar by bar. A part with a
// `figure` plays it in every pattern of every theme: no motif cells, no
// answers moved up or down, no turnarounds, no variation rows. Chords and
// key still come from the harmony, so the figure follows the progression,
// and the arrangement still decides when the part plays.
//
// One string of 16 rows per bar; a figure of two bars needs patternBars 2.
//   chords (role pad)   'X' accented stab, 'x' stab, '-' holds it a row
//                       longer, '.' rest. The voicing is the voice-led
//                       chord in close position at the part's octave: it
//                       never jumps a register.
//   bass                the groove library's notation (src/grooves.ts): a
//                       digit is a chord member ('0' root, '5' fifth, '8'
//                       octave), '-' holds it, '.' rests.
//
// Append-only (enum register): a share string names a figure by index.

export const FIGURES: Record<string, string[]> = {
  // Chicago piano house, spread chords: eight stabs over two bars pushed
  // off the beat, the third of each bar held twice as long (MusicRadar,
  // "How to create classic Chicago house spread piano chords": triads
  // around middle C, 16th-note stabs, about 124 bpm).
  'piano house': ['X...x...x-.x..x.', '..x..x..x-.x..x.'],
  // The left hand of the same figure: the root under every stab (the same
  // tutorial copies the lowest note of each chord into the bass line).
  'piano house bass': ['0...0...0-.0..0.', '..0..0..0-.0..0.'],
  // The off-beat house bass: the root between the kicks, never under one.
  'offbeat bass': ['..0-..0-..0-..0-'],
};

export const FIGURE_NAMES = Object.keys(FIGURES);
