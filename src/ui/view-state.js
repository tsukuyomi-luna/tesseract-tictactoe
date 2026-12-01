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
 * 立方体の初期姿勢での横軸・縦軸に沿ってカーソルを1マス動かす。端では止まる。
 *
 * @param {View} view
 * @param {Direction} direction
 * @param {number} size
 * @returns {View}
 */
export function moveCursor(view, direction, size) {
	if (view.cursor == null) return withCursor(view, sliceOrigin(view, size), size);

	const coordinate = toCoordinate(view.cursor, size);
	const [horizontal, vertical] = [0, 1, 2, 3].filter((axis) => axis !== view.axis);
	const axis = direction === "left" || direction === "right" ? horizontal : vertical;
	const step = direction === "right" || direction === "up" ? 1 : -1;
	coordinate[axis] = Math.max(1, Math.min(size, coordinate[axis] + step));
	return withCursor(view, toIndex(coordinate, size), size);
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
