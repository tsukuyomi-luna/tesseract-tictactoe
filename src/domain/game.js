import { createGeometry } from "./geometry.js";

/** @typedef {'O' | 'X'} Player */
/** @typedef {Readonly<{player: Player, cell: number}>} Move */
/** @typedef {Readonly<{geometry: import('./geometry.js').Geometry, board: readonly (Player | null)[], moves: readonly Move[], turn: Player, status: 'playing' | 'won' | 'draw', winner: Player | null, winningLines: readonly number[]}>} Game */

export class GameError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = "GameError";
	}
}

/** @param {Player} player @returns {Player} */
export function opponent(player) {
	return player === "O" ? "X" : "O";
}

/** @param {number} size @returns {Game} */
export function createGame(size = 4) {
	return emptyGame(createGeometry(size));
}

/** @param {import('./geometry.js').Geometry} geometry @returns {Game} */
function emptyGame(geometry) {
	return Object.freeze({
		geometry,
		board: Object.freeze(Array.from({ length: geometry.size ** 4 }, () => null)),
		moves: Object.freeze([]),
		turn: "O",
		status: "playing",
		winner: null,
		winningLines: Object.freeze([]),
	});
}

/** @param {Game} game @param {number} cell @returns {Game} */
export function play(game, cell) {
	if (game.status !== "playing") throw new GameError("The game has already ended.");
	if (!Number.isInteger(cell) || cell < 0 || cell >= game.board.length)
		throw new GameError("Cell index is outside the board.");
	if (game.board[cell] != null) throw new GameError("The cell is occupied.");
	const board = [...game.board];
	board[cell] = game.turn;
	const moves = [...game.moves, Object.freeze({ player: game.turn, cell })];
	const winningLines = game.geometry.through[cell].filter((id) =>
		game.geometry.lines[id].every((index) => board[index] === game.turn),
	);
	const won = winningLines.length > 0;
	return Object.freeze({
		geometry: game.geometry,
		board: Object.freeze(board),
		moves: Object.freeze(moves),
		turn: opponent(game.turn),
		status: won ? "won" : moves.length === board.length ? "draw" : "playing",
		winner: won ? game.turn : null,
		winningLines: Object.freeze(winningLines),
	});
}

/** @param {Game} game @param {number} count @returns {Game} */
export function undo(game, count = 1) {
	if (!Number.isInteger(count) || count < 0 || count > game.moves.length)
		throw new GameError("Undo count must fit the move history.");
	if (count === 0) return game;
	return game.moves
		.slice(0, game.moves.length - count)
		.reduce((state, move) => play(state, move.cell), emptyGame(game.geometry));
}

/** @param {Game} game @param {Player} player */
export function threats(game, player) {
	/** @type {Map<number, number[]>} */
	const targets = new Map();
	for (const [id, line] of game.geometry.lines.entries()) {
		const empty = line.filter((cell) => game.board[cell] == null);
		if (
			empty.length === 1 &&
			line.every((cell) => game.board[cell] == null || game.board[cell] === player)
		) {
			const cell = empty[0];
			const existing = targets.get(cell);
			if (existing === undefined) targets.set(cell, [id]);
			else existing.push(id);
		}
	}
	return targets;
}
