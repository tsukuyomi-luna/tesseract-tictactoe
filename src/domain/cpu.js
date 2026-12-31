import { opponent, threats } from "./game.js";

/**
 * @typedef {import('./game.js').Game} Game
 * @typedef {'weak' | 'normal' | 'strong'} Difficulty
 */

/** @type {readonly Difficulty[]} */
export const DIFFICULTIES = Object.freeze(["weak", "normal", "strong"]);

/** 初めての人がリーチを作れば、半分ほどは勝ち切れる確率にする。 */
const WEAK_BLOCK_CHANCE = 0.5;

/** 最善の評価からどこまで下の候補を許すか。低いほど手が散らばる。 */
const TOLERANCE = Object.freeze({ weak: 0.6, normal: 0.85, strong: 1 });

export class CpuError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = "CpuError";
	}
}

/**
 * 即勝利、相手のリーチ阻止、直線の評価の順で着手を選ぶ。
 *
 * @param {Game} game
 * @param {Difficulty} difficulty
 * @param {() => number} random 0 以上 1 未満を返す乱数源
 * @returns {number}
 */
export function chooseMove(game, difficulty, random) {
	if (game.status !== "playing") throw new CpuError("The game has already ended.");
	if (!DIFFICULTIES.includes(difficulty)) throw new CpuError("Unknown difficulty.");

	const wins = [...threats(game, game.turn).keys()];
	if (wins.length > 0) return pick(wins, random);

	const blocks = [...threats(game, opponent(game.turn)).keys()];
	const blocking = blocks.length > 0 && (difficulty !== "weak" || draw(random) < WEAK_BLOCK_CHANCE);
	const ranked = rankMoves(game, blocking ? blocks : emptyCells(game), difficulty);
	const threshold = ranked[0].score * TOLERANCE[difficulty];
	const reasonable = ranked.filter(({ score }) => score >= threshold).map(({ cell }) => cell);
	return pick(reasonable, random);
}

/**
 * 候補を評価の高い順に並べる。
 *
 * @param {Game} game
 * @param {readonly number[]} cells
 * @param {Difficulty} difficulty
 */
export function rankMoves(game, cells, difficulty) {
	return cells
		.map((cell) => ({ cell, score: evaluate(game, cell, difficulty) }))
		.toSorted((a, b) => b.score - a.score || a.cell - b.cell);
}

/** @param {Game} game */
export function emptyCells(game) {
	return game.board.flatMap((mark, cell) => (mark == null ? [cell] : []));
}

/**
 * @param {Game} game
 * @param {number} cell
 * @param {Difficulty} difficulty
 */
function evaluate(game, cell, difficulty) {
	const other = opponent(game.turn);
	let score = 0;
	for (const id of game.geometry.through[cell]) {
		const line = game.geometry.lines[id];
		const own = line.filter((index) => game.board[index] === game.turn).length;
		const enemy = line.filter((index) => game.board[index] === other).length;
		if (difficulty === "weak") {
			// 自分の伸びだけを線形に数え、相手の形は見ない。
			if (enemy === 0) score += own + 1;
			continue;
		}
		if (enemy === 0) score += 6 ** own;
		if (own === 0) score += 5 ** enemy;
	}
	if (difficulty === "strong") score += forkBonus(game, cell);
	return score;
}

/**
 * @param {Game} game
 * @param {number} cell
 */
function forkBonus(game, cell) {
	const board = [...game.board];
	board[cell] = game.turn;
	const future = threats({ ...game, board }, game.turn).size;
	// 異なる二地点のリーチは、一手では同時に防げない。
	if (future >= 2) return 1_000_000 + future * 1_000;
	return future * 100;
}

/**
 * @template T
 * @param {readonly T[]} items
 * @param {() => number} random
 * @returns {T}
 */
function pick(items, random) {
	return items[Math.floor(draw(random) * items.length)];
}

/** @param {() => number} random */
function draw(random) {
	const value = random();
	if (!Number.isFinite(value) || value < 0 || value >= 1)
		throw new CpuError("Random source must return a value in [0, 1).");
	return value;
}
