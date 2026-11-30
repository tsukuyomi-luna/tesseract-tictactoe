import { describe, expect, it } from "vitest";

import { createGeometry, toIndex } from "./geometry.js";
import { containingSlice, describeLine } from "./lines.js";

const geometry = createGeometry(4);

describe("describeLine", () => {
	it("w だけが動く直線は残り3軸を固定値として返す", () => {
		const shape = describeLine(geometry, lineThrough([1, 1, 2, 3], [4, 1, 2, 3]));

		expect(shape.movingCount).toBe(1);
		expect(shape.axes).toEqual([
			{ axis: 0, motion: "ascending" },
			{ axis: 1, motion: "fixed", value: 1 },
			{ axis: 2, motion: "fixed", value: 2 },
			{ axis: 3, motion: "fixed", value: 3 },
		]);
		expect(shape.coordinates[0]).toEqual([1, 1, 2, 3]);
	});

	it("4軸すべてが動く直線で減る向きの軸を区別する", () => {
		const shape = describeLine(geometry, lineThrough([1, 4, 1, 4], [4, 1, 4, 1]));

		expect(shape.movingCount).toBe(4);
		expect(shape.axes.map((axis) => axis.motion)).toEqual([
			"ascending",
			"descending",
			"ascending",
			"descending",
		]);
	});

	it.each([1, 2, 3, 4])("動く軸が %i 本の直線がある", (count) => {
		const counts = geometry.lines.map((_, id) => describeLine(geometry, id).movingCount);

		expect(counts).toContain(count);
	});
});

describe("containingSlice", () => {
	it("現在の軸が固定軸ならその軸を保つ", () => {
		const shape = describeLine(geometry, lineThrough([2, 1, 1, 1], [2, 4, 4, 1]));

		expect(containingSlice(shape, 3)).toEqual({ axis: 3, slice: 1 });
		expect(containingSlice(shape, 1)).toEqual({ axis: 0, slice: 2 });
	});

	it("4軸すべてが動く直線には全体を収める断面がない", () => {
		const shape = describeLine(geometry, lineThrough([1, 1, 1, 1], [4, 4, 4, 4]));

		expect(containingSlice(shape, 0)).toBeNull();
	});
});

function lineThrough(start: number[], end: number[]) {
	const endpoints = [toIndex(start, 4), toIndex(end, 4)].toSorted((a, b) => a - b);
	const id = geometry.lines.findIndex((line) => {
		const sorted = [...line].toSorted((a, b) => a - b);
		return sorted[0] === endpoints[0] && sorted.at(-1) === endpoints[1];
	});
	if (id < 0) throw new Error("Line not found.");
	return id;
}
