import { expect, it } from "vitest";

import { createGeometry, toIndex } from "../domain/geometry.js";
import { describeLine } from "../domain/lines.js";
import { resultTitle } from "./result-panel.js";

const geometry = createGeometry(3);
const won = { status: "won", winner: "O" } as const;

// 原点を通る各列をもう一方の端点で指定する。
function fromOrigin(end: number[]) {
	const cell = toIndex(end, 3);
	const id = geometry.lines.findIndex((line) => line.includes(0) && line.includes(cell));
	return describeLine(geometry, id);
}

it.each([
	{ end: [3, 1, 1, 1], name: "W軸" },
	{ end: [1, 3, 1, 1], name: "X軸" },
	{ end: [1, 1, 3, 1], name: "Y軸" },
	{ end: [1, 1, 1, 3], name: "Z軸" },
	{ end: [1, 1, 3, 3], name: "ななめ" },
	{ end: [1, 3, 3, 3], name: "立体ななめ" },
	{ end: [3, 3, 3, 3], name: "超ななめ" },
])("$name の勝利と敗北を対局者から見た見出しにする", ({ end, name }) => {
	const result = { shapes: [fromOrigin(end)], activeLine: 0 };
	expect(resultTitle({ game: won, viewer: "O" }, result)).toBe(`${name}で勝利`);
	expect(resultTitle({ game: won, viewer: "X" }, result)).toBe(`${name}で敗北`);
});

it.each([
	["O", "○"],
	["X", "×"],
] as const)("ふたり対局・観戦では勝者 %s と選んだ列を表示する", (winner, mark) => {
	const session = { game: { ...won, winner }, viewer: null };
	const shapes = [fromOrigin([1, 1, 1, 3]), fromOrigin([3, 3, 3, 3])];
	expect(resultTitle(session, { shapes, activeLine: 0 })).toBe(`${mark}の勝ち（Z軸）`);
	expect(resultTitle(session, { shapes, activeLine: 1 })).toBe(`${mark}の勝ち（超ななめ）`);
});

it.each(["O", "X", null] as const)("引き分けは視点 %s によらず同じ見出しになる", (viewer) => {
	const game = { status: "draw", winner: null } as const;
	expect(resultTitle({ game, viewer }, { shapes: [], activeLine: 0 })).toBe("引き分け");
});
