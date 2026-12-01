import { describe, expect, it } from "vitest";

import { toCoordinate, toIndex } from "../domain/geometry.js";
import { initialView, moveCursor, withAxis, withCursor, withSlice } from "./view-state.js";

describe("view-state", () => {
	it("軸を替えると選択中のセルを含む断面を開く", () => {
		const selected = withCursor(initialView(), toIndex([2, 1, 3, 4], 4), 4);

		expect([0, 1, 2, 3].map((axis) => withAxis(selected, axis, 4).slice)).toEqual([2, 1, 3, 4]);
		expect(withAxis(selected, 3, 4).cursor).toBe(selected.cursor);
	});

	it("断面を手で動かすと選択を外す", () => {
		const selected = withCursor(initialView(), 5, 4);

		expect(withSlice(selected, 3)).toEqual({ axis: 0, slice: 3, cursor: null });
	});

	it.each([0, 1, 2, 3])("断面軸 %i と奥行きを保ち、横軸と縦軸を動かす", (axis) => {
		const start = withCursor(withAxis(initialView(), axis, 4), toIndex([2, 2, 2, 2], 4), 4);
		const right = moveCursor(start, "right", 4);
		const up = moveCursor(right, "up", 4);
		const expected = [2, 2, 2, 2];
		for (const i of [0, 1, 2, 3].filter((candidate) => candidate !== axis).slice(0, 2))
			expected[i] = 3;
		expect(toCoordinate(up.cursor ?? -1, 4)).toEqual(expected);
		expect(moveCursor(moveCursor(up, "down", 4), "left", 4)).toEqual(start);
	});

	it("端では動かず、未選択なら現在の断面の先頭から始める", () => {
		const start = moveCursor(withSlice(initialView(), 3), "left", 4);

		expect(toCoordinate(start.cursor ?? -1, 4)).toEqual([3, 1, 1, 1]);
		expect(moveCursor(start, "left", 4)).toEqual(start);
	});
});
