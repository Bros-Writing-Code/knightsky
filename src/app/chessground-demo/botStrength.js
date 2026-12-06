// @ts-check
/**
 * botStrength.js — the bot's strength choices on the bot page (#141): the four presets plus any
 * Elo in Stockfish's range, picked with a slider. No bot change: createStockfishBot() already
 * takes `{ elo }`.
 */
import { ELO_RANGE } from '../../bot/stockfish.js';

/** @typedef {'easy' | 'medium' | 'hard' | 'max' | 'elo'} StrengthChoice */
/** @typedef {import('../../bot/stockfish.js').Level} Level */

export const DEFAULT_ELO = 1800;
export const ELO_STEP = 10;
const STORAGE_KEY = 'knightsky.botElo';
const PRESET_NAMES = { easy: 'Easy', medium: 'Medium', hard: 'Hard', max: 'Max' };

/**
 * The level to pass to the bot for a choice.
 *
 * @param {StrengthChoice} choice
 * @param {number} elo - The slider's value, used when `choice` is 'elo'.
 * @returns {Level}
 */
export function botLevel(choice, elo) {
  return choice === 'elo' ? { elo: clampElo(elo) } : choice;
}

/**
 * How to name the opponent during the game. Stockfish's Elo isn't on the same scale as
 * lichess or chess.com ratings, so it's shown as approximate.
 *
 * @param {StrengthChoice} choice
 * @param {number} elo
 * @returns {string} e.g. "vs Stockfish ≈1800" or "vs Bot Easy"
 */
export function opponentLabel(choice, elo) {
  return choice === 'elo' ? `vs Stockfish ≈${clampElo(elo)}` : `vs Bot ${PRESET_NAMES[choice]}`;
}

/**
 * Keeps an Elo inside the bot's range, on the slider's step.
 *
 * @param {number} elo
 * @returns {number}
 */
export function clampElo(elo) {
  if (!Number.isFinite(elo)) {
    return DEFAULT_ELO;
  }
  const stepped = ELO_RANGE.min + Math.round((elo - ELO_RANGE.min) / ELO_STEP) * ELO_STEP;
  return Math.min(ELO_RANGE.max, Math.max(ELO_RANGE.min, stepped));
}

/**
 * The Elo chosen earlier in this browser session, so "New game" and a reload keep it.
 *
 * @param {Pick<Storage, 'getItem'> | undefined} storage
 * @returns {number}
 */
export function loadElo(storage) {
  try {
    const saved = storage?.getItem(STORAGE_KEY);
    return saved ? clampElo(Number(saved)) : DEFAULT_ELO;
  } catch {
    return DEFAULT_ELO; // storage can be blocked; the default is fine
  }
}

/**
 * @param {Pick<Storage, 'setItem'> | undefined} storage
 * @param {number} elo
 */
export function saveElo(storage, elo) {
  try {
    storage?.setItem(STORAGE_KEY, String(clampElo(elo)));
  } catch {
    // Not remembering the choice is fine.
  }
}
