import { coordinateText } from "./coordinate-text.js";
import { byId } from "./dom.js";
import { AXIS_NAMES } from "./view-state.js";

/**
 * @typedef {import('../domain/lines.js').LineShape} LineShape
 * @typedef {Readonly<{
 *   title: string,
 *   shapes: readonly LineShape[],
 *   activeLine: number,
 *   next: Readonly<{label: string, disabled: boolean}>,
 * }>} ResultFrame
 */

/** @param {LineShape} shape */
function shapeName(shape) {
	switch (shape.movingCount) {
		case 1:
			return `${AXIS_NAMES[shape.axes.findIndex((axis) => axis.motion !== "fixed")].toUpperCase()}軸`;
		case 2:
			return "ななめ";
		case 3:
			return "立体ななめ";
		case 4:
			return "超ななめ";
		default:
			throw new Error("Invalid number of moving axes.");
	}
}

/**
 * @param {{game: Pick<import('../domain/game.js').Game, 'status' | 'winner'>, viewer: import('../domain/game.js').Player | null}} session
 * @param {Pick<ResultFrame, 'shapes' | 'activeLine'>} result
 */
export function resultTitle({ game, viewer }, { shapes, activeLine }) {
	if (game.status === "draw") return "引き分け";
	if (game.winner == null) throw new Error("The game has not ended.");
	const name = shapeName(shapes[activeLine]);
	if (viewer == null) return `${game.winner === "O" ? "○" : "×"}の勝ち（${name}）`;
	return `${name}で${game.winner === viewer ? "勝利" : "敗北"}`;
}

/**
 * 決着の結果と、完成した列の座標の並び。
 *
 * @param {{onReplay: () => void, onNext: () => void, onLine: (index: number) => void}} handlers
 */
export function createResultPanel({ onReplay, onNext, onLine }) {
	const panel = byId("result", HTMLDivElement);
	const title = byId("result-title", HTMLHeadingElement);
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
		lines.hidden = frame.shapes.length < 2;
		lines.replaceChildren(
			...frame.shapes.map((shape, index) => {
				const button = document.createElement("button");
				button.type = "button";
				button.dataset["line"] = String(index);
				button.textContent = shapeName(shape);
				button.setAttribute("aria-pressed", String(index === frame.activeLine));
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
