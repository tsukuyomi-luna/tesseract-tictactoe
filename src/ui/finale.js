import { containingSlice } from "../domain/lines.js";

/**
 * @typedef {import('../domain/lines.js').LineShape} LineShape
 * @typedef {'none' | 'running' | 'done'} FinaleState
 */

/** 列が伸びきるのを見てから、断面を切り替える。 */
const LINE_GROW_MS = 1000;
const CAMERA_TURN_MS = 1400;
/** 軸の切り替えとカメラの回転が落ち着くまで待つ。 */
const SETTLE_MS = 1500;
/** 4軸すべてが動く列を、断面を1つ送るごとに1個ずつ見せる間隔。 */
const SWEEP_STEP_MS = 750;

/**
 * 決着した列を見せる演出。列を光らせ、列全体が見える断面へ切り替え、列が横に並ぶ向きへ回す。
 *
 * @param {{
 *   setView: (axis: number, slice: number) => void,
 *   reveal: (cells: ReadonlySet<number>) => void,
 *   orient: (fromCell: number, toCell: number, durationMs: number) => void,
 *   reducedMotion: () => boolean,
 *   onState: (state: FinaleState) => void,
 * }} stage
 */
export function createFinale(stage) {
	/** @type {number[]} */
	let timers = [];
	/** @type {(() => void) | null} */
	let finish = null;

	/**
	 * @param {readonly LineShape[]} shapes 完成した列。先頭の列に視点を合わせる。
	 * @param {number} currentAxis
	 */
	function play(shapes, currentAxis) {
		cancel();
		const plan = planFor(shapes, currentAxis);
		finish = () => {
			cancel();
			plan.finish();
			stage.onState("done");
		};
		if (stage.reducedMotion()) {
			finish();
			return;
		}
		stage.onState("running");
		for (const [delay, action] of plan.steps) timers.push(window.setTimeout(action, delay));
		timers.push(window.setTimeout(finish, plan.duration));
	}

	function skip() {
		finish?.();
	}

	function reset() {
		cancel();
		finish = null;
		stage.onState("none");
	}

	function cancel() {
		for (const timer of timers) window.clearTimeout(timer);
		timers = [];
	}

	/**
	 * @param {readonly LineShape[]} shapes
	 * @param {number} currentAxis
	 */
	function planFor(shapes, currentAxis) {
		const [shape] = shapes;
		const everyCell = new Set(shapes.flatMap((line) => line.cells));
		const first = shape.cells[0];
		const last = shape.cells.at(-1) ?? first;
		const view = containingSlice(shape, currentAxis);

		if (view != null) {
			return {
				steps: /** @type {[number, () => void][]} */ ([
					[0, () => stage.reveal(everyCell)],
					[
						LINE_GROW_MS,
						() => {
							stage.setView(view.axis, view.slice);
							stage.orient(first, last, CAMERA_TURN_MS);
						},
					],
				]),
				duration: LINE_GROW_MS + SETTLE_MS,
				finish() {
					stage.setView(view.axis, view.slice);
					stage.reveal(everyCell);
					stage.orient(first, last, 0);
				},
			};
		}

		// どの軸で切っても1断面に1個ずつしか現れないため、断面を順に送って列をたどる。
		const others = new Set([...everyCell].filter((cell) => !shape.cells.includes(cell)));
		const steps = shape.cells.map((_, index) => {
			const shown = new Set([...others, ...shape.cells.slice(0, index + 1)]);
			const slice = shape.coordinates[index][currentAxis];
			return /** @type {[number, () => void]} */ ([
				LINE_GROW_MS + index * SWEEP_STEP_MS,
				() => {
					stage.setView(currentAxis, slice);
					stage.reveal(shown);
					if (index === 0) stage.orient(first, last, CAMERA_TURN_MS);
				},
			]);
		});
		const lastSlice = shape.coordinates.at(-1)?.[currentAxis] ?? 1;
		return {
			steps: [/** @type {[number, () => void]} */ ([0, () => stage.reveal(others)]), ...steps],
			duration: LINE_GROW_MS + shape.cells.length * SWEEP_STEP_MS + SETTLE_MS,
			finish() {
				stage.setView(currentAxis, lastSlice);
				stage.reveal(everyCell);
				stage.orient(first, last, 0);
			},
		};
	}

	return { play, skip, reset };
}
