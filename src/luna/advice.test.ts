import { describe, expect, it } from "vitest";

import { createGame, play } from "../domain/game.js";
import { toIndex } from "../domain/geometry.js";
import { assess, describePosition } from "./advice.ts";

/** 3⁴ の盤に、座標を交互に置く。 */
function position(...coordinates: string[]) {
	return coordinates.reduce((game, text) => play(game, cell(text)), createGame(3));
}

function cell(text: string) {
	return toIndex(text.split(",").map(Number), 3);
}

describe("候補の説明", () => {
	it("勝てる手を先頭に挙げる", () => {
		const game = position("1,1,1,1", "2,1,1,1", "1,1,1,2", "2,1,1,2");

		expect(describePosition(game)).toMatch(/候補\n {2}1,1,1,3 {2}この手で勝ち/u);
	});

	it("相手のリーチを放置する手に警告する", () => {
		const game = position("1,1,1,1", "2,1,2,1", "1,1,1,2");

		expect(assess(game, cell("3,3,3,2"))).toMatchObject({ loses: true });
		expect(assess(game, cell("1,1,1,3"))).toMatchObject({ loses: false });
		expect(assess(game, cell("1,1,1,3")).notes).toContain("相手のリーチを止める");
	});

	it("次に二か所のリーチを作られる手を知らせる", () => {
		const game = position("1,1,1,1", "3,3,3,3", "1,2,3,1");

		expect(assess(game, cell("2,1,3,3")).notes).toContain("注意: 次に相手が2か所のリーチを作れる");
	});
});
