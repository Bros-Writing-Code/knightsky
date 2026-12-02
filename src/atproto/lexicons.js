// @ts-check
/**
 * lexicons.js — the app's Lexicon schemas, shared by the record writer (checks before writing,
 * because the PDS does not know our Lexicons) and the game watcher (checks untrusted records).
 */
import { Lexicons } from '@atproto/lexicon';
import gameLexicon from './lexicons/app/knightsky/game.json';
import rejectLexicon from './lexicons/app/knightsky/reject.json';
import strongRefLexicon from './lexicons/com/atproto/repo/strongRef.json';

// JSON imports are typed loosely (`lexicon: number`, not `1`), hence the cast.
export const lexicons = new Lexicons(
  /** @type {import('@atproto/lexicon').LexiconDoc[]} */ (
    /** @type {unknown} */ ([strongRefLexicon, gameLexicon, rejectLexicon])
  ),
);
