import { describe, expect, it } from "vitest";

import { createGeometry, GeometryError, toCoordinate, toIndex } from "./geometry.js";

describe("createGeometry", () => {
	it.each([
		[2, 120],
		[3, 272],
		[4, 520],
		[5, 888],
	])("n=%i の直線が %i 本で重複しない", (size, count) => {
		const geometry = createGeometry(size);
		const keys = geometry.lines.map((line) => [...line].toSorted((a, b) => a - b).join(","));

		expect(geometry.lines).toHaveLength(count);
		expect(new Set(keys).size).toBe(count);
		for (const line of geometry.lines) {
			expect(new Set(line).size).toBe(size);
			const points = line.map((cell) => toCoordinate(cell, size));
			for (let axis = 0; axis < 4; axis += 1) {
				const values = points.map((point) => point[axis]);
				expect(
					values.every((value) => value === values[0]) ||
						values.every((value, index) => value === index + 1) ||
						values.every((value, index) => value === size - index),
				).toBe(true);
			}
			for (const cell of line)
				expect(geometry.through[cell]).toContain(geometry.lines.indexOf(line));
		}
	});

	it.each([3, 4])("サイズ %i の直線が全端点対から独立に求めた集合と一致する", (size) => {
		const expected = new Set<string>();
		for (let a = 0; a < size ** 4; a += 1) {
			for (let b = a + 1; b < size ** 4; b += 1) {
				const start = toCoordinate(a, size);
				const end = toCoordinate(b, size);
				const delta = end.map((value, axis) => value - start[axis]);
				if (delta.every((value) => value === 0 || Math.abs(value) === size - 1)) {
					expected.add(
						Array.from({ length: size }, (_, step) =>
							toIndex(
								start.map((value, axis) => value + (delta[axis] * step) / (size - 1)),
								size,
							),
						)
							.toSorted((x, y) => x - y)
							.join(","),
					);
				}
			}
		}

		expect(
			new Set(
				createGeometry(size).lines.map((line) => [...line].toSorted((a, b) => a - b).join(",")),
			),
		).toEqual(expected);
	});

	it.each([0, 1, -1, 2.5, NaN, Infinity])("不正なサイズ %s を拒否する", (size) => {
		expect(() => createGeometry(size)).toThrow(GeometryError);
	});
});

describe("coordinates", () => {
	it.each([3, 4])("サイズ %i の全セルを1始まりの座標に往復変換する", (size) => {
		for (let cell = 0; cell < size ** 4; cell += 1)
			expect(toIndex(toCoordinate(cell, size), size)).toBe(cell);
		expect(toCoordinate(0, 4)).toEqual([1, 1, 1, 1]);
		expect(toCoordinate(255, 4)).toEqual([4, 4, 4, 4]);
	});
	it.each(
		[[], [1, 1, 1], [1, 1, 1, 5], [0, 1, 1, 1], [1.5, 1, 1, 1], [NaN, 1, 1, 1]].map(
			(coordinate) => ({ coordinate }),
		),
	)("範囲外座標 $coordinate を拒否する", ({ coordinate }) => {
		expect(() => toIndex(coordinate, 4)).toThrow(GeometryError);
	});
	it("値のない配列要素を座標として受け入れない", () => {
		const coordinate: number[] = [];
		coordinate.length = 4;

		expect(() => toIndex(coordinate, 4)).toThrow(GeometryError);
	});

	it.each([-1, 256, 1.5, NaN])("範囲外セル %s を拒否する", (cell) => {
		expect(() => toCoordinate(cell, 4)).toThrow(GeometryError);
	});
});
