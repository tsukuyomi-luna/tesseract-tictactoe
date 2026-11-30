import { chooseMove } from "../../domain/cpu.js";
import {
	canUndo,
	createMatch,
	isCpuTurn,
	playCpu,
	playHuman,
	restart,
	undoTurn,
} from "../../usecases/match.js";

/** CPU が手を選んでいる間を見せ、着手の連続を目で追えるようにする。 */
const CPU_REPLY_DELAY_MS = 320;

/**
 * 同じ端末で遊ぶふたり対局と CPU 対局。
 *
 * @param {import('../../usecases/match.js').Settings} settings
 * @param {() => void} onChange
 */
export function startLocalSession(settings, onChange) {
	let match = createMatch(settings);
	/** @type {number | undefined} */
	let cpuTimer;

	function scheduleCpu() {
		window.clearTimeout(cpuTimer);
		if (!isCpuTurn(match)) return;
		const pending = match;
		cpuTimer = window.setTimeout(() => {
			const cell = chooseMove(pending.game, pending.settings.difficulty, Math.random);
			match = playCpu(match, pending.revision, cell);
			onChange();
		}, CPU_REPLY_DELAY_MS);
	}

	/** @param {typeof match} next */
	function commit(next) {
		match = next;
		scheduleCpu();
		onChange();
	}

	scheduleCpu();
	return {
		kind: settings.mode,
		settings,
		get game() {
			return match.game;
		},
		/** CPU 対局では人間の手、ふたり対局では特定の視点を持たない。 */
		get viewer() {
			return settings.mode === "cpu" ? settings.human : null;
		},
		get thinking() {
			return isCpuTurn(match);
		},
		canPlay() {
			return match.game.status === "playing" && !isCpuTurn(match);
		},
		/** @param {number} cell */
		play(cell) {
			commit(playHuman(match, cell));
		},
		canUndo() {
			return canUndo(match);
		},
		undo() {
			commit(undoTurn(match));
		},
		restart() {
			commit(restart(match, settings));
		},
		dispose() {
			window.clearTimeout(cpuTimer);
		},
	};
}
