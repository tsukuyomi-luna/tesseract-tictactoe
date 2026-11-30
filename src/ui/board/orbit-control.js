/** 指のぶれをタップとして扱える移動量。 */
const TAP_SLOP_PX = 6;

/**
 * キャンバス上のドラッグを回転、2本指とホイールを拡大縮小、動かさない1本指をタップとして伝える。
 * ページのスクロールと競合しないよう、キャンバスは touch-action: none にしておく。
 *
 * @param {HTMLCanvasElement} canvas
 * @param {{
 *   rotate: (dx: number, dy: number) => void,
 *   zoom: (scale: number) => void,
 *   tap: (point: {x: number, y: number}) => void,
 * }} handlers
 */
export function attachOrbitControl(canvas, handlers) {
	/** @type {Map<number, {x: number, y: number}>} */
	const pointers = new Map();
	let travel = 0;
	let multiTouch = false;
	let pinchDistance = 0;

	canvas.addEventListener("pointerdown", (event) => {
		canvas.setPointerCapture(event.pointerId);
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		if (pointers.size === 1) {
			travel = 0;
			multiTouch = false;
		} else {
			multiTouch = true;
			pinchDistance = spread(pointers);
		}
	});

	canvas.addEventListener("pointermove", (event) => {
		const previous = pointers.get(event.pointerId);
		if (previous === undefined) return;
		const dx = event.clientX - previous.x;
		const dy = event.clientY - previous.y;
		pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
		travel += Math.hypot(dx, dy);

		if (pointers.size === 2) {
			const next = spread(pointers);
			handlers.zoom(pinchDistance / next);
			pinchDistance = next;
		} else if (!multiTouch) {
			handlers.rotate(dx, dy);
		}
	});

	canvas.addEventListener("pointerup", (event) => {
		const single = pointers.size === 1 && !multiTouch;
		pointers.delete(event.pointerId);
		if (!single || travel > TAP_SLOP_PX) return;
		const rect = canvas.getBoundingClientRect();
		handlers.tap({ x: event.clientX - rect.left, y: event.clientY - rect.top });
	});

	canvas.addEventListener("pointercancel", (event) => {
		pointers.delete(event.pointerId);
		multiTouch = true;
	});

	canvas.addEventListener(
		"wheel",
		(event) => {
			event.preventDefault();
			handlers.zoom(Math.exp(event.deltaY * 0.0015));
		},
		{ passive: false },
	);
}

/** @param {Map<number, {x: number, y: number}>} pointers */
function spread(pointers) {
	const [a, b] = [...pointers.values()];
	return Math.hypot(a.x - b.x, a.y - b.y);
}
