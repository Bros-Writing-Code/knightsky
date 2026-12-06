import { describe, expect, it, vi } from 'vitest';
import { TONES, createSoundPlayer, soundForMove } from '../sounds.js';

const move = (fields) => ({
  uci: 'e2e4',
  captured: false,
  inCheck: false,
  gameOver: false,
  ...fields,
});

describe('soundForMove', () => {
  it('picks the most important sound', () => {
    expect(soundForMove(move())).toBe('move');
    expect(soundForMove(move({ captured: true }))).toBe('capture');
    expect(soundForMove(move({ uci: 'e1g1' }))).toBe('castle');
    expect(soundForMove(move({ uci: 'a7a8q', captured: true }))).toBe('promote');
    expect(soundForMove(move({ captured: true, inCheck: true }))).toBe('check');
    expect(soundForMove(move({ inCheck: true, gameOver: true }))).toBe('end');
  });

  it('only calls a king move from e1/e8 two files over castling', () => {
    expect(soundForMove(move({ uci: 'e8c8' }))).toBe('castle');
    expect(soundForMove(move({ uci: 'e1f1' }))).toBe('move');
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
