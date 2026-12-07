// @ts-check
/**
 * sounds.js — short move sounds like lichess (QoL 9 of #95): move, capture, check, castle,
 * promotion, game end, low time and a refused move, with a mute switch remembered for the session. The sounds
 * are simple tones made with the Web Audio API, so there are no audio files to license or load.
 * Shared by every board page.
 */

/**
 * @typedef {'move' | 'capture' | 'check' | 'castle' | 'promote' | 'end' | 'lowTime' | 'refused'}
 *   SoundKind
 */
/** @typedef {{ frequency: number, duration: number, type: OscillatorType, then?: number }} Tone */

/** Each sound: a short tone, optionally followed by a second one. */
/** @type {Record<SoundKind, Tone>} */
export const TONES = {
  move: { frequency: 440, duration: 0.06, type: 'triangle' },
  capture: { frequency: 300, duration: 0.09, type: 'square' },
  check: { frequency: 660, duration: 0.08, type: 'sawtooth', then: 880 },
  castle: { frequency: 440, duration: 0.05, type: 'triangle', then: 520 },
  promote: { frequency: 520, duration: 0.07, type: 'triangle', then: 780 },
  end: { frequency: 392, duration: 0.25, type: 'sine', then: 523 },
  lowTime: { frequency: 880, duration: 0.05, type: 'square' },
  // A falling tone, the only one that goes down: a piece can't move (check or a pin, #148).
  refused: { frequency: 220, duration: 0.08, type: 'square', then: 165 },
};

const STORAGE_KEY = 'knightsky.muted';
const VOLUME = 0.08;

/**
 * Which sound a move makes. The most important wins: game end, then check, then promotion,
 * castling, capture, and a plain move.
 *
 * @param {{ uci: string, captured: boolean, castled: boolean, inCheck: boolean,
 *   gameOver: boolean }} move
 *   `captured` is whether a piece was taken (en passant included); `castled` comes from
 *   isCastling().
 * @returns {SoundKind}
 */
export function soundForMove({ uci, captured, castled, inCheck, gameOver }) {
  if (gameOver) {
    return 'end';
  }
  if (inCheck) {
    return 'check';
  }
  if (uci.length === 5) {
    return 'promote';
  }
  if (castled) {
    return 'castle';
  }
  return captured ? 'capture' : 'move';
}

/**
 * Whether a move is castling: the king moving two files. The squares alone are not enough, since
 * a rook or queen can also move from e1 to g1.
 *
 * @param {string} fen - The position before the move.
 * @param {string} uci
 */
export function isCastling(fen, uci) {
  const rank = fen.split(' ')[0].split('/')[8 - Number(uci[1])] ?? '';
  const squares = rank.replace(/\d/g, (n) => '.'.repeat(Number(n)));
  const piece = squares[uci.charCodeAt(0) - 'a'.charCodeAt(0)];
  return piece?.toLowerCase() === 'k' && Math.abs(uci.charCodeAt(2) - uci.charCodeAt(0)) === 2;
}

/**
 * Events that count as a tap or key press for starting audio. On touch screens `pointerdown`
 * comes before the browser treats the tap as a user gesture, so it can't start audio; `pointerup`
 * and `touchend` can (#192 review).
 */
export const UNLOCK_EVENTS = /** @type {const} */ (['pointerup', 'touchend', 'keydown']);

/**
 * Unlocks a sound player on taps and key presses until its audio is running, then stops
 * listening. A tap that doesn't manage it (e.g. the very first one on iOS) is followed by another.
 *
 * @param {{ unlock: () => Promise<boolean> }} player
 * @param {Pick<EventTarget, 'addEventListener' | 'removeEventListener'>} target - e.g. document
 */
export function unlockOnGesture(player, target) {
  let done = false;
  function onGesture() {
    void player.unlock().then((running) => {
      if (running && !done) {
        done = true;
        for (const type of UNLOCK_EVENTS) {
          target.removeEventListener(type, onGesture);
        }
      }
    });
  }
  for (const type of UNLOCK_EVENTS) {
    target.addEventListener(type, onGesture);
  }
}

/**
 * Creates the sound player for a page.
 *
 * @param {{ storage?: Pick<Storage, 'getItem' | 'setItem'>,
 *   createContext?: () => AudioContext }} [options] - Replaceable for tests.
 */
export function createSoundPlayer({ storage, createContext } = {}) {
  let muted = readMuted(storage);
  /** @type {AudioContext | null} */
  let context = null;

  /** @returns {AudioContext} The context, created or woken up if suspended. */
  function audio() {
    context ??= createContext ? createContext() : new AudioContext();
    if (context.state === 'suspended') {
      void context.resume(); // allowed once the page has had a click
    }
    return context;
  }

  return {
    /** @param {SoundKind} kind */
    play(kind) {
      if (muted) {
        return;
      }
      try {
        playTone(audio(), TONES[kind]);
      } catch {
        // No audio (old browser or blocked): play silently.
      }
    },

    /**
     * Gets audio ready; call it from inside a tap or click. iOS Safari only starts audio from a
     * user gesture, and a sound such as the bot's reply plays later, outside one (#192).
     *
     * @returns {Promise<boolean>} Whether audio is running now; if not, try again on the next tap.
     */
    async unlock() {
      try {
        const ready = audio();
        if (ready.state !== 'running') {
          await ready.resume();
        }
        return ready.state === 'running';
      } catch {
        return false; // no audio, or the browser refused this time
      }
    },

    isMuted() {
      return muted;
    },

    /** @param {boolean} value */
    setMuted(value) {
      muted = value;
      try {
        storage?.setItem(STORAGE_KEY, String(value));
      } catch {
        // Not remembering is fine.
      }
    },
  };
}

/** @param {Pick<Storage, 'getItem'> | undefined} storage */
function readMuted(storage) {
  try {
    return storage?.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

/**
 * @param {AudioContext} context
 * @param {Tone} tone
 */
function playTone(context, { frequency, duration, type, then }) {
  const start = context.currentTime;
  for (const [index, pitch] of [frequency, then].entries()) {
    if (pitch === undefined) {
      continue;
    }
    const at = start + index * duration;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = type;
    oscillator.frequency.value = pitch;
    gain.gain.setValueAtTime(VOLUME, at);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + duration);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + duration);
  }
}
