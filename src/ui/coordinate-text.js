import { AXIS_NAMES } from "./view-state.js";

/**
 * 座標を (w, x, y, z) の順に、各値を軸の色で並べる。
 * `moving` を渡すと、固定された軸の値を控えめにする。
 *
 * @param {readonly number[]} coordinate
 * @param {readonly boolean[]} [moving]
 * @returns {Node[]}
 */
export function coordinateText(coordinate, moving) {
	/** @type {Node[]} */
	const nodes = [document.createTextNode("(")];
	for (const [axis, value] of coordinate.entries()) {
		if (axis > 0) nodes.push(document.createTextNode(", "));
		const digit = document.createElement("span");
		digit.className = `axis-${AXIS_NAMES[axis]}`;
		if (moving !== undefined && !moving[axis]) digit.classList.add("fixed");
		digit.textContent = String(value);
		nodes.push(digit);
	}
	nodes.push(document.createTextNode(")"));
	return nodes;
}
