import { describe, expect, it } from "vitest";

import { chooseMove, CpuError, DIFFICULTIES } from "./cpu.js";
import type { Difficulty } from "./cpu.js";
import { createGame, play, threats } from "./game.js";
import type { Game } from "./game.js";

describe("chooseMove", () => {
	it.each(DIFFICULTIES)("%s が相手のリーチより即勝利を優先する", (difficulty) => {
		const game = replay([0, 4, 1, 5, 2, 6]);

		expect(chooseMove(game, difficulty, () => 0.99)).toBe(3);
	});

	it.each(["normal", "strong"] as const)("%s がwをまたぐリーチを必ず阻止する", (difficulty) => {
		const game = replay([0, 5, 64, 26, 128]);

		expect(chooseMove(game, difficulty, () => 0.99)).toBe(192);
	});

	it.each(["normal", "strong"] as const)("%s が複数のリーチの交点を阻止する", (difficulty) => {
		const game = replay([1, 200, 2, 202, 3, 205, 4, 207, 8, 210, 12]);

		expect(chooseMove(game, difficulty, () => 0.99)).toBe(0);
	});

	it.each([
		{ roll: 0, blocked: true },
		{ roll: 0.49, blocked: true },
		{ roll: 0.5, blocked: false },
		{ roll: 0.99, blocked: false },
	])("weak は最初の乱数 $roll でリーチの阻止を決める", ({ roll, blocked }) => {
		const game = replay([0, 5, 64, 26, 128]);
		const rolls = [roll, 0];

		const cell = chooseMove(game, "weak", () => rolls.shift() ?? 0);

		expect(cell === 192).toBe(blocked);
	});

	it("weak は阻止を見逃す乱数でも即勝利を取る", () => {
		const game = replay([0, 4, 1, 5, 2, 6]);

		expect(chooseMove(game, "weak", () => 0.99)).toBe(3);
	});

	it("strong が二地点のリーチを作れる手を選ぶ", () => {
		const game = replay([1, 200, 2, 202, 4, 205, 8, 207]);
		const cell = chooseMove(game, "strong", () => 0);

		expect(threats(play(game, cell), "O").size).toBeGreaterThanOrEqual(2);
	});

	it.each(["weak", "normal"] as const)("%s が注入された乱数によって手を変える", (difficulty) => {
		const game = createGame();

		expect(chooseMove(game, difficulty, () => 0)).not.toBe(
			chooseMove(game, difficulty, () => 0.999),
		);
	});

	it.each(DIFFICULTIES.flatMap((difficulty) => [3, 4].map((size) => ({ size, difficulty }))))(
		"サイズ $size の $difficulty 同士の対局が合法手だけで終局する",
		({ size, difficulty }) => {
			let game = createGame(size);
			const random = seeded(83);
			while (game.status === "playing") {
				const cell = chooseMove(game, difficulty, random);
				expect(game.board[cell]).toBeNull();
				game = play(game, cell);
			}

			expect(["won", "draw"]).toContain(game.status);
		},
	);

	it.each([-1, 1, NaN, Infinity])("不正な乱数 %s を拒否する", (value) => {
		expect(() => chooseMove(createGame(), "normal", () => value)).toThrow(CpuError);
	});

	it("未知の難易度を拒否する", () => {
		expect(() => chooseMove(createGame(), "expert" as Difficulty, () => 0)).toThrow(
			"Unknown difficulty.",
		);
	});

	it("終局後のCPU着手を拒否する", () => {
		expect(() => chooseMove(replay([0, 4, 1, 5, 2, 6, 3]), "strong", () => 0)).toThrow(
			"The game has already ended.",
		);
	});
});

describe("CPU の強さ", () => {
	it.each([
		{ weaker: "weak", stronger: "normal" },
		{ weaker: "normal", stronger: "strong" },
	] as const)(
		"4⁴ で先後を交互にした10局で $stronger が $weaker に勝ち越す",
		({ weaker, stronger }) => {
			let strongerWins = 0;
			for (let round = 0; round < 10; round += 1) {
				const first = round % 2 === 0 ? weaker : stronger;
				const second = round % 2 === 0 ? stronger : weaker;
				const game = selfPlay(4, first, second, seeded(round * 7919 + 4));
				const winner = game.winner === "O" ? first : second;
				if (game.status === "won" && winner === stronger) strongerWins += 1;
			}

			expect(strongerWins).toBeGreaterThanOrEqual(7);
		},
		30_000,
	);
});

function replay(cells: number[]) {
	return cells.reduce((game, cell) => play(game, cell), createGame());
}

function selfPlay(size: number, first: Difficulty, second: Difficulty, random: () => number) {
	let game: Game = createGame(size);
	while (game.status === "playing") {
		const difficulty = game.turn === "O" ? first : second;
		game = play(game, chooseMove(game, difficulty, random));
	}
	return game;
}

function seeded(initial: number) {
	let seed = initial;
	return () => {
		seed = (seed * 1664525 + 1013904223) >>> 0;
		return seed / 2 ** 32;
	};
}
