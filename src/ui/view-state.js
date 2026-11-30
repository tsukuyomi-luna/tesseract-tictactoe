import { toCoordinate, toIndex } from "../domain/geometry.js";

/** 座標の並び (w, x, y, z) と同じ順の軸名。 */
export const AXIS_NAMES = Object.freeze(["w", "x", "y", "z"]);

/**
 * キューブに出す断面と、選んでいるセル。
 *
 * @typedef {Readonly<{axis: number, slice: number, cursor: number | null}>} View
 * @typedef {'left' | 'right' | 'up' | 'down'} Direction
 */

/** @returns {View} */
export function initialView() {
	return Object.freeze({ axis: 0, slice: 1, cursor: null });
}

/**
 * 軸を替えても選択中のセルが見えるよう、断面をそのセルに合わせる。
 *
 * @param {View} view
 * @param {number} axis
 * @param {number} size
 * @returns {View}
 */
export function withAxis(view, axis, size) {
	const slice = view.cursor == null ? view.slice : toCoordinate(view.cursor, size)[axis];
	return Object.freeze({ ...view, axis, slice });
}

/**
 * 断面を手で動かすと選択中のセルが見えなくなるため、選択を外す。
 *
 * @param {View} view
 * @param {number} slice
 * @returns {View}
 */
export function withSlice(view, slice) {
	return Object.freeze({ ...view, slice, cursor: null });
}

/**
 * @param {View} view
 * @param {number | null} cell
 * @param {number} size
 * @returns {View}
 */
export function withCursor(view, cell, size) {
	if (cell == null) return Object.freeze({ ...view, cursor: null });
	return Object.freeze({ ...view, cursor: cell, slice: toCoordinate(cell, size)[view.axis] });
}

/**
 * ミニマップの並びの上でカーソルを1マス動かす。端では止まる。
 *
 * @param {View} view
 * @param {Direction} direction
 * @param {number} size
 * @returns {View}
 */
export function moveCursor(view, direction, size) {
	if (view.cursor == null) return withCursor(view, sliceOrigin(view, size), size);

	const { row, column } = minimapPosition(view.cursor, size);
	const last = size * size - 1;
	const next = {
		left: { row, column: Math.max(0, column - 1) },
		right: { row, column: Math.min(last, column + 1) },
		up: { row: Math.max(0, row - 1), column },
		down: { row: Math.min(last, row + 1), column },
	}[direction];
	return withCursor(view, cellAtMinimap(next.row, next.column, size), size);
}

/**
 * ミニマップは外側の行を w、列を x、各小盤の行を y、列を z にとる。
 *
 * @param {number} cell
 * @param {number} size
 */
export function minimapPosition(cell, size) {
	const [w, x, y, z] = toCoordinate(cell, size);
	return { row: (w - 1) * size + (y - 1), column: (x - 1) * size + (z - 1) };
}

/**
 * @param {number} row
 * @param {number} column
 * @param {number} size
 */
export function cellAtMinimap(row, column, size) {
	const w = Math.floor(row / size) + 1;
	const y = (row % size) + 1;
	const x = Math.floor(column / size) + 1;
	const z = (column % size) + 1;
	return toIndex([w, x, y, z], size);
}

/**
 * @param {View} view
 * @param {number} size
 */
function sliceOrigin(view, size) {
	const coordinate = [1, 1, 1, 1];
	coordinate[view.axis] = view.slice;
	return toIndex(coordinate, size);
}
