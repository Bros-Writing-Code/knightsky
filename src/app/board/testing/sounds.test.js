import { describe, expect, it, vi } from 'vitest';
import { TONES, createSoundPlayer, soundForMove } from '../sounds.js';

const sound = (/** @type {string} */ san, gameOver = false) => soundForMove({ san, gameOver });

describe('soundForMove', () => {
  it('picks the most important sound', () => {
    expect(sound('e4')).toBe('move');
    expect(sound('Nxf7')).toBe('capture');
    expect(sound('exd6')).toBe('capture'); // en passant
    expect(sound('O-O')).toBe('castle');
    expect(sound('O-O-O')).toBe('castle');
    expect(sound('bxa8=Q')).toBe('promote');
    expect(sound('Nxf7+')).toBe('check');
    expect(sound('a8=Q+')).toBe('check');
    expect(sound('Qh4#', true)).toBe('end');
  });

  it('calls castling only O-O, not a rook taking on the castling squares', () => {
    // A rook on e1 capturing on g1 uses the same squares as O-O but is a plain capture.
    expect(sound('Rxg1')).toBe('capture');
    expect(sound('Rf1')).toBe('move');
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

  it('unlock() creates a suspended context and wakes it, without playing anything', () => {
    const context = { ...fakeContext(), state: 'suspended' };
    const createContext = vi.fn(() => context);
    const player = createSoundPlayer({ createContext });
    player.unlock();
    expect(createContext).toHaveBeenCalledTimes(1);
    expect(context.resume).toHaveBeenCalled();
    expect(context.createOscillator).not.toHaveBeenCalled();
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
