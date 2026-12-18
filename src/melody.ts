// Melody library: rhythm cells and contours that the theory composer
// combines into lead phrases.
//
// A rhythm cell is one bar of 16 rows: 'x' starts a note, '-' holds it, '.'
// rests. Half-bar cells use the first 8 rows. A contour is a short line of
// scale steps relative to the phrase's starting note (0 = the tonic of the
// key, 7 = an octave up in a seven-note scale).
//
// The composer picks a rhythm close to the channel's density and a contour
// by hash, writes the contour onto the onsets, and snaps notes to the
// current chord when they are played: strong notes (on a beat or long) to
// chord tones, the others to the chord scale. So a line keeps its shape
// across chord changes instead of moving in parallel with the chord root.
//
// Both lists are append-only in spirit: their order decides which entry a
// hash picks, so reordering changes every station.

export const MELODY_RHYTHMS = [
  'x..x..x.x..x..x.', 'x.x.x...x.x.x...', 'x---x---x.x.x---', 'x..x..x...x.x...', '..x..x..x..x.x..',
  'x.xx.x.xx.x.x.x.', 'x-----x-x-----x-', 'x---..x-..x-x---', '.x.x.x.x.x.x.x.x', 'x..x.x..x..x.x..',
  'x-x-x-x-x---x---', 'x.....x.....x...', 'x--x--x-x--x--x-', '..x-..x-..x-x-x-', 'x---x---x---x---',
  'x-------x---x---', '.x..x..x.x..x..x', 'x.x..x.x..x.x...', 'x-.x-.x-.x-.x-..', 'xxx.x.x.xxx.x.x.',
  'x...x.x...x.x...', 'x.x.x.x.x---x---', '...x..x...x..x..', 'x---------x-x-x-', 'x-x-..x-x-..x-x-',
  'x..x..x.....x.x.', 'x.x.x.xx.x.x.x..', 'x-..x-..x-x-x-..', '..x...x...x.x...', 'x--x--x---x-x---',
  'x-x.x-x.x-x.x---', 'x---------------', 'x-------........', 'x---x---........', '.x.x..x..x.x..x.',
  'x.xx..x.xx..x...', 'x..x..x-x---....', '..x.x.x.x.x.....', 'x-.xx-.xx-.xx---', 'x.x.x.x.x.x.x.x.',
  'xxx.xxx.xxx.xx.x', 'x.xxx.xxx.xxx.xx', 'xxxxxxxx.x.x.x.x', 'xx.xx.xx.xx.xx.x', 'xxxxxxxxxxxxxxxx',
];

export const MELODY_CONTOURS = [
  [0, 2, 4, 2], [0, 1, 2, 4], [4, 2, 1, 0], [0, 2, 1, 4, 3, 2], [0, -1, 0, 2], [2, 1, 0, -1, 0],
  [0, 4, 3, 2, 1], [0, 2, 4, 5, 4, 2], [4, 4, 2, 0], [0, 0, 2, 4], [0, 2, 0, 4, 2], [7, 6, 4, 2],
  [0, 1, 0, -1, 0, 2], [2, 4, 2, 1, 0], [0, 3, 2, 1], [4, 5, 4, 2, 0], [0, 2, 4, 7, 4], [0, -2, -1, 0],
  [2, 0, 1, -1, 0], [0, 4, 2, 5, 4], [4, 2, 4, 2, 1, 0], [0, 1, 2, 1], [0, 2, 3, 4, 2], [5, 4, 2, 4],
  [0, 0, 0, 2], [0, -1, -3, -1, 0], [2, 3, 4, 2, 0], [0, 2, 1, 0, -1, 0], [4, 3, 4, 2], [0, 4, 5, 4, 2, 0],
  [2, 2, 1, 0], [0, 2, 4, 3, 1, -1], [4, 6, 5, 4], [0, -1, 1, 0, 2, 1], [7, 4, 5, 2], [0, 5, 4, 2, 1, 0],
];

/** Onset rows and note lengths of a rhythm cell cut to `rows` (8 or 16). */
export function rhythmCell(i: number, rows: number) {
  const s = MELODY_RHYTHMS[i].slice(0, rows);
  const out = [];
  for (let r = 0; r < rows; r++) {
    if (s[r] !== 'x') continue;
    let len = 1;
    while (r + len < rows && s[r + len] === '-') len++;
    out.push({ r, len });
  }
  return out;
}
