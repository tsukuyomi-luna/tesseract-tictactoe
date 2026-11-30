import { coordinateText } from "./coordinate-text.js";
import { byId } from "./dom.js";

/**
 * @typedef {import('../domain/lines.js').LineShape} LineShape
 * @typedef {Readonly<{
 *   title: string,
 *   shapes: readonly LineShape[],
 *   activeLine: number,
 *   next: Readonly<{label: string, disabled: boolean}>,
 * }>} ResultFrame
 */

/** 動く軸の本数ごとの呼び名。遊んだ人たちの呼び方に合わせる。 */
const LINE_KINDS = Object.freeze(["まっすぐ", "ななめ", "立体ななめ", "超ななめ"]);

/**
 * 決着の結果と、完成した列の座標の並び。
 *
 * @param {{onReplay: () => void, onNext: () => void, onLine: (index: number) => void}} handlers
 */
export function createResultPanel({ onReplay, onNext, onLine }) {
	const panel = byId("result", HTMLDivElement);
	const title = byId("result-title", HTMLParagraphElement);
	const lines = byId("result-lines", HTMLDivElement);
	const path = byId("result-path", HTMLParagraphElement);
	const next = byId("next-game", HTMLButtonElement);

	const replay = byId("replay-finale", HTMLButtonElement);
	replay.addEventListener("click", onReplay);
	next.addEventListener("click", onNext);
	lines.addEventListener("click", (event) => {
		const button = event.target instanceof Element ? event.target.closest("button") : null;
		if (button != null) onLine(Number(button.dataset["line"]));
	});

	/** @param {ResultFrame | null} frame */
	function render(frame) {
		panel.hidden = frame == null;
		if (frame == null) return;

		title.textContent = frame.title;
		next.textContent = frame.next.label;
		next.disabled = frame.next.disabled;
		lines.replaceChildren(
			...frame.shapes.map((shape, index) => {
				const button = document.createElement("button");
				button.type = "button";
				button.dataset["line"] = String(index);
				button.textContent = LINE_KINDS[shape.movingCount - 1];
				button.setAttribute("aria-pressed", String(index === frame.activeLine));
				button.disabled = frame.shapes.length === 1;
				return button;
			}),
		);

		replay.hidden = frame.shapes.length === 0;
		if (frame.shapes.length === 0) {
			path.replaceChildren();
			return;
		}
		const shape = frame.shapes[frame.activeLine];
		const moving = shape.axes.map((axis) => axis.motion !== "fixed");
		path.replaceChildren();
		for (const [index, coordinate] of shape.coordinates.entries()) {
			if (index > 0) path.append(" → ");
			path.append(...coordinateText(coordinate, moving));
		}
	}

	return { render };
}
