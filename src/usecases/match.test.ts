import { describe, expect, it } from "vitest";

import {
	createMatch,
	isCpuTurn,
	MatchError,
	playCpu,
	playHuman,
	restart,
	undoTurn,
} from "./match.js";
import type { Settings } from "./match.js";

const first: Settings = { mode: "cpu", human: "O", difficulty: "strong", size: 4 };
const second: Settings = { ...first, human: "X" };

describe("match", () => {
	it.each([3, 4] as const)("サイズ %i の設定で対局を開始し、変更すると再開始する", (size) => {
		const match = createMatch({ ...first, size });
		const next = restart(playHuman(match, 0), { ...first, size: size === 3 ? 4 : 3 });
		expect(match.game.board).toHaveLength(size ** 4);
		expect(match.game.geometry.lines).toHaveLength(size === 3 ? 272 : 520);
		expect(next.game.moves).toHaveLength(0);
		expect(next.game.geometry.size).not.toBe(size);
		expect(() => createMatch({ ...first, size: 2 } as unknown as Settings)).toThrow(MatchError);
	});
	it("ローカル対局では一手ずつ取り消す", () => {
		let match = createMatch({ ...first, mode: "local" });
		match = playHuman(playHuman(match, 0), 1);

		expect(undoTurn(match).game.moves).toHaveLength(1);
		expect(isCpuTurn(match)).toBe(false);
		expect(() => playCpu(match, match.revision, 2)).toThrow(MatchError);
	});
	it("CPU計算待ちの人間の一手を取り消して古い結果を破棄する", () => {
		const match = playHuman(createMatch(first), 0);
		const undone = undoTurn(match);

		expect(undone.game.moves).toHaveLength(0);
		expect(playCpu(undone, match.revision, 1)).toBe(undone);
		expect(() => playHuman(match, 1)).toThrow("It is the CPU turn.");
	});
	it("CPU応答後は人間とCPUの二手を取り消す", () => {
		const human = playHuman(createMatch(first), 0);
		const cpu = playCpu(human, human.revision, 1);
		const undone = undoTurn(cpu);

		expect(undone.game.moves).toHaveLength(0);
		expect(isCpuTurn(undone)).toBe(false);
		expect(playCpu(cpu, human.revision, 2)).toBe(cpu);
	});
	it("人間後手の最初のCPU着手を維持し、人間の手番へ戻す", () => {
		const initial = createMatch(second);
		const opening = playCpu(initial, initial.revision, 0);
		const human = playHuman(opening, 1);
		const response = playCpu(human, human.revision, 2);

		expect(isCpuTurn(initial)).toBe(true);
		expect(undoTurn(opening).game).toBe(opening.game);
		expect(undoTurn(response).game).toEqual(opening.game);
		expect(undoTurn(human).game).toEqual(opening.game);
		const pending = undoTurn(initial);
		expect(playCpu(pending, initial.revision, 0)).toBe(pending);
	});
	it("設定変更とリセットが盤面を初期化し古い計算を破棄する", () => {
		const pending = playHuman(createMatch(first), 0);
		const reset = restart(pending, first);
		const changed = restart(pending, second);

		expect(reset.game.moves).toHaveLength(0);
		expect(changed.settings.human).toBe("X");
		expect(isCpuTurn(changed)).toBe(true);
		expect(playCpu(reset, pending.revision, 1)).toBe(reset);
		expect(playCpu(changed, pending.revision, 1)).toBe(changed);
		expect(Object.isFrozen(changed.settings)).toBe(true);
	});
	it("人間の勝利直後にCPU応答を要求しない", () => {
		let match = createMatch(first);
		for (const [human, cpu] of [
			[0, 4],
			[1, 5],
			[2, 6],
		]) {
			match = playHuman(match, human);
			match = playCpu(match, match.revision, cpu);
		}
		match = playHuman(match, 3);

		expect(isCpuTurn(match)).toBe(false);
		expect(undoTurn(match).game.moves).toHaveLength(6);
		expect(() => playCpu(match, match.revision, 7)).toThrow(MatchError);
	});
});
