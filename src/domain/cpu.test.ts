import { describe, expect, it } from "vitest";

import { chooseMove, CpuError } from "./cpu.js";
import type { Difficulty } from "./cpu.js";
import { createGame, play, threats } from "./game.js";

const difficulties: Difficulty[] = ["simple", "strong"];

describe("chooseMove", () => {
	it.each(difficulties)("%s が相手のリーチより即勝利を優先する", (difficulty) => {
		const game = replay([0, 4, 1, 5, 2, 6]);

		expect(chooseMove(game, difficulty, () => 0)).toBe(3);
	});
	it.each(difficulties)("%s がwをまたぐリーチを阻止する", (difficulty) => {
		const game = replay([0, 5, 64, 26, 128]);

		expect(chooseMove(game, difficulty, () => 0)).toBe(192);
	});
	it.each(difficulties)("%s が複数のリーチの交点を阻止する", (difficulty) => {
		const game = replay([1, 200, 2, 202, 3, 205, 4, 207, 8, 210, 12]);

		expect(chooseMove(game, difficulty, () => 0.99)).toBe(0);
	});
	it("strong が二地点のリーチを作れる手を選ぶ", () => {
		const game = replay([1, 200, 2, 202, 4, 205, 8, 207]);
		const cell = chooseMove(game, "strong", () => 0);
		const next = play(game, cell);

		expect(threats(next, "O").size).toBeGreaterThanOrEqual(2);
	});
	it("simple が妥当な候補内で注入された乱数によって手を変える", () => {
		const game = createGame();

		expect(chooseMove(game, "simple", () => 0)).not.toBe(chooseMove(game, "simple", () => 0.999));
	});
	it.each([
		{ size: 3, difficulty: "simple" },
		{ size: 3, difficulty: "strong" },
		{ size: 4, difficulty: "simple" },
		{ size: 4, difficulty: "strong" },
	] satisfies { size: number; difficulty: Difficulty }[])(
		"サイズ $size の $difficulty 同士の対局が合法手だけで終局する",
		({ size, difficulty }) => {
			let game = createGame(size);
			let seed = 83;
			const random = () => {
				seed = (seed * 1664525 + 1013904223) >>> 0;
				return seed / 2 ** 32;
			};
			while (game.status === "playing") {
				const cell = chooseMove(game, difficulty, random);
				expect(game.board[cell]).toBeNull();
				game = play(game, cell);
				expect(game.moves.length).toBeLessThanOrEqual(size ** 4);
			}

			expect(["won", "draw"]).toContain(game.status);
		},
	);
	it.each([-1, 1, NaN, Infinity])("不正な乱数 %s を拒否する", (value) => {
		expect(() => chooseMove(createGame(), "simple", () => value)).toThrow(CpuError);
	});
	it("終局後のCPU着手を拒否する", () => {
		expect(() => chooseMove(replay([0, 4, 1, 5, 2, 6, 3]), "strong", () => 0)).toThrow(
			"The game has already ended.",
		);
	});
});

function replay(cells: number[]) {
	return cells.reduce((game, cell) => play(game, cell), createGame());
}
