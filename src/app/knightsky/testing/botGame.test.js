import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createBotGame } from '../botGame.js';

const getBotMove = vi.fn();
vi.mock('../../../bot/stockfish.js', async (importOriginal) => ({
  ...(await importOriginal()),
  createStockfishBot: () => ({ getBotMove }),
}));

describe('bot game', () => {
  beforeEach(() => getBotMove.mockReset());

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

  it('ends a game with the same words as the demo page (#210)', async () => {
    getBotMove.mockResolvedValueOnce('e7e5').mockResolvedValueOnce('d8h4');
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy');
    game.move('f2f3');
    await vi.waitFor(() => expect(game.snapshot().pgn).toBe('1. f3 e5'));
    game.move('g2g4');
    await vi.waitFor(() => expect(game.snapshot().active).toBe(false));
    expect(game.snapshot().result).toBe('Checkmate. Black wins.');
    expect(game.snapshot().end).toEqual({
      winner: 'black',
      result: 'Black wins',
      reason: 'by checkmate',
    });
  });

  it('says who won by resignation', () => {
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy');
    game.resign();
    expect(game.snapshot().result).toBe('Black wins by resignation.');
    expect(game.snapshot().end?.winner).toBe('black');
  });

  it('undoes my move and the reply, back to my turn (#138)', async () => {
    getBotMove.mockResolvedValueOnce('e7e5');
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy');
    expect(game.canUndo()).toBe(false);
    game.move('e2e4');
    await vi.waitFor(() => expect(game.snapshot().pgn).toBe('1. e4 e5'));
    expect(game.canUndo()).toBe(true);
    game.undo();
    expect(game.snapshot().pgn).toBe('');
    expect(game.snapshot().game.turn()).toBe('white');
    expect(game.canUndo()).toBe(false);
  });

  it('puts both clocks back on undo', async () => {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    getBotMove.mockImplementationOnce(async () => {
      now += 3000;
      return 'e7e5';
    });
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy', { timeControl: { initialSeconds: 180, incrementSeconds: 2 } });
    game.move('e2e4');
    await vi.waitFor(() => expect(game.snapshot().pgn).toBe('1. e4 e5'));
    const { clock } = game.snapshot();
    expect(clock.remaining('white')).toBe(182000); // the increment after my move
    game.undo();
    expect(clock.remaining('white')).toBe(180000);
    expect(clock.remaining('black')).toBe(180000);
    vi.restoreAllMocks();
  });

  it('plays the chosen strength: a preset or a custom Elo (#141)', async () => {
    getBotMove.mockResolvedValueOnce('e2e4');
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('black', 'elo', { elo: 2400 });
    await vi.waitFor(() => expect(game.snapshot().pgn).toBe('1. e4'));
    expect(getBotMove).toHaveBeenLastCalledWith(expect.any(String), { elo: 2400 });
  });

  it("gives a hint for my move, at the hint's own strength (#152)", async () => {
    getBotMove.mockResolvedValueOnce('g1f3');
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy');
    expect(await game.hint()).toBe('g1f3');
    expect(getBotMove).toHaveBeenLastCalledWith(expect.any(String), { skill: 20, movetime: 500 });
  });

  it('drops a hint that arrives after the position changed', async () => {
    let resolve;
    getBotMove.mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy');
    const pending = game.hint();
    game.resign();
    resolve('g1f3');
    expect(await pending).toBeNull();
    vi.restoreAllMocks();
  });

  it('drops a hint that arrives after I ran out of time', async () => {
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let resolve;
    getBotMove
      .mockResolvedValueOnce('e7e5')
      .mockReturnValueOnce(new Promise((done) => (resolve = done)));
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn(), onTick: vi.fn() });
    game.start('white', 'easy', { timeControl: { initialSeconds: 60, incrementSeconds: 0 } });
    game.move('e2e4'); // the clocks run from the first move
    await vi.waitFor(() => expect(game.snapshot().pgn).toBe('1. e4 e5'));
    const pending = game.hint();
    now += 61_000; // my clock runs out while Stockfish works on the hint
    game.tick();
    expect(game.snapshot().active).toBe(false);
    resolve('g1f3');
    expect(await pending).toBeNull();
    vi.restoreAllMocks();
  });
});

describe('two players on one device (#260)', () => {
  beforeEach(() => getBotMove.mockReset());

  it('lets each side move in turn, with no computer', () => {
    const states = [];
    const game = createBotGame({ onChange: (state) => states.push(state), onError: vi.fn() });
    game.start('black', 'easy', { pvp: true });
    expect(game.snapshot()).toMatchObject({ pvp: true, humanColor: 'white', thinking: false });
    game.move('e2e4');
    expect(game.snapshot().humanColor).toBe('black');
    game.move('e7e5');
    expect(game.snapshot().humanColor).toBe('white');
    expect(game.snapshot().game.moves()).toEqual(['e2e4', 'e7e5']);
    expect(getBotMove).not.toHaveBeenCalled();
  });

  it('undoes one move at a time, and resigning loses for the side to move', () => {
    const game = createBotGame({ onChange: vi.fn(), onError: vi.fn() });
    game.start('white', 'easy', { pvp: true });
    expect(game.canUndo()).toBe(false);
    game.move('e2e4');
    game.move('e7e5');
    game.undo();
    expect(game.snapshot().game.moves()).toEqual(['e2e4']);
    expect(game.snapshot().humanColor).toBe('black');
    game.resign();
    expect(game.snapshot().end).toMatchObject({ winner: 'white' });
  });
});
