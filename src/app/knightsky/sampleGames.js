// @ts-check
// Placeholder games for the My games screen until the watchGames adapter exists.
// Copied from the design mockup (design/claude-design-artifacts/Home.dc.html).
// The cards open Play without a game, because sample games have no real game ID to select.

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const MINUTE = 60 * 1000;

/** @type {import('./myGamesModel.js').LiveGame[]} */
export const SAMPLE_LIVE = [
  {
    id: 'live-kai',
    href: '../play.html',
    opponent: { name: 'Kai Mercer', handle: 'kaimercer.bsky.social' },
    control: 'Blitz · 5 min + 3 sec',
    moveNumber: 18,
    fen: 'r2q1rk1/pp1nbppp/2p1pn2/3p4/2PP1B2/2N1PN2/PP3PPP/R2QKB1R w KQ - 0 18',
    lastMove: ['g8', 'f6'],
    yourColor: 'white',
    yourTurn: true,
    yourClockMs: 3 * MINUTE + 41000,
    theirClockMs: 4 * MINUTE + 12000,
  },
  {
    id: 'live-maya',
    href: '../play.html',
    opponent: { name: 'Maya Chen', handle: 'mayachen.bsky.social' },
    control: 'Rapid · 10 min + 5 sec',
    moveNumber: 11,
    fen: 'r1bqk2r/pp2bppp/2nppn2/8/3NP3/2N1B3/PPP1BPPP/R2QK2R w KQkq - 0 11',
    lastMove: ['f8', 'e7'],
    yourColor: 'black',
    yourTurn: false,
    yourClockMs: 9 * MINUTE + 20000,
    theirClockMs: 8 * MINUTE + 47000,
  },
];

/**
 * @param {string} id
 * @param {string} name
 * @param {string} lastMoveText
 * @param {boolean} yourTurn
 * @param {number} msLeft
 * @param {string} placement
 * @param {string[]} lastMove
 * @returns {import('./myGamesModel.js').CorrespondenceGame}
 */
function corr(id, name, lastMoveText, yourTurn, msLeft, placement, lastMove) {
  return {
    id,
    href: '../play.html',
    opponent: { name, handle: `${id}.bsky.social` },
    fen: `${placement} w - - 0 1`,
    lastMove,
    yourColor: 'white',
    yourTurn,
    lastMoveText,
    msLeft,
  };
}

/** @type {import('./myGamesModel.js').CorrespondenceGame[]} */
export const SAMPLE_CORRESPONDENCE = [
  corr(
    'ana',
    'Ana Ruiz',
    'Played Nc6 · 2 h ago',
    true,
    22 * HOUR,
    'r1bq1rk1/pp2bppp/2n2n2/2pp4/3P4/2N1PN2/PP2BPPP/R1BQ1RK1',
    ['b8', 'c6'],
  ),
  corr(
    'theo',
    'Theo Park',
    'Played a6 · 15 h ago',
    true,
    2 * DAY + 9 * HOUR,
    'rnbqkb1r/1p2pppp/p2p1n2/8/3NP3/2N5/PPP2PPP/R1BQKB1R',
    ['a7', 'a6'],
  ),
  corr(
    'lena',
    'Lena Vos',
    'You played Bf4 · 8 h ago',
    false,
    2 * DAY + 16 * HOUR,
    'rnbqkb1r/ppp1pppp/5n2/3p4/3P1B2/5N2/PPP1PPPP/RN1QKB1R',
    ['c1', 'f4'],
  ),
  corr(
    'rin',
    'Rin Okada',
    'Played Bf5 · yesterday',
    true,
    5 * HOUR,
    'rn1qkbnr/pp2pppp/2p5/3pPb2/3P4/8/PPP2PPP/RNBQKBNR',
    ['c8', 'f5'],
  ),
  corr(
    'sam',
    'Sam Idowu',
    'You played Bc4 · 3 days ago',
    false,
    4 * DAY,
    'r1bqkbnr/pppp1ppp/2n5/4p3/2B1P3/5N2/PPPP1PPP/RNBQK2R',
    ['f1', 'c4'],
  ),
  corr(
    'noah',
    'Noah Bell',
    'Played e5 · 4 days ago',
    true,
    3 * DAY,
    'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR',
    ['e7', 'e5'],
  ),
  corr(
    'priya',
    'Priya Nair',
    'You played Nf3 · 1 h ago',
    false,
    13 * DAY,
    'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R',
    ['g1', 'f3'],
  ),
  corr(
    'elif',
    'Elif Kaya',
    'Played Nf6 · 6 h ago',
    true,
    6 * DAY,
    'rnbqkb1r/pppppppp/5n2/8/3P4/8/PPP1PPPP/RNBQKBNR',
    ['g8', 'f6'],
  ),
];
