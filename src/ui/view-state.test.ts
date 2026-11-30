import { describe, expect, it } from "vitest";

import { toCoordinate, toIndex } from "../domain/geometry.js";
import {
	cellAtMinimap,
	initialView,
	minimapPosition,
	moveCursor,
	withAxis,
	withCursor,
	withSlice,
} from "./view-state.js";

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

	it.each([3, 4])("サイズ %i のミニマップ位置とセルが往復する", (size) => {
		for (let cell = 0; cell < size ** 4; cell += 1) {
			const { row, column } = minimapPosition(cell, size);
			expect(cellAtMinimap(row, column, size)).toBe(cell);
		}
	});

	it("矢印でミニマップ上を動き、小盤の境界を越えると w や x が変わる", () => {
		let view = withCursor(initialView(), toIndex([1, 1, 4, 4], 4), 4);

		view = moveCursor(view, "right", 4);
		expect(toCoordinate(view.cursor ?? -1, 4)).toEqual([1, 2, 4, 1]);
		view = moveCursor(view, "down", 4);
		expect(toCoordinate(view.cursor ?? -1, 4)).toEqual([2, 2, 1, 1]);
		expect(view.slice).toBe(2);
	});

	it("端では動かず、未選択なら現在の断面の先頭から始める", () => {
		const start = moveCursor(withSlice(initialView(), 3), "left", 4);

		expect(toCoordinate(start.cursor ?? -1, 4)).toEqual([3, 1, 1, 1]);
		expect(moveCursor(start, "left", 4)).toEqual(start);
	});
});
