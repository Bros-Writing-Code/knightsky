import { describe, expect, it, vi } from 'vitest';
import { createBotGame } from '../botGame.js';

const getBotMove = vi.fn();
vi.mock('../../../bot/stockfish.js', () => ({ createStockfishBot: () => ({ getBotMove }) }));

describe('bot game', () => {
  it('starts with the computer as white when the human chooses black', async () => {
    getBotMove.mockResolvedValueOnce('e2e4');
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('black', 'medium');
    await vi.waitFor(() => expect(game.snapshot().pgn).toBe('1. e4'));
    expect(game.snapshot().game.turn()).toBe('black');
    expect(getBotMove).toHaveBeenLastCalledWith(expect.any(String), 'medium');
  });

  it('keeps the game unchanged after an illegal move', () => {
    const onError = vi.fn();
    const game = createBotGame({ onChange: vi.fn(), onError, onTick: vi.fn() });
    game.start('white', 'easy');
    game.move('e2e5');
    expect(game.snapshot().pgn).toBe('');
    expect(game.snapshot().game.turn()).toBe('white');
    expect(onError).toHaveBeenCalled();
  });

  it('plays a human move and a computer reply through the existing engine', async () => {
    getBotMove.mockResolvedValueOnce('e7e5');
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy');
    game.move('e2e4');
    await vi.waitFor(() => expect(game.snapshot().pgn).toBe('1. e4 e5'));
    expect(game.snapshot().game.turn()).toBe('white');
  });

  it('ignores a bot response from a game that has ended', async () => {
    let resolve;
    getBotMove.mockReturnValueOnce(
      new Promise((done) => {
        resolve = done;
      }),
    );
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('black', 'hard');
    game.resign();
    resolve('e2e4');
    await Promise.resolve();
    expect(game.snapshot().pgn).toBe('');
    expect(game.snapshot().active).toBe(false);
  });
});
