import { toCoordinate, toIndex } from "../domain/geometry.js";
import { AXIS_NAMES } from "./view-state.js";

/**
 * @typedef {import('../domain/game.js').Game} Game
 * @typedef {import('./view-state.js').View} View
 * @typedef {Readonly<{
 *   game: Game,
 *   view: View,
 *   latest: number | null,
 *   winning: ReadonlySet<number>,
 * }>} MinimapFrame
 */

const MARK_TEXT = Object.freeze({ O: "○", X: "×" });

/**
 * 盤全体を、外側の行 w・列 x、小盤の行 y・列 z の平面に並べた全体図。
 * 今キューブに出ている断面を、断面軸に応じて小盤ごと（w, x）または行・列ごと（y, z）に強調する。
 *
 * @param {HTMLElement} root
 * @param {{onSelect: (cell: number) => void}} handlers
 */
export function createMinimap(root, { onSelect }) {
	const grid = requireChild(root, ".minimap-grid");
	const expand = requireChild(root, ".minimap-expand");
	/** @type {HTMLButtonElement[]} */
	let buttons = [];
	let size = 0;

	expand.addEventListener("click", () => setExpanded(true));
	grid.addEventListener("click", (event) => {
		if (!(event.target instanceof HTMLElement)) return;
		const button = event.target.closest("button[data-cell]");
		if (!(button instanceof HTMLButtonElement)) return;
		onSelect(Number(button.dataset["cell"]));
		setExpanded(false);
	});

	/** @param {number} nextSize */
	function build(nextSize) {
		size = nextSize;
		grid.replaceChildren();
		grid.style.setProperty("--n", String(size));
		grid.append(cornerKey());
		for (let x = 1; x <= size; x += 1) grid.append(header("x", x));

		buttons = Array.from({ length: size ** 4 }, (_, cell) => cellButton(cell));
		for (let w = 1; w <= size; w += 1) {
			grid.append(header("w", w));
			for (let x = 1; x <= size; x += 1) {
				const board = document.createElement("div");
				board.className = "minimap-board";
				board.dataset["w"] = String(w);
				board.dataset["x"] = String(x);
				for (let y = 1; y <= size; y += 1) {
					for (let z = 1; z <= size; z += 1) board.append(buttons[toIndex([w, x, y, z], size)]);
				}
				grid.append(board);
			}
		}
	}

	/** @param {MinimapFrame} frame */
	function render({ game, view, latest, winning }) {
		if (game.geometry.size !== size) build(game.geometry.size);
		root.dataset["axis"] = AXIS_NAMES[view.axis];
		const focusCell = view.cursor ?? toIndex(sliceStart(view), size);

		for (const button of buttons) {
			const cell = Number(button.dataset["cell"]);
			const coordinate = toCoordinate(cell, size);
			const mark = game.board[cell];
			button.dataset["mark"] = mark ?? "";
			button.textContent = mark == null ? "" : MARK_TEXT[mark];
			button.setAttribute(
				"aria-label",
				`(${coordinate.join(", ")}) ${mark == null ? "空" : MARK_TEXT[mark]}`,
			);
			button.classList.toggle("in-slice", coordinate[view.axis] === view.slice);
			button.classList.toggle("latest", cell === latest);
			button.classList.toggle("winning", winning.has(cell));
			button.setAttribute("aria-current", String(cell === view.cursor));
			button.tabIndex = cell === focusCell ? 0 : -1;
		}
		for (const board of grid.querySelectorAll(".minimap-board")) {
			if (!(board instanceof HTMLElement)) continue;
			const outer = view.axis === 0 ? board.dataset["w"] : board.dataset["x"];
			board.classList.toggle("in-slice", view.axis <= 1 && Number(outer) === view.slice);
		}
	}

	/** キーボードでカーソルを動かしたとき、全体図の中にいればフォーカスも追わせる。 */
	function followFocus() {
		if (!root.contains(document.activeElement)) return;
		buttons.find((button) => button.tabIndex === 0)?.focus();
	}

	/** @param {boolean} expanded */
	function setExpanded(expanded) {
		root.dataset["expanded"] = String(expanded);
		expand.setAttribute("aria-expanded", String(expanded));
	}

	function isExpanded() {
		return root.dataset["expanded"] === "true";
	}

	/** @param {View} view */
	function sliceStart(view) {
		const coordinate = [1, 1, 1, 1];
		coordinate[view.axis] = view.slice;
		return coordinate;
	}

	/** @param {number} cell */
	function cellButton(cell) {
		const button = document.createElement("button");
		button.type = "button";
		button.className = "minimap-cell";
		button.dataset["cell"] = String(cell);
		const [, , y, z] = toCoordinate(cell, size);
		button.dataset["y"] = String(y);
		button.dataset["z"] = String(z);
		return button;
	}

	setExpanded(false);
	return { render, followFocus, setExpanded, isExpanded };
}

/**
 * @param {'w' | 'x'} axis
 * @param {number} value
 */
function header(axis, value) {
	const element = document.createElement("span");
	element.className = `minimap-header axis-${axis}`;
	element.textContent = `${axis}${value}`;
	element.setAttribute("aria-hidden", "true");
	return element;
}

/** 小盤の中の向きを、軸の色で示す。 */
function cornerKey() {
	const element = document.createElement("span");
	element.className = "minimap-key";
	element.setAttribute("aria-hidden", "true");
	const y = document.createElement("span");
	y.className = "axis-y";
	y.textContent = "y↓";
	const z = document.createElement("span");
	z.className = "axis-z";
	z.textContent = "z→";
	element.append(y, z);
	return element;
}

/**
 * @param {HTMLElement} root
 * @param {string} selector
 */
function requireChild(root, selector) {
	const element = root.querySelector(selector);
	if (!(element instanceof HTMLElement)) throw new TypeError(`Missing ${selector}.`);
	return element;
}
