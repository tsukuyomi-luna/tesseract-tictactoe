import { createGame, play, undo } from "../domain/game.js";

/** @typedef {Readonly<{mode: 'local' | 'cpu', human: import('../domain/game.js').Player, difficulty: import('../domain/cpu.js').Difficulty, size: 3 | 4}>} Settings */
/** @typedef {Readonly<{game: import('../domain/game.js').Game, settings: Settings, revision: number}>} Match */
export class MatchError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = "MatchError";
	}
}

/** @param {Settings} settings @returns {Match} */
export function createMatch(settings) {
	validateSettings(settings);
	return Object.freeze({
		game: createGame(settings.size),
		settings: Object.freeze({ ...settings }),
		revision: 0,
	});
}

/** @param {Settings} settings */
function validateSettings(settings) {
	if (
		![3, 4].includes(settings.size) ||
		!["local", "cpu"].includes(settings.mode) ||
		!["O", "X"].includes(settings.human) ||
		!["simple", "strong"].includes(settings.difficulty)
	) {
		throw new MatchError("Invalid match settings.");
	}
}

/** @param {Match} match */
export function isCpuTurn(match) {
	return (
		match.settings.mode === "cpu" &&
		match.game.status === "playing" &&
		match.game.turn !== match.settings.human
	);
}

/** @param {Match} match @param {number} cell @returns {Match} */
export function playHuman(match, cell) {
	if (isCpuTurn(match)) throw new MatchError("It is the CPU turn.");
	return Object.freeze({ ...match, game: play(match.game, cell), revision: match.revision + 1 });
}

/** @param {Match} match @param {number} revision @param {number} cell @returns {Match} */
export function playCpu(match, revision, cell) {
	// 非同期の呼び出し側は、計算開始時の revision を渡す。
	if (revision !== match.revision) return match;
	if (!isCpuTurn(match)) throw new MatchError("It is not the CPU turn.");
	return Object.freeze({ ...match, game: play(match.game, cell), revision: match.revision + 1 });
}

/** @param {Match} match @returns {Match} */
export function undoTurn(match) {
	let count = Math.min(1, match.game.moves.length);
	if (match.settings.mode === "cpu") {
		const lastHuman = match.game.moves.findLastIndex(
			(move) => move.player === match.settings.human,
		);
		count = lastHuman < 0 ? 0 : match.game.moves.length - lastHuman;
	}
	return Object.freeze({ ...match, game: undo(match.game, count), revision: match.revision + 1 });
}

/** @param {Match} match @param {Settings} settings @returns {Match} */
export function restart(match, settings) {
	return Object.freeze({ ...createMatch(settings), revision: match.revision + 1 });
}
