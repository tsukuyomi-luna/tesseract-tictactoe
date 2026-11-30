import { DIFFICULTIES } from "../domain/cpu.js";
import { createGame, play, undo } from "../domain/game.js";

/**
 * @typedef {import('../domain/game.js').Game} Game
 * @typedef {import('../domain/game.js').Player} Player
 * @typedef {import('../domain/cpu.js').Difficulty} Difficulty
 * @typedef {Readonly<{mode: 'local' | 'cpu', human: Player, difficulty: Difficulty, size: 3 | 4}>} Settings
 * @typedef {Readonly<{game: Game, settings: Settings, revision: number}>} Match
 */

export class MatchError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = "MatchError";
	}
}

/**
 * @param {Settings} settings
 * @returns {Match}
 */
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
	const valid =
		[3, 4].includes(settings.size) &&
		["local", "cpu"].includes(settings.mode) &&
		["O", "X"].includes(settings.human) &&
		DIFFICULTIES.includes(settings.difficulty);
	if (!valid) throw new MatchError("Invalid match settings.");
}

/** @param {Match} match */
export function isCpuTurn(match) {
	return (
		match.settings.mode === "cpu" &&
		match.game.status === "playing" &&
		match.game.turn !== match.settings.human
	);
}

/**
 * @param {Match} match
 * @param {number} cell
 * @returns {Match}
 */
export function playHuman(match, cell) {
	if (isCpuTurn(match)) throw new MatchError("It is the CPU turn.");
	return advance(match, play(match.game, cell));
}

/**
 * 非同期に計算した CPU の手を、計算開始時の revision が最新の場合だけ反映する。
 *
 * @param {Match} match
 * @param {number} revision
 * @param {number} cell
 * @returns {Match}
 */
export function playCpu(match, revision, cell) {
	if (revision !== match.revision) return match;
	if (!isCpuTurn(match)) throw new MatchError("It is not the CPU turn.");
	return advance(match, play(match.game, cell));
}

/**
 * ローカル対局では一手、CPU 対局では最後の人間の手まで戻す。
 *
 * @param {Match} match
 * @returns {Match}
 */
export function undoTurn(match) {
	return advance(match, undo(match.game, undoCount(match)));
}

/** @param {Match} match */
export function canUndo(match) {
	return undoCount(match) > 0;
}

/** @param {Match} match */
function undoCount(match) {
	const moves = match.game.moves;
	if (match.settings.mode === "local") return Math.min(1, moves.length);
	const lastHuman = moves.findLastIndex((move) => move.player === match.settings.human);
	return lastHuman < 0 ? 0 : moves.length - lastHuman;
}

/**
 * @param {Match} match
 * @param {Settings} settings
 * @returns {Match}
 */
export function restart(match, settings) {
	return Object.freeze({ ...createMatch(settings), revision: match.revision + 1 });
}

/**
 * @param {Match} match
 * @param {Game} game
 * @returns {Match}
 */
function advance(match, game) {
	return Object.freeze({ ...match, game, revision: match.revision + 1 });
}
