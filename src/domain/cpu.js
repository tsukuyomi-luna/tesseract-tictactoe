import { opponent, threats } from "./game.js";

/** @typedef {'simple' | 'strong'} Difficulty */
export class CpuError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = "CpuError";
	}
}

/** @param {import('./game.js').Game} game @param {Difficulty} difficulty @param {() => number} random */
export function chooseMove(game, difficulty, random) {
	if (game.status !== "playing") throw new CpuError("The game has already ended.");
	const roll = random();
	if (!Number.isFinite(roll) || roll < 0 || roll >= 1)
		throw new CpuError("Random source must return a value in [0, 1).");
	const wins = [...threats(game, game.turn).keys()];
	if (wins.length > 0) return wins[Math.floor(roll * wins.length)];
	const blocks = [...threats(game, opponent(game.turn)).keys()];
	const candidates =
		blocks.length > 0 ? blocks : game.board.flatMap((mark, cell) => (mark == null ? [cell] : []));
	const ranked = candidates
		.map((cell) => ({ cell, score: evaluate(game, cell, difficulty) }))
		.toSorted((a, b) => b.score - a.score || a.cell - b.cell);
	const best = ranked[0].score;
	const reasonable = ranked.filter(({ score }) =>
		difficulty === "strong" ? score === best : score >= best * 0.85,
	);
	return reasonable[Math.floor(roll * reasonable.length)].cell;
}

/** @param {import('./game.js').Game} game @param {number} cell @param {Difficulty} difficulty */
function evaluate(game, cell, difficulty) {
	let score = 0;
	const other = opponent(game.turn);
	for (const id of game.geometry.through[cell]) {
		const line = game.geometry.lines[id];
		const own = line.filter((index) => game.board[index] === game.turn).length;
		const enemy = line.filter((index) => game.board[index] === other).length;
		if (enemy === 0) score += 6 ** own;
		if (own === 0) score += 5 ** enemy;
	}
	if (difficulty === "strong") {
		const board = [...game.board];
		board[cell] = game.turn;
		const future = threats({ ...game, board }, game.turn).size;
		// 異なる二地点のリーチは、一手では同時に防げない。
		if (future >= 2) score += 1_000_000 + future * 1_000;
		else score += future * 100;
	}
	return score;
}
