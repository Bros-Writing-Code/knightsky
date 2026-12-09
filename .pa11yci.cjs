// pa11y-ci loads this file with require(), so it uses module.exports instead of export.
// The .cjs extension allows that here, although package.json makes our other files ES modules.
// Same rule as vite.config.js, so these URLs always match where the site is served.
const siteUrl = process.env.SITE_URL;
const base = `http://localhost:4173${siteUrl ? new URL(siteUrl).pathname : '/'}`;

module.exports = {
  defaults: {
    standard: 'WCAG2AA', // WCAG 2 level AA
    runners: ['axe', 'htmlcs'], // two rule engines; each catches issues the other misses
    ignore: [
      // Duplicate id (#78): chessground draws two SVG layers that share the id "cg-filter-blur".
      // WCAG 2.2 removed this criterion (4.1.1 Parsing), and nothing uses the id for labels or
      // ARIA. axe still reports the duplicate ids that matter.
      'WCAG2AA.Principle4.Guideline4_1.4_1_1.F77',
    ],
    // The board's coordinates (#78): axe can't see the board image under them, so it measures
    // them against the page background. Their real contrast is 8.3:1 on light squares and
    // 4.5:1 on dark ones (play.css), which passes AA.
    hideElements: '#board .board-coordinates',
  },
  // The sign-in page and the Play screen, as a guest against the computer.
  urls: [base, `${base}play.html?mode=bot`],
};
