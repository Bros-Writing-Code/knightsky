import { describe, expect, it, vi } from 'vitest';
import {
  TONES,
  UNLOCK_EVENTS,
  createSoundPlayer,
  isCastling,
  soundForMove,
  unlockOnGesture,
} from '../sounds.js';

const move = (fields) => ({
  uci: 'e2e4',
  captured: false,
  castled: false,
  inCheck: false,
  gameOver: false,
  ...fields,
});

describe('soundForMove', () => {
  it('picks the most important sound', () => {
    expect(soundForMove(move())).toBe('move');
    expect(soundForMove(move({ captured: true }))).toBe('capture');
    expect(soundForMove(move({ uci: 'e1g1', castled: true }))).toBe('castle');
    expect(soundForMove(move({ uci: 'a7a8q', captured: true }))).toBe('promote');
    expect(soundForMove(move({ captured: true, inCheck: true }))).toBe('check');
    expect(soundForMove(move({ inCheck: true, gameOver: true }))).toBe('end');
  });

  it('calls castling only a king moving two files, not a rook capturing on the same squares', () => {
    const castlingReady = 'r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1';
    expect(isCastling(castlingReady, 'e1g1')).toBe(true);
    expect(isCastling(castlingReady, 'e8c8')).toBe(true);
    expect(isCastling(castlingReady, 'e1f1')).toBe(false);
    // A rook on e1 capturing on g1 uses the castling squares but is not castling.
    expect(isCastling('4k3/8/8/8/8/8/8/K3R1n1 w - - 0 1', 'e1g1')).toBe(false);
  });
});

describe('TONES', () => {
  it('gives a refused move its own falling tone', () => {
    const { refused, ...others } = TONES;
    expect(refused.then).toBeLessThan(refused.frequency);
    for (const tone of Object.values(others)) {
      expect(tone).not.toEqual(refused);
      expect(tone.then === undefined || tone.then > tone.frequency).toBe(true);
    }
  });
});

describe('createSoundPlayer', () => {
  const fakeContext = () => {
    const node = () => ({
      connect: vi.fn(function connect(next) {
        return next;
      }),
      start: vi.fn(),
      stop: vi.fn(),
      frequency: {},
      gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
    });
    return {
      state: 'running',
      currentTime: 0,
      destination: {},
      createOscillator: vi.fn(node),
      createGain: vi.fn(node),
      resume: vi.fn(),
    };
  };
  const memory = () => {
    const values = new Map();
    return { getItem: (k) => values.get(k) ?? null, setItem: (k, v) => values.set(k, v) };
  };

  it('plays a tone, two for sounds that rise', () => {
    const context = fakeContext();
    const player = createSoundPlayer({ createContext: () => context });
    player.play('move');
    expect(context.createOscillator).toHaveBeenCalledTimes(1);
    player.play('check');
    expect(context.createOscillator).toHaveBeenCalledTimes(3);
  });

  it('unlock() creates a suspended context and wakes it, without playing anything', async () => {
    const context = { ...fakeContext(), state: 'suspended' };
    context.resume = vi.fn(async () => {
      context.state = 'running';
    });
    const createContext = vi.fn(() => context);
    const player = createSoundPlayer({ createContext });
    expect(await player.unlock()).toBe(true);
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(context.resume).toHaveBeenCalled();
    expect(context.createOscillator).not.toHaveBeenCalled();
  });

  it('unlock() says false when the browser keeps audio suspended (#192 review)', async () => {
    const context = { ...fakeContext(), state: 'suspended', resume: vi.fn(async () => {}) };
    const player = createSoundPlayer({ createContext: () => context });
    expect(await player.unlock()).toBe(false);
  });

  it('stays silent when muted, and remembers mute', () => {
    const context = fakeContext();
    const storage = memory();
    createSoundPlayer({ storage, createContext: () => context }).setMuted(true);
    const player = createSoundPlayer({ storage, createContext: () => context });
    expect(player.isMuted()).toBe(true);
    player.play('capture');
    expect(context.createOscillator).not.toHaveBeenCalled();
  });

  it('never throws when audio is unavailable', () => {
    const player = createSoundPlayer({
      createContext: () => {
        throw new Error('no audio');
      },
    });
    expect(() => player.play('end')).not.toThrow();
  });
});

describe('unlockOnGesture', () => {
  /** A stand-in for document that can fire its listeners. */
  function fakeTarget() {
    const listeners = new Map();
    return {
      addEventListener: (type, fn) => listeners.set(type, fn),
      removeEventListener: (type, fn) => listeners.get(type) === fn && listeners.delete(type),
      fire: (type) => listeners.get(type)?.(),
      types: () => [...listeners.keys()],
    };
  }

  it('listens on pointerup, touchend and keydown, not pointerdown (#192 review)', () => {
    const target = fakeTarget();
    unlockOnGesture({ unlock: async () => false }, target);
    expect(target.types()).toEqual([...UNLOCK_EVENTS]);
    expect(target.types()).not.toContain('pointerdown');
  });

  it('keeps trying on later taps until audio runs, then stops listening', async () => {
    const target = fakeTarget();
    const results = [false, true];
    const unlock = vi.fn(async () => results.shift() ?? true);
    unlockOnGesture({ unlock }, target);
    target.fire('pointerup'); // the first tap doesn't manage it
    await Promise.resolve();
    expect(target.types()).toHaveLength(3);
    target.fire('touchend'); // the next one does
    await vi.waitFor(() => expect(target.types()).toEqual([]));
    expect(unlock).toHaveBeenCalledTimes(2);
  });
});
