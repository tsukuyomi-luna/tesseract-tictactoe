import { describe, expect, it } from "vitest";

import { createGame, GameError, play, threats, undo } from "./game.js";
import type { Game, Player } from "./game.js";

const DRAW_MARKS =
	"OOOXOXOOXOXXXOXXOXOOOOXOXOXXOXXXXXOOOXOXXOXXXOOOOOXOXOXXOXOOXXOXXOOOOOXOOXXOOXOXOXXXXXOXXOOOXXOXOXOXXOXOOXXXOOOXXOXXXOOOXOXOOXXOOXXOOXOXXOOOXXOOXXOXOOXOOXXXOOXOXXOXXOOXXXXOOXOOOOXOOXOXXXOOXOOXOOXOXXOXXOOOXXOXXOXXXXOOOXXOXOOOXOXXOOOXOXOOOXXXOXOOXXXOOOXXXOXX";

describe("play", () => {
	it("Oから交互に着手し、元の状態と履歴を変更しない", () => {
		const initial = createGame();
		const first = play(initial, 0);
		const second = play(first, 1);

		expect(initial.board.every((mark) => mark == null)).toBe(true);
		expect(first.board[1]).toBeNull();
		expect(second.moves).toEqual([
			{ player: "O", cell: 0 },
			{ player: "X", cell: 1 },
		]);
		expect(second.turn).toBe("O");
		expect(Object.isFrozen(second.board)).toBe(true);
		expect(Object.isFrozen(second.moves[0])).toBe(true);
	});

	it.each([
		{ size: 3, player: "O" },
		{ size: 3, player: "X" },
		{ size: 4, player: "O" },
		{ size: 4, player: "X" },
	] satisfies { size: number; player: Player }[])(
		"サイズ $size の $player が全直線のそれぞれで最後の一手に勝利する",
		({ size, player }) => {
			for (const [id, line] of createGame(size).geometry.lines.entries()) {
				const game = completeLine(line, player, size);

				expect(game.status).toBe("won");
				expect(game.winner).toBe(player);
				expect(game.winningLines).toContain(id);
				expect(() => play(game, 255)).toThrow("The game has already ended.");
			}
		},
	);

	it("同時完成した直線をすべて記録する", () => {
		let game = createGame();
		for (const [ownCell, otherCell] of [
			[1, 200],
			[2, 202],
			[3, 205],
			[4, 207],
			[8, 210],
			[12, 212],
		]) {
			game = play(play(game, ownCell), otherCell);
		}
		game = play(game, 0);

		expect(game.status).toBe("won");
		expect(game.winningLines).toHaveLength(2);
	});

	it("満盤になるまで引き分けとせず、勝者のない満盤だけを引き分けにする", () => {
		const marks = DRAW_MARKS;
		const own = marks.split("").flatMap((mark, cell) => (mark === "O" ? [cell] : []));
		const other = marks.split("").flatMap((mark, cell) => (mark === "X" ? [cell] : []));
		let game = createGame();
		for (let i = 0; i < 128; i += 1) {
			game = play(game, own[i]);
			expect(game.status).toBe("playing");
			game = play(game, other[i]);
			expect(game.status).toBe(i === 127 ? "draw" : "playing");
		}

		expect(game.winner).toBeNull();
		expect(game.winningLines).toEqual([]);
		expect(() => play(game, 0)).toThrow(GameError);
		expect(undo(game).status).toBe("playing");
	});

	it("最後のセルで直線が完成した場合は満盤でも勝利を優先する", () => {
		const marks = DRAW_MARKS.split("");
		marks[0] = "X";
		marks[8] = "O";
		const own = marks.flatMap((mark, cell) => (mark === "O" ? [cell] : []));
		const other = [...marks.flatMap((mark, cell) => (mark === "X" && cell !== 0 ? [cell] : [])), 0];
		let game = createGame();
		for (let i = 0; i < 128; i += 1) {
			game = play(game, own[i]);
			expect(game.status).toBe("playing");
			game = play(game, other[i]);
			expect(game.status).toBe(i === 127 ? "won" : "playing");
		}

		expect(game.moves).toHaveLength(256);
		expect(game.winner).toBe("X");
		expect(game.winningLines).toHaveLength(3);
	});

	it.each([-1, 256, NaN, 0.5])("不正なセル %s を拒否する", (cell) => {
		expect(() => play(createGame(), cell)).toThrow("Cell index is outside the board.");
	});
	it("占有済みセルへの着手を拒否する", () => {
		expect(() => play(play(createGame(), 0), 0)).toThrow("The cell is occupied.");
	});
});

describe("undo", () => {
	it("勝利を取り消して同じ手で再び勝利できる", () => {
		const won = completeLine([0, 85, 170, 255], "O", 4);
		const before = undo(won);

		expect(before.status).toBe("playing");
		expect(before.winner).toBeNull();
		expect(before.winningLines).toEqual([]);
		expect(play(before, 255)).toEqual(won);
		expect(undo(won, won.moves.length)).toEqual(createGame());
		expect(undo(won, 0)).toBe(won);
	});
	it.each([-1, 1, 0.5, NaN])("不正な取り消し回数 %s を拒否する", (count) => {
		expect(() => undo(createGame(), count)).toThrow(GameError);
	});
});

describe("threats", () => {
	it("相手の石で塞がれていない残り一手の直線だけを返す", () => {
		let game = createGame();
		for (const cell of [0, 200, 1, 202, 2, 205]) game = play(game, cell);

		expect(threats(game, "O").get(3)).toContain(0);
		expect(threats(play(play(game, 100), 3), "O").has(3)).toBe(false);
	});
});

function completeLine(line: readonly number[], player: Player, size: number): Game {
	let game = createGame(size);
	if (player === "X")
		game = play(
			game,
			game.board.findIndex((_, cell) => !line.includes(cell)),
		);
	for (const [index, cell] of line.entries()) {
		expect(game.status).toBe("playing");
		game = play(game, cell);
		if (index === line.length - 1) break;
		const beforeFiller = game;
		const filler = game.board.findIndex(
			(mark, candidate) =>
				mark == null &&
				!line.includes(candidate) &&
				play(beforeFiller, candidate).status === "playing",
		);
		expect(filler).toBeGreaterThanOrEqual(0);
		game = play(game, filler);
	}
	return game;
}
