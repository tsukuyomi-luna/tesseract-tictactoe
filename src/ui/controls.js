import { coordinateText } from "./coordinate-text.js";
import { byId } from "./dom.js";
import { AXIS_NAMES } from "./view-state.js";

/**
 * @typedef {import('../domain/lines.js').AxisMotion} AxisMotion
 * @typedef {Readonly<{
 *   size: number,
 *   view: import('./view-state.js').View,
 *   cursorCoordinate: readonly number[] | null,
 *   canConfirm: boolean,
 *   axisMotions: readonly AxisMotion[] | null,
 *   locked: boolean,
 * }>} ControlsFrame
 */

const MOTION_GLYPH = Object.freeze({ ascending: "↗", descending: "↘" });

/**
 * 断面の軸・位置のボタンと、選んだセルに置く確定ボタン。
 *
 * @param {{
 *   onAxis: (axis: number) => void,
 *   onSlice: (slice: number) => void,
 *   onConfirm: () => void,
 * }} handlers
 */
export function createControls({ onAxis, onSlice, onConfirm }) {
	const axisGroup = byId("axis-buttons", HTMLDivElement);
	const sliceGroup = byId("slice-buttons", HTMLDivElement);
	const confirm = byId("confirm", HTMLButtonElement);
	const coordinate = byId("confirm-coordinate", HTMLSpanElement);
	const axisButtons = [...axisGroup.querySelectorAll("button")];

	axisGroup.addEventListener("click", (event) => {
		const button = event.target instanceof Element ? event.target.closest("button") : null;
		if (button != null) onAxis(Number(button.dataset["axis"]));
	});
	sliceGroup.addEventListener("click", (event) => {
		const button = event.target instanceof Element ? event.target.closest("button") : null;
		if (button != null) onSlice(Number(button.dataset["slice"]));
	});
	confirm.addEventListener("click", onConfirm);

	/** @param {ControlsFrame} frame */
	function render({ size, view, cursorCoordinate, canConfirm, axisMotions, locked }) {
		for (const [axis, button] of axisButtons.entries()) {
			button.setAttribute("aria-pressed", String(axis === view.axis));
			button.disabled = locked;
			const motion = axisMotions?.[axis];
			const note = button.querySelector("small");
			if (note == null) throw new Error("Axis buttons need a note element.");
			button.dataset["motion"] = motion?.motion ?? "";
			note.textContent =
				motion == null
					? ""
					: motion.motion === "fixed"
						? `=${motion.value}`
						: MOTION_GLYPH[motion.motion];
		}

		if (sliceGroup.childElementCount !== size) buildSlices(size);
		sliceGroup.dataset["axis"] = AXIS_NAMES[view.axis];
		for (const button of sliceGroup.querySelectorAll("button")) {
			const value = Number(button.dataset["slice"]);
			button.setAttribute("aria-pressed", String(value === view.slice));
			button.setAttribute("aria-label", `${AXIS_NAMES[view.axis]} = ${value}`);
			button.disabled = locked;
		}

		confirm.disabled = !canConfirm;
		coordinate.replaceChildren(
			...(cursorCoordinate == null ? [] : coordinateText(cursorCoordinate)),
		);
	}

	/** @param {number} size */
	function buildSlices(size) {
		sliceGroup.replaceChildren(
			...Array.from({ length: size }, (_, index) => {
				const button = document.createElement("button");
				button.type = "button";
				button.dataset["slice"] = String(index + 1);
				button.textContent = String(index + 1);
				return button;
			}),
		);
	}

	return { render };
}
