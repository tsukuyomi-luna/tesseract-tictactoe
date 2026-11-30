import { toCoordinate } from "./geometry.js";

/**
 * @typedef {import('./geometry.js').Geometry} Geometry
 * @typedef {Readonly<{axis: number, motion: 'fixed', value: number}>
 *   | Readonly<{axis: number, motion: 'ascending' | 'descending'}>} AxisMotion
 * @typedef {Readonly<{
 *   id: number,
 *   cells: readonly number[],
 *   coordinates: readonly (readonly number[])[],
 *   axes: readonly AxisMotion[],
 *   movingCount: number,
 * }>} LineShape
 * @typedef {Readonly<{axis: number, slice: number}>} SliceView
 */

/**
 * 直線の各軸が動くか固定かを、セルの並び順に沿って求める。
 *
 * @param {Geometry} geometry
 * @param {number} id
 * @returns {LineShape}
 */
export function describeLine(geometry, id) {
	const cells = geometry.lines[id];
	const coordinates = cells.map((cell) => toCoordinate(cell, geometry.size));
	const first = coordinates[0];
	const last = coordinates.at(-1) ?? first;

	/** @type {AxisMotion[]} */
	const axes = first.map((value, axis) => {
		if (last[axis] === value) return Object.freeze({ axis, motion: "fixed", value });
		const motion = last[axis] > value ? "ascending" : "descending";
		return Object.freeze({ axis, motion });
	});

	return Object.freeze({
		id,
		cells,
		coordinates: Object.freeze(coordinates.map((coordinate) => Object.freeze(coordinate))),
		axes: Object.freeze(axes),
		movingCount: axes.filter((axis) => axis.motion !== "fixed").length,
	});
}

/**
 * 直線全体が1つの立方体に収まる断面を返す。4軸すべてが動く直線には存在しない。
 *
 * 現在の軸が固定軸なら、その軸を保って視点の移動を減らす。
 *
 * @param {LineShape} shape
 * @param {number} currentAxis
 * @returns {SliceView | null}
 */
export function containingSlice(shape, currentAxis) {
	const fixed = shape.axes.flatMap((axis) => (axis.motion === "fixed" ? [axis] : []));
	if (fixed.length === 0) return null;
	const chosen = fixed.find((axis) => axis.axis === currentAxis) ?? fixed[0];
	return Object.freeze({ axis: chosen.axis, slice: chosen.value });
}
