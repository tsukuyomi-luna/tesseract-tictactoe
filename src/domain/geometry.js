export class GeometryError extends Error {
	/** @param {string} message */
	constructor(message) {
		super(message);
		this.name = "GeometryError";
	}
}

/** @param {number} size */
export function validateSize(size) {
	if (!Number.isSafeInteger(size) || size < 2 || !Number.isSafeInteger(size ** 4)) {
		throw new GeometryError("Size must be an integer of at least two with a safe cell count.");
	}
}

/** @param {readonly number[]} coordinate @param {number} size */
export function toIndex(coordinate, size) {
	validateSize(size);
	if (
		coordinate.length !== 4 ||
		Array.from(coordinate).some((value) => !Number.isInteger(value) || value < 1 || value > size)
	) {
		throw new GeometryError("Coordinate must contain four integers within the board.");
	}
	return coordinate.reduce((index, value) => index * size + value - 1, 0);
}

/** @param {number} index @param {number} size */
export function toCoordinate(index, size) {
	validateSize(size);
	if (!Number.isInteger(index) || index < 0 || index >= size ** 4) {
		throw new GeometryError("Cell index is outside the board.");
	}
	return [3, 2, 1, 0].map((power) => (Math.floor(index / size ** power) % size) + 1);
}

/** @typedef {Readonly<{size: number, lines: readonly (readonly number[])[], through: readonly (readonly number[])[]}>} Geometry */

/** @param {number} size @returns {Geometry} */
export function createGeometry(size) {
	validateSize(size);
	/** @type {number[][]} */
	const lines = [];
	/** @param {number[]} start @param {number[]} direction @param {boolean} varying */
	function visit(start, direction, varying) {
		if (start.length === 4) {
			if (varying) {
				lines.push(
					Array.from({ length: size }, (_, step) =>
						start.reduce((index, value, axis) => index * size + value + step * direction[axis], 0),
					),
				);
			}
			return;
		}
		for (let value = 0; value < size; value += 1) {
			visit([...start, value], [...direction, 0], varying);
		}
		visit([...start, 0], [...direction, 1], true);
		// 最初に動く軸を正方向に限定すると、逆向きの同一直線を生成しない。
		if (varying) visit([...start, size - 1], [...direction, -1], true);
	}
	visit([], [], false);
	/** @type {number[][]} */
	const through = Array.from({ length: size ** 4 }, () => []);
	for (const [lineIndex, line] of lines.entries()) {
		for (const cell of line) through[cell].push(lineIndex);
	}
	return Object.freeze({
		size,
		lines: Object.freeze(lines.map((line) => Object.freeze(line))),
		through: Object.freeze(through.map((ids) => Object.freeze(ids))),
	});
}
